import type { Metadata } from "next";
import TasksPage from "@/app/portal/tasks/page";
import { createAdminClient } from "@/lib/supabase/admin";
import { Developers, type Dev } from "./developers";

export const metadata: Metadata = { title: "Dev tasks" };

// Same page as Safari Digital's internal account (/portal/tasks), for admins, plus inviting developers.
export default async function AdminTasksPage(props: PageProps<"/admin/tasks">) {
  const admin = createAdminClient();
  // Empty until 0040_developer_role.sql has run.
  const { data } = await admin.from("profiles").select("id, full_name, email").eq("role", "developer").order("email");
  const devs: Dev[] = await Promise.all((data ?? []).map(async (p) => {
    const { data: u } = await admin.auth.admin.getUserById(p.id as string);
    return { id: p.id as string, email: p.email as string, name: (p.full_name as string | null)?.trim() || String(p.email).split("@")[0], signedIn: !!u?.user?.last_sign_in_at };
  }));
  return (
    <>
      <TasksPage {...(props as unknown as PageProps<"/portal/tasks">)} />
      <Developers devs={devs} />
    </>
  );
}
