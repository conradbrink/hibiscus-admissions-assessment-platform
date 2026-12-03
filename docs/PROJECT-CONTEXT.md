# Project context

Handoff document. Read this first in a new session.

## 1. What this is

An admissions and assessment platform for Hibiscus Schools, Botswana (eight
campuses: five pre-schools, a primary school, a primary-and-secondary school,
and one in Potchefstroom, South Africa — confirmed, see §4). It
replaces the Ed-admin online application form at
`hibiscus.ed-space.net/onlineapplication.cfm`.

The full architecture proposal that was approved before any code was written
is in the pull request that introduced this repository. The short version:

- **Parent experience**: enquire (8 fields) → confirm grade → book a slot →
  attend → results → offer → accept → pay → register → enrol. No account. One
  next action at a time, reached from an emailed link.
- **Staff experience**: a pipeline, an applicant profile with a full timeline,
  an assessment-day check-in board, tasks, and admin for everything the
  process reads its configuration from.
- **Automation**: an event-driven workflow engine queues emails and follow-ups
  with preconditions, so a reminder for a cancelled booking is never sent.

### Locked-in decisions (do not re-litigate)

- **Stack** mirrors the team's other product (Gold Fortune): Next.js 16 App
  Router, TypeScript, Tailwind 4, shadcn `base-nova` on `@base-ui/react`,
  Supabase Postgres with RLS, Vercel. Same CI shape.
- **Parents never get accounts.** Magic links exchange for a signed cookie
  scoped to one application. There is no parent RLS; parent routes use the
  service role and scope every query themselves.
- **The state machine is code** (`web/lib/workflow/states.ts`); what it
  *consults* (reminder offsets, expiry windows, templates, fees) is data.
- **One writer of `applications.status`**: `commit_transition()` in Postgres,
  called only by the engine. Staff clients have no UPDATE grant on the column.
- **No email wording in code.** Templates are database rows with an
  allow-list of variables, validated at save time.
- **Tests from day one, lint blocking from the first commit** — deliberate
  departures from the sibling repo, explained in the CI file.
- **An agreement is scoped by grade, and some may be refused.**
  `agreement_templates` carries `grade_sort_min`/`grade_sort_max`, the same
  shape `document_requirements` has used since Phase 3, so the learner code of
  conduct starts at Stage 1 (`grades.sort_order` 60) and no pre-school family
  is asked to accept rules about uniform and homework. `may_decline` splits
  "must answer" from "must agree": the photographs and social media consent is
  `required = true, may_decline = true`, so a parent has to choose Yes or No
  and either answer lets them finish — a permission nobody may refuse is not a
  permission, and what the office needs is the short list of children who may
  not be photographed. A refusal is a signed, dated row with
  `decision = 'declined'`, shown as such on the staff record and in both PDFs.
  The rule is pure in `applicableAgreements`/`agreementSatisfied`
  (`web/lib/registration/completeness.ts`) and applied where the parent's list
  is built and where completeness is judged, so the screen and the gate cannot
  disagree. `publish_agreement_template` carries the scope forward to each new
  version: without that, fixing a typo would put the code of conduct back in
  front of pre-school families and turn the photographs question into a
  demand, with nothing looking wrong. Case 62 of the security suite asserts it.

- **A second factor, opt-in first.** Staff sign-in took a password and
  nothing else, so a phished password was the whole console. An authenticator
  app (TOTP) can now be set up under Set up → My security, and the decision
  about who must present one is pure and tested in `web/lib/staff/mfa.ts`.
  Two rules in it are load-bearing. Anybody who has enrolled is challenged
  **whether or not the school requires it** — otherwise flipping the setting
  off would quietly make their password sufficient again and nothing would
  tell them. And a half-finished enrolment never triggers a challenge, because
  no app ever received that secret: treating it as one is a locked door with
  no key. `staff_mfa_required` ships **off**; the intended order is that people
  enrol voluntarily, the school watches the number climb, then switches it on
  to catch the rest. Enforced in three places for three reasons: the proxy so
  pages do not render, `requireStaffAction` because a server action is a POST
  the proxy's redirect never sees, and Supabase itself, which refuses to remove
  a factor unless the session is already aal2. A lost phone is cleared by
  somebody with `staff.write` under Set up → People, never on your own account,
  and recorded as `staff.mfa_reset`.

- **TRUNCATE is the write RLS does not govern.** Row-level security filters
  rows for select, insert, update and delete and says nothing about
  `truncate table`, which is checked against the table privilege alone.
  Supabase's default `grant all` gave `anon` and `authenticated` TRUNCATE on
  91 of 92 tables, including the two that are deliberately append-only and
  matter most after an incident — `audit_log` and `application_events`, which
  carry a select policy and no write policy, so a staff member can neither
  add a line nor alter one, and could have removed every line. Revoked, for
  existing tables and for the ones our migrations create next
  (`20260913000000_revoke_truncate.sql`); case 61 asserts it over every table,
  because the default-privileges entry owned by `supabase_admin` is not ours
  to change. It was never reachable — PostgREST has no verb that emits
  TRUNCATE — but that is somebody else's implementation detail, not an
  invariant of ours, which is the same reason the pg_net grant is watched
  rather than trusted.

- **Campus isolation is swept, not listed.** Case 60 of the security suite
  asks the schema rather than the feature list: every table naming an
  application, checked for a manager scoped to one campus, with a positive
  control on each so a zero cannot pass for the wrong reason. Ten tables are
  seeded on both sides and genuinely proved — the magic link, the
  registration, the emergency contact, the certificate, the staff note, the
  WhatsApp message, the summary, the task, the guardians, the application —
  and the case fails if that number ever drops. The remaining eighteen are a
  tripwire that starts proving the day it holds a row. The same test was run
  against the live database first, with a real staff account scoped to one
  campus of nine: three of fourteen applications visible, nothing of another
  campus's, and no write.

- **Security is watched, not remembered.** The September audit was a
  photograph; three things keep it a film. CodeQL (`.github/workflows/
  codeql.yml`, `security-extended`) follows data through the program and
  finds the classes every web application shares. Semgrep runs six rules
  that live in this repository (`.github/semgrep/rules.yml`) and name no
  registry — the invariants no generic scanner could know: no secret behind
  a `NEXT_PUBLIC_` name, the service-role key read in one file only, no
  unreviewed `dangerouslySetInnerHTML` source, no `Math.random()` outside
  tests, no second Content-Security-Policy, no SQL built by interpolation.
  Dependabot (`.github/dependabot.yml`) opens the update that `npm audit`
  would otherwise only mention on a week somebody happened to open a pull
  request; security updates are ungrouped and immediate, the rest are one
  grouped pull request a week. Each semgrep rule was checked against a
  deliberate violation, because a rule that has never fired is a rule
  nobody has tested.

- **Permission-native from migration 1** (no role-string layer to migrate off).
- **Answers never leave the server.** Keys are readable by content authors
  and the marker (service role). The kiosk reads the frozen form; a unit test
  greps the delivery code for the key tables.
- **The AI never decides an outcome.** Outcomes come from the rules engine
  or a person. The AI writes prose over computed numbers behind a validator;
  no active ruleset means every assessed applicant is reviewed by a person.
  Since 7 September 2026, on the school's instruction, it does mark written
  answers against each question's rubric (`ai_auto_mark_enabled`, migration
  `20260907123000`): the mark is recorded as `marking_method = 'ai'` with the
  band and rationale, is visible and overridable on the attempt page, and
  applies only when `AI_PROVIDER` is a real provider. Blank answers get the
  lowest band without a model call; an answer the model cannot mark hands
  the attempt to a person as before.
- **Anything a model read off an uploaded file is a stranger's text.** A
  parent can print whatever they like and photograph it, so a transcribed
  field is attacker-chosen by definition. Three things hold, and each has a
  test in `lib/documents/hostile-document.test.ts`: the reading is parsed
  against its schema by us as well as by the SDK; every string is reduced to
  one line with no control, direction-changing or zero-width characters and
  a length (`lib/documents/reading-text.ts`), so a value cannot forge a
  second line in the staff task or parent email it lands in, or display as
  text other than what is stored; and the prompts are a function of the
  document kind alone, naming nothing the family typed, so a reading cannot
  be led into agreeing with the form. The cleaning is applied again when
  flags are read back out of `registrations.mismatch_flags`, because rows
  written before it existed are still there and still rendered.

- **A human clicks before anything reaches a parent after a decision.**
  Offer approval and outcome emails are buttons in Phase 2. The switches
  `offer_auto_approve` and `auto_send_outcomes` exist, default off, and are
  the school's to flip once it trusts the wording.
- **Snapshots, not references.** A sitting is a frozen form; an offer is the
  HTML and fees rendered at approval; a decision records its inputs. Editing
  a question, template or fee schedule never rewrites history.
- **Potch is South Africa: ZA / ZAR.** Currency hangs off the campus and is
  copied onto fee schedules and offers by trigger. POPIA applies alongside
  the Botswana DPA. The campus stays inactive until its grades are assigned.
- **Written language is marked by a person** against a rubric; the AI may
  suggest a band, stored as advice, never as marks.
- **Declined applicants receive the learning profile** (setting
  `profile_shared_on_decline`, default on).

### A family-scoped magic link (10 September 2026)

The rule was: a parent session is scoped to exactly one application. It still
is for the funnel. Alongside it there is now a second cookie scoped to a
**family**, because the CRM asks its questions of a family and not of an
application that closed years ago — finish the checklist, confirm your
details, is she coming back next term.

Agreed with the school on 10 September 2026, with the trade stated plainly:
one link now reaches every child in the family. Still no parent accounts —
passwords, resets and lockout are a new threat model and a real support burden
for parents on feature phones, and with no money in these pages they buy
little. Revisit if the CRM ever holds fee statements.

Two things hold the line where RLS cannot. The two cookies are signed under
different HMAC domains, so neither decoder can ever accept the other's value;
and every read under `app/(parent)/family` goes through `lib/family/scope.ts`,
with a test that fails the build if a family route queries a table itself.

**Open, and the owner's to answer:** separated parents, and a guardian not
entitled to the other child's medical data. `application_guardians` already
records who guards whom, so the eventual shape is a link scoped to the
children that contact guards. Shipped as "all children in the family", and
recorded here as a known limitation rather than an oversight.

### Plain English for parents (7 September 2026)

Everything written to a parent (letters, emails, WhatsApp, the assessment
report, the learning profile, the parent pages) is at CEFR B1 to B2: short
sentences of 10 to 20 words, one idea each, common words, active voice, no
idioms, international formats. The AI prompts carry the same rules
(`PLAIN_ENGLISH_RULES`). Migration `…180000_plain_english` republished the
offer letter and eleven emails to that standard; the rest already met it.

### WhatsApp through Twilio (10 September 2026)

- The school uses **Twilio**, so `lib/messaging` has a third adapter beside
  `dev` and `meta`. Meta was not removed: a row can carry both identifiers and
  the switch is `MESSAGING_PROVIDER`, so moving between them is configuration.
- Twilio does not send a template by name. It wraps the approved template in a
  **Content Template** with a SID (`HX…`) and takes the variables as one JSON
  object keyed `"1"`, `"2"`. There is no separate button component, so a
  message with a link carries its token as the variable after the body's — the
  template has to be authored that way, and the runbook says so.
- Twilio's webhook signature covers the **URL and every form field**, sorted by
  name and concatenated with no separator, under HMAC-SHA1. The adapter is
  handed the request URL for that reason, and `TWILIO_WEBHOOK_URL` overrides it
  where a proxy makes the app see a different address than Twilio called.
- Untested against Twilio itself until the account exists: the payload, the
  signature and the webhook parsing are unit tested against Twilio's documented
  shapes, but no real message has been sent.

### Deleting an applicant (9 September 2026)

- Three ways to end an application, and they are not interchangeable.
  **Withdraw** stops the pipeline and keeps the record, which is what staff
  want almost always. **`anonymise_application`** (the retention run) removes
  the person and keeps the status, dates, campus and grade, so the reports
  stay honest — this is the answer to a data-protection erasure request.
  **`delete_application`** removes everything, and exists for records that
  should never have existed: a form submitted twice, a training entry, a
  walk-in typed against the wrong family.
- The delete is gated three ways: `applications.delete`, held by the super
  administrator alone; the campus check every applicant action goes through;
  and the reference typed back by hand. Files leave storage before the rows
  go, because a storage failure has to be able to abort the whole thing and
  cannot do that from inside the database.
- Admission decisions are still append-only. The trigger now allows a delete
  when `app.deleting_application` is set — a transaction-local flag only
  `delete_application` sets, around its own statement — because the cascade
  needs it. An update is refused as it always was, and check 43 of the
  security suite proves both.
