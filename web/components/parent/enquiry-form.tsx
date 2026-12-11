"use client";

import { useActionState, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MobileInput } from "@/components/ui/mobile-input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { FunnelT0Field } from "@/components/parent/funnel-beacon";
import type { EntryRoute } from "@/lib/supabase/types";
import { HEARD_FROM_OPTIONS } from "@/lib/heard-from";
import { CampusOptions } from "@/components/ui/campus-options";

export type EnquiryFormState = {
  error?: string;
  fields?: Record<string, string>;
  values?: Record<string, string>;
  /**
   * The address is already on file and this browser holds no session for
   * that family, so the link went to the inbox instead of a session starting
   * here. The form is replaced by that sentence.
   */
  linkSent?: { email: string };
  /**
   * This child already has an application, and it is at a *different* campus
   * from the one just chosen.
   *
   * One child holds one live application, and it is not moved by a parent
   * looking at another campus — a child with a booking or an offer must not be
   * relocated by somebody browsing. Silently redirecting them, which is what
   * used to happen, left a family believing they had applied to Tlokweng while
   * the record still said Phase 4. So the form says where the application
   * actually is and lets them carry on to it.
   */
  alreadyApplied?: { childFirstName: string; campusName: string; reference: string };
};

export type EnquiryFormProps = {
  route: EntryRoute;
  campuses: Array<{ id: string; name: string; descriptor: string | null; country?: string | null }>;
  /** Shown only while a deal with a code is running, so the form stays eight fields the rest of the year. */
  promoCodesLive?: boolean;
  action: (state: EnquiryFormState, formData: FormData) => Promise<EnquiryFormState>;
};

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * The eight fields. Everything else the old form asked for is asked later,
 * or never. Field order follows how a parent thinks: who am I, how do you
 * reach me, who is my child, where.
 */
