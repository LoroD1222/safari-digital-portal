"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { addMonthlyTasks } from "@/lib/monthly-tasks";
import { dueDate, isArea, type Area } from "@/lib/team-tasks";

type R = { ok: true; message: string } | { ok: false; error: string };
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])-01$/;
const done = () => { for (const a of ["/admin", "/dev", "/portal"]) { revalidatePath(`${a}/due`); revalidatePath(`${a}/tasks`); } };
const migrate = (m: string) => (/client_monthly|'(area|month|target)'/.test(m) ? "Run 0049_team_tasks.sql in Supabase first." : m);

// The 1st of the month does this by itself; the button is for planning ahead.
export async function fillMonth(month: string): Promise<R> {
  await requireAdmin();
  if (!MONTH.test(month)) return { ok: false, error: "Pick a month." };
  const r = await addMonthlyTasks(month);
  if (!r.ok) return r;
  done();
  return { ok: true, message: r.added ? `Added ${r.added} ${r.added === 1 ? "task" : "tasks"}.` : "Everything is already on the list." };
}

// Something extra for one client: this month only, or every month from now on.
export async function addDeliverable(v: { client_id: string; title: string; area: Area; qty: number; every: boolean; month: string }): Promise<R> {
  await requireAdmin();
  const supabase = await createClient();
  const title = v.title.trim().slice(0, 200);
  const qty = Math.round(Number(v.qty));
  if (!title) return { ok: false, error: "Write what's due." };
  if (!isArea(v.area) || !MONTH.test(v.month) || !(qty >= 1 && qty <= 200)) return { ok: false, error: "Check the area and how many." };
  if (v.every) {
    const { error } = await supabase.from("client_monthly").insert({ client_id: v.client_id, title, area: v.area, qty });
    if (error) return { ok: false, error: migrate(error.message) };
    const r = await addMonthlyTasks(v.month, v.client_id);
    if (!r.ok) return r;
  } else {
    const { error } = await supabase.from("dev_tasks").insert({ client_id: v.client_id, kind: "fix", title, area: v.area, month: v.month, due_date: dueDate(v.month, 31), target: qty });
    if (error) return { ok: false, error: migrate(error.message) };
  }
  done();
  return { ok: true, message: v.every ? "Added, and it repeats every month." : "Added." };
}

export async function stopRepeating(id: string): Promise<R> {
  await requireAdmin();
  const { error } = await (await createClient()).from("client_monthly").delete().eq("id", id);
  if (error) return { ok: false, error: migrate(error.message) };
  done();
  return { ok: true, message: "It won't repeat next month. Tasks already added stay." };
}
