-- Safari Digital portal: an extra landing page per client, on top of their website package.
-- Its one-time price counts in the admin "Website income" chart, in the month it was built.
-- Run once in Supabase → SQL Editor, after 0046_vercel_analytics_step.sql.

alter table public.client_private add column if not exists landing_fee numeric(12, 2) check (landing_fee >= 0);
alter table public.client_private add column if not exists landing_built_on date;