- One audit row survives, naming the reference, the child, the parent, the
  campus, the status and the reason. An audit trail that cannot say what was
  destroyed is not one.

### Phones, WhatsApp and bank details (7 September 2026)

- **Since 9 September a form asks for the country and the number separately**
  (`MobileInput`, rules in `lib/phone.ts`, the same check server-side through
  `mobileNumber`/`optionalMobileNumber`). The school messages on WhatsApp,
  which takes nothing but E.164, and a single field is guesswork the moment a
  third country appears. Twelve countries have a mobile rule; anything else is
  entered under "Somewhere else", where the shape is checked and the network
  is not. Staff can correct an older number from the applicant page.
- `normaliseMobile` in `lib/contacts.ts` stays for what arrives from outside a
  form — an import, a webhook matching an inbound WhatsApp number — where
  there is no country to ask for. It leans on the fact that a Botswana and a
  South African number never share a length (8 digits or 0 + 8 is Botswana;
  9 or 0 + 9 is South Africa). It is deliberately the lenient path; the forms
  are the strict one.
- WhatsApp updates are on by default at enquiry, beside a plain notice and
  a one-tap untick; STOP still opts out. The tick is still recorded as the
  parent's choice (`whatsapp_opt_in_source`), which is what Meta's opt-in
  rule asks for: a clear notice where the number is given.
- Bank details are per campus: `bank_instructions` may carry a row per
  campus, and the Fees page edits one per campus beside the currency
  default a campus without its own falls back to. The offer letter, the
  payment page and the payment emails all resolve through
  `loadBankInstructions`, campus first.
- The AI narrative may not use he, she, his or her: the data never says the
  child's gender. The validator refuses a guessed pronoun and the retry
  names it; the prose uses the first name or they (prompt version 4).

### Where an enquiry shows up, and "How did you hear about us?" (7 September 2026)

- The three doors on `/join` all create an application. A request for a
  call is `callback_requested` (counted under "New enquiries", with a
  `callback` task for staff); a visit is `visit_booked` (its own
  "Visits booked" row); an assessment is `assessment_booked`. The dashboard
  pipeline now also shows "Withdrawn". The applicants list groups all
  three doors under "Enquiries".
- `applications.source` is the door (website, staff, walk-in);
  `applications.heard_from` is the advertising answer, one key from
  `web/lib/heard-from.ts` (Google, social media, a friend, a current
  parent, an open day, radio or print, signage, other + a free line).
  Every interest form asks it; the analytics Breakdown has a "How they
  heard about us" dimension and the CSV export carries it.
- Where the child sits: the booking card on `/next/booked` and
  `/next/booking`, the booking confirmation, both reminders, the visit
  confirmation and the calendar file all print the campus's address and
  phone lines (`campuses.address`, exposed to templates as
  `campus_address`). The assessor's six-letter code exists only at launch
  on the check-in board; the attempt page can re-issue it while the sitting
  is still waiting (see the runbook).
- **Promotions** (`promotions`, `promotion_effects`, `application_promotions`,
  Settings → Promotions): a deal waives the application and/or admission
  fee, takes an amount or a percentage off the admission fee, and adds
  gifts, each with the wording the parent reads. A deal with a **code** is
  typed by the parent at enquiry (the field only appears while a coded deal
  is live; a wrong code is refused on the spot); a deal without one applies
  by its rules (campus, year, grade band, entry route, heard-from, dates,
  first N). The deal is applied **once, when the offer is drafted**
  (`resolvePromotion` → `applyPromotion` in `web/lib/promotions/`), pinned
  on the application and on `offers.promotion_id`, printed on the letter,
  the PDF, the parent's offer page and the results email. Staff can apply
  or remove a deal on the Offers page before approval (re-draft, audited,
  reason required). A fully waived offer records a `waived` payment of zero
  and goes straight to registration with the `fees_waived` email. Editing a
  deal later never changes a letter already drafted: the fee snapshot on the
  offer is what was agreed.

## 2. What is built

### Phase 1 (PR #1)

| Area | State |
|---|---|
| Schema, 9 migrations, full RLS, replayable from empty | Done — `supabase/tests/replay_local.sh` proves it |
| Workflow engine, job outbox with preconditions, drain via `after()` + cron | Done |
| Magic links, parent session cookie, rate limiting | Done, unit tested |
| Email: templates, renderer, dev outbox, Resend adapter, delivery webhooks | Done (Resend adapter unexercised against the live API — see §5) |
| Parent funnel: `/join`, three routes, grade recommendation, slot picker, `/next`, `/link` | Done |
| Staff: login, dashboard, pipeline, applicant profile + actions, check-in board, tasks | Done |
| Admin: sessions, templates (with preview), staff & roles, campuses, grades + matrix, intakes, settings, outbox, jobs | Done |
| Analytics v1: funnel, conversion, cycle times, parent-effort | Done |
| Security regression suite (14 attacks with controls) | Done, passes on local replay |

### Phase 2 (PR #2) — assessment, decision, learning profile, offer

The journey now runs from a checked-in booking to `offer_sent`. Phase 2 ends
there: electronic acceptance and payment are Phase 3, and the parent's
`/offer` page says so.

| Area | State |
|---|---|
| Five more migrations (14 total): competencies, question bank and answer keys, frozen forms and attempts, rulesets and append-only decisions, fee schedules, offer templates and offers | Done, replayed from empty |
| Authoring admin: banks, questions of seven types with per-type keys, passages, rubrics, templates with fixed or random sections, benchmarks, competencies | Done |
| Launch from the check-in board: template resolved by grade and campus, accommodation multiplier, single-use code and QR | Done |
| Kiosk (`/sit`): one question per screen, practice item, server-authoritative timer, autosave, resume on the same computer, auto-submit at time-out | Done |
| Automatic marking of six types; rubric marking of writing by an assessor with an AI-suggested band; scores by competency, subject and overall against benchmarks | Done |
| Rules engine: versioned rulesets, hard-fail and review rules, capacity → waitlist, no ruleset → a person; review queue; decisions append-only | Done |
| Learning profile: computed numbers, AI narrative (Anthropic) behind a validator, deterministic fallback; parent page and PDF | Done; AI adapter untested against the live API (§5) |
| Offers: fee schedules per campus/year/grade band, versioned offer template with preview, drafting on approval, blocked-on-fees state, human approval, parent page and PDF, reminders and expiry, withdraw and re-issue | Done |
| Console: applicant tabs (assessment, profile, decision, offer), Offers & outcomes queue, dashboard queues, analytics for decisions and offers | Done |
| Security regression suite extended to 22 attacks; dev seed with a labelled sample bank | Done |

### Phase 3 (PR #3) — acceptance, payment, registration, documents, enrolment

The journey now runs to `enrolled`. The parent accepts electronically, pays
online or by bank transfer, completes a six-step registration prefilled
from what they already told us, uploads documents and signs agreements by
typing their name; a person confirms enrolment and the welcome email goes.

| Area | State |
|---|---|
| Four more migrations (18 total): campus scoping fails closed; acceptances, payment requests, payments, bank instructions; registrations, contacts, document requirements, documents, agreements; student records; `dashboard_counts()` with the Phase 3 queues | Done, replayed from empty |
| Every school's team sees its own school: `roles.campus_scoped`, `can_access_campus()` fail-closed, `v_accessible_campuses` behind every filter, scoped `audit_log`, staff actions read through RLS before any write | Done; checks 4b, 23, 24, 26, 31 |
| Offer acceptance with an immutable record (snapshot hash, terms, ip/device, version); decline with reason | Done |
| Payments: DPO Pay v6 behind a provider seam, `dev` adapter that cannot say "paid", pull-based verification on return plus a cron sweep, amount and currency must match, bank transfers recorded by finance, refunds, receipts as PDF | Done; DPO untested against the sandbox (§5) |
| Registration: student, medical, family, emergency contacts, documents (private bucket, sniffed, capped), agreements; prefill and "still correct?"; review and submit; the completeness rule shared by parent, staff and engine | Done |
| Enrolment: refused until required documents are accepted; student record snapshot; student-system seam with a `none` implementation; welcome email; `auto_enrol` switch | Done |
| Console: Payments and Registrations queues, document review through one-minute signed URLs, Confirm enrolment, JSON download, Payment and Registration tabs, admin for bank details, agreements and document requirements | Done |
| Security regression suite: 31 attacks with controls | Done |

### Phase 4 (PR #4) — messaging, AI extraction and summaries, export, analytics, automation

The specification's Phase 4, built on the seams Phase 3 left. Every
automation and every AI feature is behind a setting that ships off.

| Area | State |
|---|---|
| Four more migrations (22 total): messaging, document readings and summaries, export and the facts view, automation | Done, replayed from empty |
| **WhatsApp** as a companion channel: explicit opt-in on the enquiry, the registration and the hub; a message is always a Meta-approved template mapped onto our variables; the email handler queues the companion after a send; replies become tasks, STOP opts out; Meta Cloud API adapter over `fetch`, `dev` adapter delivers nothing | Done; Meta untested against a real account (§5) |
| **AI document extraction**: birth certificates, reports and vaccination cards read through the AI seam with the file attached and a schema per kind; a reading is a proposal on the document row; a disagreement flags the parent's form and opens a task; **nothing writes the registration**; medical documents are never sent | Done; untested on real scans (§5) |
| **Applicant summaries**: facts and attention flags computed in code (always current), prose by the model only when switched on and only if the validator passes; the pipeline shows the flags | Done |
| **Student export** (the Ed-admin integration until its API is known): CSV/JSON batches with configurable columns, medical off by default, records remember their batch; `StudentManagementSystem` seam unchanged | Done |
| **Analytics**: `v_application_facts`, the Stage 27 funnel by campus, grade, period, lead source or assessment outcome, conversions, cycle times, Stage 28 parent-effort figures, a weekly trend, CSV export; **forecast** of expected enrolments against capacity with every rate and sample size shown | Done |
| **Automation**: waitlist promotion (task, or decision with the switch); data retention through one function with preview and holds; the morning digest per campus team; the rebooking gaps (cancellation email, one nudge that stops on rebooking, an online cutoff) | Done |
| Security regression suite: 41 attacks with controls | Done |

**The agreements are the school's four January 2026 documents, in their
own words, and the parent signs them.** The Parent Acknowledgement and
Agreement is what a parent signs; by signing it they acknowledge the
Learner Code of Conduct, the Parent Policy and the Fees Policy. All four
are required agreements, shown in that reading order with the full text of
each document as its body (so the hash on the acceptance is the hash of the
document), and each links to the PDF, which the application serves itself
from `web/public/policies/2026/` so the text and the file are always the
same edition. The parent signs once, in a box, with a finger or the mouse;
the server validates the strokes, refuses a tap, renders the SVG itself and
stores it on every acceptance beside the printed name. Staff see the
signature on the registration page. Retention deletes the acceptances, so
the signature goes with the rest of the person. The Phase 3 placeholders
and the earlier title-only acknowledgements are retired.

Not built: malware scanning (seam in `lib/documents/scanner.ts`), an HTTP
adapter for Ed-admin (the file export is the integration until the API is
known), staff editing of submitted registration data, AI email drafting.

### Story assessments (PR #48) — Reception to Stage 3

A read-aloud, adult-marked assessment in the style of Cambridge's early
years "Check Together": one story (Tumi's Journey), one chapter per stage,
scenes with drawn pictures, a talking character, and an adult beside the
child recording **Yes / Partly / Not yet**. Built inside the existing
engine: a story template is a template with `delivery = 'story'`, a scene
is a section, and every story field is snapshotted into `form_questions`
at launch. One new question type, `adult_marked`, whose key is the
expected answer in words and whose marks are full, half or none. The
kiosk player (`components/kiosk/story`) draws Tumi, the backdrops and every
prop in SVG and speaks through the browser's speech synthesis (softest
female English voice; a seam for recorded clips). Content lives in
`web/content/story/*.json` and is seeded idempotently by
`web/scripts/story-seed.mjs`. Nothing about marking, scoring, decisions or
the learning profile changed shape.

### Cambridge papers (PR #52) — entry to Stage 4 and above

The school's licensed Cambridge Primary Progression Tests 2025 (English,
Mathematics and Science for Stages 4, 5 and 6), digitised into the
existing on-screen paper runner. Content lives as JSON in
`web/content/papers` with the figures as PNGs beside it, and
`web/scripts/paper-seed.mjs` seeds banks, passages, questions, keys from
the mark schemes, two writing rubrics per stage and one template per
entry stage. A sitting is 40 minutes in three timed parts (English 15,
Mathematics 13, Science 12), each part a selection from its paper that
fits the time; the full papers stay in the bank for staff to draw on.
Stage 6 covers entry to both Stage 6 and Stage 7. Question pictures are
served by `/api/sit/media`, which answers only an open sitting or a
signed-in staff member, so the licensed material never sits on a public
address.

