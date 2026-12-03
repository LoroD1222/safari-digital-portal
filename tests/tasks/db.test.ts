// Dev tasks: only admins and Safari Digital's own team can see or change them.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const DIR = join(__dirname, "../../supabase/migrations");
const SD = "00000000-0000-0000-0000-0000000000c1", GT = "00000000-0000-0000-0000-0000000000c2";
const DEV = "00000000-0000-0000-0000-0000000000d1", ADMIN = "00000000-0000-0000-0000-0000000000d2", CLIENT = "00000000-0000-0000-0000-0000000000d3";
let db: PGlite;
const as = async (u: string | null) => db.exec(u ? `set role authenticated; set test.uid = '${u}';` : `reset role; set test.uid = '';`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    create publication supabase_realtime;
    grant usage on schema public, auth, storage to authenticated;
  `);
  for (const f of readdirSync(DIR).filter((x) => x.endsWith(".sql")).sort()) await db.exec(readFileSync(join(DIR, f), "utf8"));
  await db.exec(`
    grant select, insert, update, delete on all tables in schema public to authenticated;
    insert into public.clients (id, name, is_internal) values ('${SD}', 'Safari Digital (internal)', true), ('${GT}', 'Golden Trips', false);
    insert into auth.users (id, email) values ('${DEV}', 'dev@x.com'), ('${ADMIN}', 'admin@x.com'), ('${CLIENT}', 'gt@x.com');
    insert into public.profiles (id, email, role, client_id) values ('${DEV}', 'dev@x.com', 'client', '${SD}'), ('${ADMIN}', 'admin@x.com', 'admin', null), ('${CLIENT}', 'gt@x.com', 'client', '${GT}')
      on conflict (id) do update set role = excluded.role, client_id = excluded.client_id;
  `);
});

describe("dev tasks access", () => {
  it("the team and admins can work on tasks", async () => {
    await as(ADMIN);
    await db.exec(`insert into public.dev_tasks (client_id, kind, title, assignee) values ('${GT}', 'project', 'New website', '${DEV}')`);
    await as(DEV);
    const [t] = (await db.query<{ id: string }>(`select id from public.dev_tasks`)).rows;
    expect(t).toBeTruthy();
    await db.exec(`insert into public.dev_task_items (task_id, label) values ('${t.id}', 'Build pages');
      update public.dev_tasks set status = 'review', round = 1 where id = '${t.id}';
      insert into public.dev_task_events (task_id, kind, text, round) values ('${t.id}', 'submitted', 'Ready', 1);`);
    expect((await db.query(`select * from public.dev_task_events`)).rows).toHaveLength(1);
    await as(null);
  });
  it("a client sees nothing and can't add tasks", async () => {
    await as(CLIENT);
    expect((await db.query(`select * from public.dev_tasks`)).rows).toHaveLength(0);
    expect((await db.query(`select * from public.dev_task_events`)).rows).toHaveLength(0);
    await expect(db.exec(`insert into public.dev_tasks (client_id, title) values ('${GT}', 'Sneaky')`)).rejects.toThrow();
    await as(null);
  });
  it("checks status, kind and title", async () => {
    await expect(db.exec(`insert into public.dev_tasks (title, status) values ('x', 'maybe')`)).rejects.toThrow();
    await expect(db.exec(`insert into public.dev_tasks (title, kind) values ('x', 'huge')`)).rejects.toThrow();
    await expect(db.exec(`insert into public.dev_tasks (title) values ('   ')`)).rejects.toThrow();
  });
});
