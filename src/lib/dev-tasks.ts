// Dev tasks: projects (websites, landing pages) and small fixes for each client,
// sent for review by the developer and approved or sent back by an admin.

import type { Area } from "./team-tasks";

export type TaskKind = "project" | "fix";
export type TaskStatus = "todo" | "doing" | "review" | "changes" | "done";
export type Priority = "low" | "normal" | "high";
export type TaskLink = { label: string; url: string };

export type DevTask = {
  id: string; client_id: string | null; kind: TaskKind; title: string; description: string | null; status: TaskStatus;
  priority: Priority; due_date: string | null; assignee: string | null; round: number; links: TaskLink[];
  created_by: string | null; created_at: string; updated_at: string; done_at: string | null;
  images?: string[];
  area?: Area; month?: string | null; target?: number | null; made?: number; source_key?: string | null; // 0049
};
export type TaskItem = { id: string; task_id: string; label: string; done: boolean; position: number };
export type TaskEvent = {
  id: string; task_id: string; user_id: string | null; kind: "submitted" | "changes" | "approved" | "comment" | "status" | "created";
  text: string | null; link: string | null; round: number | null; created_at: string; images?: string[];
};

// Only pictures this portal uploaded (tasks/<uuid>.<ext> in the dev-task-files bucket).
export const cleanImages = (v: unknown) => (Array.isArray(v) ? v : [])
  .filter((p): p is string => typeof p === "string" && /^tasks\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(p)).slice(0, 8);

export const COLUMNS: { key: TaskStatus; label: string; dot: string; bg: string }[] = [
  { key: "todo", label: "To do", dot: "#8A8FA3", bg: "#F7F8F6" },
  { key: "doing", label: "In progress", dot: "#5B7BE0", bg: "#F5F7FC" },
  { key: "review", label: "Ready for review", dot: "#7B5BD6", bg: "#F6F2FD" },
  { key: "changes", label: "Changes requested", dot: "#E0A458", bg: "#FDF7EF" },
  { key: "done", label: "Done", dot: "#1A6647", bg: "#F2F8F4" },
];
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", doing: "In progress", review: "Ready for review", changes: "Changes requested", done: "Done" };
export const STATUS_TONE: Record<TaskStatus, { bg: string; fg: string }> = {
  todo: { bg: "#F1F2F4", fg: "#4A4F63" }, doing: { bg: "#E8EEFB", fg: "#3450A6" }, review: { bg: "#EDE7FA", fg: "#5B3FA6" },
  changes: { bg: "#FCEBDD", fg: "#9A4A12" }, done: { bg: "#E3F4EA", fg: "#1A6647" },
};
export const PRIORITY_LABEL: Record<Priority, string> = { high: "Urgent", normal: "Normal", low: "Low" };
export const isUrgent = (t: { priority: Priority; status: string }) => t.priority === "high" && t.status !== "done";

// Checklists a new project can start from.
export const TEMPLATES: { key: string; label: string; items: string[] }[] = [
  { key: "website", label: "New website", items: [
    "Content and photos collected from the client",
    "Design: homepage",
    "Design: inner pages (tours, about, contact)",
    "Next.js project set up (GitHub repo + Vercel preview)",
    "Sanity CMS: studio and schemas (pages, tours, blog posts, site settings)",
    "Content entered in Sanity",
    "Pages built from Sanity, updating when content is published",
    "Connect the Safari Digital portal (snippet on every page, enquiry forms send to Inquiries)",
    "Connect Meta tracking (Pixel and Conversions API, Lead event on enquiry)",
    "Connect Vercel Analytics (turn it on in Vercel, add <Analytics /> to the layout, check visits show)",
    "Speed and mobile check",
    "Client invited to Sanity and shown how to edit",
    "Domain connected and launch",
  ] },
  { key: "landing", label: "Landing page", items: ["Copy and offer agreed", "Design", "Build"] },
  { key: "blank", label: "Blank", items: [] },
];

// Tanzania time (EAT, UTC+3) date for "today", overdue and labels.
export const eatToday = (now: number) => new Date(now + 3 * 3600e3).toISOString().slice(0, 10);
export const isOverdue = (t: Pick<DevTask, "due_date" | "status">, now: number) => !!t.due_date && t.status !== "done" && t.due_date < eatToday(now);

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dayLabel(date: string | null, now: number) {
  if (!date) return "No date";
  const today = eatToday(now), tomorrow = eatToday(now + 864e5), yesterday = eatToday(now - 864e5);
  if (date === today) return "Today";
  if (date === tomorrow) return "Tomorrow";
  if (date === yesterday) return "Yesterday";
  const d = new Date(`${date}T12:00:00Z`);
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`;
}
export function whenLabel(iso: string, now: number) {
  const date = eatToday(Date.parse(iso));
  return `${dayLabel(date, now)} ${new Date(Date.parse(iso) + 3 * 3600e3).toISOString().slice(11, 16)}`;
}

// Links pasted as "Staging https://…" or just a URL, one per line.
export function parseLinks(text: string): TaskLink[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).flatMap((l) => {
    const m = l.match(/^(.*?)\s*(https?:\/\/\S+)$/i);
    if (!m) return [];
    let label = m[1].replace(/[:\-–·]+$/, "").trim();
    if (!label) { try { label = new URL(m[2]).hostname.replace(/^www\./, ""); } catch { label = "Link"; } }
    return [{ label: label.slice(0, 60), url: m[2].slice(0, 500) }];
  }).slice(0, 10);
}
export const linksText = (links: TaskLink[]) => links.map((l) => `${l.label} ${l.url}`).join("\n");

// Average number of review rounds for tasks finished in a period.
export function avgRounds(tasks: Pick<DevTask, "status" | "round">[]) {
  const done = tasks.filter((t) => t.status === "done" && t.round > 0);
  return done.length ? done.reduce((s, t) => s + t.round, 0) / done.length : null;
}

export const initials = (name: string) => name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
