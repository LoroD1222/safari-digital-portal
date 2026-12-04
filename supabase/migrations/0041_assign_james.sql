-- Safari Digital portal: every dev task goes to James, the developer.
-- Run once in Supabase → SQL Editor, after 0040_developer_role.sql.
-- James = the developer login whose name or email has "james" in it (or the only developer).

create or replace function public.dev_default_assignee()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.profiles
   where role::text = 'developer'
   order by (coalesce(full_name, '') || ' ' || coalesce(email, '')) ilike '%james%' desc, created_at
   limit 1;
$$;

-- New tasks: always assigned to James.
create or replace function public.dev_tasks_assign() returns trigger
language plpgsql security definer set search_path = '' as $$
declare dev uuid := public.dev_default_assignee();
begin
  if dev is not null then new.assignee := dev; end if;
  return new;
end;
$$;
drop trigger if exists dev_tasks_assign on public.dev_tasks;
create trigger dev_tasks_assign before insert on public.dev_tasks for each row execute function public.dev_tasks_assign();

-- Tasks that already exist: give them all to James too.
update public.dev_tasks set assignee = public.dev_default_assignee() where public.dev_default_assignee() is not null;
