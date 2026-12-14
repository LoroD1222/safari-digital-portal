-- Safari Digital portal: every website project gets a "Connect Vercel Analytics" step.
-- New "New website" tasks already include it; this adds it to open website projects that exist now.
-- Run once in Supabase → SQL Editor, after 0045_video_followup.sql.

with sites as (
  select t.id from public.dev_tasks t
   where t.kind = 'project' and t.status <> 'done'
     and (t.title ilike '%website%' or exists (select 1 from public.dev_task_items i where i.task_id = t.id and i.label ilike '%sanity%'))
)
insert into public.dev_task_items (task_id, label, position)
select s.id,
       'Connect Vercel Analytics (turn it on in Vercel, add <Analytics /> to the layout, check visits show)',
       coalesce((select max(position) from public.dev_task_items where task_id = s.id), -1) + 1
  from sites s
 where not exists (select 1 from public.dev_task_items i where i.task_id = s.id and i.label ilike '%vercel analytics%');
