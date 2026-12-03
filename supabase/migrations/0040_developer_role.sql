-- Safari Digital portal: a "developer" login that only sees Dev tasks (its own /dev dashboard).
-- Run once in Supabase → SQL Editor, after 0039_dev_tasks.sql.

alter type public.user_role add value if not exists 'developer';

-- Dev tasks are for admins, developers and Safari Digital's own (internal) account.
-- (role::text: the new enum value can't be used directly in the same run that adds it.)
create or replace function public.is_team()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.profiles where id = auth.uid() and role::text = 'developer')
      or coalesce(public.is_internal_client(public.my_client_id()), false);
$$;

-- Pictures on tasks, feedback and comments (screenshots), in a private bucket only the team can use.
alter table public.dev_tasks add column if not exists images text[] not null default '{}';
alter table public.dev_task_events add column if not exists images text[] not null default '{}';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dev-task-files', 'dev-task-files', false, 20971520, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;
drop policy if exists "Team manages dev task files" on storage.objects;
create policy "Team manages dev task files" on storage.objects
  for all to authenticated
  using (bucket_id = 'dev-task-files' and public.is_team())
  with check (bucket_id = 'dev-task-files' and public.is_team());
