-- The 2027 first days, as the school confirmed them on 17 December 2026.
--
-- 20261216073857 moved Term 1 to Thursday 14 January 2027 and asked that
-- nobody "correct" it to the 13th from the printed calendar without asking.
-- The school has now asked for the 13th, and has given the first day for each
-- kind of campus:
--
--   Block 7 and Broadhurst (primary and secondary)   Wednesday 13 January 2027
--   Phase 2, Phase 4, Sarona City and Village
--   (the Gaborone pre-schools)                       Wednesday 13 January 2027
--   Ramfurwa Bana (tlokweng) and Lenganeng Bana      Wednesday 6 January 2027
--   Potch and Potch South                            Wednesday 6 January 2027
--
-- The first six take children in by the term, so their day is the Term 1
-- intake's. The last four take children in by the month, so their day is
-- the first school day of January, which `firstSchoolDay`
-- (web/lib/start-month.ts) works out.
--
-- ---------------------------------------------------------------------------
-- The 1 January starts
-- ---------------------------------------------------------------------------
--
-- `firstSchoolDay` used to skip weekends and nothing else, and every January
-- opens on New Year's Day. Nine children at Potch, Potch South and Ramfurwa
-- Bana were enrolled to start on Friday 1 January 2027, and their families'
-- welcome emails say so. The function now also skips the days
-- `school_closures` closes the campus, so the closures have to say when each
-- campus opens:
--
--   * The school-wide end-of-year holiday now ends on Tuesday 5 January,
--     not Sunday 10 January. The by-month campuses open on the 6th.
--   * The by-term campuses keep 6 to 10 January closed in a row of their
--     own. Nothing changes for them: no visits or assessments before the
--     11th, as before, and the ones already published for 11 to 13 January
--     stand.
--
-- The nine enrolments move to 6 January with their checklist due dates, and
-- their families are tagged `start-date-6-january-2027` so that the
-- `month_start_correction` campaign below reaches exactly them. A rule on
-- campus and status would also reach the three Potch families whose children
-- started in November and are still onboarding.
--
-- ---------------------------------------------------------------------------
-- The Bana school holidays
-- ---------------------------------------------------------------------------
--
-- 20261216073857 closed every Botswana campus for the 2027 mid-term breaks
-- and term holidays. That came from "the pre-schools follow the same dates as
-- the schools", read as covering the two Bana centres. It did not: they open
-- on 6 January, a week before the schools, while the schools are still on
-- holiday. With the first day now skipping closures, those rows would have
-- told a family choosing May at Ramfurwa Bana that the child starts on
-- 18 May, and stopped every Bana visit for five weeks. They are removed for
-- the two Bana centres only. The public holidays, school-wide since
-- 20260923185115, still close them. If the school says Bana does close in the
-- school holidays, put the rows back in a new migration.
--
-- ---------------------------------------------------------------------------
-- What moves, and what deliberately does not
-- ---------------------------------------------------------------------------
--
--   * The 2027 academic year and the Term 1 intake: 14 to 13 January.
--   * Every enrolment on 14 January at a by-term campus, and every one on
--     1 January at a by-month campus, with the checklist due dates
--     `open_student_onboarding()` stored as first day + offset. The journey
--     messages are counted from `enrolments.starts_on` at each sweep, so they
--     follow on their own.
--   * The start date of a letter that has not been approved yet. Approval
--     renders the letter again (`approveOffer`), so it will say the new day,
--     but it does not write `offers.start_date`; the two should agree.
--   * Not a letter already sent. `offers.rendered_html` is what the parent
--     was offered. The families who read "11 January" get the
--     `term_start_correction` message instead.
--
-- Moving an enrolment re-saves the student through
-- `enrolments_sync_student_placement`. The child stays `onboarding`, so
-- `crm_on_student_change` writes no outbox event.

do $$
declare
  v_intake uuid;
  v_items int;
  v_moved int;
  v_tagged int;
  v_letters int;
