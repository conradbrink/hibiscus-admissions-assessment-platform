import "server-only";
import { startLabel, startsOn } from "@/lib/start-month";
import { createHash } from "node:crypto";
import type { AdminClient } from "@/lib/supabase/admin";
import type { ApplicationRow, Json, OfferRow } from "@/lib/supabase/types";
import { loadApplicationGraph } from "@/lib/applications";
import { buildOfferVariables, feeSnapshotFrom, loadActiveOfferTemplate, renderOffer, resolveFeeSchedule, snapshotFees, type FeeSnapshot } from "@/lib/offers/render";
import { createPaymentRequest, loadBankInstructions } from "@/lib/payments/requests";
import { applyPromotion } from "@/lib/promotions/apply";
import { chargeAtAcceptance, securedWithoutPaying } from "@/lib/payments/due";
import { resolvePromotion } from "@/lib/promotions/load";
import { scholarshipCodeFor } from "@/lib/promotions/scholarship-server";
import { onPaymentVerified } from "@/lib/workflow/payment-actions";
import { reminderJobs } from "@/lib/workflow/reminder-jobs";
import { getSettings } from "@/lib/settings";
import { commit, WorkflowError, type Actor, type JobSpec } from "@/lib/workflow/engine";

/**
 * From approved to a sent offer, and what can happen to an offer after
 * that. Every move goes through the engine so the application's status,
 * the timeline and the audit trail follow the offer.
 *
 * Every email and job here carries the offer id in its idempotency key: an
 * offer withdrawn and re-issued is a new offer with its own reminders, and
 * the old ones skip themselves on their precondition.
 */

const DAY = 86_400_000;

async function liveOffer(admin: AdminClient, applicationId: string): Promise<OfferRow | null> {
  const { data, error } = await admin
    .from("offers")
    .select("*")
    .eq("application_id", applicationId)
    .in("status", ["draft", "pending_approval", "sent", "viewed"])
    .maybeSingle();
  if (error) throw new WorkflowError(error.message, "database");
  return data;
}

/**
 * Drafts (or re-drafts) the offer. If a fee schedule exists the offer goes
 * straight into the approval queue; if not it rests as a draft with a task
 * for finance, and Generate can be pressed again once fees are configured.
 */
