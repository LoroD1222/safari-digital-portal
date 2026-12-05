-- Safari Digital portal: every website project gets two steps for the developer:
-- connect the Safari Digital portal, and connect Meta tracking.
-- New "New website" tasks already include them; this adds them to website projects that exist now.
-- Run once in Supabase → SQL Editor, after 0041_assign_james.sql.

with sites as (
  select t.id from public.dev_tasks t
   where t.kind = 'project' and t.status <> 'done'
     and (t.title ilike '%website%' or exists (select 1 from public.dev_task_items i where i.task_id = t.id and i.label ilike '%sanity%'))
), steps(label, n) as (
  values ('Connect the Safari Digital portal (snippet on every page, enquiry forms send to Inquiries)', 1),
         ('Connect Meta tracking (Pixel and Conversions API, Lead event on enquiry)', 2)
)
insert into public.dev_task_items (task_id, label, position)
select s.id, st.label, coalesce((select max(position) from public.dev_task_items where task_id = s.id), -1) + st.n
  from sites s cross join steps st
 where not exists (
   select 1 from public.dev_task_items i where i.task_id = s.id
      and (i.label = st.label or (st.n = 2 and i.label ilike '%meta%') or (st.n = 1 and i.label ilike 'connect the safari digital portal%'))
 );
