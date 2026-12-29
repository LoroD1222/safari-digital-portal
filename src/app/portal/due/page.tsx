import type { Metadata } from "next";
import { requireTeam } from "@/lib/auth";
import { monthBounds } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/supabase/all-rows";
import { planProgress } from "@/lib/content";
import { teamPeople } from "@/lib/team";
import { nowMs } from "@/lib/calls";
import { addMonths } from "@/lib/seo-plan";
import { progressOf, type Extra } from "@/lib/team-tasks";
import type { DevTask } from "@/lib/dev-tasks";
import type { ContentItem } from "@/lib/types";
import { EmptyState, PageHeader } from "@/components/ui";
import { DueView, type DueTask } from "./due-view";

export const metadata: Metadata = { title: "Due this month" };

// What each client is due in a month, and how far it is. Used by /admin/due, /dev/due and /portal/due.
export default async function DuePage(props: PageProps<"/portal/due">) {
  const viewer = await requireTeam();
  const sp = await props.searchParams;
  const now = nowMs();
  const thisMonth = monthBounds(0, new Date(now + 3 * 3600e3)).start;
  const month = typeof sp.month === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(sp.month) ? `${sp.month}-01` : thisMonth;
  const next = addMonths(month, 1);
  const supabase = await createClient();
  const admin = createAdminClient();
  const [tasks, late, clients, extras, content, team] = await Promise.all([
    allRows<DevTask>((f, t) => supabase.from("dev_tasks").select("*").eq("month", month).order("due_date").order("id").range(f, t)),
    // Still open from earlier months.
    month === thisMonth
      ? allRows<DevTask>((f, t) => supabase.from("dev_tasks").select("*").lt("month", month).neq("status", "done").order("month").order("id").range(f, t))
      : { data: [] as DevTask[], error: null },
    admin.from("clients").select("id, name, account_status, is_internal").order("name"),
    supabase.from("client_monthly").select("*").order("created_at"),
    allRows<Pick<ContentItem, "client_id" | "kind" | "status" | "published_at">>((f, t) => admin.from("content_items").select("client_id, kind, status, published_at")
      .eq("status", "published").gte("published_at", month).lt("published_at", next).order("id").range(f, t)),
    teamPeople(),
  ]);
  if (tasks.error) {
    return (
      <>
        <PageHeader title="Due this month" />
        <EmptyState title="Almost ready" body={/month|schema cache/.test(tasks.error.message) ? "Run 0049_team_tasks.sql in Supabase (SQL Editor), then reload this page." : tasks.error.message} />
      </>
    );
  }
  const names = new Map(team.map((m) => [m.id, m.name]));
  const view = (t: DevTask): DueTask => ({
    id: t.id, client_id: t.client_id, title: t.title, area: t.area ?? "dev", status: t.status, due_date: t.due_date, month: t.month ?? month,
    source_key: t.source_key ?? null, who: t.assignee ? names.get(t.assignee) ?? "Someone" : null,
    // Published content counts for its own month only.
    ...progressOf(t, t.month === month ? planProgress(content.data.filter((c) => c.client_id === t.client_id), month, next) : undefined),
  });
  return (
    <DueView
      now={now} month={month} thisMonth={thisMonth} isAdmin={viewer.role === "admin"}
      label={new Date(`${month}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}
      prev={addMonths(month, -1).slice(0, 7)} next={next.slice(0, 7)}
      clients={(clients.data ?? []).filter((c) => !c.is_internal).map((c) => ({ id: c.id as string, name: c.name as string, active: c.account_status === "active" }))}
      tasks={tasks.data.map(view)} late={late.data.map(view)} extras={(extras.data ?? []) as Extra[]}
    />
  );
}