begin
  select i.id into v_intake
    from public.intakes i
    join public.academic_years y on y.id = i.academic_year_id
   where y.label = '2027'
     and i.term = 1;
  if v_intake is null then
    raise exception 'Term 1, 2027 is missing';
  end if;

  update public.academic_years
     set starts_on = date '2027-01-13'
   where label = '2027'
     and starts_on = date '2027-01-14';

  update public.intakes
     set starts_on = date '2027-01-13'
   where id = v_intake
     and starts_on = date '2027-01-14';

  -- By term: 14 January to 13 January. The checklist first, while its
  -- enrolment still carries the old day to match on.
  update public.student_onboarding_items soi
     set due_on = soi.due_on - 1
    from public.enrolments e
    join public.campuses c on c.id = e.campus_id
   where soi.enrolment_id = e.id
     and e.intake_id = v_intake
     and e.starts_on = date '2027-01-14'
     and c.intake_cadence = 'term'
     and soi.due_on is not null;
  get diagnostics v_items = row_count;

  update public.enrolments e
     set starts_on = date '2027-01-13'
    from public.campuses c
   where c.id = e.campus_id
     and e.intake_id = v_intake
     and e.starts_on = date '2027-01-14'
     and c.intake_cadence = 'term';
  get diagnostics v_moved = row_count;
  raise notice 'By term: % enrolment(s) and % checklist due date(s) moved to 13 January.', v_moved, v_items;

  -- By month: 1 January to 6 January. Tag the families first, while the
  -- enrolment still says 1 January.
  update public.families f
     set tags = array_append(coalesce(f.tags, '{}'), 'start-date-6-january-2027')
   where not ('start-date-6-january-2027' = any (coalesce(f.tags, '{}')))
     and exists (
       select 1
         from public.students s
         join public.enrolments e on e.student_id = s.id
         join public.campuses c on c.id = e.campus_id
        where s.family_id = f.id
          and e.starts_on = date '2027-01-01'
          and c.intake_cadence = 'month'
     );
  get diagnostics v_tagged = row_count;

  update public.student_onboarding_items soi
     set due_on = soi.due_on + 5
    from public.enrolments e
    join public.campuses c on c.id = e.campus_id
   where soi.enrolment_id = e.id
     and e.starts_on = date '2027-01-01'
     and c.intake_cadence = 'month'
     and soi.due_on is not null;
  get diagnostics v_items = row_count;

  update public.enrolments e
     set starts_on = date '2027-01-06'
    from public.campuses c
   where c.id = e.campus_id
     and e.starts_on = date '2027-01-01'
     and c.intake_cadence = 'month';
  get diagnostics v_moved = row_count;
  raise notice 'By month: % enrolment(s) and % checklist due date(s) moved to 6 January; % family(ies) tagged.', v_moved, v_items, v_tagged;

  -- Letters not yet approved.
  update public.offers o
     set start_date = case c.intake_cadence when 'term' then date '2027-01-13' else date '2027-01-06' end
    from public.applications a
    join public.campuses c on c.id = a.campus_id
   where a.id = o.application_id
     and o.status in ('draft', 'pending_approval')
     and ((c.intake_cadence = 'term' and o.start_date = date '2027-01-14')
       or (c.intake_cadence = 'month' and o.start_date = date '2027-01-01'));
  get diagnostics v_letters = row_count;
  raise notice '% unapproved letter(s) given the new start date.', v_letters;
end $$;

-- The closures.
update public.school_closures
   set ends_on = date '2027-01-05'
 where campus_id is null
   and starts_on = date '2026-12-10'
   and ends_on = date '2027-01-10'
   and label = 'End-of-year holiday';

insert into public.school_closures (campus_id, starts_on, ends_on, label)
select c.id, date '2027-01-06', date '2027-01-10', 'End-of-year holiday'
  from public.campuses c
 where c.intake_cadence = 'term'
   and not exists (
     select 1 from public.school_closures x
      where x.campus_id = c.id
        and x.starts_on = date '2027-01-06'
        and x.ends_on = date '2027-01-10'
   );

delete from public.school_closures x
 using public.campuses c
 where c.id = x.campus_id
   and c.intake_cadence = 'month'
   and c.country = 'BW'
   and (x.starts_on, x.ends_on, x.label) in (
     (date '2027-02-26', date '2027-03-01', 'Term 1 mid-term break'),
     (date '2027-04-10', date '2027-05-17', 'Term 1 holiday'),
     (date '2027-07-02', date '2027-07-02', 'Term 2 mid-term break'),
     (date '2027-08-14', date '2027-09-13', 'Term 2 holiday'),
     (date '2027-10-04', date '2027-10-04', 'School holiday after Botswana Day'),
     (date '2027-10-29', date '2027-10-29', 'Term 3 mid-term break')
   );

-- ---------------------------------------------------------------------------
-- The WhatsApp messages say the new day
-- ---------------------------------------------------------------------------
--
-- The three term messages from 20261216073857 have not been sent or submitted
-- to Meta (no `zavu_template_id`), so their wording is corrected where it is
-- rather than in a second set of keys. The update is guarded on that: wording
-- Meta has already approved under an id cannot change underneath it, and the
-- proof below fails instead.
--
-- They are for the six by-term campuses. The by-month campuses open on
-- 6 January and have their own message for the nine families told 1 January.
--
-- The correction still says "not on 11 January", because that is the date
-- the welcome emails and offer letters gave. One sent letter (Village) says
-- 14 January; that family is better phoned than sent a message naming two
-- wrong dates.

