-- Safari Digital portal: landing page projects no longer have these three steps.
-- New landing pages are made without them; this removes them from landing pages that exist now.
-- Run once in Supabase → SQL Editor, after 0042_website_tracking_steps.sql.

delete from public.dev_task_items
 where label in ('Form connected to the portal', 'Facebook pixel / tracking', 'Mobile check and launch');