### The family CRM, stage A (PR #60) — a child after the funnel

The pipeline ends at `enrolled` and always will: `states.ts` lists no move
out of it, and `commit_transition()` is still the only writer of
`applications.status`. What changes is that enrolment now also produces
rows that outlive the application.

- **`families`** promotes `contacts.family_code` from an indexed, deliberately
  non-unique string to a row. The code itself is untouched and still
  immutable — it is what the school's other system bills — and
  `merge_family_code()` keeps its signature while now moving contacts and
  students onto the surviving family. The unique index is partial
  (`where merged_into_id is null`) so a merged family keeps the code it was
  exported under.
- **`students`** is the child, for as long as the school has them: the same
  fields `registrations` collects, but living rather than frozen, plus
  `origin_application_id` as provenance. Its read policy asks the student's
  own `current_campus_id` rather than reaching through an application,
  because a child outlives the one that admitted them; a trigger keeps that
  column in step with their newest live enrolment.
- **`enrolments`**, one per student per academic year, with the full status
  set listed now so a later stage adds code rather than a constraint.
- `onEnrolmentConfirmed` calls `promoteToStudent` before the transition, so a
  failure refuses the enrolment rather than half-enrolling a family, and the
  migration backfills every child already enrolled from their frozen
  snapshot.
- **Retention is guarded**: a trigger refuses to stamp `anonymised_at` on an
  application a student was enrolled from. An enrolled child is not an
  abandoned enquiry, and erasing their registration would gut the record the
  register now shows. Security checks 45 to 47 cover the campus scoping, the
  absent insert policy on `students`, and that guard.
- `/staff/students` and `/staff/students/[id]` are the register, read-only for
  now, behind the new `students.read` and `students.write`.

### The termly re-enrolment round (PR #63 onward)

The school's own answer to what the CRM is for: knowing, before a term
starts, which children it still has — and taking the chance, while the family
is answering anyway, to check what we hold is still true.

- `reenrolment_cycles` is one asking: a term, a scope of campuses, a window,
  and whether it also asks for a details refresh. `reenrolment_responses` is
  one child inside it, written by `open_reenrolment_cycle()` for every
  enrolled child in scope, so the board is a call list that only shrinks.
  Re-opening a round picks up newcomers and touches no answer already given.
- **The answer is three-valued.** "Not sure yet" in September is real
  information, and forcing a yes or a no turns it into silence — which reads
  the same as never having asked. `summarise()` counts only a yes toward
  places to plan for; an undecided or a silence is not a place, and counting
  it as one is how a term starts with classrooms that do not add up.
- A returning child's next class is **the next active grade by `sort_order`**,
  never `sort_order + 1`: the ladder has gaps and the Botswana ladders differ
  from the South African one. At the top of the school there is no answer —
  that is a conversation, not a placement.
- `reenrolment.write` is its own permission because opening a round reaches
  every family at a campus at once. Recording an answer given on the phone is
  ordinary register work and needs only `students.write`.
- Staff work it at `/staff/reenrolment`; families answer at
  `/family/returning`. Most first-round answers will arrive by telephone, so
  recording one by hand is a first-class action rather than an afterthought.

### Messages that are about a family (PR #63 onward)

Every message the product had ever sent was about an application. The
re-enrolment ask is not: it asks a family about children who enrolled years
ago, through applications that are terminal and may have been anonymised. So
both logs learned a second subject, exactly as `access_tokens` did, and
`sendFamilyEmail` sits beside `sendStaffEmail` on the same renderer.

The rule that a WhatsApp message is an approved template, to an opted-in
contact, as the companion of an email moment, is **unchanged** — only who the
moment is about is new. `sendFamilyMessage` is a second sender rather than a
mode of the first, because the first begins by loading an application graph.

The ask and its reminders are `reenrolment_asks_enabled`, off by default:
the school should watch one round work by hand before the product writes to
every family at a campus at once. The two WhatsApp companions ship inactive
and need a provider template id pasted in before they can send, like every
other message template.

### The onboarding checklist (PR #63 onward)

What a newly enrolled family still owes the school, and what the school still
owes them, as a list per child.

It is **not a second state machine.** These are parallel errands — confirm the
details, update the medical form, choose a uniform size, say yes or no to
transport, join the class group, read the first-day note — and a family does
them in whatever order they get to them. A linear flow would strand the parent
who did the fourth thing on Tuesday and the second thing on Saturday. So each
item stands alone with its own status, and the only coarse lifecycle is
`students.status`.

The list itself is data. `onboarding_steps` is edited at
`/staff/admin/onboarding-steps`, which is where the wording a parent reads
lives, for the same reason every email does. Three fields are deliberately not
editable there: the **code**, because changing it would orphan every checklist
already carrying it; the **kind**, because an answer of one shape would be left
sitting in a step that now asks another; and the **owner**, because moving a
step between the family and the school changes who is chased for it. All three
are migrations, not settings. Turning a step off stops it being asked for and
leaves finished ones alone — what a family was asked, and what they said, is a
record.

Steps are opened by `open_student_onboarding(student_id)` at the moment an
enrolment is confirmed, filtered to the campus and grade band, with `due_on`
computed from the first day (`due_offset_days` is negative for the things
wanted beforehand). The RPC is idempotent, so confirming twice is safe, and
there is no insert policy on `student_onboarding_items` at all: a checklist is
opened by the school's own function or not at all.

Parents see one list per child at `/family/checklist`, with the school's own
steps left off it — "allocate the class" is a promise, not a chore to hand a
parent who cannot do it. Finished items stay on the list rather than
disappearing; a list that shortens as you work it hides what you have achieved,
and a parent who wants to change an answer has to be able to find it. Staff get
`/staff/onboarding`, one row per child, overdue first, because the question on a
Monday morning is which families to ring today.

Progress is counted over **required** steps only, so an optional aftercare
choice can never keep a family at 90 per cent forever.

### The onboarding journey (PR #77)

Four messages around a child's first day, anchored on `enrolments.starts_on`:
a welcome three weeks before, a reminder of what is outstanding about ten days
before (skipped entirely when nothing is), the first-day details three days
before, and a check-in five days after. A family who does everything promptly
gets **three**. The schedule is pure and tested in `lib/onboarding/schedule.ts`;
`nextStep` returns **one** step or none, so a family who enrols late gets them
on successive days rather than three at once.

No teacher and no class name anywhere. The school asked for warm, not personal,
and naming a teacher would have made the whole journey wait on class
allocation.

Two things were missing before this and are worth knowing:

- **Nothing was ever assigned.** Almost every task in the system is created
  unassigned, so the surfaces that would carry a personal reminder — the topbar
  badge, the dashboard's "my tasks", `/staff/tasks?filter=mine` — were empty by
  construction. `lib/onboarding/owner.ts` resolves the person who owned the
  application, skipping anyone who has left, and every task the journey creates
  goes to them.
- **A task could only be about an application.** `commit_transition` requires
  one, and by the time a child is onboarding theirs is terminal. `tasks.student_id`
  gives post-enrolment work a subject; `tasks_select` already scoped on
  `tasks.campus_id` directly, so no new policy was needed. The same column is
  what lets a parent's WhatsApp reply open a task against the **child** rather
  than a record that closed months ago (`lib/messaging/inbound.ts`).

Ships behind `onboarding_journey_enabled`, off, like the re-enrolment asks did.

### The first morning (PR #79)

Two internal things, neither of which sends a family anything — which is why
they are **not** under `onboarding_journey_enabled`. A school still deciding
whether to automate its messages still wants the list on the morning.

- **One task per campus**, due at that campus's `first_day_arrival_time` (or
  seven), listing everyone starting there today with their grade. Left
  **unassigned** on purpose: every other journey task goes to the person who
  owned the application because it is about one child, but this one is about a
  campus and belongs on the shared list, where whoever opens the gate picks it
  up. A morning job addressed to someone on leave is worse than one addressed to
  nobody.
- **`welcomed_on_first_day`**, a staff-owned checklist step due on the day, so
  `/staff/onboarding` records per child that somebody actually greeted them.

`tasks_has_a_subject` was relaxed to admit a campus as a third kind of subject.
It is not a loosening in practice — `tasks_select` already scopes on
`campus_id`, so a campus-only task is scoped by the policy that is already
there, and a task with no subject at all is still refused. Security case 55
checks both halves.

The morning list is made idempotent by a partial unique index on
`(campus_id, due_at)` rather than a read-then-write, because two drains can
overlap: `due_at` is derived from the start date and the arrival time, so it is
the same constant on every sweep of that day.

**The medical line is deliberately a pointer, not a copy.** The task names
*who* has something on their medical record and sends the reader to the child's
own record. It is campus-wide, readable by everyone with `applications.read`
there, and it outlives being ticked — copying allergies and medication into it
would put a child's medical facts in a second place with a second lifetime, to
save one click. Nobody is missed; nothing is duplicated.

The sweep also calls `open_student_onboarding` for each child starting today.
That RPC is idempotent and inserts only what is missing, which is how a step
added after a child enrolled reaches them at all — otherwise
`welcomed_on_first_day` would exist for children who enrol from now on and for
nobody already on their way in.

**No morning-of message.** The school chose three messages before and one
after, and the first-day details go three days ahead so a family can act on
them. A fifth would be the over-messaging they asked to avoid.

### Optional extras, and paying for them (PR #77, PR #78)

Stationery, transport, lunch, aftercare — priced per campus, because the
currency is the campus's and one `amount_minor` cannot be both pula and rand.
`optional_items` carries the catalogue (edited at
`/staff/admin/optional-items`) and `student_optional_selections` what a family
chose, with `unit_amount_minor` **snapshotted at selection time**: the
catalogue will change between a family ordering in November and the office
reconciling in January, and a family pays what they were shown.

This deliberately did **not** reuse the existing `choice` onboarding steps.
`uniform`, `book_pack` and `transport` are already `kind = 'choice'` with an
`options` array, and putting a price in there would have meant money in a jsonb
list of strings with no currency, no quantity, no order-by date and nothing to
hang a payment off. The checklist keeps asking what size; the catalogue owns
what is bought.

**Paying for it relaxed the payment records rather than adding a second set.**
`payment_requests` required an application, an offer *and* an acceptance, and
`payments` required an application; both read policies reached campus by
joining `applications`. Now each names exactly one subject — the admissions
triple, or a child — enforced by `payment_requests_has_one_subject`, the same
shape `access_tokens` uses. `kind` and `campus_id` are **derived by trigger**
from whichever subject is named, never accepted from a caller, and a payment's
whole subject is copied from its request the same way; that is what lets the
rewritten policies test `can_access_campus(campus_id)` directly and still not
be talked around by a forged column. Security case 54 proves each of those,
each confirmed to fail against a deliberately weakened migration first.

A second set of money tables would have meant a second reconciler, a second
receipt, a second finance queue, and two places to look when a parent says they
paid. Instead `startCheckout` stopped taking an `ApplicationGraph` — it only
ever wanted a reference, a description and a customer — and the gateway layer
(`lib/payments/provider.ts` and all three adapters) needed no change at all.

**One payment per child.** Siblings at campuses in different countries are
priced in different currencies, so one family basket could not always add up.

What an extras payment does *not* do is go through the workflow engine. There
is no application status to move and no student timeline to write to —
`funnel_events` and `application_events` are both application-scoped — so
`lib/extras/settle.ts` settles the request, flips the covered lines to `paid`,
and escalates anything a person should see (a part payment, an amount
mismatch) as a **student-scoped task** on the owner's badge. The money trail is
the `payments` rows, which carry the provider's answer, the amount, the
approval code and every verify attempt.

**Paying through PayGate from the family pages (22 October 2026).** PayGate
needs a page of ours between the checkout and its own (the bridge that
posts the request id and checksum), and so does the dev gateway. Both lived
under `/pay` and recognised only an applicant's session, but the family
cookie is scoped to `/family` and never reaches `/pay`: a family paying for
extras through PayGate was told their link had expired, and the dev gateway
did the same on a laptop. The caller now says where its payer is recognised
(`bridgeBase`, `lib/payments/bridge.ts`); the extras checkout names the
child's own pay page, and `/family/extras/pay/<child>/gateway` and `/dev`
find the attempt through the family loaders and draw the same page as the
applicant's (`lib/payments/paygate-bridge.ts`). DPO sends the payer straight
to its own site and was never affected.

