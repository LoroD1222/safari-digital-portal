import type { Metadata } from "next";
import TasksPage from "@/app/portal/tasks/page";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth";
import { teamPeople } from "@/lib/team";
import type { Area } from "@/lib/team-tasks";
import { Developers, type Dev } from "./developers";

export const metadata: Metadata = { title: "Tasks" };

// Same page as Safari Digital's internal account (/portal/tasks), for admins, plus the team.
export default async function AdminTasksPage(props: PageProps<"/admin/tasks">) {
  await requireAdmin();
  const admin = createAdminClient();
  const [{ data }, team, { data: areas }] = await Promise.all([
    // Everyone with a team login, sales included (they're on Safari Digital's own account). Not admins.
    teamPeople().then((t) => admin.from("profiles").select("id, full_name, email").in("id", t.filter((x) => !x.admin).map((x) => x.id)).order("email")), teamPeople(), admin.from("team_areas").select("area, owner"),
  ]);
  const devs: Dev[] = await Promise.all((data ?? []).map(async (p) => {
    const { data: u } = await admin.auth.admin.getUserById(p.id as string);
    return { id: p.id as string, email: p.email as string, name: (p.full_name as string | null)?.trim() || String(p.email).split("@")[0], signedIn: !!u?.user?.last_sign_in_at };
  }));
  return (
    <>
      <TasksPage {...(props as unknown as PageProps<"/portal/tasks">)} />
      <Developers devs={devs} team={team} owners={Object.fromEntries((areas ?? []).map((a) => [a.area as Area, a.owner as string | null]))} />
    </>
  );
}
