import type { Metadata } from "next";
import { requireTeam } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/supabase/all-rows";
import { EmptyState } from "@/components/ui";
import { nowMs } from "@/lib/calls";
import type { DevTask, TaskEvent, TaskItem } from "@/lib/dev-tasks";
import { teamPeople } from "@/lib/team";
import type { Area } from "@/lib/team-tasks";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: "Tasks" };

// Safari Digital's own team: projects and fixes for each client, with review rounds.
export default async function TasksPage(props: PageProps<"/portal/tasks">) {
  const viewer = await requireTeam();
  const sp = await props.searchParams;
  const supabase = await createClient();
  const admin = createAdminClient();
  const [tasks, items, events, clients, team, areas] = await Promise.all([
    allRows<DevTask>((f, t) => supabase.from("dev_tasks").select("*").order("created_at", { ascending: false }).order("id").range(f, t), 10_000),
    allRows<TaskItem>((f, t) => supabase.from("dev_task_items").select("*").order("task_id").order("position").order("id").range(f, t), 50_000),
    allRows<TaskEvent>((f, t) => supabase.from("dev_task_events").select("*").order("created_at", { ascending: false }).order("id").range(f, t), 50_000),
    admin.from("clients").select("id, name, is_internal").order("name"),
    teamPeople(),
    supabase.from("team_areas").select("area, owner"), // empty until 0049 has run
  ]);
  if (tasks.error) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">Tasks</h1>
        <EmptyState title="Tasks are almost ready" body={/dev_task|schema cache/.test(tasks.error.message) ? "Run 0039_dev_tasks.sql in Supabase (SQL Editor), then reload this page." : tasks.error.message} />
      </>
    );
  }
  // Pictures: short-lived private links, made here so the page can show them.
  const paths = [...new Set([...tasks.data.flatMap((t) => t.images ?? []), ...events.data.flatMap((e) => e.images ?? [])])];
  const imageUrls: Record<string, string> = {};
  for (let i = 0; i < paths.length; i += 100) {
    const { data } = await admin.storage.from("dev-task-files").createSignedUrls(paths.slice(i, i + 100), 60 * 60 * 6);
    for (const d of data ?? []) if (d.signedUrl && d.path) imageUrls[d.path] = d.signedUrl;
  }
  return (
    <TasksView
      now={nowMs()} me={viewer.id} isAdmin={viewer.role === "admin"}
      tasks={tasks.data} items={items.data} events={events.data}
      clients={(clients.data ?? []).map((c) => ({ id: c.id as string, name: c.is_internal ? "Safari Digital" : (c.name as string) }))}
      team={team} owners={Object.fromEntries((areas.data ?? []).map((a) => [a.area as Area, a.owner as string | null]))} imageUrls={imageUrls}
      openId={typeof sp.open === "string" && /^[0-9a-f-]{36}$/i.test(sp.open) ? sp.open : null}
    />
  );
}
