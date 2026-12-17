-- The 2027 term dates, from the school's own calendar.
--
-- The reference seed (20260904120100) set the 2027 terms from an estimate and
-- said so: "Term dates are approximate and must be confirmed against the
-- school calendar." The confirmation came on 16 December 2026. By then the
-- estimate had already reached families: 102 welcome emails and 366 offer
-- letters say Term 1 starts on Monday 11 January 2027.
--
-- What the school confirmed, from its printed "2027 Term Calendar"
-- (Hibiscus International Primary & Secondary Schools) and the conversation
-- around it:
--
--   Term 1  Thursday 14 January 2027    (was Monday 11 January)
--   Term 2  Tuesday 18 May 2027         (was Monday 3 May)
--   Term 3  Tuesday 14 September 2027   (was Monday 6 September)
--   The academic year still ends on Friday 3 December 2027.
--
-- The printed calendar says Term 1 begins on Wednesday 13 January. The school
-- was shown that difference and chose the 14th, so the 14th is what families
-- are told. Do not "correct" it to the 13th from the PDF without asking.
--
-- The Botswana pre-schools follow the same dates as the schools; the school
-- confirmed that too.
--
-- ---------------------------------------------------------------------------
-- What moves with the date, and what deliberately does not
-- ---------------------------------------------------------------------------
--
--   * `academic_years.starts_on` for 2027, and the three 2027 `intakes`.
--   * Every enrolment that starts on its term's first day at a campus that
--     takes children in by the term. With it, the due dates on that child's
--     onboarding checklist, which `open_student_onboarding()` worked out as
--     first day + offset and stored; they move by the same number of days.
--     The journey messages (welcome, outstanding, first day, first week) are
--     not stored anywhere: `lib/workflow/automation/onboarding.ts` counts
--     them from `enrolments.starts_on` at each sweep, so they follow on
--     their own.
--   * Not enrolments at a campus that takes children in by the month (the
--     two Potch sites, Lenganeng Bana, Ramfurwa Bana). Their day is the
--     first school day of the month the family chose, not the term's. A May
--     starter at Potch begins on Monday 3 May, the old Term 2 date, so
--     matching on the date alone would move a child who should not move.
--   * Not offers. An offer is the letter as it was approved
--     (`offers.rendered_html`), and rewriting it would change what a parent
--     was offered. The families who read "11 January" are told by the
--     `term_start_correction` WhatsApp message below instead.
--
-- Moving an enrolment re-saves the student through
-- `enrolments_sync_student_placement`. The child stays `onboarding`, so
-- `crm_on_student_change` writes no outbox event; it only re-syncs the
-- family's lifecycle stage.

do $$
declare
  r record;
  v_intake uuid;
  v_items int;
  v_moved int;
begin
  update public.academic_years
     set starts_on = date '2027-01-14'
   where label = '2027'
     and starts_on = date '2027-01-11';

  for r in
    select * from (values
      (1, date '2027-01-11', date '2027-01-14'),
      (2, date '2027-05-03', date '2027-05-18'),
      (3, date '2027-09-06', date '2027-09-14')
    ) as t(term, old_on, new_on)
  loop
    select i.id into v_intake
      from public.intakes i
      join public.academic_years y on y.id = i.academic_year_id
     where y.label = '2027'
       and i.term = r.term;
    if v_intake is null then
      raise exception 'Term %, 2027 is missing', r.term;
    end if;

    -- The checklist first, while its enrolment still carries the old day to
    -- match on.
    update public.student_onboarding_items soi
       set due_on = soi.due_on + (r.new_on - r.old_on)
      from public.enrolments e
      join public.campuses c on c.id = e.campus_id
     where soi.enrolment_id = e.id
       and e.intake_id = v_intake
       and e.starts_on = r.old_on
       and c.intake_cadence = 'term'
       and soi.due_on is not null;
    get diagnostics v_items = row_count;

    update public.enrolments e
       set starts_on = r.new_on
      from public.campuses c
     where c.id = e.campus_id
       and e.intake_id = v_intake
       and e.starts_on = r.old_on
       and c.intake_cadence = 'term';
    get diagnostics v_moved = row_count;

    update public.intakes
       set starts_on = r.new_on
     where id = v_intake
       and starts_on = r.old_on;

    raise notice 'Term %, 2027: % to %. % enrolment(s) and % checklist due date(s) moved.',
      r.term, r.old_on, r.new_on, v_moved, v_items;
  end loop;
end $$;

-- The proof. The updates above are guarded on the old date, so a term that
-- somebody had already changed by hand is left alone. Fail here rather than
-- leave it disagreeing with the calendar without anybody noticing.
do $$
declare
  v_bad text;
