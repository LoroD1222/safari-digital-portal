import "server-only";
import { createAdminClient } from "./supabase/admin";
import { plansByClient, type SeoPlanMonth } from "./seo-plan";
import { deliverables, dueDate, type Extra } from "./team-tasks";
import type { Client } from "./types";

// Adds what each active client is due in a month ("2027-01-01") as tasks. Safe to run again and again:
// the database (monthly_added, 0049) skips what was added before, also when the task was deleted since.
export async function addMonthlyTasks(period: string, onlyClient?: string): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
  const db = createAdminClient();
  let q = db.from("clients").select("*").eq("account_status", "active");
  if (onlyClient) q = q.eq("id", onlyClient);
  const [clients, extras, plan, billing] = await Promise.all([
    q, db.from("client_monthly").select("*"), db.from("seo_plan").select("*"), db.from("client_private").select("client_id, billing_start"),
  ]);
  const error = clients.error ?? extras.error ?? plan.error ?? billing.error;
  if (error) return { ok: false, error: /client_monthly/.test(error.message) ? "Run 0049_team_tasks.sql in Supabase first." : error.message };
  const list = (clients.data ?? []) as Client[];
  const plans = plansByClient((plan.data ?? []) as (SeoPlanMonth & { client_id: string })[], list.map((c) => ({ client_id: c.id, seo_start: c.seo_start })));
  const starts = new Map((billing.data ?? []).map((b) => [b.client_id as string, b.billing_start as string | null]));
  const rows = list.flatMap((c) =>
    deliverables(c, period, plans.get(c.id), ((extras.data ?? []) as Extra[]).filter((e) => e.client_id === c.id), starts.get(c.id)).map((d) => ({
      client_id: c.id, kind: "fix", title: d.title, area: d.area, month: period, due_date: dueDate(period, d.dueDay), target: d.qty, source_key: d.key,
    })));
  if (!rows.length) return { ok: true, added: 0 };
  const { data, error: e2 } = await db.from("dev_tasks").insert(rows).select("id");
  return e2 ? { ok: false, error: e2.message } : { ok: true, added: data?.length ?? 0 };
}
