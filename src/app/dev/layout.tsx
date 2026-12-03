import { AppShell } from "@/components/app-shell";
import { AccountFooter } from "@/components/account-footer";
import { requireTeam } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// The developer's own dashboard: only Dev tasks.
export default async function DevLayout({ children }: LayoutProps<"/dev">) {
  const viewer = await requireTeam();
  // Tasks waiting on this person: not started, or sent back with changes.
  const { count } = await (await createClient()).from("dev_tasks").select("id", { count: "exact", head: true })
    .eq("assignee", viewer.id).in("status", ["changes", "todo"]);
  return (
    <AppShell
      navLabel="Development"
      badge="Developer"
      nav={[{ href: "/dev/tasks", label: "My tasks", icon: "code", badge: count ?? 0 }]}
      footer={<AccountFooter name={viewer.fullName ?? viewer.email} sub="Safari Digital · Developer" />}
    >
      {children}
    </AppShell>
  );
}
