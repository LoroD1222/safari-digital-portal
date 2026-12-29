-- Safari Digital portal: tasks for the whole team, and what is due for each client every month.
-- Tasks get an area (dev, sales, content, marketing, design). Each area has an owner, who gets its new
-- tasks unless someone else is picked. Every month each client's deliverables are added as tasks.
-- Existing tasks stay as they are (area: dev).
-- Run once in Supabase → SQL Editor, after 0048_intro_discounts.sql.

alter table public.dev_tasks add column if not exists area text not null default 'dev'
  check (area in ('dev', 'sales', 'content', 'marketing', 'design'));
alter table public.dev_tasks add column if not exists month date;                       -- first day of the month it's due for the client
alter table public.dev_tasks add column if not exists target integer check (target between 1 and 200);  -- e.g. 4 ad creatives
alter table public.dev_tasks add column if not exists made integer not null default 0 check (made >= 0);
alter table public.dev_tasks add column if not exists source_key text;                  -- set on tasks the portal added by itself
create index if not exists dev_tasks_month on public.dev_tasks (month, client_id);

-- Who gets new tasks in each area.
create table if not exists public.team_areas (
  area text primary key check (area in ('dev', 'sales', 'content', 'marketing', 'design')),
  owner uuid references public.profiles(id) on delete set null
);

-- Extra things a client gets every month, on top of their package.
create table if not exists public.client_monthly (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  area text not null check (area in ('dev', 'sales', 'content', 'marketing', 'design')),
  qty integer not null default 1 check (qty between 1 and 200),
  due_day integer not null default 31 check (due_day between 1 and 31),
  created_at timestamptz not null default now()
);
create index if not exists client_monthly_client on public.client_monthly (client_id);

-- What was already added, so nothing is added twice and a task you delete stays deleted.
create table if not exists public.monthly_added (
  client_id uuid not null references public.clients(id) on delete cascade,
  month date not null,
  source_key text not null,
  primary key (client_id, month, source_key)
);

alter table public.team_areas enable row level security;
alter table public.client_monthly enable row level security;
alter table public.monthly_added enable row level security;  -- no policies: only the trigger below uses it

drop policy if exists "Team reads areas" on public.team_areas;
create policy "Team reads areas" on public.team_areas for select to authenticated using (public.is_team());
drop policy if exists "Admins manage areas" on public.team_areas;
create policy "Admins manage areas" on public.team_areas for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Team reads monthly extras" on public.client_monthly;
create policy "Team reads monthly extras" on public.client_monthly for select to authenticated using (public.is_team());
drop policy if exists "Admins manage monthly extras" on public.client_monthly;
create policy "Admins manage monthly extras" on public.client_monthly for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Replaces "every task goes to James" (0041): the person picked, else the area's owner.
create or replace function public.dev_tasks_assign() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source_key is not null and new.client_id is not null and new.month is not null then
    insert into public.monthly_added (client_id, month, source_key)
      values (new.client_id, new.month, new.source_key) on conflict do nothing;
    if not found then return null; end if;  -- already added this month
  end if;
  if new.assignee is null then
    select owner into new.assignee from public.team_areas where area = new.area;
  end if;
  if new.assignee is null and new.area = 'dev' then new.assignee := public.dev_default_assignee(); end if;
  return new;
end;
$$;

-- Starting owners, found by name among the team's logins. Change them any time under Tasks → Team.
-- No login yet: the area waits without an owner.
insert into public.team_areas (area, owner)
select a.area, case when a.area = 'dev' then public.dev_default_assignee() else (
  select p.id from public.profiles p
   where (p.role::text in ('admin', 'developer') or public.is_internal_client(p.client_id))
     and case a.area
       when 'content' then (coalesce(p.full_name, '') || ' ' || coalesce(p.email, '')) ilike '%zenaice%'
       when 'sales' then (coalesce(p.full_name, '') || ' ' || coalesce(p.email, '')) ilike '%christine%'
       else p.role::text = 'admin' end
   order by (coalesce(p.full_name, '') || ' ' || coalesce(p.email, '')) ilike '%lovro%' desc, p.created_at
   limit 1) end
  from (values ('dev'), ('sales'), ('content'), ('marketing'), ('design')) a(area)
on conflict (area) do nothing;
