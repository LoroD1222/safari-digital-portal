import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getPortalContext } from "@/lib/portal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/supabase/all-rows";
import { EmptyState } from "@/components/ui";
import { nowMs } from "@/lib/calls";
import type { DevTask, TaskEvent, TaskItem } from "@/lib/dev-tasks";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: "Dev tasks" };

// Safari Digital's own team: projects and fixes for each client, with review rounds.
export default async function TasksPage(props: PageProps<"/portal/tasks">) {
  const { company, viewer } = await getPortalContext(true);
  if (!company?.is_internal) redirect(viewer.role === "admin" ? "/admin" : "/portal");
  const sp = await props.searchParams;
  const supabase = await createClient();
  const admin = createAdminClient();
  const [tasks, items, events, clients, people] = await Promise.all([
    allRows<DevTask>((f, t) => supabase.from("dev_tasks").select("*").order("created_at", { ascending: false }).order("id").range(f, t), 10_000),
    allRows<TaskItem>((f, t) => supabase.from("dev_task_items").select("*").order("task_id").order("position").order("id").range(f, t), 50_000),
    allRows<TaskEvent>((f, t) => supabase.from("dev_task_events").select("*").order("created_at", { ascending: false }).order("id").range(f, t), 50_000),
    admin.from("clients").select("id, name, is_internal").order("name"),
    // The team: admins and everyone on Safari Digital's own account.
    admin.from("profiles").select("id, full_name, email, role").or(`client_id.eq.${company.id},role.eq.admin`),
  ]);
  if (tasks.error) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">Dev tasks</h1>
        <EmptyState title="Dev tasks are almost ready" body={/dev_task|schema cache/.test(tasks.error.message) ? "Run 0039_dev_tasks.sql in Supabase (SQL Editor), then reload this page." : tasks.error.message} />
      </>
    );
  }
  const team = (people.data ?? []).map((p) => ({
    id: p.id as string, name: ((p.full_name as string | null)?.trim() || String(p.email).split("@")[0]), admin: p.role === "admin",
  })).sort((a, b) => Number(a.admin) - Number(b.admin) || a.name.localeCompare(b.name));
  return (
    <TasksView
      now={nowMs()} me={viewer.id} isAdmin={viewer.role === "admin"}
      tasks={tasks.data} items={items.data} events={events.data}
      clients={(clients.data ?? []).map((c) => ({ id: c.id as string, name: c.is_internal ? "Safari Digital" : (c.name as string) }))}
      team={team}
      openId={typeof sp.open === "string" && /^[0-9a-f-]{36}$/i.test(sp.open) ? sp.open : null}
    />
  );
}