export async function onOfferDrafted(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status" | "child_first_name" | "requires_assessment">,
  actor: Actor,
  opts: {
    conditions?: string | null;
    /**
     * False keeps the letter waiting for approval whatever `offer_auto_approve`
     * says. Move to stage approves it itself, without emailing it, and the
     * switch would otherwise send the parent the letter on the way past.
     */
    autoApprove?: boolean;
  } = {}
): Promise<{ offerId: string; blocked: boolean }> {
  // A re-draft is allowed while the offer is still a draft or waiting for
  // approval (staff applying or removing a promotion); never once sent.
  if (app.status !== "approved" && app.status !== "offer_draft" && app.status !== "offer_pending_approval") {
    throw new WorkflowError(`Application is ${app.status}; an offer can be drafted from approved or offer_draft`, "status_conflict");
  }
  const existing = await liveOffer(admin, app.id);
  if (existing && existing.status !== "draft" && existing.status !== "pending_approval") {
    throw new WorkflowError(`An offer is already ${existing.status}`, "status_conflict");
  }

  // A scholarship child gets the scholarship letter. The award is already on
  // the application by the time an offer is drafted — the import put it there
  // — so the key is a lookup rather than an argument, and nobody can draft the
  // wrong letter by pressing the wrong button.
  const scholarship = await scholarshipCodeFor(admin, app.id);
  const [graph, template, settings] = await Promise.all([
    loadApplicationGraph(admin, app.id),
    loadActiveOfferTemplate(admin, scholarship ? "scholarship" : "standard"),
    getSettings(admin),
  ]);
  if (!graph) throw new WorkflowError("application missing", "database");
  if (!template) throw new WorkflowError("No active offer template. Publish one under Offer templates.", "database");

  const resolved = await resolveFeeSchedule(admin, {
    campusId: graph.application.campus_id,
    academicYearId: graph.intake.academic_year_id,
    gradeSort: graph.grade.sort_order,
  });
  const promotion = await resolvePromotion(admin, graph);
  // A schedule with no fee lines is not a fee schedule, whatever the row says.
  // `snapshotFees([])` returns a perfectly valid snapshot of nothing, which is
  // truthy, so an empty schedule used to sail past the check below and send a
  // parent a letter reading "Payable to accept the offer - P 0.00". The
  // migration that created Bana Tlokweng's Nursery rows said it kept "a
  // schedule with no lines rather than an invented one", expecting exactly the
  // blocked-offer path an empty one is now given.
  const priced = resolved && resolved.lines.length > 0 ? resolved : null;
  const base: FeeSnapshot | null = priced ? snapshotFees(priced.schedule, priced.lines) : null;
  const fees: FeeSnapshot | null = base && promotion ? applyPromotion(base, promotion.promo) : base;
  const conditions = opts.conditions ?? existing?.conditions ?? null;
  // Provisional expiry for the preview; the real one is stamped at approval.
  const provisionalExpiry = new Date(Date.now() + settings.offerExpiryDays * DAY);
  const bank = await loadBankInstructions(admin, { currency: fees?.currency ?? graph.campus.currency, campusId: graph.application.campus_id });
  const vars = buildOfferVariables(graph, fees, { expiresAt: provisionalExpiry, conditions, bankDetails: bank?.body_text ?? null });
  const rendered = renderOffer(template, vars);

  const row = {
    application_id: app.id,
    template_id: template.id,
    template_version: template.version,
    fee_schedule_id: priced?.schedule.id ?? null,
    currency: fees?.currency ?? graph.campus.currency,
    variables: vars as unknown as Json,
    rendered_html: rendered.html,
    terms_html: rendered.terms,
    fees: (fees ?? {}) as unknown as Json,
    start_date: startsOn(graph.application, graph.intake, graph.closures),
    conditions,
    promotion_id: promotion?.promo.id ?? null,
    status: fees ? "pending_approval" : "draft",
  } as const;

  let offerId: string;
  if (existing) {
    const { error } = await admin.from("offers").update(row).eq("id", existing.id);
    if (error) throw new WorkflowError(error.message, "database");
    offerId = existing.id;
  } else {
    const { data, error } = await admin.from("offers").insert(row).select("id").single();
    if (error || !data) throw new WorkflowError(error?.message ?? "offer insert failed", "database");
    offerId = data.id;
  }

  if (app.status === "approved") {
    await commit(admin, {
      applicationId: app.id,
      expectedStatus: "approved",
      newStatus: "offer_draft",
      nextAction: "await_offer",
      event: { type: "offer.drafted", summary: "Offer drafted", payload: { offer_id: offerId, fees_found: !!fees } },
      audit: { action: "offer.drafted", entityType: "offer", entityId: offerId },
      actor,
    });
  }

  if (!fees) {
    await commit(admin, {
      applicationId: app.id,
      expectedStatus: "offer_draft",
      newStatus: "offer_draft",
      nextAction: "await_offer",
      event: {
        type: "offer.blocked",
        summary: `Offer cannot be sent: no active fee schedule for ${graph.campus.name}, ${graph.grade.name}, ${startLabel(graph.application, graph.intake)}`,
        payload: { offer_id: offerId },
      },
      tasks: [
        {
          type: "configure_fees",
          title: `Configure fees for ${graph.campus.name} — ${graph.grade.name}`,
          details: `${app.child_first_name}'s offer is waiting on an active fee schedule for ${startLabel(graph.application, graph.intake)}. Set it under Fees, then press Generate offer on the applicant.`,
          priority: "high",
        },
      ],
      actor,
    });
    return { offerId, blocked: true };
  }

  if (app.status === "offer_pending_approval") {
    // Re-drafted while waiting for approval: the queue entry stands, the letter changed.
    await commit(admin, {
      applicationId: app.id,
      expectedStatus: "offer_pending_approval",
      newStatus: null,
      nextAction: null,
      event: { type: "offer.redrafted", summary: promotion ? `Offer re-drafted with the promotion ${promotion.promo.name}` : "Offer re-drafted without a promotion", payload: { offer_id: offerId, promotion_id: promotion?.promo.id ?? null } },
      audit: { action: "offer.redrafted", entityType: "offer", entityId: offerId, after: { promotion_id: promotion?.promo.id ?? null } },
      actor,
    });
    return { offerId, blocked: false };
  }

  await commit(admin, {
    applicationId: app.id,
    expectedStatus: "offer_draft",
    newStatus: "offer_pending_approval",
    nextAction: "await_offer",
    event: { type: "offer.pending_approval", summary: promotion ? `Offer ready for approval (promotion: ${promotion.promo.name})` : "Offer ready for approval", payload: { offer_id: offerId, promotion_id: promotion?.promo.id ?? null } },
    resolveTaskTypes: ["configure_fees"],
    tasks: [
      {
        type: "approve_offer",
        title: `Approve and send ${app.child_first_name}'s offer`,
        details: "Check the learning profile and the offer together under Admissions → Offer (Needs approval), then Approve & send.",
        priority: "high",
      },
    ],
    actor,
  });

  if (settings.offerAutoApprove && opts.autoApprove !== false) {
    const { data: offer } = await admin.from("offers").select("*").eq("id", offerId).single();
    if (offer) await onOfferApproved(admin, { ...app, status: "offer_pending_approval" }, offer, actor);
  }
  return { offerId, blocked: false };
}