begin
  if not exists (select 1 from public.academic_years where label = '2027' and starts_on = date '2027-01-14') then
    raise exception 'The 2027 academic year does not start on 14 January 2027';
  end if;

  select string_agg(format('%s starts on %s, the calendar says %s', i.label, i.starts_on, t.expected), '; ')
    into v_bad
    from (values (1, date '2027-01-14'), (2, date '2027-05-18'), (3, date '2027-09-14')) as t(term, expected)
    join public.intakes i on i.term = t.term
    join public.academic_years y on y.id = i.academic_year_id and y.label = '2027'
   where i.starts_on <> t.expected;
  if v_bad is not null then
    raise exception '2027 term dates disagree with the school calendar: %', v_bad;
  end if;

  select string_agg(format('enrolment %s (%s) starts on %s', e.id, c.code, e.starts_on), '; ')
    into v_bad
    from public.enrolments e
    join public.campuses c on c.id = e.campus_id
    join public.intakes i on i.id = e.intake_id
    join public.academic_years y on y.id = i.academic_year_id and y.label = '2027'
   where c.intake_cadence = 'term'
     and e.starts_on in (date '2027-01-11', date '2027-05-03', date '2027-09-06');
  if v_bad is not null then
    raise exception 'Enrolments still on an old 2027 term date: %', v_bad;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- The 2027 school holidays
-- ---------------------------------------------------------------------------
--
-- 20260923185115 seeded the statutory 2027 public holidays and left the term
-- breaks out, because "they are a decision the school makes and has not yet
-- sent for 2027". The calendar is that decision. Added here:
--
--   Term 1 mid-term break   Friday 26 February and Monday 1 March
--   Term 1 holiday          Saturday 10 April to Monday 17 May
--   Term 2 mid-term break   Friday 2 July, beside Sir Seretse Khama Day
--   Term 2 holiday          Saturday 14 August to Monday 13 September
--   School holiday          Monday 4 October, after the Botswana Day weekend
--   Term 3 mid-term break   Friday 29 October
--
-- Easter, Labour Day, Ascension, Sir Seretse Khama Day, Presidents' Day and
-- Botswana Day are already closed by that migration and are not repeated.
--
-- These are closed per campus, for the Botswana campuses only. The public
-- holidays were seeded for every campus (`campus_id` null), which closes the
-- two Potch sites in South Africa too. A Botswana mid-term break has even less
-- to do with them, and a five-week Botswana holiday would stop every Potch
-- visit for five weeks. A Botswana campus opened later needs its own rows.
--
-- No session exists on any of these days yet (the generator runs six weeks
-- ahead), so nothing already booked is affected.

do $$
declare
  r record;
  v_open text;
begin
  for r in
    select * from (values
      (date '2027-02-26', date '2027-03-01', 'Term 1 mid-term break'),
      (date '2027-04-10', date '2027-05-17', 'Term 1 holiday'),
      (date '2027-07-02', date '2027-07-02', 'Term 2 mid-term break'),
      (date '2027-08-14', date '2027-09-13', 'Term 2 holiday'),
      (date '2027-10-04', date '2027-10-04', 'School holiday after Botswana Day'),
      (date '2027-10-29', date '2027-10-29', 'Term 3 mid-term break')
    ) as t(starts_on, ends_on, label)
  loop
    insert into public.school_closures (campus_id, starts_on, ends_on, label)
    select c.id, r.starts_on, r.ends_on, r.label
      from public.campuses c
     where c.country = 'BW'
       and not exists (
         select 1 from public.school_closures x
          where x.campus_id = c.id
            and x.starts_on = r.starts_on
            and x.ends_on = r.ends_on
       );

    -- Every day of the range, at every Botswana campus, is closed.
    select format('%s at %s', d::date, c.code)
      into v_open
      from public.campuses c
      cross join generate_series(r.starts_on, r.ends_on, interval '1 day') d
     where c.country = 'BW'
       and not exists (
         select 1 from public.school_closures x
          where (x.campus_id = c.id or x.campus_id is null)
            and d::date between x.starts_on and x.ends_on
       )
     order by d, c.code
     limit 1;
    if v_open is not null then
      raise exception '% is still open, though it falls inside "%"', v_open, r.label;
    end if;
  end loop;
end $$;

-- The end-of-year row's label still said the Term 1 date was to be
-- confirmed. It is confirmed, so the label now says what the row is. Its
-- dates do not change: the office opens on 6 January and staff return on the
-- 7th, and the visits and assessments already published for 11 to 13 January
-- stand.
update public.school_closures
   set label = 'End-of-year holiday'
 where campus_id is null
   and starts_on = date '2026-12-10'
   and ends_on = date '2027-01-10'
   and label = 'End-of-year holiday (Term 1 2027 start date to confirm)';