update public.message_templates set body_preview = 'Hello {{1}}, we need to correct an earlier message from us. Term 1 at Hibiscus starts on Wednesday 13 January 2027, not on 11 January. We are sorry for the mistake. If you have a question, please message us on +267 72 320 145 and we will help.'
 where key = 'term_start_correction' and zavu_template_id is null;
update public.message_templates set body_preview = 'Hello {{1}}, here are the Hibiscus term dates for 2027. Term 1: 13 January to 9 April. Term 2: 18 May to 13 August. Term 3: 14 September to 3 December. The school office opens on 6 January. Please save these dates. If you have a question, message us on +267 72 320 145 and we will help.'
 where key = 'term_dates_2027' and zavu_template_id is null;
update public.message_templates set body_preview = 'Hello {{1}}, school starts on Wednesday 13 January. We look forward to seeing {{2}} at {{3}}. If you need anything before then, message us on +267 72 320 145 and we will help.'
 where key = 'term_start_reminder' and zavu_template_id is null;

update public.email_templates set
  subject = 'A correction: Term 1 starts on 13 January 2027',
  body_text = E'Dear {{parent_first_name}},\n\nWe need to correct an earlier message from us. Term 1 at Hibiscus starts on Wednesday 13 January 2027, not on 11 January.\n\nWe are sorry for the mistake. If you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
  body_html = '<p>Dear {{parent_first_name}},</p><p>We need to correct an earlier message from us. Term 1 at Hibiscus starts on <strong>Wednesday 13 January 2027</strong>, not on 11 January.</p><p>We are sorry for the mistake. If you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>'
 where key = 'term_start_correction' and version = 1 and not is_active;
update public.email_templates set
  body_text = E'Dear {{parent_first_name}},\n\nHere are the Hibiscus term dates for 2027.\n\nTerm 1: 13 January to 9 April\nTerm 2: 18 May to 13 August\nTerm 3: 14 September to 3 December\n\nThe school office opens on 6 January. Please save these dates. If you have a question, message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
  body_html = '<p>Dear {{parent_first_name}},</p><p>Here are the Hibiscus term dates for 2027.</p><p>Term 1: 13 January to 9 April<br>Term 2: 18 May to 13 August<br>Term 3: 14 September to 3 December</p><p>The school office opens on 6 January. Please save these dates. If you have a question, message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>'
 where key = 'term_dates_2027' and version = 1 and not is_active;
update public.email_templates set
  subject = 'School starts on Wednesday 13 January',
  body_text = E'Dear {{parent_first_name}},\n\nSchool starts on Wednesday 13 January. We look forward to seeing {{student_names}} at {{campus}}.\n\nIf you need anything before then, message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
  body_html = '<p>Dear {{parent_first_name}},</p><p>School starts on <strong>Wednesday 13 January</strong>. We look forward to seeing {{student_names}} at {{campus}}.</p><p>If you need anything before then, message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>'
 where key = 'term_start_reminder' and version = 1 and not is_active;

-- The correction for the nine by-month families. The number is the campus's
-- own phone, a variable, because Potch and Ramfurwa Bana answer on different
-- lines; both of those phones are the campus's manned WhatsApp number too.
-- Lenganeng Bana has no phone on file, and none of the nine is there.
insert into public.message_templates (key, name, language, body_preview, parameters, button_link, link_purpose, is_active, audience)
values
  ('month_start_correction', 'Start date: 1 January corrected to 6 January', 'en',
   'Hello {{1}}, we need to correct an earlier message from us. {{2}} starts at {{3}} on Wednesday 6 January 2027, not on Friday 1 January. We are sorry for the mistake. If you have a question, please call or message us on {{4}} and we will help.',
   array['parent_first_name','student_names','campus','campus_phone'], false, 'family', false, 'family')
on conflict (key) do nothing;

