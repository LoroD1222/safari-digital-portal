// What Claude can do in the portal from a chat: see tasks, hand them out, and update them.
// Nothing else: no deleting, no inquiries, no contact details, no money. Used by /api/mcp.
import type { SupabaseClient } from "@supabase/supabase-js";
import { eatToday, isOverdue, type DevTask } from "./dev-tasks";
import { AREAS, areaOf, type Area } from "./team-tasks";

export type Named = { id: string; name: string };
export type Client = Named & { internal: boolean; status: string };
export type Ctx = { db: SupabaseClient; now: number; team: Named[]; clients: Client[]; owners: Partial<Record<Area, string | null>> };
export class Unclear extends Error {}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// "zenaice" or "nc" → the one person or client meant. Never guesses between two.
export function pick<T extends Named>(list: T[], said: string, what: string): T {
  const q = norm(said);
  const exact = list.filter((x) => norm(x.name) === q);
  const words = q.split(" ");
  const hits = exact.length ? exact : q ? list.filter((x) => { const w = norm(x.name).split(" "); return words.every((p) => w.some((y) => y.startsWith(p))); }) : [];
  if (hits.length === 1) return hits[0];
  const names = (hits.length ? hits : list).map((x) => x.name).join(", ");
  throw new Unclear(hits.length ? `More than one ${what} matches "${said}": ${names}. Ask which one.` : `No ${what} called "${said}". There is: ${names || "nobody yet"}.`);
}