/**
 * Whether the child has results: a sitting handed in and fully marked. Not
 * `requires_assessment`, which is a property of the grade: since Move to
 * stage, a child whose grade sits an assessment can reach an offer without
 * having sat one, or with a sitting still waiting for its writing to be
 * marked. Neither has a learning profile to wait for or a result to send.
 * On every other path an offer follows a decision, which follows marking, so
 * this answers as `requires_assessment` always did.
 */
export async function hasResults(admin: AdminClient, applicationId: string): Promise<boolean> {
  const { count, error } = await admin
    .from("attempts")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .in("status", ["submitted", "marked"])
    .eq("marking_status", "complete");
  // Not swallowed: read as "never sat", a failed count would send a child
  // who did sit the letter with no results in it.
  if (error) throw new WorkflowError(error.message, "database");
  return (count ?? 0) > 0;
}

/**
 * Approve & send. Refused unless the learning profile exists (an assessed
 * applicant's results email links it), stamps the real expiry, re-renders
 * with it, and queues the email, the reminders and the expiry sweep.
 *
 * `notify: false` approves without any of the three: Move to stage records
 * the family's acceptance in the next breath, and a letter, reminders to
 * answer it and an expiry would all be about an offer already answered.
 */
export async function onOfferApproved(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status" | "child_first_name" | "requires_assessment">,
  offer: Pick<OfferRow, "id" | "status" | "template_id" | "conditions" | "fees">,
  actor: Actor,
  opts: { notify?: boolean } = {}
): Promise<void> {
  if (app.status !== "offer_pending_approval" || offer.status !== "pending_approval") {
    throw new WorkflowError("This offer is not waiting for approval", "status_conflict");
  }
  // Only a child who sat has results. One moved past the assessment by hand
  // has no profile to wait for, and would otherwise wait for ever.
  const sat = app.requires_assessment && (await hasResults(admin, app.id));
  if (sat) {
    const { data: profile } = await admin
      .from("learning_profiles")
      .select("id")
      .eq("application_id", app.id)
      .not("published_at", "is", null)
      .limit(1);
    if (!profile?.length) {
      throw new WorkflowError("The learning profile has not been generated yet; the results email needs it. Try again in a minute.", "status_conflict");
    }
  }

  const [graph, settings] = await Promise.all([loadApplicationGraph(admin, app.id), getSettings(admin)]);
  if (!graph) throw new WorkflowError("application missing", "database");
  const { data: template } = await admin.from("offer_templates").select("*").eq("id", offer.template_id).single();
  if (!template) throw new WorkflowError("offer template missing", "database");

  const expiresAt = new Date(Date.now() + settings.offerExpiryDays * DAY);
  const fees = feeSnapshotFrom(offer.fees);
  const bank = await loadBankInstructions(admin, { currency: fees?.currency ?? graph.campus.currency, campusId: graph.application.campus_id });
  const vars = buildOfferVariables(graph, fees, { expiresAt, conditions: offer.conditions, bankDetails: bank?.body_text ?? null });
  const rendered = renderOffer(template, vars);
  const now = new Date().toISOString();
  const { error } = await admin
    .from("offers")
    .update({
      status: "sent",
      variables: vars as unknown as Json,
      rendered_html: rendered.html,
      terms_html: rendered.terms,
      expires_at: expiresAt.toISOString(),
      approved_by: actor.type === "staff" ? (actor.id ?? null) : null,
      approved_at: now,
      sent_at: now,
    })
    .eq("id", offer.id)
    .eq("status", "pending_approval");
  if (error) throw new WorkflowError(error.message, "database");

  const live = { offer_id: offer.id, offer_status: ["sent", "viewed"] };
  const offerTemplateKey = sat ? "results_and_offer" : "preschool_offer";
  const jobs: JobSpec[] = opts.notify === false ? [] : [
    {
      type: "send_email",
      // A pre-school family has no results and no learning profile, and the
      // results link was already omitted for them — so `results_and_offer`
      // opened by thanking them for an assessment and promised a profile that
      // did not exist. Their own template says neither. Nor does a child
      // moved past the assessment by hand, who gets the same one.
      payload: { template_key: offerTemplateKey, links: sat ? ["results", "offer"] : ["offer"], offer_id: offer.id },
      idempotencyKey: `email:${app.id}:${offerTemplateKey}:${offer.id}`,
    },
    {
      type: "offer_expire",
      payload: { offer_id: offer.id },
      idempotencyKey: `offer_expire:${offer.id}`,
      runAfter: new Date(expiresAt.getTime() + 60_000),
      precondition: live,
    },
  ];
  jobs.push(
    ...reminderJobs({
      applicationId: app.id,
      template: "offer_reminder",
      subjectId: offer.id,
      deadline: expiresAt,
      daysBefore: opts.notify === false ? [] : settings.offerReminderDaysBefore,
      payload: { links: ["offer"], offer_id: offer.id },
      precondition: live,
    })
  );

  await commit(admin, {
    applicationId: app.id,
    expectedStatus: "offer_pending_approval",
    newStatus: "offer_sent",
    nextAction: "review_offer",
    nextActionDueAt: expiresAt,
    event: {
      type: "offer.sent",
      summary: opts.notify === false
        ? "Offer approved by staff, not emailed: the family's acceptance is being recorded"
        : `Offer approved and sent; open until ${expiresAt.toDateString()}`,
      payload: { offer_id: offer.id, expires_at: expiresAt.toISOString(), emailed: opts.notify !== false },
    },
    resolveTaskTypes: ["approve_offer"],
    jobs,
    audit: { action: "offer.approved", entityType: "offer", entityId: offer.id, after: { expires_at: expiresAt.toISOString(), emailed: opts.notify !== false } },
    actor,
  });
}

