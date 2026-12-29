import { NextResponse, type NextRequest } from "next/server";
import { monthBounds } from "@/lib/dates";
import { addMonthlyTasks } from "@/lib/monthly-tasks";

// Every morning (vercel.json): on the 1st this adds the new month's client tasks. The other days it only
// picks up clients who joined or changed package since, because nothing is added twice.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 401 });
  }
  const r = await addMonthlyTasks(monthBounds(0, new Date(Date.now() + 3 * 3600e3)).start);
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
