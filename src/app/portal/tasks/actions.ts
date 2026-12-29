"use server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { canFinish, isArea, type Area } from "@/lib/team-tasks";
import { TEMPLATES, cleanImages, parseLinks, type Priority, type TaskKind, type TaskStatus } from "@/lib/dev-tasks";

type R<T = object> = ({ ok: true; message?: string } & T) | { ok: false; error: string };

async function ctx() {
  const viewer = await requireTeam();
  return { viewer, isAdmin: viewer.role === "admin", supabase: await createClient() };
}
const migrate = (m: string) => (/'(area|month|target|made)'|team_areas/.test(m) ? "Run 0049_team_tasks.sql in Supabase first." : /dev_task|is_team/.test(m) && /exist|schema cache|function/i.test(m) ? "Run 0039_dev_tasks.sql in Supabase first." : m);
const done = () => { revalidatePath("/portal/tasks"); revalidatePath("/admin/tasks"); revalidatePath("/dev/tasks"); revalidatePath("/portal/due"); revalidatePath("/admin/due"); revalidatePath("/dev/due"); };
const clean = (s: unknown, max: number) => String(s ?? "").trim().slice(0, max) || null;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function event(taskId: string, kind: string, text?: string | null, extra: { link?: string | null; round?: number; images?: string[] } = {}) {
  const supabase = await createClient();
  const images = cleanImages(extra.images);
  await supabase.from("dev_task_events").insert({ task_id: taskId, kind, text: clean(text, 5000), link: clean(extra.link, 500), round: extra.round ?? null, ...(images.length ? { images } : {}) });
}

export type TaskInput = {
  area: Area; kind: TaskKind; client_id: string | null; title: string; description: string; due_date: string; priority: Priority;
  assignee: string | null; links: string; template?: string; images?: string[];
};

function validate(v: TaskInput) {
  const title = clean(v.title, 200);
  if (!title) return { ok: false as const, error: "Give the task a title." };
  if (!v.client_id) return { ok: false as const, error: "Choose the client this task is for." };
  if (v.due_date && !DATE.test(v.due_date)) return { ok: false as const, error: "Pick a valid due date." };
  return {
    ok: true as const,
    row: {
      area: isArea(v.area) ? v.area : "dev", kind: v.kind === "project" ? "project" : "fix", client_id: v.client_id, title, description: clean(v.description, 10000),
      due_date: v.due_date || null, priority: (["low", "normal", "high"] as const).includes(v.priority) ? v.priority : "normal",
      assignee: v.assignee || null, links: parseLinks(v.links ?? ""),
      ...(cleanImages(v.images).length ? { images: cleanImages(v.images) } : {}),
    },
  };
}

export async function createTask(v: TaskInput): Promise<R<{ id: string }>> {
  const { supabase } = await ctx();
  const c = validate(v);
  if (!c.ok) return c;
  const { data, error } = await supabase.from("dev_tasks").insert(c.row).select("id").single();
  if (error || !data) return { ok: false, error: migrate(error?.message ?? "Couldn't add the task.") };
  const id = data.id as string;
  const items = c.row.kind === "project" ? TEMPLATES.find((t) => t.key === v.template)?.items ?? [] : [];
  if (items.length) await supabase.from("dev_task_items").insert(items.map((label, i) => ({ task_id: id, label, position: i })));
  await event(id, "created");
  done();
  return { ok: true, id, message: "Task added." };
}

export async function updateTask(id: string, v: TaskInput): Promise<R> {
  const { supabase } = await ctx();
  const c = validate(v);
  if (!c.ok) return c;
  const { data: before } = await supabase.from("dev_tasks").select("*").eq("id", id).maybeSingle();
  const { kind: _kind, images: added, ...row } = c.row as typeof c.row & { images?: string[] }; // the size of a task doesn't change after it's made
  void _kind;
  // The client is set once; after that it stays.
  if (before?.client_id) Object.assign(row, { client_id: before.client_id });
  // Moved to another area without picking someone: it goes to that area's owner.
  if (before && before.area !== row.area && before.assignee === row.assignee) {
    const { data: a } = await supabase.from("team_areas").select("owner").eq("area", row.area).maybeSingle();
    row.assignee = (a?.owner as string | null) ?? null;
  }
  if (added?.length) Object.assign(row, { images: [...((before?.images as string[] | undefined) ?? []), ...added].slice(0, 20) });
  const { error } = await supabase.from("dev_tasks").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  done();
  return { ok: true, message: "Saved." };
}

// Start working / put back in To do.
export async function setTaskStatus(id: string, status: Extract<TaskStatus, "todo" | "doing">): Promise<R> {
  const { supabase, isAdmin } = await ctx();
  if (status !== "todo" && status !== "doing") return { ok: false, error: "Not allowed." };
  const { data: cur } = await supabase.from("dev_tasks").select("status").eq("id", id).maybeSingle();
  if (!cur) return { ok: false, error: "Task not found." };
  if (cur.status === "done") return { ok: false, error: "This task is done." };
  if (cur.status === "review" && !isAdmin) return { ok: false, error: "It's waiting for review. Lovro will approve it or send it back." };
  const { error } = await supabase.from("dev_tasks").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  await event(id, "status", status === "doing" ? "Moved to In progress" : "Moved to To do");
  done();
  return { ok: true };
}