/** The parent opened the offer. A pure event; the offer row records the first view. */
export async function onOfferViewed(admin: AdminClient, app: Pick<ApplicationRow, "id">, offer: Pick<OfferRow, "id" | "status">): Promise<void> {
  if (offer.status !== "sent") return;
  const { data } = await admin
    .from("offers")
    .update({ status: "viewed", first_viewed_at: new Date().toISOString() })
    .eq("id", offer.id)
    .eq("status", "sent")
    .select("id");
  if (!data?.length) return;
  await commit(admin, {
    applicationId: app.id,
    expectedStatus: null,
    newStatus: null,
    nextAction: null,
    event: { type: "offer.viewed", summary: "Parent opened the offer", payload: { offer_id: offer.id } },
    actor: { type: "parent", label: "Parent (via link)" },
  });
}

export async function onOfferExpired(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status" | "child_first_name">,
  offer: Pick<OfferRow, "id" | "status">,
  actor: Actor
): Promise<void> {
  if (app.status !== "offer_sent") throw new WorkflowError(`Application is ${app.status}`, "status_conflict");
  const { error } = await admin.from("offers").update({ status: "expired" }).eq("id", offer.id).in("status", ["sent", "viewed"]);
  if (error) throw new WorkflowError(error.message, "database");
  await commit(admin, {
    applicationId: app.id,
    expectedStatus: "offer_sent",
    newStatus: "offer_expired",
    nextAction: "none",
    event: { type: "offer.expired", summary: "Offer expired without a response", payload: { offer_id: offer.id } },
    tasks: [
      {
        type: "follow_up_expired_offer",
        title: `Follow up ${app.child_first_name}'s expired offer`,
        details: "The parent did not respond before the expiry date. Call, then re-issue the offer from the applicant page if they still want the place.",
        priority: "normal",
      },
    ],
    jobs: [
      {
        type: "send_email",
        payload: { template_key: "offer_expired", offer_id: offer.id },
        idempotencyKey: `email:${app.id}:offer_expired:${offer.id}`,
      },
    ],
    audit: { action: "offer.expired", entityType: "offer", entityId: offer.id },
    actor,
  });
}

