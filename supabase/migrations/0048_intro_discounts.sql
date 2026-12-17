-- Safari Digital portal: a separate marketing discount for a client's first, second and third month.
-- Stored as [{type, value}, {type, value}, {type, value}] for months 1–3 from "Paying since".
-- Run once in Supabase → SQL Editor, after 0047_landing_addon.sql.

alter table public.client_private add column if not exists intro_discounts jsonb;