-- ---------------------------------------------------------------------------
-- Three WhatsApp messages about the dates
-- ---------------------------------------------------------------------------
--
-- For CRM campaigns, so audience 'family'. Inactive until Meta's approval
-- through Zavu is recorded (web/scripts/zavu-templates.mjs --sql ...).
--
--   term_start_correction  to the families who were told 11 January
--   term_dates_2027        the year's term dates, to every Botswana family
--   term_start_reminder    a few days before Term 1, to families with a child
--                          starting or attending
--
-- The dates are in the wording, not in variables. A campaign fills a template
-- with each family's own names and has nowhere to type a date. If a date
-- changes again it needs a new template, which is the right amount of
-- friction before telling every family something different.
--
-- The manned number is in the wording too. 20260922100836 made it a variable
-- because Botswana and Potchefstroom have different manned lines, and that
-- still holds for any message that can reach both. These three are about the
-- Botswana calendar and go only to Botswana families. Every Botswana campus
-- with a number shares +267 72 320 145, and campaigns have no campus_whatsapp
-- to fill a variable with. The updates line itself is not read, so none of
-- them invites a reply to it (20260921115219).
--
-- Each has an inactive email row beside it, as event_reminder does. The
-- coverage suite requires every message template to have an email moment, and
-- a campaign carries its own email wording.

insert into public.message_templates (key, name, language, body_preview, parameters, button_link, link_purpose, is_active, audience)
values
  ('term_start_correction', 'Term dates: Term 1 start corrected', 'en',
   'Hello {{1}}, we need to correct an earlier message from us. Term 1 at Hibiscus starts on Thursday 14 January 2027, not on 11 January. We are sorry for the mistake. If you have a question, please message us on +267 72 320 145 and we will help.',
   array['parent_first_name'], false, 'family', false, 'family'),
  ('term_dates_2027', 'Term dates: the 2027 calendar', 'en',
   'Hello {{1}}, here are the Hibiscus term dates for 2027. Term 1: 14 January to 9 April. Term 2: 18 May to 13 August. Term 3: 14 September to 3 December. The school office opens on 6 January. Please save these dates. If you have a question, message us on +267 72 320 145 and we will help.',
   array['parent_first_name'], false, 'family', false, 'family'),
  ('term_start_reminder', 'Term dates: Term 1 starts soon', 'en',
   'Hello {{1}}, school starts on Thursday 14 January. We look forward to seeing {{2}} at {{3}}. If you need anything before then, message us on +267 72 320 145 and we will help.',
   array['parent_first_name','student_names','campus'], false, 'family', false, 'family')
on conflict (key) do nothing;

insert into public.email_templates (key, version, name, description, subject, body_text, body_html, allowed_variables, is_active, audience)
values
  ('term_start_correction', 1, 'Term dates: Term 1 start corrected',
   'The email side of the Term 1 date correction. Campaigns carry their own wording; inactive until an automation needs it.',
   'A correction: Term 1 starts on 14 January 2027',
   E'Dear {{parent_first_name}},\n\nWe need to correct an earlier message from us. Term 1 at Hibiscus starts on Thursday 14 January 2027, not on 11 January.\n\nWe are sorry for the mistake. If you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
   '<p>Dear {{parent_first_name}},</p><p>We need to correct an earlier message from us. Term 1 at Hibiscus starts on <strong>Thursday 14 January 2027</strong>, not on 11 January.</p><p>We are sorry for the mistake. If you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>',
   array['parent_first_name'], false, 'family'),
  ('term_dates_2027', 1, 'Term dates: the 2027 calendar',
   'The email side of the 2027 term dates. Campaigns carry their own wording; inactive until an automation needs it.',
   'The Hibiscus term dates for 2027',
   E'Dear {{parent_first_name}},\n\nHere are the Hibiscus term dates for 2027.\n\nTerm 1: 14 January to 9 April\nTerm 2: 18 May to 13 August\nTerm 3: 14 September to 3 December\n\nThe school office opens on 6 January. Please save these dates. If you have a question, message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
   '<p>Dear {{parent_first_name}},</p><p>Here are the Hibiscus term dates for 2027.</p><p>Term 1: 14 January to 9 April<br>Term 2: 18 May to 13 August<br>Term 3: 14 September to 3 December</p><p>The school office opens on 6 January. Please save these dates. If you have a question, message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>',
   array['parent_first_name'], false, 'family'),
  ('term_start_reminder', 1, 'Term dates: Term 1 starts soon',
   'The email side of the reminder before Term 1. Campaigns carry their own wording; inactive until an automation needs it.',
   'School starts on Thursday 14 January',
   E'Dear {{parent_first_name}},\n\nSchool starts on Thursday 14 January. We look forward to seeing {{student_names}} at {{campus}}.\n\nIf you need anything before then, message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
   '<p>Dear {{parent_first_name}},</p><p>School starts on <strong>Thursday 14 January</strong>. We look forward to seeing {{student_names}} at {{campus}}.</p><p>If you need anything before then, message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>',
   array['parent_first_name','student_names','campus'], false, 'family')
on conflict do nothing;