/** Staff take an offer back to correct and re-issue it. Its reminders skip themselves. */
export async function onOfferWithdrawn(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status">,
  offer: Pick<OfferRow, "id" | "status">,
  reason: string,
  actor: Actor
): Promise<void> {
  const fromStatuses = ["offer_sent", "offer_pending_approval", "offer_draft", "offer_expired"];
  if (!fromStatuses.includes(app.status)) throw new WorkflowError(`Application is ${app.status}`, "status_conflict");
  const { error } = await admin
    .from("offers")
    .update({ status: "withdrawn", withdrawn_reason: reason })
    .eq("id", offer.id)
    .in("status", ["draft", "pending_approval", "sent", "viewed", "expired"]);
  if (error) throw new WorkflowError(error.message, "database");
  await commit(admin, {
    applicationId: app.id,
    expectedStatus: app.status,
    newStatus: "offer_draft",
    nextAction: "await_offer",
    event: { type: "offer.withdrawn", summary: `Offer withdrawn: ${reason}`, payload: { offer_id: offer.id, reason } },
    resolveTaskTypes: ["approve_offer", "follow_up_expired_offer"],
    audit: { action: "offer.withdrawn", entityType: "offer", entityId: offer.id, after: { reason } },
    actor,
  });
}

/**
 * What the parent saw, hashed: the rendered offer, its terms and its fees.
 * Stored with the acceptance so the record stands on its own.
 */
export function offerSnapshotHash(offer: Pick<OfferRow, "rendered_html" | "terms_html" | "fees">): string {
  return createHash("sha256").update(offer.rendered_html).update("\n--\n").update(offer.terms_html).update("\n--\n").update(JSON.stringify(offer.fees ?? null)).digest("base64url");
}

function offerIsOpen(app: Pick<ApplicationRow, "status">, offer: Pick<OfferRow, "status" | "expires_at">): void {
  if (app.status !== "offer_sent") throw new WorkflowError("This offer is no longer open.", "status_conflict");
  if (offer.status !== "sent" && offer.status !== "viewed") throw new WorkflowError(`This offer is ${offer.status}.`, "status_conflict");
  if (offer.expires_at && new Date(offer.expires_at).getTime() < Date.now()) {
    throw new WorkflowError("This offer has expired. Please contact admissions if you would still like the place.", "status_conflict");
  }
}

/**
 * The parent accepts. Two moves in one call: the acceptance itself
 * (`offer.accepted`, the milestone), then straight on to payment required
 * with the fees due in `payment_due_days`. Emails and reminders carry the
 * payment request's id so a re-issued request gets its own set.
 */