export function EnquiryForm({ route, campuses, promoCodesLive = false, action }: EnquiryFormProps) {
  const [state, formAction, pending] = useActionState(action, {});
  const started = useRef(false);
  const f = state.fields ?? {};
  const v = state.values ?? {};
  const [heardFrom, setHeardFrom] = useState(v.heardFrom ?? "");
  const [specialNeeds, setSpecialNeeds] = useState(v.hasSpecialNeeds === "1");

  const onFirstFocus = () => {
    if (started.current) return;
    started.current = true;
    try {
      if (!sessionStorage.getItem("hbs_funnel_t0")) {
        sessionStorage.setItem("hbs_funnel_t0", String(Date.now()));
      }
      const body = JSON.stringify({ step: "enquiry.started", elapsedMs: 0 });
      navigator.sendBeacon?.("/api/funnel", new Blob([body], { type: "application/json" }));
    } catch {
      // measurement only
    }
  };

  const invalid = (name: string) => (f[name] ? { "aria-invalid": true, "aria-describedby": `${name}-error` } : {});

  if (state.linkSent) {
    return (
      <section className="rounded-2xl bg-success/10 p-5" role="status">
        <p className="text-xs font-semibold tracking-wide text-success uppercase">Check your email</p>
        <h2 className="mt-2 text-xl font-bold">We already have your details.</h2>
        <p className="mt-2 text-sm leading-relaxed">
          We have sent a link to <span className="font-medium">{state.linkSent.email}</span>. Open it to carry on
          with your application. The link is only sent to that address, which keeps your family&rsquo;s details safe.
        </p>
        <p className="mt-3 text-xs text-muted-foreground">No email after a few minutes? Check your spam folder, or request a call and we will help.</p>
      </section>
    );
  }

  if (state.alreadyApplied) {
    const { childFirstName, campusName, reference } = state.alreadyApplied;
    return (
      <section className="rounded-2xl bg-success/10 p-5" role="status">
        <p className="text-xs font-semibold tracking-wide text-success uppercase">Already with us</p>
        <h2 className="mt-2 text-xl font-bold">{childFirstName} already has an application.</h2>
        <p className="mt-2 text-sm leading-relaxed">
          It is at <span className="font-medium">{campusName}</span>, reference{" "}
          <span className="font-medium">{reference}</span>. We keep one application per child, so we have not
          started a second one.
        </p>
        <p className="mt-2 text-sm leading-relaxed">
          Carry on with it below. If you would rather {childFirstName} was considered at a different campus,
          please tell us and we will move the application across for you.
        </p>
        <a
          href="/next"
          className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-primary px-5 font-semibold text-primary-foreground"
        >
          Continue with {childFirstName}&rsquo;s application
        </a>
      </section>
    );
  }

  return (
    <form action={formAction} onFocusCapture={onFirstFocus} className="space-y-6" noValidate>
      <FunnelT0Field />
      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-foreground">About you</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field id="parentFirstName" label="First name" error={f.parentFirstName}>
            <Input id="parentFirstName" name="parentFirstName" autoComplete="given-name" defaultValue={v.parentFirstName} required {...invalid("parentFirstName")} />
          </Field>
          <Field id="parentLastName" label="Surname" error={f.parentLastName}>
            <Input id="parentLastName" name="parentLastName" autoComplete="family-name" defaultValue={v.parentLastName} required {...invalid("parentLastName")} />
          </Field>
        </div>
        <Field id="mobile" label="Mobile number" error={f.mobile}>
          <MobileInput name="mobile" defaultValue={v.mobile} required invalid={Boolean(f.mobile)} />
        </Field>
        <Field id="email" label="Email address" error={f.email} hint="Everything about your application arrives here.">
          <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={v.email} required {...invalid("email")} />
        </Field>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="whatsappOptIn" value="1" defaultChecked={state.values ? v.whatsappOptIn === "1" : true} className="mt-0.5 size-5 shrink-0 accent-primary" />
          <span>
            Send me updates about this application on WhatsApp too, to the mobile number above.
            <span className="block text-xs text-muted-foreground">Untick if you prefer email only. You can reply STOP at any time. Email is always the full record.</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-foreground">About your child</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field id="childFirstName" label="First name" error={f.childFirstName}>
            <Input id="childFirstName" name="childFirstName" autoComplete="off" defaultValue={v.childFirstName} required {...invalid("childFirstName")} />
          </Field>
          <Field id="childLastName" label="Surname" error={f.childLastName}>
            <Input id="childLastName" name="childLastName" autoComplete="off" defaultValue={v.childLastName} required {...invalid("childLastName")} />
          </Field>
        </div>
        <Field id="childDateOfBirth" label="Date of birth" error={f.childDateOfBirth} hint="We use this to suggest the right grade.">
          <Input id="childDateOfBirth" name="childDateOfBirth" type="date" defaultValue={v.childDateOfBirth} required {...invalid("childDateOfBirth")} />
        </Field>
        <Field id="campusId" label="Preferred campus" error={f.campusId}>
          <NativeSelect id="campusId" name="campusId" defaultValue={v.campusId ?? ""} required {...invalid("campusId")}>
            <option value="" disabled>
              Choose a campus
            </option>
            <CampusOptions campuses={campuses} label={(c) => (c.descriptor ? `${c.name} — ${c.descriptor}` : c.name)} />
          </NativeSelect>
        </Field>
        {/* Asked here, before a time is chosen, so the sitting can be
            arranged properly rather than discovered on the morning. It has no
            part in any admission decision, and the wording says so. */}
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="hasSpecialNeeds"
            value="1"
            checked={specialNeeds}
            onChange={(e) => setSpecialNeeds(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-primary"
          />
          <span>
            My child has additional or special educational needs.
            <span className="block text-xs text-muted-foreground">
              Tick this and we will arrange the assessment around your child — extra time, a quieter room, or
              somebody sitting with them. It does not affect whether a place is offered.
            </span>
          </span>
        </label>
        {specialNeeds ? (
          <Field
            id="specialNeedsDetail"
            label="What would help your child on the day?"
            error={f.specialNeedsDetail}
            hint="A sentence is plenty. You can tell us more later, and nothing here is shared beyond the staff arranging the day."
          >
            <Textarea
              id="specialNeedsDetail"
              name="specialNeedsDetail"
              rows={3}
              maxLength={600}
              defaultValue={v.specialNeedsDetail}
              placeholder="For example: he is autistic and finds noise hard, so a quiet room would help."
            />
          </Field>
        ) : null}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-foreground">One last question</legend>
        <Field id="heardFrom" label="How did you hear about us?" error={f.heardFrom}>
          <NativeSelect
            id="heardFrom"
            name="heardFrom"
            value={heardFrom}
            onChange={(e) => setHeardFrom(e.target.value)}
            required
            {...invalid("heardFrom")}
          >
            <option value="" disabled>
              Choose one
            </option>
            {HEARD_FROM_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {heardFrom === "other" ? (
          <Field id="heardFromDetail" label="Where did you hear about us?" error={f.heardFromDetail}>
            <Input id="heardFromDetail" name="heardFromDetail" maxLength={120} defaultValue={v.heardFromDetail} placeholder="For example, a church notice board" />
          </Field>
        ) : null}
        {promoCodesLive ? (
          <Field id="promoCode" label="Promotion code (if you have one)" error={f.promoCode} hint="From an advert or a flyer. Leave blank if you do not have one.">
            <Input id="promoCode" name="promoCode" maxLength={24} autoCapitalize="characters" autoComplete="off" defaultValue={v.promoCode} placeholder="For example, LAUNCH2027" className="uppercase" {...invalid("promoCode")} />
          </Field>
        ) : null}
      </fieldset>

      {route === "callback" ? (
        <fieldset className="space-y-4">
          <legend className="mb-1 text-sm font-semibold text-foreground">About the call</legend>
          <Field id="preferredTime" label="Best time to call" error={f.preferredTime}>
            <Input id="preferredTime" name="preferredTime" placeholder="Weekday mornings" defaultValue={v.preferredTime} />
          </Field>
          <Field id="message" label="Anything you would like us to know" error={f.message}>
            <Textarea id="message" name="message" rows={3} defaultValue={v.message} />
          </Field>
        </fieldset>
      ) : null}

      {state.error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" size="parent" disabled={pending}>
        {pending ? "One moment…" : "Continue"}
        {!pending ? <ArrowRight data-icon="inline-end" /> : null}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        By continuing you agree to Hibiscus International Schools using these details to process an enquiry.
      </p>
    </form>
  );
}
