"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Input, Select, Textarea } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useBase } from "@/lib/use-base";
import {
  COLUMNS, PRIORITY_LABEL, STATUS_LABEL, isOverdue, isUrgent, STATUS_TONE, TEMPLATES, avgRounds, dayLabel, eatToday, initials, linksText, whenLabel,
  type DevTask, type Priority, type TaskEvent, type TaskItem, type TaskKind,
} from "@/lib/dev-tasks";
import { AREAS, areaOf, canFinish, countsItself, needsReview, type Area } from "@/lib/team-tasks";
import {
  addComment, addItem, createTask, deleteTask, finishTask, removeItem, reviewTask, setMade, setTaskStatus, submitTask, toggleItem, updateTask, type TaskInput,
} from "./actions";
import { ImagePicker, Thumbs, useTaskImages } from "./images";

type Person = { id: string; name: string; admin: boolean };
type Props = {
  now: number; me: string; isAdmin: boolean; tasks: DevTask[]; items: TaskItem[]; events: TaskEvent[];
  clients: { id: string; name: string }[]; team: Person[]; owners: Partial<Record<Area, string | null>>; openId: string | null; imageUrls: Record<string, string>;
};
type Res = { ok: true; message?: string } | { ok: false; error: string };

export function TasksView(p: Props) {
  const router = useRouter();
  const { base } = useBase();
  const [area, setArea] = useState<"all" | Area>("all");
  const [who, setWho] = useState(p.isAdmin ? "" : p.me); // your own tasks first
  const [client, setClient] = useState("");
  const [sel, setSel] = useState<string | null>(p.openId);
  const [creating, setCreating] = useState<null | { title: string; client: string; kind: TaskKind; area: Area }>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  // Drag and drop between columns. Moves show at once, then the server catches up.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<DevTask["status"] | null>(null);
  const [moved, setMoved] = useState<Record<string, DevTask["status"]>>({});
  const [focus, setFocus] = useState<null | "submit" | "review">(null);
  const statusOf = (t: DevTask) => moved[t.id] ?? t.status;

  // Opened from a link (?open=…): show it, then tidy the address bar.
  useEffect(() => { if (p.openId) router.replace(`${base}/tasks`, { scroll: false }); }, [p.openId, base, router]);

  const clientName = useMemo(() => Object.fromEntries(p.clients.map((c) => [c.id, c.name])), [p.clients]);
  const person = useMemo(() => Object.fromEntries(p.team.map((t) => [t.id, t])), [p.team]);
  const nameOf = (id: string | null) => (id === p.me ? "You" : (id && person[id]?.name) || "Someone");
  const itemsOf = useMemo(() => {
    const m = new Map<string, TaskItem[]>();
    for (const i of p.items) m.set(i.task_id, [...(m.get(i.task_id) ?? []), i]);
    return m;
  }, [p.items]);
  const eventsOf = useMemo(() => {
    const m = new Map<string, TaskEvent[]>();
    for (const e of p.events) m.set(e.task_id, [...(m.get(e.task_id) ?? []), e]);
    return m;
  }, [p.events]);

  const shown = p.tasks.filter((t) => (area === "all" || areaOf(t.area).key === area) && (!client || t.client_id === client) && (!who || (who === "none" ? !t.assignee : t.assignee === who)));
  const count = (s: DevTask["status"]) => shown.filter((t) => t.status === s).length;
  const month = eatToday(p.now).slice(0, 7);
  const doneThisMonth = shown.filter((t) => t.status === "done" && t.done_at && eatToday(Date.parse(t.done_at)).startsWith(month));
  const avg = avgRounds(doneThisMonth);
  const cur = p.tasks.find((t) => t.id === sel) ?? null;
  const urgentOpen = p.tasks.filter((t) => isUrgent({ ...t, status: statusOf(t) }));
  const notify = (m?: string) => { if (m) setToast(m); router.refresh(); };

  // Which moves make sense: people move work between To do and In progress (and back from
  // Changes requested); "Ready for review" needs a note, and only admins move a review to Done or back.
  const canDrop = (id: string, to: DevTask["status"]) => {
    const t = p.tasks.find((x) => x.id === id);
    if (!t) return false;
    const from = statusOf(t);
    if (from === to) return false;
    if (to === "todo" || to === "doing") return from !== "done" && (from !== "review" || p.isAdmin);
    if (to === "review") return needsReview(t.area) && (from === "todo" || from === "doing" || from === "changes");
    if (to === "done") return canFinish(t, p.me, p.isAdmin);
    if (to === "changes") return p.isAdmin && from === "review";
    return false;
  };
  const move = (id: string, to: "todo" | "doing") => {
    setMoved((m) => ({ ...m, [id]: to }));
    void setTaskStatus(id, to).then((r) => {
      if (!r.ok) { setToast(r.error); setMoved((m) => { const n = { ...m }; delete n[id]; return n; }); }
      router.refresh();
    });
  };
  const drop = (id: string, to: DevTask["status"]) => {
    if (!canDrop(id, to)) return;
    if (to === "todo" || to === "doing") return move(id, to);
    // These need a few words first: open the task at the right box.
    setSel(id);
    if (to === "review") {
      setMoved((m) => ({ ...m, [id]: "review" }));
      void submitTask(id, "", "").then((r) => {
        if (!r.ok) { setToast(r.error); setMoved((m) => { const n = { ...m }; delete n[id]; return n; }); } else setToast(r.message ?? "Sent for review.");
        router.refresh();
      });
      return;
    }
    if (to === "changes") { setFocus("review"); setToast("Write what needs changing, then press Request changes."); return; }
    if (to === "done") {
      setMoved((m) => ({ ...m, [id]: "done" }));
      const wasReview = p.tasks.find((x) => x.id === id)?.status === "review";
      void (wasReview && p.isAdmin ? reviewTask(id, "approve", "") : finishTask(id)).then((r) => {
        if (!r.ok) { setToast(r.error); setMoved((m) => { const n = { ...m }; delete n[id]; return n; }); } else setToast(r.message ?? "Approved.");
        router.refresh();
      });
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">Tasks</h1>
          <p className="text-body">Everyone&apos;s work, for every client. {p.isAdmin ? "Dev, content and design send work for review; you approve it or ask for changes." : "Send dev, content and design work for review when it\'s ready. Sales and marketing mark their own work done."}</p>
        </div>
        <Button className="h-9" onClick={() => setCreating({ title: "", client, kind: "fix", area: area === "all" ? "dev" : area })}>+ New task</Button>
      </div>

      {toast && <Alert tone="success">{toast}</Alert>}

      {urgentOpen.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-card border border-[#F3B1AA] bg-[#FFF1F0] px-4 py-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D92D20] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white"><Icon name="alert" size={12} />{urgentOpen.length} urgent</span>
          {urgentOpen.slice(0, 4).map((t) => (
            <button key={t.id} type="button" onClick={() => { setSel(t.id); setFocus(null); }} className="text-[13px] font-medium text-[#912018] underline decoration-[#F3B1AA] underline-offset-2 hover:decoration-[#912018]">
              {t.title}{t.client_id && clientName[t.client_id] ? ` · ${clientName[t.client_id]}` : ""}
            </button>
          ))}
          {urgentOpen.length > 4 && <span className="text-[13px] text-[#912018]">and {urgentOpen.length - 4} more</span>}
        </div>
      )}

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Ready for review" value={count("review")} note={p.isAdmin ? "Waiting for you" : "Waiting for Lovro"} color="#5B3FA6" />
        <Tile label="In progress" value={count("doing") + count("changes")} note={`${count("changes")} with changes requested`} />
        <Tile label="To do" value={count("todo")} note="Not started yet" />
        <Tile label="Done this month" value={doneThisMonth.length} note={avg ? `Avg. ${avg.toFixed(1)} review rounds` : "—"} />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {([["all", "All"], ...AREAS.map((a) => [a.key, a.label] as const)] as (readonly ["all" | Area, string])[]).map(([k, label]) => {
          const on = area === k;
          const n = p.tasks.filter((t) => t.status !== "done" && (k === "all" || areaOf(t.area).key === k)).length;
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => setArea(k)}
              className={`h-8 rounded-full border px-3 text-[13px] font-medium ${on ? "border-forest bg-forest text-white" : "border-field bg-white text-ink hover:border-[#C9CDD6]"}`}>
              {label} <span className="tabular-nums opacity-70">{n}</span>
            </button>
          );
        })}
        <span className="mx-1 h-5 w-px bg-line" />
        <label className="inline-flex items-center gap-2 text-[13px] text-slate">Who
          <Select value={who} onChange={(e) => setWho(e.target.value)} className="h-8 w-auto rounded-full text-[13px]">
            <option value="">Everyone</option>
            <option value={p.me}>Me</option>
            {p.team.filter((m) => m.id !== p.me).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            <option value="none">Nobody yet</option>
          </Select>
        </label>
        <label className="inline-flex items-center gap-2 text-[13px] text-slate">Client
          <Select value={client} onChange={(e) => setClient(e.target.value)} className="h-8 w-auto rounded-full text-[13px]">
            <option value="">All clients</option>
            {p.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
      </div>

      {creating
        ? <NewTask p={p} start={creating} onClose={() => setCreating(null)} onCreated={(id, m) => { setCreating(null); setSel(id); notify(m); }} />
        : <QuickAdd key={area} p={p} area={area === "all" ? "dev" : area} defaultClient={client} onAdded={(m) => notify(m)} onMore={(title, c, a) => setCreating({ title, client: c, kind: "fix", area: a })} />}

      <div className={cur ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_440px]" : ""}>
        <div className="-mx-1 min-w-0 overflow-x-auto px-1 pb-2">
          <div className="grid min-w-[960px] grid-cols-5 items-start gap-2.5">
            {COLUMNS.map((col) => {
              const cards = shown.filter((t) => statusOf(t) === col.key)
                .sort((a, b) => (col.key === "done" ? Date.parse(b.done_at ?? b.updated_at) - Date.parse(a.done_at ?? a.updated_at)
                  : (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1) || a.created_at.localeCompare(b.created_at)));
              const over = dropOn === col.key && !!dragId && canDrop(dragId, col.key);
              return (
                <section key={col.key} aria-label={col.label}
                  onDragOver={(e) => { if (dragId && canDrop(dragId, col.key)) { e.preventDefault(); setDropOn(col.key); } }}
                  onDragLeave={() => setDropOn((k) => (k === col.key ? null : k))}
                  onDrop={(e) => { e.preventDefault(); setDropOn(null); if (dragId) drop(dragId, col.key); setDragId(null); }}
                  className={`flex min-h-[420px] flex-col gap-2 rounded-card p-2.5 transition-shadow ${over ? "shadow-[inset_0_0_0_2px_#1A6647]" : ""}`} style={{ background: col.bg }}>
                  <div className="flex items-center gap-1.5 px-1 pb-1 pt-0.5">
                    <span className="size-2 rounded-full" style={{ background: col.dot }} />
                    <h2 className="text-[13px] font-semibold">{col.key === "review" && p.isAdmin ? "Your review" : col.label}</h2>
                    <span className="text-xs text-slate">{cards.length}</span>
                  </div>
                  {(col.key === "done" && !showDone ? cards.slice(0, 8) : cards).map((t) => {
                    const its = itemsOf.get(t.id) ?? [];
                    const d = its.filter((i) => i.done).length;
                    const notes = (eventsOf.get(t.id) ?? []).filter((e) => e.text || (e.images?.length ?? 0) > 0).length;
                    const on = t.id === sel;
                    const urgent = isUrgent(t);
                    return (
                      <button key={t.id} type="button" draggable
                        onDragStart={(e) => { setDragId(t.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); }}
                        onDragEnd={() => { setDragId(null); setDropOn(null); }}
                        onClick={() => { setSel(t.id); setFocus(null); }} aria-current={on ? "true" : undefined}
                        className={`flex cursor-grab flex-col gap-1.5 rounded-[10px] border px-[11px] py-2.5 text-left transition-shadow hover:shadow-[0_2px_6px_rgba(0,3,33,0.06)] active:cursor-grabbing ${urgent ? "border-l-4 border-[#F3B1AA] border-l-[#D92D20] bg-[#FFF6F5] hover:border-[#E8958C]" : "bg-white hover:border-[#C9CDD6]"} ${on ? "border-brand shadow-[0_0_0_2px_rgba(26,102,71,0.15)]" : urgent ? "" : "border-line"} ${dragId === t.id ? "opacity-50" : ""}`}>
                        {urgent && <span className="inline-flex items-center gap-1 self-start rounded-full bg-[#D92D20] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white"><Icon name="alert" size={11} />Urgent</span>}
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full px-[7px] py-px text-[11px] font-semibold" style={{ background: areaOf(t.area).bg, color: areaOf(t.area).fg }}>{areaOf(t.area).label}</span>
                          <span className="max-w-[120px] truncate text-[11px] text-slate">{(t.client_id && clientName[t.client_id]) || "No client"}</span>
                        </span>
                        <span className="text-[13px] font-semibold leading-snug">{t.title}{(t.target ?? 1) > 1 && <span className="font-normal text-slate"> · {countsItself(t.source_key) ? `${t.target}` : `${t.status === "done" ? t.target : t.made ?? 0} of ${t.target}`}</span>}</span>
                        {its.length > 0 && (
                          <span className="flex items-center gap-1.5">
                            <span className="h-1 flex-1 overflow-hidden rounded-full bg-[#EEF0F2]"><span className="block h-full bg-brand" style={{ width: `${Math.round((d / its.length) * 100)}%` }} /></span>
                            <span className="text-[11px] tabular-nums text-slate">{d}/{its.length}</span>
                          </span>
                        )}
                        <span className="flex items-center gap-2 text-[11px] text-slate">
                          {(t.round > 1 || t.status === "changes") && t.status !== "done" && <span className="whitespace-nowrap rounded-full bg-[#FCEBDD] px-1.5 font-semibold text-[#9A4A12]">Round {Math.max(1, t.round)}</span>}
                          {t.status === "done" && t.done_at && <span className="whitespace-nowrap">{dayLabel(eatToday(Date.parse(t.done_at)), p.now)}</span>}
                          {t.status !== "done" && t.due_date && <span className={`whitespace-nowrap ${isOverdue(t, p.now) ? "font-semibold text-[#B42318]" : ""}`}>{isOverdue(t, p.now) ? "Overdue · " : "Due "}{dayLabel(t.due_date, p.now)}</span>}
                          <span className="flex-1" />
                          {notes > 0 && <span className="inline-flex items-center gap-0.5"><Icon name="chat" size={12} />{notes}</span>}
                          {t.assignee && <span title={nameOf(t.assignee)} className="flex size-5 flex-none items-center justify-center rounded-full bg-[#E7DEF9] text-[9px] font-semibold text-[#3E2A7A]">{initials(person[t.assignee]?.name ?? "?")}</span>}
                        </span>
                      </button>
                    );
                  })}
                  {cards.length === 0 && <p className="mx-1 my-2 text-xs text-[#8A8FA3]">{col.key === "doing" ? "Drag a task here when you start on it." : col.key === "review" ? "Drag a task here when it's ready to check." : "Nothing here."}</p>}
                  {col.key === "done" && cards.length > 8 && (
                    <button type="button" onClick={() => setShowDone((v) => !v)} className="mx-1 self-start text-xs font-medium text-brand">{showDone ? "Show fewer" : `Show all ${cards.length}`}</button>
                  )}
                </section>
              );
            })}
          </div>
        </div>
        {cur && (
          <Drawer key={cur.id} t={cur} p={p} items={itemsOf.get(cur.id) ?? []} events={eventsOf.get(cur.id) ?? []} nameOf={nameOf}
            focus={focus} onMove={(s) => move(cur.id, s)} onClose={() => setSel(null)} onChanged={notify} />
        )}
      </div>
    </>
  );
}

// Type a task, pick the area and client, press Enter: it's on the list.
function QuickAdd({ p, area: startArea, defaultClient, onAdded, onMore }: { p: Props; area: Area; defaultClient: string; onAdded: (m?: string) => void; onMore: (title: string, client: string, area: Area) => void }) {
  const [area, setArea] = useState<Area>(startArea);
  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState(defaultClient);
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const add = () => start(async () => {
    setError(null);
    if (!clientId) { setError("Choose the client first."); return; }
    const r = await createTask({ area, kind: "fix", client_id: clientId, title, description: "", due_date: "", priority: urgent ? "high" : "normal", assignee: null, links: "" });
    if (!r.ok) { setError(r.error); return; }
    setTitle(""); setUrgent(false);
    onAdded(`Added "${title.trim()}".`);
  });
  return (
    <div className="flex flex-col gap-1.5">
      <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_180px_auto_auto]" onSubmit={(e) => { e.preventDefault(); if (title.trim()) add(); }}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task… e.g. New ad video" aria-label="New task title" />
        <Select value={area} onChange={(e) => setArea(e.target.value as Area)} aria-label="Area">
          {AREAS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        </Select>
        <Select value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Client">
          <option value="">Client…</option>
          {p.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <button type="button" aria-pressed={urgent} onClick={() => setUrgent((u) => !u)} title="Mark as urgent"
          className={`inline-flex h-10 items-center gap-1.5 rounded-control border px-3 text-[13px] font-semibold ${urgent ? "border-[#D92D20] bg-[#D92D20] text-white" : "border-field bg-white text-[#B42318] hover:border-[#E8958C]"}`}>
          <Icon name="alert" size={14} />Urgent
        </button>
        <Button type="submit" variant="secondary" disabled={pending || !title.trim()}>Add</Button>
      </form>
      <button type="button" onClick={() => onMore(title, clientId, area)} className="self-start text-[13px] font-medium text-brand">
        + More details: who, due date, description, images, links and priority
      </button>
      {error && <span role="alert" className="text-xs text-[#B42318]">{error}</span>}
    </div>
  );
}

function Tile({ label, value, note, color }: { label: string; value: number; note: string; color?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-card border border-line px-4 py-3.5">
      <span className="text-[13px] text-slate">{label}</span>
      <span className="text-[26px] font-semibold leading-tight tracking-[-0.03em] tabular-nums" style={color ? { color } : undefined}>{value}</span>
      <span className="text-xs text-slate">{note}</span>
    </div>
  );
}

const asInput = (t: DevTask): TaskInput => ({
  area: areaOf(t.area).key,
  kind: t.kind, client_id: t.client_id, title: t.title, description: t.description ?? "", due_date: t.due_date ?? "",
  priority: t.priority, assignee: t.assignee, links: linksText(t.links ?? []),
});

const person = (p: Props, id: string) => p.team.some((m) => m.id === id);

function Drawer({ t, p, items, events, nameOf, focus, onMove, onClose, onChanged }: {
  t: DevTask; p: Props; items: TaskItem[]; events: TaskEvent[]; nameOf: (id: string | null) => string;
  focus: null | "submit" | "review"; onMove: (s: "todo" | "doing") => void; onClose: () => void; onChanged: (m?: string) => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<TaskInput>(asInput(t));
  const [step, setStep] = useState("");
  const [feedback, setFeedback] = useState("");
  const [comment, setComment] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const feedbackRef = useRef<HTMLTextAreaElement>(null);
  // Dropped on "Ready for review" or "Changes requested": jump to the box that needs filling in.
  useEffect(() => {
    const el = focus === "review" ? feedbackRef.current : null;
    if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.focus({ preventScroll: true }); }
  }, [focus]);
  const editImg = useTaskImages(), reviewImg = useTaskImages(), commentImg = useTaskImages();
  const run = (fn: () => Promise<Res>, after?: () => void) => start(async () => {
    setError(null);
    const r = await fn();
    if (!r.ok) { setError(r.error); return; }
    after?.();
    onChanged(r.message);
  });
  const save = (patch: Partial<TaskInput>) => run(() => updateTask(t.id, { ...asInput(t), ...patch }));
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const tone = STATUS_TONE[t.status];
  const done = items.filter((i) => i.done).length;
  const canSubmit = ["todo", "doing", "changes"].includes(t.status);
  const lastSubmit = events.find((e) => e.kind === "submitted");
  const label = (e: TaskEvent) => ({
    submitted: `sent for review${e.round && e.round > 1 ? ` · round ${e.round}` : ""}`, changes: `asked for changes${e.round ? ` · round ${e.round}` : ""}`,
    approved: "approved it", comment: "commented", status: (e.text ?? "").toLowerCase(), created: "added the task",
  })[e.kind];

  return (
    <>
      <aside aria-label={t.title}
        className="flex flex-col gap-[18px] rounded-card border border-line bg-white px-5 pb-6 pt-5 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
        <div className="flex items-center gap-2">
          <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: areaOf(t.area).bg, color: areaOf(t.area).fg }}>{areaOf(t.area).label}{t.kind === "project" ? " project" : ""}</span>
          <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: tone.bg, color: tone.fg }}>{STATUS_LABEL[t.status]}{t.round > 1 && t.status === "review" ? ` · round ${t.round}` : ""}</span>
          <span className="flex-1" />
          {!editing && <button type="button" onClick={() => { setForm(asInput(t)); setEditing(true); }} className="text-[13px] font-medium text-brand">Edit</button>}
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-control hover:bg-[#F1F2F4]"><Icon name="close" size={16} /></button>
        </div>

        {editing ? (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[13px] font-medium">Title<Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-[13px] font-medium">What to do<Textarea rows={5} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-[13px] font-medium">Links<Textarea rows={3} value={form.links} onChange={(e) => setForm({ ...form, links: e.target.value })} placeholder={"Staging https://…\nFigma https://…"} />
              <span className="text-xs font-normal text-slate">One per line: a name, then the link.</span></label>
            <ImagePicker img={editImg} label="Add images" />
            <div className="flex gap-2">
              <Button className="h-9" disabled={pending || editImg.uploading} onClick={() => run(() => updateTask(t.id, { ...form, images: editImg.paths }), () => { setEditing(false); editImg.clear(); })}>Save</Button>
              <Button variant="secondary" className="h-9" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <h2 className="-mt-1.5 text-xl font-semibold leading-snug tracking-[-0.01em]">{t.title}</h2>
        )}

        {(t.status === "todo" || t.status === "doing" || (t.status === "changes")) && (
          <div role="group" aria-label="Move to" className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="text-slate">Move to</span>
            {(["todo", "doing"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={t.status === k} disabled={pending || t.status === k} onClick={() => onMove(k)}
                className={`h-7 rounded-full border px-2.5 text-xs font-medium ${t.status === k ? "border-forest bg-forest text-white" : "border-field bg-white hover:border-[#C9CDD6]"}`}>{STATUS_LABEL[k]}</button>
            ))}
          </div>
        )}

        {isUrgent(t) && (
          <div className="flex items-center gap-2 rounded-control bg-[#D92D20] px-3 py-2 text-[13px] font-semibold text-white"><Icon name="alert" size={14} />Urgent: do this first</div>
        )}

        <div className="grid grid-cols-2 gap-x-3.5 gap-y-2.5">
          <div className="col-span-2 flex flex-col gap-1 text-[13px] font-medium">Client
            {t.client_id
              ? <span className="flex h-10 items-center rounded-control bg-sidebar px-3 font-normal">{p.clients.find((c) => c.id === t.client_id)?.name ?? "Unknown client"}</span>
              : <Select value="" disabled={pending} onChange={(e) => save({ client_id: e.target.value || null })} aria-label="Client">
                  <option value="">Choose…</option>
                  {p.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>}
          </div>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Area
            <Select value={areaOf(t.area).key} disabled={pending} onChange={(e) => save({ area: e.target.value as Area })}>
              {AREAS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Assigned to
            <Select value={t.assignee ?? ""} disabled={pending} onChange={(e) => save({ assignee: e.target.value || null })}>
              <option value="">Nobody yet</option>
              {t.assignee && !person(p, t.assignee) && <option value={t.assignee}>{nameOf(t.assignee)}</option>}
              {p.team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Due
            <Input type="date" value={t.due_date ?? ""} disabled={pending} onChange={(e) => save({ due_date: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Priority
            <Select value={t.priority} disabled={pending} onChange={(e) => save({ priority: e.target.value as Priority })}>
              {(["high", "normal", "low"] as const).map((x) => <option key={x} value={x}>{x === "high" ? "🔴 Urgent" : PRIORITY_LABEL[x]}</option>)}
            </Select>
          </label>
        </div>

        {(t.target ?? 1) > 1 && t.status !== "done" && (countsItself(t.source_key)
          ? <p className="rounded-control bg-sidebar px-3 py-2 text-[13px] text-body">{t.target} this month. Counted by itself when content is marked published.</p>
          : <div className="flex items-center gap-3 text-[13px]"><span className="font-semibold">Made</span>
              <button type="button" aria-label="One less" disabled={pending || !(t.made ?? 0)} onClick={() => run(() => setMade(t.id, (t.made ?? 0) - 1))} className="size-8 rounded-control border border-field bg-white font-semibold disabled:opacity-40">−</button>
              <span className="tabular-nums">{t.made ?? 0} of {t.target}</span>
              <button type="button" aria-label="One more" disabled={pending || (t.made ?? 0) >= (t.target ?? 1)} onClick={() => run(() => setMade(t.id, (t.made ?? 0) + 1))} className="size-8 rounded-control border border-field bg-white font-semibold disabled:opacity-40">+</button>
            </div>)}

        {!editing && t.links?.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {t.links.map((l, i) => (
              <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-[30px] items-center gap-1.5 rounded-control border border-field px-2.5 text-[13px] font-medium text-ink no-underline hover:bg-sidebar">
                <Icon name="external" size={13} />{l.label}</a>
            ))}
          </div>
        )}

        {!editing && (
          <div className="flex flex-col gap-1">
            <h3 className="text-[13px] font-semibold">What to do</h3>
            <p className="whitespace-pre-line text-[13px] text-body">{t.description || "No description yet."}</p>
            <Thumbs paths={t.images ?? []} urls={p.imageUrls} />
          </div>
        )}

        {(t.kind === "project" || items.length > 0) && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between"><h3 className="text-[13px] font-semibold">Checklist</h3>{items.length > 0 && <span className="text-xs text-slate">{done} of {items.length} done</span>}</div>
            {items.map((i) => (
              <div key={i.id} className="group flex items-center gap-1 rounded-control hover:bg-sidebar">
                <label className="flex flex-1 cursor-pointer items-center gap-2.5 px-1.5 py-1.5 text-[13px]">
                  <input type="checkbox" checked={i.done} disabled={pending} onChange={(e) => run(() => toggleItem(i.id, e.target.checked))} className="size-4 accent-[#1A6647]" />
                  <span className={i.done ? "text-slate line-through" : ""}>{i.label}</span>
                </label>
                <button type="button" aria-label={`Remove ${i.label}`} onClick={() => run(() => removeItem(i.id))} className="px-2 text-slate opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"><Icon name="close" size={13} /></button>
              </div>
            ))}
            <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addItem(t.id, step), () => setStep("")); }}>
              <Input value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a step" className="h-9" aria-label="Add a step" />
              <Button variant="secondary" className="h-9" disabled={pending || !step.trim()} type="submit">Add</Button>
            </form>
          </div>
        )}

        {error && <Alert>{error}</Alert>}


        {canSubmit && (
          <div className="flex flex-wrap gap-2">
            {needsReview(t.area) && <button type="button" disabled={pending} onClick={() => run(() => submitTask(t.id, "", ""))}
              className="h-[38px] rounded-control bg-[#5B3FA6] px-4 font-semibold text-white hover:bg-[#4A3290] disabled:opacity-60">Ready for review</button>}
            {canFinish(t, p.me, p.isAdmin) && <Button variant={needsReview(t.area) ? "secondary" : "primary"} className="h-[38px]" disabled={pending} onClick={() => run(() => finishTask(t.id))}>Mark done</Button>}
          </div>
        )}

        {t.status === "review" && p.isAdmin && (
          <div className="flex flex-col gap-2.5 rounded-card border border-line bg-[#FBFCFA] p-3.5">
            <span className="text-sm font-semibold">Your review</span>
            {lastSubmit?.link && <a href={lastSubmit.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-medium"><Icon name="external" size={13} />Open what to check</a>}
            <Textarea ref={feedbackRef} rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} onPaste={reviewImg.onPaste} placeholder="What needs changing? Be specific: page, section, what you expected. Paste screenshots here." aria-label="Feedback" />
            <ImagePicker img={reviewImg} label="Add screenshots" />
            <div className="flex flex-wrap items-center gap-2">
              <Button className="h-[38px]" disabled={pending || reviewImg.uploading} onClick={() => run(() => reviewTask(t.id, "approve", feedback, reviewImg.paths), () => { setFeedback(""); reviewImg.clear(); })}>Approve · mark done</Button>
              <button type="button" disabled={pending || reviewImg.uploading || (!feedback.trim() && !reviewImg.paths.length)} onClick={() => run(() => reviewTask(t.id, "changes", feedback, reviewImg.paths), () => { setFeedback(""); reviewImg.clear(); })}
                className="h-[38px] rounded-control border border-[#E8B98A] bg-white px-3.5 font-semibold text-[#9A4A12] hover:bg-[#FDF7EF] disabled:cursor-not-allowed disabled:opacity-50">Request changes</button>
            </div>
          </div>
        )}

        {t.status === "review" && !p.isAdmin && <p className="rounded-control bg-sidebar px-3.5 py-3 text-[13px] text-body">Sent for review. Lovro will approve it or send it back with feedback here.</p>}
        {t.status === "done" && <p className="rounded-control bg-[#EEF7F1] px-3.5 py-3 text-[13px] text-forest">Done{t.done_at ? ` · ${whenLabel(t.done_at, p.now)}` : ""}.</p>}

        <div className="flex flex-col gap-2.5">
          <h3 className="text-[13px] font-semibold">History</h3>
          {events.map((e) => (
            <div key={e.id} className="flex gap-2.5">
              <span className={`flex size-[26px] flex-none items-center justify-center rounded-full text-[10px] font-semibold ${e.user_id === p.me ? "bg-[#D4F0E4] text-forest" : "bg-[#E7DEF9] text-[#3E2A7A]"}`}>{initials(nameOf(e.user_id) === "You" ? (p.team.find((m) => m.id === p.me)?.name ?? "You") : nameOf(e.user_id))}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="text-xs text-slate"><strong className="font-semibold text-ink">{nameOf(e.user_id)}</strong> {label(e)} · {whenLabel(e.created_at, p.now)}</div>
                {(e.text || e.link) && (
                  <div className={`whitespace-pre-line rounded-control px-[11px] py-[9px] text-[13px] ${e.kind === "changes" ? "bg-[#FDF3E7]" : e.kind === "submitted" ? "bg-[#F4F0FC]" : e.kind === "approved" ? "bg-[#EEF7F1]" : "bg-sidebar"}`}>
                    {e.text}
                    {e.link && <>{e.text ? "\n" : ""}<a href={e.link} target="_blank" rel="noopener noreferrer" className="break-all">{e.link}</a></>}
                  </div>
                )}
                {(e.images?.length ?? 0) > 0 && <Thumbs paths={e.images ?? []} urls={p.imageUrls} />}
              </div>
            </div>
          ))}
          {events.length === 0 && <p className="text-[13px] text-slate">Nothing yet.</p>}
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addComment(t.id, comment, commentImg.paths), () => { setComment(""); commentImg.clear(); }); }}>
            <div className="flex gap-2">
              <Input value={comment} onChange={(e) => setComment(e.target.value)} onPaste={commentImg.onPaste} placeholder="Write a comment… (paste a screenshot too)" aria-label="Comment" />
              <Button variant="secondary" type="submit" disabled={pending || commentImg.uploading || (!comment.trim() && !commentImg.paths.length)}>Send</Button>
            </div>
            <ImagePicker img={commentImg} label="Add image" />
          </form>
        </div>

        {p.isAdmin && (
          <div className="border-t border-line pt-3">
            {confirmDelete
              ? <span className="flex items-center gap-3 text-[13px]">Delete this task and its history?
                  <button type="button" onClick={() => run(() => deleteTask(t.id), onClose)} className="font-semibold text-[#B42318]">Delete</button>
                  <button type="button" onClick={() => setConfirmDelete(false)} className="text-slate">Cancel</button></span>
              : <button type="button" onClick={() => setConfirmDelete(true)} className="text-[13px] text-slate hover:text-[#B42318]">Delete task</button>}
          </div>
        )}
      </aside>
    </>
  );
}

