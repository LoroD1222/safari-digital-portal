import "server-only";
import { createAdminClient } from "./supabase/admin";

export type TeamPerson = { id: string; name: string; admin: boolean };

// Everyone tasks can go to: admins, team logins, and people on Safari Digital's own account.
export async function teamPeople(): Promise<TeamPerson[]> {
  const db = createAdminClient();
  const { data: own } = await db.from("clients").select("id").eq("is_internal", true);
  const [people, devs] = await Promise.all([
    db.from("profiles").select("id, full_name, email, role").or(["role.eq.admin", ...(own ?? []).map((c) => `client_id.eq.${c.id}`)].join(",")),
    db.from("profiles").select("id, full_name, email, role").eq("role", "developer"), // nothing until 0040 has run
  ]);
  const seen = new Set<string>();
  return [...(devs.data ?? []), ...(people.data ?? [])].filter((p) => !seen.has(p.id as string) && seen.add(p.id as string)).map((p) => ({
    id: p.id as string, name: (p.full_name as string | null)?.trim() || String(p.email).split("@")[0], admin: p.role === "admin",
  })).sort((a, b) => Number(a.admin) - Number(b.admin) || a.name.localeCompare(b.name));
}