Two honest limits: extras rows are **read-only in the finance console** (every
write on that panel moves an application, and an extras order has none, so
recording a transfer against one is a later change), and an order is **never
chased** — no reminder, no dunning, and it never makes a family look behind on
the checklist.

### The CRM (19 September 2026) — a second product on the same rows

`/staff/crm` is the CRM the school asked for, built as a section of this
application rather than a system beside it. The sidebar's "Switch to
HIBISCUS CRM" link is the whole hand-over: the same staff session, the same
`permissions` table (seven new `crm.*` codes, three new roles: marketing,
reception, teacher), the same `families`, `contacts`, `students`, `tasks`,
`messages`, `email_messages` and `audit_log` rows. Nothing is copied.

- **Family-centric.** `families` gains a campus, a computed lifecycle stage
  (`crm_sync_family()`, ten stages from new enquiry to alumni and inactive,
  driven by triggers on applications, students and re-enrolment), lead
  source, tags, an assignee, a follow-up date and "last contact" stamped by
  every message either way. A family typed in at the desk goes through
  `crm_create_family()`; the duplicate check (`crm_find_duplicates()`) runs
  before it and offers use-existing, merge or create-anyway.
  `crm_merge_families()` moves everything onto the survivor and keeps its
  code. `can_access_family()` is how every CRM table scopes to a campus.
- **Family 360.** One page: contacts with consent per channel, children from
  the register, applications, opportunities, tasks, events, notes (private
  or shared) and a merged timeline from every log (`lib/crm/timeline.ts`).
- **Communications.** The WhatsApp inbox is `messages` read by family, with
  replies as approved templates through the same `sendFamilyMessage`; email
  history is `email_messages`. Every send is stored with channel, sender,
  recipient, family and status, and the delivery trail is what the provider
  reported, nothing more.
- **Campaigns.** A seven-step builder over a dynamic segment
  (`lib/crm/segments.ts`: rules applied as PostgREST filters, one shape
  post-filtered), a recipient plan with every exclusion counted by reason
  (`lib/crm/recipients.ts`), and the state machine in
  `campaigns_guard_transition`: draft → pending approval → approved →
  scheduled → sending → sent, with pause and cancel. The author cannot
  approve their own; fee, policy and group-wide notices need
  `crm.campaigns.approve_sensitive`; the wording is locked once approved;
  only the drain says "sending". Marketing email carries an unsubscribe link
  whatever the author wrote (`/unsubscribe/[token]`); STOP on WhatsApp
  withdraws marketing consent as well as updates.
- **Opportunities.** Types (robotics, swimming, aftercare, transport, an
  additional enrolment…) with a value and a catalogue code; rules in JSON
  evaluated by `lib/crm/opportunities/rules.ts` and swept daily by the drain
  when `crm_opportunity_engine_enabled` is on; a pipeline board and a
  summary that never adds pula to rand.
- **Events** with registration tracking, invitations from a segment, and a
  parent-facing `/family/dates` page where a family registers itself.
- **Automations**: trigger → conditions → actions, from the
  `crm_trigger_events` outbox, each run logged in `automation_runs`. Six
  are seeded and every one ships off, as does the engine setting.
- **Analytics, reports and export** (CSV of families, contacts,
  opportunities, campaigns, events, lead sources), **global search**
  (`crm_search()` under the caller's rights), **notifications** (own rows
  only), and **import** with preview, validation, in-file and on-file
  duplicate detection and a confirmation step. Two shapes are read: the
  school's other system's own exports (`lib/crm/ed-admin-import.ts`: the
  Parents workbook, one family per family code with its guardians as
  contacts, the family keeping Ed-admin's code as its own; then the
  Students sheet, one child per row at the campus and stage its Ed-admin
  grade name maps to, enrolled in the current year, an existing child
  offered as an update), and a plain CSV in our own columns. The Ed-admin
  students file is the only way a child enters the register other than
  enrolment, because it is the register the school already keeps.
- Security suite cases 69 to 76 attack the campus scoping of families,
  notes, opportunities, campaigns, events, imports, the sealed outbox, the
  own-only notifications, self-approval, the sensitive approval, the
  engine-only statuses and the merge. Unit tests pin the lifecycle rule,
  segment rules, recipient consent, the opportunity and automation rules,
  the CSV reader and the campaign renderer.

What it deliberately does not do: capture email replies (the provider seam
has no inbound email), send free-text WhatsApp, or let a person set a
lifecycle stage without marking it manual.

### Move to stage, and three smaller asks (14 October 2026)

**Moving back** was added the same day: from Offer, Payment or Registration
to Decision or to a fresh Offer draft (`moveDirection`, `backPosition`,
`moveBack`; needs `offers.approve`). Every letter in play or accepted is
withdrawn with an `offer.withdrawn` line, unpaid requests are cancelled so the
one-open-request index does not refuse the next acceptance, and the move is
refused while any payment holds money (`assertNoMoneyHeld`), because that
money belongs to the withdrawn letter's request.

**Move to stage.** An admissions officer (`applications.move_stage`, held by
the admissions manager; Offer also needs `decisions.override` and Payment
`offers.approve` as well, because the move records an approval and approves
the letter on the way — `mayMoveTo`) moves a child forward along the journey
bar by hand —
to Decision, Offer, Payment or Registration — with a reason. Asked for so a
family at the desk who has paid already, or a child the school has decided
need not sit, is not held at a step that does not apply to them. Forward
only: going back past a decision, an acceptance or a payment undoes records
other people rely on, and those have their own tools.

- **The graph stays the authority.** Two moves are edges of their own in
  `OVERRIDE_TRANSITIONS` (`states.ts`): into a decision from a booked or
  missed sitting, and into `registration_incomplete` from any status before
  it except `assessment_in_progress` and `payment_processing`. They are kept
  out of `TRANSITIONS`, because every screen asks `canTransition` what to
  offer — an override edge there would grow an Approve button on every
  enquiry. `commit` accepts them only with `override: true`, which only
  `lib/workflow/stage-move-actions.ts` sets. A test asserts they never leak.
- **Offer and Payment press the existing buttons in order** — the staff
  decision, `onOfferDrafted`, `onOfferApproved` with `notify: false`,
  `onOfferAccepted` on the family's behalf — so the decision row, the offer,
  the acceptance and the payment request exist exactly as if each had been
  pressed. Each is its own commit; a refusal part way leaves the child at the
  last legal status, with every step on the timeline. Payment is refused up
  front when no fee schedule could price the letter.
- **The parent hears only what is due.** Skipped steps send nothing. Payment
  sends the payment request; Registration sends `registration_open` (new,
  says nothing about money; WhatsApp companion seeded inactive until Zavu
  approves it). From **Add applicant**, the enquiry acknowledgement is held two
  minutes behind a status precondition, so a family moved on never gets "book
  an assessment" and one whose move was refused still gets it.
- **Paid still means verified.** Registration never marks anything paid. When
  the family says they have paid, their payment request stays open and a
  `confirm_reported_payment` task goes to finance; `onPaymentVerified` files a
  later settlement as the confirmation (the `payment.confirmed` milestone, no
  move, no email) only when the timeline shows the child was moved to
  registration by hand — a second payment for a child who paid normally is
  still a double charge for refund review. Otherwise the request is closed.
  Their reminders use `registration_open`, not `registration_reminder`, whose
  "place is secured" the terms tie to paying (`registrationReminderKey`).
- **A child moved past the assessment has no results.** The offer email and
  the profile wait now ask whether a fully marked sitting exists
  (`hasResults`), not `requires_assessment`, so the no-results letter
  (`preschool_offer`, "Offer of a place (no assessment)") goes and approval
  does not wait for a profile that will never come. Marking that finishes
  after the child was moved on still queues the profile.
- The journey bar leaves the skipped stages unticked (`stagesSkippedByMove`),
  and the registration headline no longer says "Payment received" unless it
  was.

**Confirm registration.** The status moves on the parent's Submit alone, so a
registration finished *after* a first Submit — a late section, or the last
document uploaded by the office — sat under "Still registering" with every
line ticked. Staff can now confirm it (`onRegistrationConfirmedByStaff`),
only when `registrationCompleteness` agrees; it shares the completion with
Submit (`completeRegistration`). The queue lists these first.

**The scholarship on the offer.** Saving a scholarship band re-drafts the
offer: a draft or pending letter is re-drafted, a letter with the family is
withdrawn and re-drafted for approval, an accepted one keeps its fees. The
bands are chosen with their own picker on the Offer board and in Edit offer,
and are no longer in the general promotion list.

