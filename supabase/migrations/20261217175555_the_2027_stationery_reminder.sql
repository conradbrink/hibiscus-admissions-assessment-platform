-- The 2027 stationery reminder.
--
-- The school asked on 17 December 2026 to remind families that the 2027
-- stationery can be bought from BMS, at https://bmsonline.co.bw/schools.
-- BMS lists the packs under "Hibiscus Schools": Reception, Standard 1 to 4,
-- Standard 6 and 7, and Forms 1 to 5 (there was no Standard 5 pack that day).
-- The same "Filter by School" list has a "Broadhurst Primary School", which
-- is not ours, so the wording names the box to tick.
--
-- Hibiscus calls the primary years Stage 1 to 7 and BMS calls them Std 1 to
-- 7, so the message says so in one sentence. "Your child's grade for 2027"
-- because a Stage 7 child this year buys the Form 1 pack.
--
-- For a CRM campaign, so audience 'family', inactive until Meta's approval
-- through Zavu is recorded (web/scripts/zavu-templates.mjs --sql ...). It is
-- its own template rather than a line in the term messages, so those could go
-- to Meta before the link was known. The link and the Botswana number are in
-- the wording, as in 20261216073857: BMS is in Gaborone, so this goes only to
-- Botswana families, and campaigns have no campus_whatsapp to fill.
--
-- The email row beside it is inactive, for the coverage suite; a campaign
-- carries its own email wording.

insert into public.message_templates (key, name, language, body_preview, parameters, button_link, link_purpose, is_active, audience)
values
  ('stationery_2027', 'Stationery: the 2027 packs at BMS', 'en',
   'Hello {{1}}, the 2027 stationery packs for {{2}} are now on sale at BMS. Go to https://bmsonline.co.bw/schools, tick Hibiscus Schools under Filter by School, then choose your child''s grade for 2027. On the BMS site, Stage 1 is called Std 1. If you have a question, message us on +267 72 320 145 and we will help.',
   array['parent_first_name','student_names'], false, 'family', false, 'family')
on conflict (key) do nothing;

insert into public.email_templates (key, version, name, description, subject, body_text, body_html, allowed_variables, is_active, audience)
values
  ('stationery_2027', 1, 'Stationery: the 2027 packs at BMS',
   'The email side of the 2027 stationery reminder. Campaigns carry their own wording; inactive until an automation needs it.',
   'The 2027 stationery packs are on sale at BMS',
   E'Dear {{parent_first_name}},\n\nThe 2027 stationery packs for {{student_names}} are now on sale at BMS.\n\n1. Go to https://bmsonline.co.bw/schools\n2. Under Filter by School, tick Hibiscus Schools.\n3. Choose your child''s grade for 2027.\n\nOn the BMS site, Stage 1 is called Std 1, Stage 2 is Std 2, and so on.\n\nIf you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.\n\nWarm regards,\nThe Hibiscus Team',
   '<p>Dear {{parent_first_name}},</p><p>The 2027 stationery packs for {{student_names}} are now on sale at BMS.</p><ol><li>Go to <a href="https://bmsonline.co.bw/schools">bmsonline.co.bw/schools</a></li><li>Under <strong>Filter by School</strong>, tick <strong>Hibiscus Schools</strong>.</li><li>Choose your child''s grade for 2027.</li></ol><p>On the BMS site, Stage 1 is called Std 1, Stage 2 is Std 2, and so on.</p><p>If you have a question, please message us on WhatsApp on +267 72 320 145 and we will help.</p><p>Warm regards,<br>The Hibiscus Team</p>',
   array['parent_first_name','student_names'], false, 'family')
on conflict do nothing;

do $$
begin
  if not exists (
    select 1 from public.message_templates
     where key = 'stationery_2027'
       and body_preview like '%https://bmsonline.co.bw/schools%'
  ) then
    raise exception 'stationery_2027 is missing or does not carry the BMS link';
  end if;
  if not exists (select 1 from public.email_templates where key = 'stationery_2027') then
    raise exception 'stationery_2027 has no email row, so the coverage suite would refuse it';
  end if;
end $$;