function NewTask({ p, start: init, onClose, onCreated }: { p: Props; start: { title: string; client: string; kind: TaskKind; area: Area }; onClose: () => void; onCreated: (id: string, m?: string) => void }) {
  const [v, setV] = useState<TaskInput>({
    area: init.area, kind: init.kind, client_id: init.client || null, title: init.title, description: "", due_date: "", priority: "normal",
    assignee: null, links: "", template: "website",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const img = useTaskImages();
  const tpl = TEMPLATES.find((x) => x.key === v.template);
  const ok = !!v.client_id && !!v.title.trim();
  const save = () => start(async () => {
    setError(null);
    const r = await createTask({ ...v, images: img.paths });
    if (!r.ok) { setError(r.error); return; }
    onCreated(r.id, r.message);
  });
  return (
    <section aria-labelledby="new-task" className="flex flex-col gap-3.5 rounded-card border border-line bg-white p-5">
      <div className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between">
          <h2 id="new-task" className="text-lg font-semibold">New task</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-control hover:bg-[#F1F2F4]"><Icon name="close" size={16} /></button>
        </div>
        <div role="group" aria-label="Area" className="flex flex-wrap gap-1.5">
          {AREAS.map((a) => (
            <button key={a.key} type="button" aria-pressed={v.area === a.key} onClick={() => setV({ ...v, area: a.key, kind: a.key === "dev" ? v.kind : "fix" })}
              className={`h-8 rounded-full border px-3 text-[13px] font-medium ${v.area === a.key ? "border-forest bg-forest text-white" : "border-field bg-white text-ink"}`}>{a.label}</button>
          ))}
        </div>
        {v.area === "dev" && <div role="group" aria-label="Size" className="grid grid-cols-2 gap-2">
          {([["project", "Project", "A website, landing page, redesign. Gets a checklist."], ["fix", "Small task", "A bug, a text change, an extra."]] as const).map(([k, label, hint]) => {
            const on = v.kind === k;
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => setV({ ...v, kind: k })}
                className={`flex flex-col items-start gap-0.5 rounded-control border-[1.5px] p-3 text-left ${on ? "border-brand bg-[#F4FAF6]" : "border-line bg-white"}`}>
                <span className="font-semibold">{label}</span><span className="text-xs text-slate">{hint}</span>
              </button>
            );
          })}
        </div>}
        <label className="flex flex-col gap-1 text-[13px] font-medium">Client
          <Select value={v.client_id ?? ""} onChange={(e) => setV({ ...v, client_id: e.target.value || null })}>
            <option value="">Choose a client…</option>
            {p.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-[13px] font-medium">Title
          <Input autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder={v.kind === "project" ? "e.g. New website, Kilimanjaro landing page" : v.area === "dev" ? "e.g. Fix the contact form on mobile" : "e.g. New ad video"} />
        </label>
        {v.kind === "project" && (
          <div className="flex flex-col gap-1 text-[13px] font-medium">Start from
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((x) => {
                const on = v.template === x.key;
                return <button key={x.key} type="button" aria-pressed={on} onClick={() => setV({ ...v, template: x.key })}
                  className={`h-8 rounded-full border px-3 text-[13px] font-medium ${on ? "border-forest bg-forest text-white" : "border-field bg-white text-ink"}`}>{x.label}</button>;
              })}
            </div>
            <span className="text-xs font-normal text-slate">{tpl?.items.length ? `Adds a checklist: ${tpl.items.join(" · ")}` : "No checklist; add your own steps later."}</span>
          </div>
        )}
        <label className="flex flex-col gap-1 text-[13px] font-medium">What to do
          <Textarea rows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} onPaste={img.onPaste} placeholder="Pages, sections, the client's request, anything to know. You can paste a screenshot here." />
        </label>
        <ImagePicker img={img} label="Add images" />
        <label className="flex flex-col gap-1 text-[13px] font-medium">Links <span className="font-normal text-slate">(optional)</span>
          <Textarea rows={2} value={v.links} onChange={(e) => setV({ ...v, links: e.target.value })} placeholder={"Brief https://…\nFigma https://…"} />
        </label>
        <div className="grid gap-2.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-[13px] font-medium">Assigned to
            <Select value={v.assignee ?? ""} onChange={(e) => setV({ ...v, assignee: e.target.value || null })}>
              <option value="">{p.team.find((m) => m.id === p.owners[v.area])?.name ?? "Nobody yet"} (owns {areaOf(v.area).label})</option>
              {p.team.filter((m) => m.id !== p.owners[v.area]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Due
            <Input type="date" value={v.due_date} onChange={(e) => setV({ ...v, due_date: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-medium">Priority
            <Select value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Priority })}>
              {(["normal", "high", "low"] as const).map((x) => <option key={x} value={x}>{x === "high" ? "🔴 Urgent" : PRIORITY_LABEL[x]}</option>)}
            </Select>
          </label>
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!ok || pending || img.uploading} onClick={save}>{pending ? "Adding…" : "Add task"}</Button>
        </div>
      </div>
    </section>
  );
}