**The Ed-admin export is the CFO's.** It has its own permission,
`enrolment.export`, carried by a new **Chief financial officer** role
(`chief_financial_officer`: finance's permissions plus the export), and is a
menu item again for whoever holds it; the admissions manager's `data.export`
now covers the analytics download and the per-child JSON only. The
`student_exports` read policy follows. Giving the role to a person is the
super administrator's, because it carries finance permissions an admissions
manager does not hold (`can_grant_role`).

### Download any page as a PDF (14 October 2026)

Asked for after the list downloads: "a pdf export on the pages, and have it
as a permission". One button for every staff page rather than a document per
page: `PagePdfButton` in the shared top strip (`StaffTopbar`, both shells),
shown for `pages.export_pdf` (migration `20261014135402_page_pdf_export.sql`,
granted to Management and the admissions manager). It records the press
first (`recordPagePdf` in `app/staff/page-pdf-actions.ts`: `audit_log`
`page.pdf_downloaded` with the path and query string; filed on the applicant
or family the path names (`pdfSubjectOf`) only after reading that record
under the caller's own client; a repeat within ten minutes is one row) and
opens the browser's print-to-PDF only once that row is written, the same
refuse-rather-than-unrecorded rule as the list downloads. The shell hides
its menus, the strip's greeting and buttons and the applicant page's sticky
bar with `print:` classes (the dashboard keeps its title and date);
`globals.css`, scoped to `.staff-shell` so parent pages print as before,
keeps colours, prints scroll boxes at full length and keeps a table row on
one page. Nothing is rendered on
the server, so nothing new can leak: the PDF is what the person already
sees. The browser's own Print is not, and cannot be, gated.

### The families behind a figure, and downloading the list (14 October 2026)

Asked for by the school's management: click a number on Insights and see
which families it is, then take that list into a report.

- **Every count opens its families.** The headline figures, each funnel
  stage, the deferred note, the three breakdown lists and every cell of the
  breakdown table link to the applicant list with `reached` (a funnel
  figure), optionally `by`/`value` (one breakdown group), and the period and
  campus (`drillHref`, `drillFrom` in `lib/analytics/drill-down.ts`). The
  conversion steps' `step` links work as before and compose with a group.
- **One rule per figure.** `FUNNEL_RULES` in `breakdown.ts` is what
  `funnelCounts` counts and what the list filters, so "Approved 20" cannot
  open 19. A test asserts the list's length equals the count for every
  figure, for the deferred note, and for a breakdown group.
- **The list and its downloads are one reading** (`lib/applicant-list.ts`):
  the filters a query string names, the query, and each applicant as the
  line both draw. `/staff/applications/export?format=xlsx|pdf` takes the
  page's own query string, reads the whole list under the caller's RLS and
  audits `applications.exported`, refusing the file if the audit row cannot
  be written. A drill's ids are read in slices of 100, four at a time; any
  other list a page of 1,000 at a time by cursor on (created_at, id), not by
  offset, so an enquiry arriving mid-download cannot duplicate or skip a row.
  Excel stops at 5,000 and the PDF at 1,000, each saying how many it left
  out. A drill whose facts read was cut short (the 5,000 cap or PostgREST's
  row limit, found from the read's count) says so on the list and in the
  file. Excel is the hand-rolled writer in `lib/enrolment/xlsx.ts` with a
  `report` layout: title and notes, a band of column groups, a frozen
  header, filters, banded rows, print set-up, and dates written as real
  dates from the school-day `YYYY-MM-DD` the line gives, so no clock moves
  them. The parent's mobile is on every line; the second parent is read
  from `registration_contacts` for the spreadsheet only (`loadSecondParents`).
  An import file (Ed-admin) passes no `report` and is written exactly as
  before: no styles part, headers on the first row.
- **The PDF is laid out a page at a time.** react-pdf's time to break one
  long page grows with the square of its rows (1,200 rows took 112s), so
  `lib/documents/applicant-list-pdf.tsx` slices the rows into pages itself,
  filled by an estimate of each row's height (`rowHeight`, `pageSlices`),
  and each page carries the letterhead and column heads. 1,000 rows render
  in about nine seconds.
- **Its own permission**, `applications.export`, granted to Management and
  the admissions manager and ticked for any other role under Settings →
  Staff and roles. The route also requires `applications.read`: ticked on a
  role that cannot see applicants, it would hand over an empty file that
  looks finished.
  Not `data.export`: that one carries the analytics CSV and per-child JSON,
  and the school wants who may take a list of families decided on its own.
- **Last contacted** on the list and in both files is `families.last_contact_at`,
  the CRM's Last contact, read through the contact (hinted
  `families!contacts_family_id_fkey`: contacts and families are joined three
  ways). It counts every message either way, automatic ones included, and
  Log contact; there is no separate record of a phone call nobody logged.
  Its age is counted in the school's calendar days (`schoolDaysBetween`),
  which the CRM's `Ago` now uses too.
- **Page numbers.** `LetterFoot`'s page number had never printed on any PDF:
  react-pdf 4.9 lays out `render` text that has a line height (every page
  here sets one) with no room. It now sets `lineHeight: 0`.

### Event tickets and stalls (22 October 2026)

Asked for by the owner for the **Hibiscus Christmas Show** at Block 7,
Gaborone, on Friday 4 December 2026, open to families and to the public:
a page to buy tickets and pay through the school's gateway, a ticket per
person with its own number and the person's name, sent by email, and stalls
booked and paid on the same site. Prices given: P150 a ticket until a week
before (to the end of Friday 27 November), P200 after that online and at
the gate; a stall P750 including two tickets, the stallholder and one member
of their staff. Each parent brings a copy of each ticket to the gate.

- **An event is still a `crm_events` row.** Selling tickets adds
  `event_sales` beside it (prices, the early-bird moment, open switches, the
  ticket counter), edited at `/staff/crm/events/<id>/tickets`. Name, date,
  time, place and capacity stay on the event. A ticketed event must have a
  campus: it decides the currency and who on the staff sees the money.
- **A buyer is the public.** No family, no session, no account. The pages
  live in `app/(public)/events` and read through `lib/events/orders.ts` with
  the service role, scoped by an event that is on sale or by a link to one
  order. A link is 32 random bytes whose SHA-256 is all that is kept
  (`event_order_links`): one is made at checkout and kept in the buyer's
  browser (`hbs_event_order`, so the gateway's return finds the order
  without the link passing through the gateway), and a new one is minted
  each time the tickets are emailed. The tickets page is a bearer link to
  one order, like the email; it shows names and numbers, no address or
  phone.
- **The price is the database's.** `create_event_order()` decides the price
  (early or standard, on the database's clock), checks sales are open and
  there is room (capacity counts every ticket, stall tickets included; a
  pending order holds its places for a day), and writes the order, under
  the sales row's lock. The forms carry names and a count, never a figure.
  `lib/events/pricing.ts` is the same rule for the page's price and
  countdown.
- **Paying is the third payment subject.** `payment_requests` and
  `payments` gain `event_order_id`, `kind` gains `event`, and the triggers
  derive kind and campus from the order, as for the other two. Checkout is
  `startCheckout`, unchanged; `reconcilePayment` is still the only way to
  paid, and its event branch (`lib/events/settle.ts`) marks the order paid,
  calls `issue_event_tickets()` and queues the `event_tickets` email. A
  failed or expired attempt cancels the order and frees its places. A
  payment that lands after we gave up still issues the tickets and opens a
  campus task, as do a part payment and an amount that does not match.
- **The PayGate bridge and the dev gateway** used to require a parent
  session. They now also accept the browser's event order, so a buyer with
  no application reaches the gateway; a parent holding both is matched by
  the gateway's reference.
- **Ticket numbers** are `<prefix>-<sequence>-<three letters>`, HCS-0042-K7Q:
  the sequence is what the gate reads out, the letters make an unsold number
  hard to guess. The QR code on each ticket is its number.
- **The gate** is the same page: type or paste a number, Check in. A number
  lets one person in once; a second scan says when it was used. Staff hold
  an update grant on `event_tickets.checked_in_at` and nothing else, and a
  trigger stamps who.
- **Email only, audience `event`.** A buyer gave no WhatsApp consent and is
  nobody's contact, so the template has no companion and the coverage check
  (parent and family audiences) does not apply. `email_messages` gains
  `event_order_id`, and its policy no longer lets a message with no
  application and no family (the digest's hole) be one about an event order.
- **The Google Sheet** the owner mentioned is the download on the tickets
  page: one row per ticket with its order, opened as it is by Google Sheets
  or Excel, audited as `crm.export`. Cells a stranger typed are written so
  they cannot run as formulas.
- **Retention.** `anonymise_event_orders()` removes buyers' and holders'
  names, addresses and numbers, the order's links and its emails' bodies,
  and keeps the counts and amounts. The retention run calls it for events
  `event_retention_days` (90) behind us, under the same switch.
- **The Christmas Show is seeded with its sales closed.** Its start time was
  not given, so the event starts at midnight and `show_time` is off.
  Somebody at the school sets the time on the event, ticks "Show the start
  time", and opens sales. It was seeded as "Hibiscus Christmas Show 2027";
  the owner corrected it the same day, and
  `20261022130121_christmas_show_2026_name.sql` renames it to 2026.
- **Applying it to production.** The Supabase connector asks the user to
  approve any SQL with a `DROP` in it, and a cloud session cannot show that
  prompt, so the call times out after 60 seconds and nothing runs. The
  owner ran the migration in the SQL editor on 22 October 2026, with sales
  opened in the same script, and the version was recorded by hand. Plain
  inserts and updates through the connector are not affected.

Limits, honestly: gate sales at P200 are not recorded in the system (cash
at the gate is the school's own process); a refund is finance's, at the
gateway, and the order stays paid on the page; a buyer cannot change names
after paying (staff can see them and can re-send, not edit).

### A dated offer on event tickets: Black Friday (20 November 2026)

The owner sent the school's Black Friday poster for the Christmas Show and
asked for the deal to be loaded: **P150 a ticket instead of P180, from 23
November to 1 December 2026**. The code on the poster opens
`/events/christmas-show`, so the deal belongs on the page already selling.
By then the school had changed the prices on the form to P180 early (to the
end of 27 November) and P220 after, and the ticket is called "Adult ticket".

- **A third kind of price.** `event_sales` knew an early price until a
  moment and a standard one after. An offer starts on one day and stops on
  another in the middle of those, so it is four columns of its own:
  `offer_name`, `offer_price_minor`, `offer_from`, `offer_until`, all set or
  all empty.
- **The rule, in two places as before.** `create_event_order()` works out
  the early or standard price, then, while the offer runs, charges the
  offer's price if it is lower, and stores the offer's name as the order's
  `price_name` ("2 × Adult ticket (Black Friday)"). `ticketPriceAt` in
  `lib/events/pricing.ts` is the same rule for the page. **An offer never
  makes a ticket dearer**: one typed above the early price does nothing
  until the early price ends.
- **The page.** While the offer runs the price ticket is headed with the
  offer's name, the usual price is crossed out above the price, and the
  countdown runs to the offer's end. The "usual price" is whatever a ticket
  would cost at that moment without the offer, so for the Christmas Show it
  is P180 to 27 November and P220 from 28 November, where the poster says
  P180 throughout. Before the offer starts the page says so in words and
  counts down to nothing: nobody needs hurrying towards a lower price. The
  Prices list names the offer with its dates until it is over.
- **`ticketPriceAt` returns a timeline, not "early or not".** The current
  price, when it ends, and the price after. It ends at the first moment the
  price really changes, so an early price that stops in the middle of an
  offer is passed over.
- **Staff set it on the tickets page**: a name, a price, a first day and a
  last day, read as whole school days. The price must be below the ticket
  price. `parseSalesForm` writes the offer only when the form carried its
  boxes, so a tickets page left open across the deploy cannot wipe a running
  offer by being saved.
- **Applied to production on 20 November 2026** through the connector
  (`20261120082243`), before the page was deployed. That order is the safe
  one: the old page ignores the new columns, while the new staff form would
  fail to save without them.

Limits, honestly: the poster says "limited presold tickets" and gives no
number, so nothing limits how many are sold at the offer price; the event's
capacity is still the only cap.

### Black Friday stalls (26 November 2026)

The owner asked for the stall price to be **P500 as a Black Friday special**,
instead of P750. The Black Friday offer was already running on the tickets,
so the stall price joined it rather than becoming a second offer: the same
name and the same days (23 November to the end of 1 December 2026), with a
price of its own for a stall. On 2 December a stall is P750 again without
anybody changing it back.

- **One more column, `offer_stall_price_minor`.** Optional, and set only
  beside an offer (`event_sales_offer_stall_check`), because an offer is
  ended by emptying its boxes and a stall price with no days would mean
  nothing. An offer on tickets only leaves it empty.
- **The same rule as the tickets.** The stall branch of
  `create_event_order()` charges the offer's stall price while the offer
  runs, under the offer's name, and only if it is lower than the stall
  price. `stallPriceAt` in `lib/events/pricing.ts` is the same rule for the
  stall page, which crosses out P750 beside P500 and says until when.
- **Staff set it on the tickets page**, as "Offer price for a stall", next to
  the ticket's offer price. It must be below the stall price. Like the
  offer, it is written only when the form carried its box, and ending the
  offer always empties it.
- **Applied to production on 26 November 2026** through the connector
  (`20261126084725`), before the page was deployed: the old staff form
  ignores the new column, while the new one cannot save without it.
  Production's `create_event_order()` was the 20 November function byte for
  byte before, and is the function the local replay tested after. Until the
  page is deployed, the old stall page still says P750 while the database
  charges P500.

### Hibiscus Stores (20 November 2026) — the storeroom register

Asked for by the owner: one Purchasing Officer / Storekeeper records every
movement of the school's stock (reusable equipment, consumables and assets
placed with a department for good), and employees sign on the storekeeper's
phone when equipment goes out and when it comes back. It is a third product
on the same staff sign-in, at `/staff/stores`, beside Admissions and the CRM,
with the console's own shell, colours, cards and badges. On a phone it adds a
bottom bar (Home, Check out, Check in, Issue, Inventory) and installs to the
home screen from its manifest (`public/stores/`).

- **Permissions and roles.** `stores.read`, `stores.write`, `stores.admin`,
  and two roles: `storekeeper` (read and write) and `stores_admin` (all
  three). Neither is campus-scoped: there is one central storeroom serving
  every campus. A Stores administrator hands out those two roles, and only
  those, through `stores_set_role()` (never on their own account, never
  above their own permissions) or invites somebody new with one of them.
  Switching a sign-in off and every other role stay with Staff and roles.
- **Employees are not accounts.** `stores_employees` is a directory: a name,
  a department, optionally a campus, a number and contact details for the
  school's records. Nothing in Stores signs them in or sends them anything;
  there is no email, WhatsApp, SMS or request flow anywhere in it. The
  storekeeper adds a person from the checkout screen without leaving it.
- **Balances are four buckets the functions alone write.** `stores_items`
  holds `qty_available`, `qty_checked_out`, `qty_assigned`,
  `qty_unavailable` and a generated `qty_total`. Staff have no grant on any
  of them. The `stores_*` functions in `…stores_ledger.sql` are `security
  definer`, check `stores.write` or `stores.admin` first, lock the items in
  id order, refuse anything that would go negative, and write one line per
  item to `stores_movements` in the same transaction, with the signed change
  to each bucket. `stores_reconciliation()` checks that every balance equals
  the sum of its history, that "on loan" equals what open checkouts say is
  outstanding, and that "assigned" equals what active assignments hold. The
  dashboard shows its verdict and security suite case 85 runs it.
- **Every write is idempotent.** The browser mints a request id per review
  (Check Out, Check In) or per form, every transaction table has it as a
  unique key, and a second tap or a retried request returns the first
  result and moves nothing.
- **Three item types.** Reusable equipment is checked out and in; a
  consumable is issued and deducted; an asset (or reusable equipment) can be
  assigned to a department for good, stays on the register as assigned, and
  comes back with "Return to storeroom". Returned in good condition, stock
  goes back on the shelf; damaged, missing parts or needing maintenance, it
  is held back until "Repaired" or "Written off".
- **The signature is the strokes, not a picture.** The pad records `{w, h,
  strokes}` in its own box (tall on a phone), the server and the database
  (`stores_signature_ok`) both validate it, and the page draws the SVG from
  the numbers as a data-URL image. It is stored with the acknowledgement as
  shown, a summary of what was on screen and that summary's SHA-256, read
  only under row-level security, and is append-only for every role.
- **The acknowledgements are settings,** not code: Workflow settings →
  Stores. The function refuses a signature over any other words, so what
  is stored is what was shown.
- **Nothing is edited after the fact.** Movements and signatures refuse
  update and delete for every role (the one exception is a deleted staff
  account's id becoming null; every row keeps the recorder's name). A wrong
  receipt, checkout, return, issue or assignment is reversed by a Stores
  administrator with a reason (`stores_reverse`): the reversal is its own
  reference and lines, and the original is marked. A count that is wrong is
  a documented adjustment. Items, employees, departments, categories and
  locations are switched off, never deleted.
- **Item photos** are taken with the phone's camera on the item form,
  redrawn on the phone at most 1,024 px as JPEG (which drops the location a
  phone writes into a photo), stripped of EXIF/IPTC segments again on the
  server, and held in `stores_item_photos` under row-level security. They
  are served only by `/staff/stores/inventory/<id>/photo` with the person's
  session, never by a public URL.
- **Reports** (eight) are built by `lib/stores/reports.ts` for the page and
  the CSV/Excel download alike; text cells that could run as a formula are
  defused.
- **Sample data** for a development database is `supabase/seed/dev_stores.sql`.
  It goes through the same functions and is never to be run on production.

Limits, honestly: one storeroom is in use; storage locations exist as a list
and every item names one, but moving stock between them (the `transfer`
movement type) is not built. There is no offline mode or service worker: a
checkout is real once the database has it, and the app says so when it
cannot reach the server. Barcodes and QR codes are for a later version. The
`.xlsx` download is laid out as a report (title, the period and filters,
money to two places, the total ruled off and kept out of the filter); the
CSV opens in Excel with numbers as numbers. Insights' breakdown downloads
the same way, as Excel or CSV.

### The pre-schools' free trial week

A child joining Nursery to Pre-Reception sits no assessment, and the
pre-schools like the family to try a week before anybody decides. On the
review queue, a pre-school enquiry carries **Invite to a free trial week**:
a Monday (the Friday follows), an optional line for the parent, and the
family is emailed the dates (`trial_week_invitation`, with a WhatsApp
companion once approved). The application stays where it is, its next
action reads "free trial week" until the week is over, a task asks somebody
to see it through, and the family is tagged `free-trial-week` in the CRM.
Afterwards the queue records confirmed, attended, did not come or cancelled,
and the decision is taken as before with the week behind it
(`lib/workflow/trial-week.ts`, `trial_weeks`).

### Three more things the school owns

- **Bank details** for transfers: `/staff/admin/fees`, per currency. Until
  set, the payment page offers online payment only — except where no gateway
  takes the currency, below, where bank details are the only way to pay and
  the page says so.
- **Agreements**: the four 2026 documents are seeded from the PDFs the
  school supplied. When a document is revised, publish the new wording at
  `/staff/admin/agreements` and replace the PDF (see the runbook).
- **Document requirements**: seeded from the specification (birth
  certificate, vaccination card, school report and transfer certificate from
  Stage 1, optional medical documentation); edit at
  `/staff/admin/document-requirements`.

### Which currencies can be paid online

`PAYMENT_PROVIDER` is one global setting and the school's gateway is arranged
in Botswana, settling in Pula. Potchefstroom is in South Africa and charges in
Rand, and no South African gateway has been arranged yet.

`lib/payments/online.ts` holds the map of gateway to currencies it can take.
A currency that is not listed is not offered: the parent payment pages show
the campus's bank details instead of the card button, `startOnlinePayment`
and `startCheckout` both refuse the request, and the three payment emails
(`offer_accepted_pay`, `payment_reminder`, `payment_failed`) swap their
"Pay securely online" wording for the transfer instructions, on the
`pay_online` / `transfer_only` variables `paymentExtras` computes from the
request's own currency.

Nothing about this is per-campus. The day a South African gateway exists and
has been tested, add `ZAR` to that provider's row and every one of those
surfaces offers the card button again — no migration, no campus flag.

A currency listed there is a claim that money will actually arrive in the
school's account. Do not add one before the account exists.

### Three things the code deliberately does not invent

- **Admission thresholds.** No ruleset is seeded or active. Every assessed
  applicant goes to the review queue until the school activates one at
  `/staff/admin/rules`. The dev seed's ruleset is a draft.
- **The question bank.** `supabase/seed/dev_phase2.sql` holds a sample bank
  flagged `is_sample`, for development databases only. The school's real
  secondary papers (Form 1 to Form 4, English and Mathematics) are in
  `supabase/seed/secondary_intake_2026.sql`, loaded on the live project on
  7 September 2026 as the bank "Secondary intake tests 2026" with four active
  templates. Comprehension and writing answers are marker-judged against
  rubrics whose descriptors quote the school's model answers; the Part C
  writing bands are a draft for the school to confirm. Seven printed errors
  were corrected on the school's instruction (listed in the seed's header).
  Primary (Stage 1 to 7) papers have not been supplied yet.
- **Sessions.** The school asked (7 September) for a sitting and a visit to
  be bookable every weekday at every campus except on school holidays, and
  (10 September) for three of each a day, at 08:00, 09:30 and 11:00. The
  drain keeps them created six weeks ahead from the `auto_sessions_*`
  settings (`lib/workflow/automation/sessions.ts`), skipping the dates in
  `school_closures`, which is seeded with the 2026 term calendar and edited
  at `/staff/admin/closures`. `auto_assessment_starts` and
  `auto_visit_starts` hold the times as lists of minutes after midnight in
  school time. A *time* that already has a session of that kind at that
  campus is left alone, so a hand-made session replaces the automatic one at
  that time and nothing else; `sessions_slot_idx` makes the same rule the
  database's, so two overlapping drains cannot duplicate a slot.
- **Fee amounts.** With no active fee schedule an approved applicant rests
  at `offer_draft` with a task for finance, and approval is blocked.

## 3. Gotchas learned building this

- **Next 16 renamed middleware to `proxy.ts`**, and `params`/`searchParams`
  are Promises. Read `node_modules/next/dist/docs/` before assuming an API.
- **The React purity lint rule rejects `Date.now()` in a server component
  body.** Helpers in `lib/format-date.ts` (`hasStarted`, `daysAgoDateString`)
  exist so pages stay pure.
- **`applications` has two foreign keys to `grades`** (`grade_id` and
  `recommended_grade_id`). Every embedded select must hint:
  `grades!applications_grade_id_fkey(name)`. PostgREST rejects the
  unhinted form at runtime, not just in types.
- **`lib/supabase/types.ts` is hand-maintained** in the generated shape,
  including `Relationships`. A column added to a migration is added there in
  the same commit or the typecheck is lying. Swap for `supabase gen types`
  once a project exists.
- **`commit_transition` with a null new status is a pure event** and leaves
  `next_action` alone; pass the *current* status to change `next_action`
  without a transition.
- **An enquiry is routed on the second screen**, not the first. A parent
  who abandons between them leaves an application with `next_action = null`;
  the drain's sweep routes it after ten minutes.
- **Campus scoping is orthogonal to role, and fails closed.** Every applicant
  table's policy calls `can_access_campus()`. A person with `staff_campuses`
  rows sees those campuses; a person with none sees everything **unless**
  they hold a campus-scoped role (`roles.campus_scoped`, true for
  `campus_admin`), in which case they see nothing until a campus is assigned.
  So a school's team is: `campus_admin` + their campus for staff, and
  `admissions_manager` + their campus for the person who approves offers and
  overrides decisions there. Staff actions read the application through the
  caller's own client first (`loadApplicationForStaff`), so a posted id from
  another campus is "not found", never a write.
- **DPO Pay has no signed webhook.** Verification is pull-based: the return
  route and the cron sweep call `verifyToken`; the return URL's query string
  is never trusted. A parent who pays and closes the browser is confirmed
  within `payment_verify_minutes` by the sweep — so the cron matters.
- **`PAYMENT_PROVIDER=dev` throws on `VERCEL_ENV=production`**, not on
  `NODE_ENV`, because `next build` and previews run with the latter.
- **The documents bucket is created by code, not by migration.** The local
  replay stub has no `storage` schema; referencing `storage.*` in a migration
  breaks it. No Storage policies exist and none are needed.
- **A `"use server"` file may export only async functions** — bit again in
  Phase 3; `devGatewayEnabled` lives in `lib/payments/dev-gateway.ts`.
- **`/pay/dev` must be `force-dynamic`**: as a static page it would be
  prerendered at build with the build's env, not the runtime's.
- **Reminder jobs carry a `booking_id` precondition.** Rescheduling marks the
  old booking `rescheduled`, so its reminders skip themselves. Offer
  reminders and the expiry sweep do the same with `offer_id`, and their
  idempotency keys carry the offer id, so a withdrawn and re-issued offer
  gets its own set.
- **Raw tokens never enter `jobs.payload`.** An email job names the link
  purposes it needs (`results`, `offer`); `sendTemplatedEmail` mints them at
  send time.
- **`onOfferDrafted` is two commits** (`approved → offer_draft`, then
  `offer_draft → offer_pending_approval`) so "no fee schedule" is a real
  resting state with a task, not an exception.
- **`decision.made` is emitted only for a real outcome.** A referral to
  staff review emits `decision.referred`, so the analytics' decision
  milestone is not polluted.
- **Money formatting is hand-rolled** (`lib/money.ts`). `toLocaleString`
  with `en-ZA` produced "2 500,00" on the server's ICU and would have
  reached an offer letter.
- **A `"use server"` file may export only async functions.** `KIOSK_ACTOR`
  lives in `lib/workflow/engine.ts` for that reason.
- **Tailwind only emits classes it can see.** No template-literal class
  names; map bands to full class strings.
- **`@react-pdf/renderer` types**: `renderToBuffer` wants
  `ReactElement<DocumentProps>`; the route handlers cast through `unknown`.
  Both PDFs render from the stored snapshot, on demand, with no Storage.
- **WhatsApp is companion-only and template-only.** No engine action knows
  the channel exists: `handlers/send-email.ts` queues a `send_whatsapp` job
  after an email goes, keyed on the email's idempotency key. Meta allows free
  text only inside a 24-hour reply window, so the contract is "this approved
  template, these parameter values"; a reply from a parent becomes a task and
  is answered by phone or email. Templates are approved in Meta Business
  Manager by hand; the runbook has the loop.
- **Meta rejects parameters with line breaks**, so `sanitiseParam` folds the
  bank details onto one line and caps length; and the URL button's suffix is
  the raw magic-link token, minted at send time like the email's.
- **Extraction proposes; the parent's save is the write.** The reading lives
  on the document row, the disagreement on `registrations.mismatch_flags`,
  and `saveStudent` clears the flags. A grep in the security suite's spirit:
  nothing under `lib/documents` or `handlers/documents.ts` updates
  `registrations` fields. The student step also *offers* the reading: with
  the extractor on, it invites the birth certificate first and
  `applyCertificateReading` fills the form's empty fields (middle names,
  place of birth, gender, registration number) marked "please check"; the
  enquiry's names and date of birth are never overwritten.
- **Every document has a PDF.** `lib/documents/staff-pdf.ts` renders the
  offer, receipt, profile, registration record and signed agreements for
  staff from stored records (the parent routes render the same documents
  from their own session); `/staff/applications/[id]/pdf/[kind]` reads the
  application under RLS first and audits the download. The signature on
  the agreements PDF is redrawn from the stored path with react-pdf's Svg,
  never from markup.
- **Uploads go straight to the bucket.** `/api/register/document/start`
  hands the browser a signed upload URL under `applications/<id>/`,
  `/complete` reads the object back and judges it exactly like a server
  upload (`adoptUploadedObject`), so Vercel's request-size limit never
  meets a photo. Big images are shrunk on the phone (`lib/documents/shrink.ts`).
  The multipart route stays as the no-JavaScript fallback.
- **The summary's flags are code, its prose is optional.** `summaryFacts` is
  pure and runs on every page load; the stored prose is shown only while its
  input hash matches, so a stale paragraph is never presented as current.
  The staff summary uses the profile's banned terms minus the process words
  a staff reader needs (offer, accept, admit…).
- **`server-only` modules cannot be imported by vitest.** Pure rules live in
  files without that import (`lib/workflow/automation/rules.ts`,
  `lib/documents/compare.ts`) and the server modules import them.
- **Retention deletes through one function.** `anonymise_application()` is
  `security definer`, revoked from every role but the service role, and the
  application row survives with its status, dates, campus and grade so the
  analytics still count it. Storage objects are removed by code *before* the
  function runs. `child_date_of_birth` is `not null`, so it becomes
  1900-01-01 rather than null.
- **Daily jobs gate themselves** on `maintenance_runs`, because the cron is
  every five minutes; the digest is keyed `digest:<campus>:<date>` in
  Gaborone time, and `jobs.application_id` is nullable so a job can belong to
  a campus rather than an applicant.
- **The rebooking flow already existed** (`/next/book` in "changing" mode,
  `onRescheduled`); Phase 4 added what was missing around it: the
  cancellation email, one `rebook_nudge` with a `booking_none` precondition,
  the online cutoff, and the missed session named on the page.

### Bana Tlokweng's application fee came back by hand (19 October 2026)

Bana charges no application fee, and `20260910160000_bana_tlokweng.sql` built
every schedule that way. By October each of the five 2027 schedules carried a
`registration` line of P300, payable at acceptance, that no migration wrote.
The letter prints that code as "Application fee (non-refundable)", so a 2027
Pre-Kindergarten family was asked for P1,890 instead of P1,590. Eight letters
waiting for approval carried it. None had reached a family.

`20261019082459_bana_charges_no_application_fee.sql` removes the line from
every Bana schedule, in any year. It also gives Nursery 2027 the price the school
confirmed: P1,590 a month, with the first month paid to accept, as in 2026.
The P300 had been that schedule's only line. The eight letters were redrafted
with `web/scripts/redraft-offers-run.test.ts` (`REDRAFT_CAMPUSES=tlokweng
REDRAFT_YEAR=2027`) and still wait for approval.

The Supabase connector timed out on every write that day, so the two row
changes went in through the REST API under the service role. The migration is
idempotent and not yet recorded in production's history: the next `supabase db
push` records it under its own version and changes nothing.

Worth knowing: a fee schedule edited in the admin changes no letter already
drafted. When someone says a letter "still shows" a fee, look at the
schedule and the open offers' `fees` snapshots, not only the schedule.

### Re-pricing a written letter, moving deadlines, assisted registration (22 October 2026)

- **Potch's application fee is R1,200 in 2026 and 2027**, named "2026/2027
  admission fee", at both sites (`20261022103732`). A month in 2026 is priced
  from the 2026 schedule, which still asked R950. The nine Potch letters
  waiting for approval were redrafted onto it; letters already with
  families keep theirs. The letter prints the line's own name
  (`registration_fee_label`) since `20261022180159`, applied on 22 October
  2026 after the code was live: on its own the template would have printed
  the label as nothing.
- **A written letter is re-priced, not a wall.** Saving the starting month or
  changing campus after the decision used to be refused, and "withdraw the
  offer first" could not be done without deciding again, which drafted the
  next letter in the same click. Both now go through
  `lib/workflow/reprice-actions.ts`: re-drafted in place while it waits for
  approval, withdrawn and drafted again once the family has it, refused once
  they have accepted. Karla and Nadia Seegers and Hlompho Moabelo were moved
  to November 2026 this way (`scripts/start-month-run.test.ts`).
- **Deadlines move with their clocks** (`lib/workflow/deadline-actions.ts`):
  an offer's closing date (reopening one that lapsed, as it was) and a
  payment's due date, each moving its sweep and reminders and optionally
  sending `deadline_moved`. Accepting never gives a payment date earlier than
  the offer's own closing date. Every scholarship deadline was moved to
  5 December 2026 and each family emailed (`scripts/deadline-run.test.ts`),
  except two whose later dates staff had already given them.
- **Staff can fill in a registration with or for a family**: Registrations →
  "Fill in with the parent" opens the family's own form in that browser for
  an hour, under a parent session that names the member of staff
  (`assistedBy`, signed into the cookie). Every save, upload and signature is
  recorded as theirs; agreement rows carry `witnessed_by_staff_id`, and both
  PDFs say the signature was made at the school. The parent still types and
  draws their own signature.
- **Done tasks leave the list** and wait under Archive.
- Learned: the scheduled drain has 60 seconds and runs its sweeps first, so a
  burst of 80 emails was sent a few per run, and a batch cut off part way sits
  "running" for ten minutes before it is claimed again. Stagger a large send's
  `run_after` rather than queueing it all at once.

### Learned on the end-to-end QA run (14 September 2026)

Every parent door, every active campus, every stage and every staff role was
walked in a headless browser against a local stack (Postgres with all the
migrations replayed, PostgREST, a stub for auth and storage, `next dev` with
the `dev` adapters). What it found, and the rule each one left behind:

- **The enquiry form is an unauthenticated write, so it must never edit.**
  `create_application` used to update the matching contact's name and
  mobile from whatever the form said, and reuse the matching application
  (same child, same date of birth) — so anyone who knew a family's email
  address could rename the parent, change the number the offer goes to, and
  be handed a session on the existing application. The function now takes
  `p_trusted`, false by default: an untrusted repeat changes nothing on
  file, adds a child when the child is new, and the parent is emailed a
  fresh link instead of the stranger being let in. The join action decides
  trust from the browser's own session (the same family correcting a
  spelling keeps working), the walk-in form is always trusted, and a
  matching child under an untrusted submission is *found*, not edited.
- **A pause in a state graph is a move only where the graph allows it.**
  A parent cancelling a pre-school play date, or staff marking one a
  no-show, tried `awaiting_decision → new_enquiry`, which the graph refuses
  — the booking was cancelled, the page crashed, and the family was left
  with no booking and no status change. `statusAfterCancellation()` in
  `lib/workflow/states.ts` answers "where does a cancellation leave this
  application" from the graph, and every booking action asks it. The rule:
  compute the move before writing anything, and unit-test that the helper
  never proposes an edge `TRANSITIONS` lacks.
- **`next_action` is not a stage.** The booking page offered a visit-door
  family the sitting from day one because `next_action` was already
  `book_assessment`; and before that it offered them visits for ever,
  because only the door was consulted. `lib/booking/kind.ts` decides from
  three facts — assessed grade, door, and whether a visit was attended —
  and the attended visit is looked up in `bookings`, not inferred from the
  one live booking, because after a missed sitting there is no live one.
- **A server action module is not hot-reloaded for a new export.** Adding
  `recordReviewOutcome` to an existing `actions.ts` and pointing a page at
  it left the running `next dev` posting the *old* action id under the new
  name for as long as it lived. Restart the dev server after adding a
  server action; a walkthrough that says "still broken" after a fix should
  check the action name in the dev log before looking at the code.
- **React resets uncontrolled forms when the action returns.** The
  agreements page kept its tick boxes on the server's last acceptance
  rather than on what the parent had just posted, so a refused signature
  wiped every tick and the next attempt failed on "please tick to accept".
  Every field on a form with a server action seeds its default from
  `state.values` when there is one — the registration steps did; the
  agreements did not.
- **What a parent typed must reach the person acting on it.** "Best time to
  call" was stored in `callback_requests` and rendered nowhere.
- **One error code, two meanings, and the person only ever sees one.** Every
  `status_conflict` was replaced by "This application changed while you were
  looking at it", so the sentences actions write for staff ("Accept or
  reject the documents first: birth certificate") never reached them.
  `lib/staff/stale-conflict.ts` keeps the reload line for the engine's own
  conflict and lets every other message through. If a new precondition
  needs its own words, write them in the throw; do not add a mapping.
- **A test that clicks the first matching section approves the wrong
  family.** Playwright's `locator("section", { hasText })` matches the
  outer list as well as the card, and `.first()` is the list. `.last()` is
  the card. Not a product bug, but it cost an hour and one stranger's
  offer.

### One list, or it will drift (10 September 2026)

The fee vocabulary lived in five places: the check constraint on `fee_lines.code`,
a `FEE_CODES` constant in the fees admin, the `FeeCode` union in `types.ts`, the
variable map in `buildOfferVariables`, and the sample values in the offer
template editor. Two migrations widened the constraint; neither touched the
other four. The drift was not cosmetic:

- The admin's save loop iterated the *constant*, not the lines the schedule
  actually had, so saving a schedule with one fee wrote five, four of them zero.
  Every line prints on the parent's offer page and in the PDF, so a pre-school
  offer was one press of Save away from quoting "Tuition per term P 0.00".
- `stationery_annual` reached the database and nothing else, so Bana Tlokweng's
  stationery fees rendered as an editable field whose edits were discarded.

`web/lib/fees/codes.ts` is the list now, and the parsing that reads a submitted
schedule lives beside it — in `lib/`, because that is where anything with a test
has to live. Adding a fee code means the constraint, that file, and a new offer
template version that both references the variable and adds it to
`allowed_variables` (`20260909210000_tuition_per_month.sql` is the recipe;
`20260910160000_bana_tlokweng.sql` is what skipping the template step looks
like — Tlokweng's stationery line reaches the PDF and the parent's offer page,
which loop over every line, but not the letter body, which names variables one
by one).

### An empty fee schedule is not a fee schedule (10 September 2026)

`resolveFeeSchedule` returns `lines: []` rather than null for a schedule with no
fee lines, and `snapshotFees([])` returns a perfectly valid snapshot of nothing,
which is truthy. So an active schedule with no lines used to sail past the
`if (!fees)` guard in `onOfferDrafted` — no `offer.blocked` event, no
`configure_fees` task — and send a parent a letter reading "Payable to accept
the offer — P 0.00", which then throws at acceptance. `onOfferDrafted` now treats
an empty schedule as no schedule, which is what the migration author assumed
when they gave Bana Tlokweng's Nursery "a schedule with no lines rather than an
invented one". The admin refuses to make an empty schedule active as well.

### Zero is a real amount (10 September 2026)

Accepting an offer created a payment request, and creating a payment request
refused a zero amount unless a promotion had waived it. That refusal was raised
*after* the acceptance row and the offer's `accepted` status had been written,
and the closing `commit()` never ran — so the parent saw an error, the
application sat in a state no screen could advance, and pressing Accept again
hit the unique index and said the offer had already been answered.

Bana Tlokweng charges nothing to secure a place: their sheet says "Registration
Fees: None", and all ten of their active schedules are built that way. Every
one of their families would have hit it. Nobody had reached the offer stage
there yet, so nothing needed repairing.

There are three honest answers to "what is due now", and the code had collapsed
two of them into an error. `lib/payments/due.ts` names them: **payable**,
**waived** (a deal removed a fee that was owed), **none** (nothing was ever
owed) — and only an offer carrying no fee snapshot at all is a mistake.

`waived` and `none` are kept apart all the way to the parent's inbox, through a
new `payments.method` value and a `fees_none` email template. "We waived your
fee" is a kindness to someone who expected to pay and a small lie to a family
who never owed anything, and finance should be able to tell the two apart in
the record.

### An id from the database is not an RFC document (10 September 2026)

Six fee schedules at Potch carry hand-made ids — `aedc3cbe-c165-60b5-35a7-…`,
whose version and variant nibbles are not what RFC 4122 reserves. Postgres does
not mind: its `uuid` type stores any 128 bits of hex, and a foreign key compares
bytes. **Zod v4's `z.uuid()` does mind**, and rejects them.

So every one of those six schedules refused to save, before any work happened,
with "Some of what was entered is not valid. Check the form and try again." —
the sentence `guarded()` produces for any `ZodError`. It names no field, so the
screen blamed the form for a row that was fine. The Botswana schedules saved
normally, which made it look like a Potch data problem rather than a validation
one.

Every id these schemas parse came out of the database. `z.guid()` is the shape
check without the RFC arithmetic, and that is all these fields ever wanted: the
column type and the foreign key do the real work. `lib/ids.test.ts` pins the
distinction and greps `app/`, `lib/` and `components/` so `z.uuid()` cannot come
back — it caught three call sites the first sweep missed, because they were
spelled `z.uuid("Choose a campus")` rather than `z.uuid()`.

Worth knowing when a generic validation message appears next: `guarded()`
deliberately shows an action's own `Error` message and hides a `ZodError`'s. That
is right for a parent-facing typo, and unhelpful when the invalid thing is a
hidden field the person cannot see. If a form insists it is invalid and the
visible fields are fine, suspect a hidden id.

### Learned on the live walkthrough (7 September 2026)

- **Name the foreign key when embedding `contacts` from `applications`.**
  PostgREST sees two paths (the direct `contact_id` and the many-to-many
  through `application_guardians`) and refuses the bare `contacts(...)`
  with PGRST201. The local replay never runs PostgREST, so this only
  showed on the deployed site: the pipeline, the applicant page,
  assessment day, the registration page and the fresh-link action all
  threw. Every embed is now `contacts!applications_contact_id_fkey(...)`.
  Any table with two routes to another needs the same hint.
- **A GitHub Actions `*/5` schedule is not a five-minute schedule.** It ran
  22 times in the 74 hours to 10 September 2026 — one every three and a half
  hours, 2.5% of what it asked for — and the Job queue page told staff it was
  running every five minutes the whole time. It was not an outage only because
  every parent and staff action drains the queue on its way out; what was late
  was the work with no request behind it. The five-minute schedule is now
  Supabase `pg_cron` calling `/api/jobs/drain` through `pg_net`
  (`public.drain_tick()`, reading `drain_url` and `drain_cron_secret` from the
  Vault so no secret is in the repository). The GitHub workflow stays as an
  **hourly** backstop and `web/vercel.json` as a nightly last resort — Vercel's
  Hobby plan allows only daily crons. Every run leaves a row in `drain_runs`,
  and `/staff/admin/jobs` reads it: the lesson was less about cron than about
  a claim nothing checked.
- **Vercel needs Root Directory `web` and Framework Preset Next.js.** With
  the defaults it builds the repository root as a static site and serves
  `NOT_FOUND` on every path.

- **Story mode never sees a key.** The kiosk cannot know whether a tapped
  answer was right, so the stop-after-misses rule counts only the adult's
  "Not yet". Child-answered items in Stage 2 and 3 flow to the marker like
  any paper item.
- **Speech starts on a tap.** Browsers refuse to speak before a user
  gesture, which is why the story opens on a "Start the story" button and
  not on page load. Voices load asynchronously (`voiceschanged`); the
  chooser lists only English voices.

- **A part can have its own clock.** `template_sections.time_limit_minutes`
  was in the schema from Phase 2 but nothing used it; the Cambridge papers
  do. The clock starts when the child presses Start on that part and is
  kept in the browser, so reopening the page restarts the part's clock
  while the sitting's own clock keeps running. The server's clock still
  decides the sitting.
- **The Cambridge papers are licensed, not public.** Question pictures go
  through `/api/sit/media` behind the kiosk cookie or a staff session, and
  the PDFs themselves are not in the repository.

## 4. Reference data to confirm with the school

Seeded from the current website on 4 September 2026. Where the site
contradicts itself, the choice made is recorded and must be confirmed.

| Item | What the site says | What is seeded | Confirm |
|---|---|---|---|
| Form 3 / Form 4 age | Both "turning 14 before end July" | Form 3 = 14, Form 4 = 15 | **Confirmed** |
| Stage 7 | In the dropdown as "Stage7-HPS", not in the age table | **Confirmed by the school on 7 September: Stage 1 to 7.** Active from migration `20260907090000`, age 12 | Which campuses offer it (seeded for Broadhurst and Block 7) |
| Form 5 | In the dropdown, not in the age table | Age 16, active | Whether it exists and where |
| Nursery, Pre-Kindergarten | In the age table, not in the dropdown | Active, pre-school campuses only | That they are offered |
| Which grades each campus offers | Dropdown unfiltered by campus | Pre-schools: Nursery–Pre-Reception; Broadhurst: Reception–Stage 6; Block 7: Reception–Form 5 | The whole matrix at `/staff/admin/grades` |
| Potch — CBD Maury Avenue | Listed as a campus | **ZA / ZAR (confirmed)**, still **inactive** | Which grades it offers; a ZAR fee schedule |
| Term dates 2026–2027 | Not on the site | Approximate | Real dates at `/staff/admin/intakes` |
| Age cut-off | "before end July" | 31 July of the academic year | — |
| Assessment exemption | "Reception through to Secondary … assessment" | Nursery–Pre-Reception exempt | — |
| Benchmark bands | Not on the site | Placeholder <40 / 40–59 / 60–79 / ≥80, labelled so | Real bands at `/staff/admin/benchmarks` |
| Competencies | Not on the site | English (5), Mathematics (5), Reasoning (2) | Names, and which are reported to parents |

## 5. Open items, roughly by priority

0. **The Christmas Show (4 December 2026).** Applied to the live project
   and on sale since 22 October 2026, as "Hibiscus Christmas Show 2026".
   The start time is set (17:00) and shown, and tickets have been bought
   and paid for. The Black Friday offer (P150, 23 November to 1 December)
   is in the live database since 20 November; the page that names it must
   be deployed before 23 November. After 1 December the price goes to the
   standard P220: say if the school wants something else. Stalls are P500
   instead of P750 for the same days (asked for on 26 November): in the
   live database since 26 November; the stall page that shows it must be
   deployed for the page to say so.

1. **Potch is confirmed ZA.** Still to do: assign its grades in the matrix,
   create a ZAR fee schedule, and choose a payment provider that settles in
   both currencies (Phase 3).
2. **DPO Pay merchant account** (BWP; a ZAR account for Potch). Sandbox
   credentials first: set `PAYMENT_PROVIDER=dpo`, `DPO_COMPANY_TOKEN`,
   `DPO_SERVICE_TYPE`, `DPO_API_URL` to the sandbox, and walk one payment
   end to end. The adapter is built from DPO's documented v6 XML shapes,
   pinned by unit tests, and has not been run against DPO itself.
3. **Email provider and sending domain** with SPF, DKIM, DMARC. Set
   `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM`,
   `RESEND_WEBHOOK_SECRET`, and point Resend's webhook at
   `/api/webhooks/email`. The adapter has not been run against the live API.
4. **Brand assets.** The palette in `web/app/globals.css` is a placeholder in
   the right family; swap the brand tokens once real colours arrive.
5. **First super admin.** See `supabase/README.md`. Until one exists nobody
   can sign in to `/staff`.
6. **Publish sessions.** Parents cannot book until a session is published at
   `/staff/admin/sessions`.
7. **Potch in ZAR.** Once the campus is active it needs a ZAR fee schedule,
   ZAR bank details, and a ZAR-settling DPO service before an offer there
   can be paid.
8. **Admission thresholds, the question bank, fee amounts.** Owned by the
   school; the screens exist (`/staff/admin/rules`, `/staff/admin/question-banks`,
   `/staff/admin/fees`). Until each is set the system takes the safe path
   (§2). The written-language rubric is also the school's to write.
9. **Data protection**: Botswana DPA 2018 and POPIA (Potch) — consent
   wording, retention for declined/abandoned applicants, cross-border
   disclosure (Vercel, Supabase, Anthropic). The AI receives first name,
   grade, competency labels, percentages and bands only; never surname, date
   of birth, contacts or medical information. Confirm that is acceptable and
   whether a data-processing agreement with Anthropic is wanted.
10. **AI configuration.** `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`,
   optional `AI_MODEL` (default `claude-opus-5`). With `dev` (the default)
   every profile uses the deterministic wording, which is complete and safe;
   the school can go live without the AI and switch it on later. The
   `ai_narrative_enabled` setting turns it off without a deploy.
11. **WhatsApp Business account.** Set `MESSAGING_PROVIDER=meta` with the
   Cloud API credentials, register `/api/webhooks/whatsapp` in Meta with the
   verify token, submit each template in Meta Business Manager, enter its
   name under Set up → WhatsApp templates and activate it, then switch
   `whatsapp_enabled` on. The adapter follows Meta's documented Cloud API
   and is pinned by unit tests; it has not been run against a real account.
12. **Malware scanning on uploads.** Every document is stored as
    `not_scanned` and staff see that label; `lib/documents/scanner.ts` is
    the seam. Choose a scanner (ClamAV, a scanning API) and implement it.
15. **Document extraction on real scans.** Set `DOCUMENT_EXTRACTOR=anthropic`
    with `AI_PROVIDER=anthropic`, switch `ai_extraction_enabled` on, and read
    a handful of real birth certificates and reports before trusting the
    comparisons; the schemas and prompts are tested, the model's readings of
    Botswana's documents are not.
16. **Retention periods and what survives** (§2, Phase 4): the defaults are
    180 days for abandoned enquiries and a year for closed applications, and
    the anonymised row keeps status, dates, campus and grade for the
    analytics. Confirm both against the school's DPA/POPIA policy before
    switching `retention_enabled` on.
17. **Ed-admin's formats.** The export writes Ed-admin's own templates
    (`Admissions_Student.xlsx`, the Parents workbook) and the CRM import
    reads the same shapes back, so the two are checked against each other
    (`lib/crm/ed-admin-import.test.ts`). What is still a guess is Ed-admin's
    Status vocabulary beyond `Current`: a graduate or a leaver is read off
    the word, anything else is refused with a message, so if their export
    uses other words the importer's `studentStatusFrom` is where they go.
    An HTTP adapter is a second implementation of `StudentManagementSystem`
    once the API is known.
13. **Generated Supabase types** to replace the hand-maintained file (now
    1,500 lines).
14. **Playwright smoke test** of the funnel on a phone viewport, timed, and
    of the kiosk on a lab computer's browser.

### What is untested, honestly

- **Event tickets** were walked end to end on 22 October 2026 against a
  local database behind PostgREST: three named tickets and a stall bought
  through the dev gateway, a declined stall payment, the tickets page and
  its printout, the email in the outbox, the gate (first scan, second scan,
  an unknown number), the prices form and the download. Not against PayGate
  itself: the bridge and return now take an event order, and the first live
  sale will be the first real one. Buy one ticket on the live site before
  sharing the link.

- **What was exercised on 14 September 2026, in a browser, against a
  local stack:** all four doors at every active campus; grade confirmation;
  booking, rescheduling, cancellation, no-show and staff cancellation;
  check-in, launch code, the kiosk sitting with autosave and refresh,
  marking, the review queue (approve, waitlist, decline), offer approval
  and sending, the offer page, the dev gateway (declined, then paid, and a
  spoofed return URL), every registration step, uploads at the edges
  (empty, 10 MB, 10 MB + 1, wrong bytes), agreements and signature,
  document review and enrolment; defer, resume, withdraw, change of grade
  and of campus; every staff role against every page; a parent against the
  staff surfaces, another family's data and every pre-stage page; every
  parent and staff page at 390 px; dashboard figures against the database.
  The scripts live outside the repository; the fixes they found are pinned
  by unit tests and by security suite cases 66 and 67. What follows is
  still untested against real providers.
- The **Anthropic adapter** has not been run against the live API. It is
  built on `client.messages.parse` with a Zod output format per the SDK's
  documentation; the validator and fallback are unit tested, so a wrong
  call fails safe (deterministic wording, reason recorded). The writing-band
  suggester has only been exercised with the `dev` adapter.
- The **Resend adapter**, as before.
- The **end-to-end walkthrough** (launch → sit → mark → decide → approve →
  parent pages → PDFs) has been exercised against the SQL functions and by
  reading the code, not by a person in two browsers. The plan's manual
  checklist is in PR #2's description; run it on a development database
  after `supabase/seed/dev_phase2.sql`.
- **QR scanning** on a real lab tablet.
- The **signature pad** has been exercised with a mouse in a desktop
  browser; the pointer-event handling for fingers and styluses on phones
  and tablets follows the standard API but has not been tried on a device.
  The server side (strokes validated, ink measured, SVG rendered from
  numbers only) is unit tested.
- **DPO Pay** has not been called: the adapter follows the documented v6
  shapes and its XML is pinned by tests, but the first sandbox transaction
  will be the first real one. The reconciler, the return route and the
  finance actions were exercised with the `dev` adapter only.
- **Supabase Storage** was not exercised: `ensureBucket` and `storeDocument`
  are written against the documented client API; the first upload on a real
  project is the test.
- The **Phase 3 walkthrough** in PR #3's description (accept → pay → register
  → enrol, and the campus-scoping check) has been exercised against the SQL
  functions and by reading the code, not by a person in two browsers.
- **Meta's WhatsApp Cloud API** has not been called: the request body,
  signature check and webhook parser are pinned by unit tests; the first
  approved template will be the first real send.
- **Claude reading a real document** has not been tried; the dev AI adapter
  returns a labelled sample reading and the comparison logic is tested on
  fixtures.
- **Supabase Storage object removal** (retention) follows the documented
  client API; exercised only against the local database, which has no
  Storage.
- The **Phase 4 walkthrough** in PR #4's description has been exercised
  against the SQL functions, the unit tests and the local replay, not by a
  person in two browsers.

## 6. Working style that worked

- Replay the migrations from empty after every schema change
  (`supabase/tests/replay_local.sh`). It caught two bugs before any code ran.
- Write the SQL functions, then smoke-test them with `psql` before writing
  the TypeScript that calls them.
- Typecheck after every batch of files, not at the end.
- Say what is untested. See §5.
- Keep the security suite's fixtures the engine's own shapes: an attempt
  inserted the way `launch_attempt()` inserts one, a decision the way the
  engine records one. The suite's first Phase 2 run failed on a fixture
  that tried to add rules to an already-active ruleset — the freeze trigger
  was right, the fixture was wrong.