insert into public.email_templates (key, version, name, description, subject, body_text, body_html, allowed_variables, is_active, audience)
values
  ('month_start_correction', 1, 'Start date: 1 January corrected to 6 January',
   'The email side of the correction for the by-month families told 1 January 2027. Campaigns carry their own wording; inactive until an automation needs it.',
   'A correction: the first day is Wednesday 6 January 2027',
   E'Dear {{parent_first_name}},\n\nWe need to correct an earlier message from us. {{student_names}} starts at {{campus}} on Wednesday 6 January 2027, not on Friday 1 January.\n\nWe are sorry for the mistake. If you have a question, please call or message us on {{campus_phone}} and we will help.\n\nWarm regards,\nThe Hibiscus Team',
   '<p>Dear {{parent_first_name}},</p><p>We need to correct an earlier message from us. {{student_names}} starts at {{campus}} on <strong>Wednesday 6 January 2027</strong>, not on Friday 1 January.</p><p>We are sorry for the mistake. If you have a question, please call or message us on {{campus_phone}} and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>',
   array['parent_first_name','student_names','campus','campus_phone'], false, 'family')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The proof
-- ---------------------------------------------------------------------------
--
-- Everything above is guarded on the old value, so a row somebody had already
-- changed by hand is left alone. Fail here rather than leave it disagreeing
-- with what the school said without anybody noticing.
do $$
declare
  v_bad text;
begin
  if not exists (select 1 from public.academic_years where label = '2027' and starts_on = date '2027-01-13') then
    raise exception 'The 2027 academic year does not start on 13 January 2027';
  end if;

  select string_agg(format('%s starts on %s, the school says %s', i.label, i.starts_on, t.expected), '; ')
    into v_bad
    from (values (1, date '2027-01-13'), (2, date '2027-05-18'), (3, date '2027-09-14')) as t(term, expected)
    join public.intakes i on i.term = t.term
    join public.academic_years y on y.id = i.academic_year_id and y.label = '2027'
   where i.starts_on <> t.expected;
  if v_bad is not null then
    raise exception '2027 term dates disagree with the school: %', v_bad;
  end if;

  select string_agg(format('enrolment %s (%s) starts on %s', e.id, c.code, e.starts_on), '; ')
    into v_bad
    from public.enrolments e
    join public.campuses c on c.id = e.campus_id
   where (c.intake_cadence = 'term' and e.starts_on in (date '2027-01-11', date '2027-01-14'))
      or (c.intake_cadence = 'month' and e.starts_on = date '2027-01-01');
  if v_bad is not null then
    raise exception 'Enrolments still on an old January 2027 date: %', v_bad;
  end if;

  -- No child at a by-month campus is due to start on a weekend or on a day
  -- the campus is shut. This is the 1 January bug, checked for every start
  -- still ahead rather than only for the nine.
  select string_agg(format('enrolment %s (%s) starts on %s', e.id, c.code, e.starts_on), '; ')
    into v_bad
    from public.enrolments e
    join public.campuses c on c.id = e.campus_id
   where c.intake_cadence = 'month'
     and e.starts_on >= date '2026-12-17'
     and (extract(isodow from e.starts_on) in (6, 7)
       or exists (
         select 1 from public.school_closures x
          where (x.campus_id = c.id or x.campus_id is null)
            and e.starts_on between x.starts_on and x.ends_on
       ));
  if v_bad is not null then
    raise exception 'A by-month start falls on a weekend or a closed day: %', v_bad;
  end if;

  -- Each campus opens on the day the school gave, and not before.
  select string_agg(c.code, ', ')
    into v_bad
    from public.campuses c
   where exists (
           select 1 from public.school_closures x
            where (x.campus_id = c.id or x.campus_id is null)
              and (case c.intake_cadence when 'term' then date '2027-01-13' else date '2027-01-06' end) between x.starts_on and x.ends_on
         )
      or not exists (
           select 1 from public.school_closures x
            where (x.campus_id = c.id or x.campus_id is null)
              and (case c.intake_cadence when 'term' then date '2027-01-08' else date '2027-01-05' end) between x.starts_on and x.ends_on
         );
  if v_bad is not null then
    raise exception 'These campuses do not open on their confirmed first day in January 2027: %', v_bad;
  end if;

  select string_agg(key, ', ')
    into v_bad
    from public.message_templates
   where key in ('term_start_correction', 'term_dates_2027', 'term_start_reminder')
     and (body_preview not like '%13 January%' or body_preview like '%14 January%');
  if v_bad is not null then
    raise exception 'These messages still give the old Term 1 date (approved by Meta already?): %', v_bad;
  end if;

  select string_agg(key, ', ')
    into v_bad
    from public.email_templates
   where key in ('term_start_correction', 'term_dates_2027', 'term_start_reminder')
     and (body_text not like '%13 January%' or body_text like '%14 January%' or subject like '%14 January%');
  if v_bad is not null then
    raise exception 'These emails still give the old Term 1 date: %', v_bad;
  end if;
end $$;
