// Tasks for the whole team, and what each client is due every month. Pure helpers.
import { planMonth, type SeoPlan } from "./seo-plan";
import type { Client } from "./types";

export type Area = "dev" | "sales" | "content" | "marketing" | "design";
export const AREAS: { key: Area; label: string; bg: string; fg: string }[] = [
  { key: "dev", label: "Dev", bg: "#E8EEFB", fg: "#3450A6" },
  { key: "sales", label: "Sales", bg: "#FDF3E1", fg: "#8A5A12" },
  { key: "content", label: "Content", bg: "#FCEBDD", fg: "#9A4A12" },
  { key: "marketing", label: "Marketing", bg: "#E3F4EA", fg: "#1A6647" },
  { key: "design", label: "Design", bg: "#EDE7FA", fg: "#5B3FA6" },
];
export const isArea = (v: unknown): v is Area => AREAS.some((a) => a.key === v);
// Tasks from before 0049 have no area: they're dev tasks.
export const areaOf = (v: unknown) => AREAS.find((a) => a.key === v) ?? AREAS[0];

// Work that goes out to a client is checked by an admin first. Sales and marketing finish their own.
export const needsReview = (area: unknown) => !["sales", "marketing"].includes(areaOf(area).key);
export const canFinish = (t: { area?: string | null; assignee: string | null }, me: string, isAdmin: boolean) =>
  isAdmin || (!needsReview(t.area) && t.assignee === me);

export type Extra = { id: string; client_id: string; title: string; area: Area; qty: number; due_day: number };
export type Deliverable = { key: string; title: string; area: Area; qty: number; dueDay: number };

// What every marketing client gets each month. Change it here for everyone; use extras for one client.
export const EVERY_MONTH: Deliverable[] = [
  { key: "ad_video", title: "Ad video", area: "content", qty: 1, dueDay: 10 },
  { key: "statics", title: "Static ads", area: "design", qty: 3, dueDay: 10 },
  { key: "landing_page", title: "Landing page", area: "dev", qty: 1, dueDay: 20 },
];

type DueClient = Pick<Client, "account_status" | "is_internal" | "marketing_package" | "seo_enabled" | "plan_reels" | "plan_posts">;

// What a client gets in a month ("2027-01-01"), from the standard list, content plan, SEO plan and extras.
// The monthly report isn't here: the portal emails it by itself.
export function deliverables(c: DueClient, period: string, seo?: SeoPlan, extras: Extra[] = [], startsOn?: string | null): Deliverable[] {
  if (c.account_status !== "active" || c.is_internal) return [];
  if (startsOn && startsOn.slice(0, 7) > period.slice(0, 7)) return []; // billing hasn't started yet
  const out: Deliverable[] = [];
  if (c.marketing_package) {
    out.push(...EVERY_MONTH);
    if (c.marketing_package !== "growth") out.push({ key: "strategy_call", title: "Monthly strategy call", area: "marketing", qty: 1, dueDay: 7 });
  }
  if (c.plan_reels) out.push({ key: "reels", title: "Reels", area: "content", qty: c.plan_reels, dueDay: 31 });
  if (c.plan_posts) out.push({ key: "posts", title: "Social posts", area: "content", qty: c.plan_posts, dueDay: 31 });
  if (c.seo_enabled) {
    const m = seo ? planMonth(seo, period) : null;
    if (m) {
      if (Number(m.backlinks) > 0) out.push({ key: "backlinks", title: "SEO backlinks", area: "marketing", qty: 1, dueDay: 25 });
      out.push({ key: "seo_log", title: "SEO work and work log", area: "marketing", qty: 1, dueDay: 31 });
    }
  }
  for (const e of extras) out.push({ key: `extra:${e.id}`, title: e.title, area: e.area, qty: e.qty, dueDay: e.due_day });
  return out;
}

// Day 31 in February → the last day of February.
export function dueDate(period: string, day: number) {
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${period.slice(0, 8)}${String(Math.min(Math.max(1, day), last)).padStart(2, "0")}`;
}

// How far one deliverable is. Reels and posts count themselves from published content.
export function progressOf(t: { target?: number | null; made?: number; status: string; source_key?: string | null }, published?: { reels: number; posts: number }) {
  const total = t.target ?? 1;
  if (t.status === "done") return { made: total, total };
  const auto = published && (t.source_key === "reels" ? published.reels : t.source_key === "posts" ? published.posts : null);
  return { made: Math.min(total, auto ?? t.made ?? 0), total };
}
export const countsItself = (key?: string | null) => key === "reels" || key === "posts";