// The area said, else the one area this person owns.
export function pickArea(c: Pick<Ctx, "owners">, area: Area | undefined, person: Named | null): Area {
  if (area) return area;
  const own = person ? AREAS.filter((a) => c.owners[a.key] === person.id) : [];
  if (own.length === 1) return own[0].key;
  throw new Unclear(own.length ? `${person!.name} covers ${own.map((a) => a.label).join(" and ")}. Say which area.` : "Say which area: dev, sales, content, marketing or design.");
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function day(v: string | undefined) {
  if (!v) return null;
  if (!DATE.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new Unclear(`"${v}" isn't a date. Use YYYY-MM-DD.`);
  return v;
}
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

function show(c: Ctx, t: DevTask) {
  return {
    id: t.id, title: t.title, client: c.clients.find((x) => x.id === t.client_id)?.name ?? null, area: areaOf(t.area).key,
    person: c.team.find((x) => x.id === t.assignee)?.name ?? null, status: t.status, due: t.due_date, overdue: isOverdue(t, c.now),
    urgent: t.priority === "high", ...((t.target ?? 1) > 1 ? { quantity: t.target, made: t.made ?? 0 } : {}),
  };
}

export type ListInput = { client?: string; person?: string; area?: Area; month?: string; include_done?: boolean };
export async function listTasks(c: Ctx, v: ListInput) {
  const client = v.client ? pick(c.clients, v.client, "client") : null;
  const person = v.person ? pick(c.team, v.person, "person") : null;
  let q = c.db.from("dev_tasks").select("*");
  if (client) q = q.eq("client_id", client.id);
  if (person) q = q.eq("assignee", person.id);
  if (v.area) q = q.eq("area", v.area);
  if (v.month) q = q.eq("month", `${v.month}-01`);
  if (!v.include_done) q = q.neq("status", "done");
  const rows = must(await q.order("due_date", { ascending: true, nullsFirst: false }).limit(201)) as DevTask[];
  return { today: eatToday(c.now), tasks: rows.slice(0, 200).map((t) => show(c, t)), ...(rows.length > 200 ? { note: "Only the first 200 are shown. Filter by client, person or month." } : {}) };
}

export type NewTask = { title: string; client: string; person?: string; area?: Area; due?: string; quantity?: number; details?: string; urgent?: boolean };
// All or nothing: one unclear name stops the whole list, so nobody gets half of it.
export async function delegate(c: Ctx, list: NewTask[]) {
  const thisMonth = `${eatToday(c.now).slice(0, 7)}-01`;
  const problems: string[] = [];
  const rows = list.flatMap((v, i) => {
    try {
      const client = pick(c.clients, v.client, "client");
      const person = v.person ? pick(c.team, v.person, "person") : null;
      const area = pickArea(c, v.area, person);
      const due = day(v.due);
      return [{
        client_id: client.id, kind: "fix", title: v.title.trim(), description: v.details?.trim() || null, area,
        assignee: person?.id ?? c.owners[area] ?? null, due_date: due, priority: v.urgent ? "high" : "normal",
        // Client work shows under Due this month, in the month it's due.
        ...(client.internal ? {} : { month: due ? `${due.slice(0, 7)}-01` : thisMonth, target: v.quantity ?? 1 }),
      }];
    } catch (e) {
      if (!(e instanceof Unclear)) throw e;
      problems.push(`${i + 1}. ${v.title}: ${e.message}`);
      return [];
    }
  });
  if (problems.length) throw new Unclear(`Nothing was added.\n${problems.join("\n")}`);

  // The monthly list may already hold it: point to that task instead of adding it twice.
  const open = must(await c.db.from("dev_tasks").select("*").in("client_id", [...new Set(rows.map((r) => r.client_id))]).neq("status", "done")) as DevTask[];
  const same = (r: (typeof rows)[number]) => open.find((t) => t.client_id === r.client_id && norm(t.title) === norm(r.title) && (t.month ?? null) === ("month" in r ? r.month ?? null : null));
  const already = rows.flatMap((r) => { const t = same(r); return t ? [show(c, t)] : []; });
  const fresh = rows.filter((r) => !same(r));
  // One shape for every row, so a mixed list inserts cleanly.
  const added = fresh.length ? must(await c.db.from("dev_tasks").insert(fresh.map((r) => ({ month: null, target: null, ...r }))).select("*")) as DevTask[] : [];
  if (added.length) await c.db.from("dev_task_events").insert(added.map((t) => ({ task_id: t.id, kind: "created", text: "Added from Claude" })));
  return { added: added.map((t) => show(c, t)), ...(already.length ? { already_on_the_board: already, note: "These were not added again. Use update_task to change who does them or when." } : {}) };
}

export type Update = { id: string; person?: string; due?: string; status?: "todo" | "doing" | "done"; urgent?: boolean; title?: string; details?: string; comment?: string };
export async function updateTask(c: Ctx, v: Update) {
  const t = must(await c.db.from("dev_tasks").select("*").eq("id", v.id).maybeSingle()) as DevTask | null;
  if (!t) throw new Unclear("No task with that id. List the tasks first.");
  const person = v.person ? pick(c.team, v.person, "person") : null;
  const due = day(v.due), now = new Date(c.now).toISOString();
  const patch = {
    ...(person ? { assignee: person.id } : {}), ...(due ? { due_date: due } : {}),
    ...(v.status ? { status: v.status, done_at: v.status === "done" ? now : null } : {}),
    ...(v.urgent === undefined ? {} : { priority: v.urgent ? "high" : "normal" }),
    ...(v.title?.trim() ? { title: v.title.trim() } : {}), ...(v.details?.trim() ? { description: v.details.trim() } : {}),
  };
  if (!Object.keys(patch).length && !v.comment?.trim()) throw new Unclear("Say what to change.");
  const row = Object.keys(patch).length ? must(await c.db.from("dev_tasks").update({ ...patch, updated_at: now }).eq("id", t.id).select("*").single()) as DevTask : t;
  const events = [
    ...(v.status && v.status !== t.status ? [{ task_id: t.id, kind: "status", text: v.status === "done" ? "Marked it done from Claude" : `Moved to ${v.status === "doing" ? "In progress" : "To do"} from Claude` }] : []),
    ...(v.comment?.trim() ? [{ task_id: t.id, kind: "comment", text: v.comment.trim() }] : []),
  ];
  if (events.length) must(await c.db.from("dev_task_events").insert(events));
  return show(c, row);
}
