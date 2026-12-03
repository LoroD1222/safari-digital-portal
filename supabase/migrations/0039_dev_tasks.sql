-- Safari Digital portal: Dev tasks for Safari Digital's own team.
-- Projects (websites, landing pages) with a checklist, and small fixes. The developer sends a task
-- for review; an admin approves it or asks for changes. Each task is for one client.
-- Run once in Supabase → SQL Editor, after 0038_webhook_status.sql.

-- Admins, or someone on Safari Digital's own (internal) account.
create or replace function public.is_team()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or coalesce(public.is_internal_client(public.my_client_id()), false);
$$;
revoke execute on function public.is_team() from public, anon;
grant execute on function public.is_team() to authenticated;

create table if not exists public.dev_tasks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,      -- the client the work is for
  kind text not null default 'fix' check (kind in ('project', 'fix')),
  title text not null check (length(trim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 10000),
  status text not null default 'todo' check (status in ('todo', 'doing', 'review', 'changes', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  due_date date,
  assignee uuid references public.profiles(id) on delete set null,
  round integer not null default 0,                                     -- times sent for review
  links jsonb not null default '[]'::jsonb,                             -- [{ "label": "Staging", "url": "https://…" }]
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists dev_tasks_status on public.dev_tasks (status, due_date);
create index if not exists dev_tasks_client on public.dev_tasks (client_id);

create table if not exists public.dev_task_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.dev_tasks(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 300),
  done boolean not null default false,
  position integer not null default 0
);
create index if not exists dev_task_items_task on public.dev_task_items (task_id, position);

-- History: sent for review, changes asked, approved, comments, status changes.
create table if not exists public.dev_task_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.dev_tasks(id) on delete cascade,
  user_id uuid default auth.uid(),
  kind text not null check (kind in ('submitted', 'changes', 'approved', 'comment', 'status', 'created')),
  text text check (text is null or length(text) <= 5000),
  link text check (link is null or length(link) <= 500),
  round integer,
  created_at timestamptz not null default now()
);
create index if not exists dev_task_events_task on public.dev_task_events (task_id, created_at);

alter table public.dev_tasks enable row level security;
alter table public.dev_task_items enable row level security;
alter table public.dev_task_events enable row level security;

do $$
declare t text;
begin
  foreach t in array array['dev_tasks', 'dev_task_items', 'dev_task_events'] loop
    execute format('drop policy if exists "Team manages %1$s" on public.%1$I', t);
    execute format('create policy "Team manages %1$s" on public.%1$I for all to authenticated using (public.is_team()) with check (public.is_team())', t);
  end loop;
end $$;