export async function onOfferAccepted(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status" | "child_first_name">,
  offer: OfferRow,
  decision: { termsAccepted: boolean; ipHash: string | null; userAgent: string | null },
  actor: Actor
): Promise<{ acceptanceId: string; paymentRequestId: string }> {
  offerIsOpen(app, offer);
  if (!decision.termsAccepted) throw new WorkflowError("Please confirm that you accept the terms.", "database");
  const settings = await getSettings(admin);

  const { data: acceptance, error } = await admin
    .from("offer_acceptances")
    .insert({
      application_id: app.id,
      offer_id: offer.id,
      template_id: offer.template_id,
      template_version: offer.template_version,
      decision: "accepted",
      terms_accepted: true,
      terms_hash: offerSnapshotHash(offer),
      fees: offer.fees,
      ip_hash: decision.ipHash,
      user_agent: decision.userAgent?.slice(0, 300) ?? null,
    })
    .select("id")
    .single();
  if (error || !acceptance) {
    if (error?.code === "23505") throw new WorkflowError("This offer has already been answered.", "status_conflict");
    throw new WorkflowError(error?.message ?? "acceptance insert failed", "database");
  }
  const { data: flipped } = await admin.from("offers").update({ status: "accepted" }).eq("id", offer.id).in("status", ["sent", "viewed"]).select("id");
  if (!flipped?.length) throw new WorkflowError("This offer is no longer open.", "status_conflict");

  // A family whose closing date the school moved was told to accept and pay
  // by that date (`deadline_moved`), so accepting never gives them less: on
  // 22 October 2026 a scholarship family told "5 December" accepted within
  // minutes and was asked to pay by 5 November. Only those offers. An
  // ordinary offer keeps `payment_due_days` from acceptance, which is what
  // its letter promised, whatever the two settings say about each other.
  const byDays = Date.now() + settings.paymentDueDays * DAY;
  const dueAt = new Date((await closingDateMoved(admin, offer)) ? Math.max(byDays, new Date(offer.expires_at!).getTime()) : byDays);
  const request = await createPaymentRequest(admin, { app, offer, acceptanceId: acceptance.id, dueAt });

  try {
    await commit(admin, {
      applicationId: app.id,
      expectedStatus: "offer_sent",
      newStatus: "offer_accepted",
      nextAction: "pay_fees",
      nextActionDueAt: dueAt,
      event: { type: "offer.accepted", summary: "Parent accepted the offer", payload: { offer_id: offer.id, acceptance_id: acceptance.id } },
      resolveTaskTypes: ["follow_up_expired_offer"],
      audit: { action: "offer.accepted", entityType: "offer", entityId: offer.id, after: { acceptance_id: acceptance.id, terms_hash: offerSnapshotHash(offer) } },
      actor,
    });
  } catch (e) {
    // The child moved in the same moment (staff moved them back, say), so
    // this acceptance did not take. Its request would otherwise hold the
    // one open slot (`payment_requests_one_open_idx`) and refuse the next
    // letter's acceptance.
    if (e instanceof WorkflowError && e.code === "status_conflict") {
      await admin.from("payment_requests").update({ status: "cancelled" }).eq("id", request.id).eq("status", "required");
    }
    throw e;
  }

  const charge = chargeAtAcceptance(feeSnapshotFrom(offer.fees));
  if (securedWithoutPaying(charge)) {
    // Nothing to collect, for one of two different reasons. A zero-amount
    // payment record says which, and the paid path then runs as it would
    // after a gateway confirmation, so registration opens at once.
    //
    // The two are kept apart all the way to the parent's inbox: "we waived
    // your fee" is a kindness to someone who expected to pay, and a small lie
    // to a Tlokweng family who never owed anything.
    const waivedByDeal = charge.kind === "waived";
    const reason = charge.kind === "waived" ? `Fees waived under ${charge.reason}` : charge.reason;
    const { data: settled, error: sErr } = await admin
      .from("payments")
      .insert({
        payment_request_id: request.id,
        application_id: app.id,
        method: waivedByDeal ? "waived" : "none",
        provider: "none",
        company_ref: `${offer.id.slice(0, 8).toUpperCase()}-${waivedByDeal ? "WAIVED" : "NOFEE"}`,
        amount_minor: 0,
        currency: request.currency,
        status: "pending",
        note: reason,
      })
      .select("*")
      .single();
    if (sErr || !settled) throw new WorkflowError(sErr?.message ?? "zero-amount payment insert failed", "database");
    await commit(admin, {
      applicationId: app.id,
      expectedStatus: "offer_accepted",
      newStatus: "payment_required",
      nextAction: "pay_fees",
      event: {
        type: waivedByDeal ? "payment.waived" : "payment.not_required",
        summary: `${reason}; nothing to pay`,
        payload: { payment_request_id: request.id, ...(waivedByDeal ? { promotion: charge.reason } : {}) },
      },
      actor: { type: "system", label: "System" },
    });
    await onPaymentVerified(admin, { ...app, status: "payment_required" }, request, settled, { approvalCode: null }, { type: "system", label: "System" });
    return { acceptanceId: acceptance.id, paymentRequestId: request.id };
  }

  const jobs: JobSpec[] = [
    {
      type: "send_email",
      payload: { template_key: "offer_accepted_pay", links: ["payment"], offer_id: offer.id, payment_request_id: request.id },
      idempotencyKey: `email:${app.id}:offer_accepted_pay:${request.id}`,
    },
    {
      type: "payment_overdue",
      payload: { payment_request_id: request.id },
      idempotencyKey: `payment_overdue:${request.id}`,
      runAfter: new Date(dueAt.getTime() + 60_000),
      precondition: { application_status: ["payment_required"] },
    },
  ];
  jobs.push(
    ...reminderJobs({
      applicationId: app.id,
      template: "payment_reminder",
      subjectId: request.id,
      deadline: dueAt,
      daysBefore: settings.paymentReminderDaysBefore,
      payload: { links: ["payment"], offer_id: offer.id, payment_request_id: request.id },
      precondition: { application_status: ["payment_required"] },
    })
  );
  await commit(admin, {
    applicationId: app.id,
    expectedStatus: "offer_accepted",
    newStatus: "payment_required",
    nextAction: "pay_fees",
    nextActionDueAt: dueAt,
    event: {
      type: "payment.requested",
      summary: `Registration and admission fees due by ${dueAt.toDateString()}`,
      payload: { payment_request_id: request.id, amount_minor: request.amount_minor, currency: request.currency, due_at: dueAt.toISOString() },
    },
    jobs,
    actor: { type: "system", label: "System" },
  });
  return { acceptanceId: acceptance.id, paymentRequestId: request.id };
}