export async function submitTask(id: string, link: string, note: string, images: string[] = []): Promise<R> {
  const { supabase } = await ctx();
  const url = clean(link, 500);
  if (url && !/^https?:\/\/\S+$/i.test(url)) return { ok: false, error: "The link should start with https://" };
  const { data: t } = await supabase.from("dev_tasks").select("title, round, status, client_id").eq("id", id).maybeSingle();
  if (!t) return { ok: false, error: "Task not found." };
  if (t.status === "done") return { ok: false, error: "This task is already done." };
  const round = (t.round as number) + 1;
  const { error } = await supabase.from("dev_tasks").update({ status: "review", round, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  await event(id, "submitted", note, { link: url, round, images });
  done();
  return { ok: true, message: "Sent for review." };
}

// Finish without a review: admins on any task, sales and marketing on their own.
export async function finishTask(id: string): Promise<R> {
  const { viewer, isAdmin, supabase } = await ctx();
  const { data: t } = await supabase.from("dev_tasks").select("status, round, area, assignee").eq("id", id).maybeSingle();
  if (!t) return { ok: false, error: "Task not found." };
  if (t.status === "done") return { ok: false, error: "This task is already done." };
  if (!canFinish(t as { area: string; assignee: string | null }, viewer.id, isAdmin)) return { ok: false, error: "Send it for review; an admin marks it done." };
  const now = new Date().toISOString();
  const { error } = await supabase.from("dev_tasks").update({ status: "done", done_at: now, updated_at: now }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  await event(id, "status", "Marked it done");
  done();
  return { ok: true, message: "Marked done." };
}

// "2 of 4 made". Starting to count moves the task to In progress.
export async function setMade(id: string, made: number): Promise<R> {
  const { supabase } = await ctx();
  const { data: t } = await supabase.from("dev_tasks").select("status, target").eq("id", id).maybeSingle();
  if (!t?.target) return { ok: false, error: "Task not found." };
  if (t.status === "done") return { ok: false, error: "This task is done." };
  const n = Math.max(0, Math.min(t.target as number, Math.round(Number(made)) || 0));
  const { error } = await supabase.from("dev_tasks").update({ made: n, ...(n > 0 && t.status === "todo" ? { status: "doing" } : {}), updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  done();
  return { ok: true };
}

export async function reviewTask(id: string, decision: "approve" | "changes", feedback: string, images: string[] = []): Promise<R> {
  const { isAdmin, supabase } = await ctx();
  if (!isAdmin) return { ok: false, error: "Only an admin can review tasks." };
  const text = clean(feedback, 5000);
  if (decision === "changes" && !text && !cleanImages(images).length) return { ok: false, error: "Write what needs changing, or add a picture." };
  const { data: t } = await supabase.from("dev_tasks").select("title, round, assignee").eq("id", id).maybeSingle();
  if (!t) return { ok: false, error: "Task not found." };
  const now = new Date().toISOString();
  const { error } = await supabase.from("dev_tasks").update(decision === "approve"
    ? { status: "done", done_at: now, updated_at: now } : { status: "changes", updated_at: now }).eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  await event(id, decision === "approve" ? "approved" : "changes", text, { round: t.round as number, images });
  done();
  return { ok: true, message: decision === "approve" ? "Approved and marked done." : "Feedback saved. They see it on the task." };
}

export async function addComment(id: string, text: string, images: string[] = []): Promise<R> {
  await ctx();
  const t = clean(text, 5000);
  if (!t && !cleanImages(images).length) return { ok: false, error: "Write a comment or add a picture." };
  await event(id, "comment", t, { images });
  done();
  return { ok: true };
}

export async function addItem(taskId: string, label: string): Promise<R> {
  const { supabase } = await ctx();
  const l = clean(label, 300);
  if (!l) return { ok: false, error: "Write the step first." };
  const { data: last } = await supabase.from("dev_task_items").select("position").eq("task_id", taskId).order("position", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("dev_task_items").insert({ task_id: taskId, label: l, position: ((last?.position as number | null) ?? -1) + 1 });
  if (error) return { ok: false, error: migrate(error.message) };
  done();
  return { ok: true };
}

export async function toggleItem(itemId: string, value: boolean): Promise<R> {
  const { supabase } = await ctx();
  const { error } = await supabase.from("dev_task_items").update({ done: value }).eq("id", itemId);
  if (error) return { ok: false, error: error.message };
  done();
  return { ok: true };
}

export async function removeItem(itemId: string): Promise<R> {
  const { supabase } = await ctx();
  const { error } = await supabase.from("dev_task_items").delete().eq("id", itemId);
  if (error) return { ok: false, error: error.message };
  done();
  return { ok: true };
}

export async function deleteTask(id: string): Promise<R> {
  const { isAdmin, supabase } = await ctx();
  if (!isAdmin) return { ok: false, error: "Only an admin can delete tasks." };
  const { error } = await supabase.from("dev_tasks").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  done();
  return { ok: true, message: "Task deleted." };
}
