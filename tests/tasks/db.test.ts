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

describe("developer login", () => {
  it("a developer (no client) can work on tasks, and sees no clients' data", async () => {
    const D2 = "00000000-0000-0000-0000-0000000000d9";
    await db.exec(`insert into auth.users (id, email) values ('${D2}', 'freelancer@x.com');
      insert into public.profiles (id, email, role, client_id) values ('${D2}', 'freelancer@x.com', 'developer', null)
        on conflict (id) do update set role = excluded.role, client_id = null;
      insert into public.dev_tasks (title, images) values ('Landing page', '{tasks/00000000-0000-0000-0000-000000000001.png}');
      insert into public.inquiries (client_id, customer_name, email) values ('${GT}', 'Guest', 'g@x.com');`);
    await as(D2);
    expect((await db.query(`select * from public.dev_tasks where title = 'Landing page'`)).rows).toHaveLength(1);
    await db.exec(`insert into public.dev_task_events (task_id, kind, text, images) select id, 'comment', 'Done', '{tasks/00000000-0000-0000-0000-000000000002.png}' from public.dev_tasks where title = 'Landing page'`);
    expect((await db.query(`select * from public.inquiries`)).rows).toHaveLength(0);
    expect((await db.query(`select * from public.clients`)).rows).toHaveLength(0);
    await as(null);
  });
});

describe("who gets a new task", () => {
  const J = "00000000-0000-0000-0000-0000000000da", Z = "00000000-0000-0000-0000-0000000000db";
  const who = async (title: string) => (await db.query<{ assignee: string | null }>(`select assignee from public.dev_tasks where title = '${title}'`)).rows[0]?.assignee;
  it("the person picked, else the area's owner, else James for dev", async () => {
    await db.exec(`insert into auth.users (id, email) values ('${J}', 'rodrissjames@x.com'), ('${Z}', 'z@x.com');
      insert into public.profiles (id, email, role, full_name) values ('${J}', 'rodrissjames@x.com', 'developer', 'Rodriss James'), ('${Z}', 'z@x.com', 'developer', 'Zenaice')
        on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
      update public.team_areas set owner = '${Z}' where area = 'content';
      insert into public.dev_tasks (title, assignee) values ('Picked', '${ADMIN}');
      insert into public.dev_tasks (title) values ('Fix footer');
      insert into public.dev_tasks (title, area) values ('Write captions', 'content'), ('Call leads', 'sales');`);
    expect(await who("Picked")).toBe(ADMIN);
    expect(await who("Fix footer")).toBe(J);
    expect(await who("Write captions")).toBe(Z);
    expect(await who("Call leads")).toBeNull();
  });
});

describe("monthly client tasks", () => {
  const add = (month: string) => db.query(`insert into public.dev_tasks (client_id, title, area, month, target, source_key) values ('${GT}', 'Ad creatives', 'design', '${month}', 4, 'creatives') returning id`);
  it("are added once a month, and stay deleted when deleted", async () => {
    expect((await add("2027-01-01")).rows).toHaveLength(1);
    expect((await add("2027-01-01")).rows).toHaveLength(0);
    await db.exec(`delete from public.dev_tasks where source_key = 'creatives'`);
    expect((await add("2027-01-01")).rows).toHaveLength(0);
    expect((await add("2027-02-01")).rows).toHaveLength(1);
  });
  it("clients can't see areas or extras; the team can read but not change them", async () => {
    await db.exec(`insert into public.client_monthly (client_id, title, area) values ('${GT}', 'New ad video', 'design')`);
    await as(CLIENT);
    expect((await db.query(`select * from public.client_monthly`)).rows).toHaveLength(0);
    expect((await db.query(`select * from public.team_areas`)).rows).toHaveLength(0);
    await as(DEV);
    expect((await db.query(`select * from public.client_monthly`)).rows).toHaveLength(1);
    await expect(db.exec(`insert into public.client_monthly (client_id, title, area) values ('${GT}', 'x', 'design')`)).rejects.toThrow();
    await as(null);
  });
});

describe("dev tasks access", () => {
  it("the team and admins can work on tasks", async () => {
    await as(ADMIN);
    await db.exec(`insert into public.dev_tasks (client_id, kind, title, assignee) values ('${GT}', 'project', 'New website', '${DEV}')`);
    await as(DEV);
    const [t] = (await db.query<{ id: string }>(`select id from public.dev_tasks where title = 'New website'`)).rows;
    expect(t).toBeTruthy();
    await db.exec(`insert into public.dev_task_items (task_id, label) values ('${t.id}', 'Build pages');
      update public.dev_tasks set status = 'review', round = 1 where id = '${t.id}';
      insert into public.dev_task_events (task_id, kind, text, round) values ('${t.id}', 'submitted', 'Ready', 1);`);
    expect((await db.query(`select * from public.dev_task_events where kind = 'submitted'`)).rows).toHaveLength(1);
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