/** Whether this offer's closing date was moved by staff after it was sent (`onOfferDeadlineMoved`). */
async function closingDateMoved(admin: AdminClient, offer: Pick<OfferRow, "id" | "application_id" | "expires_at">): Promise<boolean> {
  if (!offer.expires_at) return false;
  const { count, error } = await admin
    .from("application_events")
    .select("id", { count: "exact", head: true })
    .eq("application_id", offer.application_id)
    .eq("type", "offer.deadline_moved")
    .eq("payload->>offer_id", offer.id);
  if (error) throw new WorkflowError(error.message, "database");
  return (count ?? 0) > 0;
}

/** The parent declines. Recorded like an acceptance; staff get a task, the parent gets no email. */
export async function onOfferDeclined(
  admin: AdminClient,
  app: Pick<ApplicationRow, "id" | "status" | "child_first_name">,
  offer: OfferRow,
  decision: { reason: string | null; ipHash: string | null; userAgent: string | null },
  actor: Actor
): Promise<void> {
  offerIsOpen(app, offer);
  const { error } = await admin.from("offer_acceptances").insert({
    application_id: app.id,
    offer_id: offer.id,
    template_id: offer.template_id,
    template_version: offer.template_version,
    decision: "declined",
    terms_accepted: false,
    terms_hash: offerSnapshotHash(offer),
    fees: offer.fees,
    decline_reason: decision.reason,
    ip_hash: decision.ipHash,
    user_agent: decision.userAgent?.slice(0, 300) ?? null,
  });
  if (error) {
    if (error.code === "23505") throw new WorkflowError("This offer has already been answered.", "status_conflict");
    throw new WorkflowError(error.message, "database");
  }
  const { data: flipped } = await admin.from("offers").update({ status: "declined" }).eq("id", offer.id).in("status", ["sent", "viewed"]).select("id");
  if (!flipped?.length) throw new WorkflowError("This offer is no longer open.", "status_conflict");
  await commit(admin, {
    applicationId: app.id,
    expectedStatus: "offer_sent",
    newStatus: "offer_declined",
    nextAction: "none",
    event: { type: "offer.declined", summary: decision.reason ? `Parent declined the offer: ${decision.reason}` : "Parent declined the offer", payload: { offer_id: offer.id, reason: decision.reason } },
    resolveTaskTypes: ["follow_up_expired_offer"],
    tasks: [
      {
        type: "follow_up_declined_offer",
        title: `${app.child_first_name}'s offer was declined`,
        details: decision.reason ? `The parent said: "${decision.reason}". A call may recover the place, or release it.` : "No reason given. A call may recover the place, or release it.",
        priority: "normal",
      },
    ],
    audit: { action: "offer.declined", entityType: "offer", entityId: offer.id, after: { reason: decision.reason } },
    actor,
  });
}
