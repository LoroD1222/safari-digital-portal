import { AppShell } from "@/components/app-shell";
import { AccountFooter } from "@/components/account-footer";
import { requireTeam } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// The team's own dashboard: tasks and what clients are due. No inquiries or money.
export default async function DevLayout({ children }: LayoutProps<"/dev">) {
  const viewer = await requireTeam();
  // Tasks waiting on this person: not started, or sent back with changes.
  const { count } = await (await createClient()).from("dev_tasks").select("id", { count: "exact", head: true })
    .eq("assignee", viewer.id).in("status", ["changes", "todo"]);
  return (
    <AppShell
      navLabel="Team"
      badge="Team"
      nav={[{ href: "/dev/tasks", label: "Tasks", icon: "check", badge: count ?? 0 }, { href: "/dev/due", label: "Due this month", icon: "clipboard" }]}
      footer={<AccountFooter name={viewer.fullName ?? viewer.email} sub="Safari Digital" />}
    >
      {children}
    </AppShell>
  );
}
