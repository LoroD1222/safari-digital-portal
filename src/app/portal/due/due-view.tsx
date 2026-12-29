"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Button, ButtonLink, EmptyState, Input, PageHeader, Select, Stat } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useBase } from "@/lib/use-base";
import { STATUS_LABEL, STATUS_TONE, dayLabel, isOverdue, type TaskStatus } from "@/lib/dev-tasks";
import { AREAS, areaOf, countsItself, type Area, type Extra } from "@/lib/team-tasks";
import { finishTask, setMade } from "../tasks/actions";
import { addDeliverable, fillMonth, stopRepeating } from "./actions";

export type DueTask = {
  id: string; client_id: string | null; title: string; area: Area; status: TaskStatus; due_date: string | null; month: string;
  source_key: string | null; who: string | null; made: number; total: number;
};
type Res = { ok: true; message?: string } | { ok: false; error: string };
type Props = {
  now: number; month: string; thisMonth: string; label: string; prev: string; next: string; isAdmin: boolean;
  clients: { id: string; name: string; active: boolean }[]; tasks: DueTask[]; late: DueTask[]; extras: Extra[];
};

export function DueView(p: Props) {
  const router = useRouter();
  const { base } = useBase();
  const [area, setArea] = useState<"" | Area>("");
  const [adding, setAdding] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Res>, after?: () => void) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? (r.message ? { tone: "success", text: r.message } : null) : { tone: "error", text: r.error });
    if (r.ok) after?.();
    router.refresh();
  });
  const all = [...p.late, ...p.tasks].filter((t) => !area || t.area === area);
  const month = all.filter((t) => t.month === p.month);
  const finished = month.filter((t) => t.status === "done").length;
  const overdue = all.filter((t) => isOverdue(t, p.now)).length;
  const groups = p.clients.map((c) => ({ ...c, tasks: all.filter((t) => t.client_id === c.id) }))
    .filter((c) => c.tasks.length > 0 || (c.active && p.isAdmin && !area));
  const past = p.month < p.thisMonth;

  return (
    <>
      <PageHeader title={`Due in ${p.label}`} subtitle="What each client gets this month, and how far it is."
        actions={<>
          <ButtonLink variant="secondary" href={`${base}/due?month=${p.prev}`} aria-label="Previous month">←</ButtonLink>
          {p.month !== p.thisMonth && <ButtonLink variant="secondary" href={`${base}/due`}>This month</ButtonLink>}
          <ButtonLink variant="secondary" href={`${base}/due?month=${p.next}`} aria-label="Next month">→</ButtonLink>
          {p.isAdmin && !past && <Button disabled={pending} onClick={() => run(() => fillMonth(p.month))}>Fill this list</Button>}
        </>} />
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Done" value={`${finished} of ${month.length}`} />
        <Stat label="Ready for review" value={all.filter((t) => t.status === "review").length} />
        <Stat label="Overdue" value={overdue} />
        <Stat label="Without an owner" value={all.filter((t) => !t.who && t.status !== "done").length} />
      </section>

      <div role="group" aria-label="Area" className="flex flex-wrap gap-2">
        {([["", "All"], ...AREAS.map((a) => [a.key, a.label] as const)] as (readonly ["" | Area, string])[]).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={area === k} onClick={() => setArea(k)}
            className={`h-8 rounded-full border px-3 text-[13px] font-medium ${area === k ? "border-forest bg-forest text-white" : "border-field bg-white text-ink hover:border-[#C9CDD6]"}`}>{label}</button>
        ))}
      </div>

      {groups.length === 0 && <EmptyState title="Nothing due" body={p.isAdmin ? "Press Fill this list to add what each active client gets." : "Nothing is on the list for this month yet."} />}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {groups.map((c) => {
          const n = c.tasks.filter((t) => t.status === "done").length;
          const repeats = p.extras.filter((e) => e.client_id === c.id);
          return (
            <section key={c.id} aria-label={c.name} className="flex flex-col rounded-card border border-line bg-white">
              <div className="flex items-center gap-3 px-4 py-3">
                <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{c.name}</h2>
                {c.tasks.length > 0 && <span className={`text-[13px] tabular-nums ${n === c.tasks.length ? "font-semibold text-brand" : "text-slate"}`}>{n === c.tasks.length ? "All done" : `${n} of ${c.tasks.length} done`}</span>}
                {p.isAdmin && <button type="button" onClick={() => setAdding(adding === c.id ? null : c.id)} className="text-[13px] font-medium text-brand">+ Add</button>}
              </div>
              {c.tasks.map((t) => <Row key={t.id} t={t} p={p} href={`${base}/tasks?open=${t.id}`} pending={pending} run={run} />)}
              {c.tasks.length === 0 && adding !== c.id && <p className="border-t border-[#F1F2F4] px-4 py-3 text-[13px] text-slate">Nothing on the list.</p>}
              {adding === c.id && <AddForm pending={pending} onCancel={() => setAdding(null)}
                onAdd={(v) => run(() => addDeliverable({ ...v, client_id: c.id, month: p.month }), () => setAdding(null))} past={past} />}
              {p.isAdmin && repeats.length > 0 && (
                <p className="flex flex-wrap gap-x-3 gap-y-1 border-t border-[#F1F2F4] px-4 py-2.5 text-xs text-slate">Extra every month:
                  {repeats.map((e) => <span key={e.id}>{e.qty > 1 ? `${e.qty} × ` : ""}{e.title} <button type="button" disabled={pending} onClick={() => run(() => stopRepeating(e.id))} className="font-medium text-brand">Stop</button></span>)}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

function Row({ t, p, href, pending, run }: { t: DueTask; p: Props; href: string; pending: boolean; run: (fn: () => Promise<Res>) => void }) {
  const tone = STATUS_TONE[t.status], a = areaOf(t.area), late = isOverdue(t, p.now), done = t.status === "done";
  const counts = t.total > 1 && !countsItself(t.source_key) && !done;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#F1F2F4] px-4 py-2.5 text-[13px]">
      {p.isAdmin
        ? <input type="checkbox" checked={done} disabled={done || pending} aria-label={`Mark ${t.title} done`} onChange={() => run(() => finishTask(t.id))} className="size-4 accent-[#1A6647]" />
        : <span className="size-2 rounded-full" style={{ background: tone.fg }} />}
      <span className="flex min-w-[140px] flex-1 flex-col">
        <Link href={href} className={`font-medium no-underline hover:underline ${done ? "text-slate" : "text-ink"}`}>{t.title}</Link>
        <span className="text-xs text-slate">
          <span style={{ color: a.fg }}>{a.label}</span> · {t.who ?? "Nobody yet"}
          {!done && t.due_date && <> · <span className={late ? "font-semibold text-[#B42318]" : ""}>{late ? "Overdue, " : "Due "}{dayLabel(t.due_date, p.now)}</span></>}
        </span>
      </span>
      {t.total > 1 && (
        <span className="flex items-center gap-1.5 tabular-nums">
          {counts && <button type="button" aria-label={`One less: ${t.title}`} disabled={pending || t.made === 0} onClick={() => run(() => setMade(t.id, t.made - 1))} className="size-7 rounded-control border border-field bg-white disabled:opacity-40">−</button>}
          {t.made} of {t.total}
          {counts && <button type="button" aria-label={`One more: ${t.title}`} disabled={pending || t.made >= t.total} onClick={() => run(() => setMade(t.id, t.made + 1))} className="inline-flex size-7 items-center justify-center rounded-control border border-field bg-white disabled:opacity-40"><Icon name="plus" size={12} /></button>}
        </span>
      )}
      <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: tone.bg, color: tone.fg }}>{STATUS_LABEL[t.status]}</span>
    </div>
  );
}

function AddForm({ pending, past, onAdd, onCancel }: { pending: boolean; past: boolean; onAdd: (v: { title: string; area: Area; qty: number; every: boolean }) => void; onCancel: () => void }) {
  const [v, setV] = useState({ title: "", area: "design" as Area, qty: 1, every: false });
  return (
    <form className="flex flex-col gap-2.5 border-t border-[#F1F2F4] bg-sidebar px-4 py-3" onSubmit={(e) => { e.preventDefault(); onAdd(v); }}>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_70px]">
        <Input autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. New ad video" aria-label="What's due" />
        <Select value={v.area} onChange={(e) => setV({ ...v, area: e.target.value as Area })} aria-label="Area">{AREAS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
        <Input type="number" min={1} max={200} value={v.qty} onChange={(e) => setV({ ...v, qty: Number(e.target.value) })} aria-label="How many" />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        {!past && <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={v.every} onChange={(e) => setV({ ...v, every: e.target.checked })} className="size-4 accent-[#1A6647]" />Every month</label>}
        <Button type="button" variant="secondary" className="h-9" onClick={onCancel}>Cancel</Button>
        <Button type="submit" className="h-9" disabled={pending || !v.title.trim()}>Add</Button>
      </div>
    </form>
  );
}
