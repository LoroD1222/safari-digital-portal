"use client";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Input, Select } from "@/components/ui";
import { Icon } from "@/components/icons";
import { AREAS, type Area } from "@/lib/team-tasks";
import { inviteDeveloper, newDeveloperLink, removeDeveloper, setAreaOwner, type DevInviteState } from "./team-actions";

export type Dev = { id: string; name: string; email: string; signedIn: boolean };

// Who owns each area, and team logins (tasks and client deliverables only).
export function Developers({ devs, team, owners }: { devs: Dev[]; team: { id: string; name: string }[]; owners: Partial<Record<Area, string | null>> }) {
  const router = useRouter();
  const [open, setOpen] = useState(devs.length === 0);
  const [state, action, inviting] = useActionState<DevInviteState, FormData>(inviteDeveloper, {});
  const [msg, setMsg] = useState<DevInviteState | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = msg ?? state;
  const run = (fn: () => Promise<DevInviteState>) => start(async () => { setMsg(await fn()); router.refresh(); });

  return (
    <section aria-labelledby="devs-title" className="flex flex-col gap-3 rounded-card border border-line p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="devs-title" className="text-[15px] font-semibold">Team</h2>
          <p className="text-[13px] text-slate">New tasks go to the area&apos;s owner. Team logins see tasks and what clients are due. Sales also gets cold calling, the calendar and Safari Digital&apos;s own inquiries. Nobody here sees prices or invoices.</p>
        </div>
        {!open && <Button variant="secondary" className="h-9" onClick={() => setOpen(true)}>+ Invite someone</Button>}
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {AREAS.map((a) => (
          <label key={a.key} className="flex flex-col gap-1 text-[13px] font-medium">{a.label}
            <Select value={owners[a.key] ?? ""} disabled={pending} onChange={(e) => { const v = e.target.value || null; run(() => setAreaOwner(a.key, v)); }}>
              <option value="">Nobody yet</option>
              {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </label>
        ))}
      </div>

      {devs.length > 0 && (
        <ul className="flex flex-col">
          {devs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-[#F1F2F4] py-2.5 text-[13px]">
              <span className="flex size-8 items-center justify-center rounded-full bg-[#E7DEF9] text-[11px] font-semibold text-[#3E2A7A]">{d.name.slice(0, 2).toUpperCase()}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{d.name}</span>
                <span className="truncate text-xs text-slate">{d.email} · {d.signedIn ? "Signed in before" : "Hasn't set a password yet"}</span>
              </span>
              <button type="button" disabled={pending} onClick={() => run(() => newDeveloperLink(d.email))} className="font-medium text-brand">New link</button>
              {confirm === d.id
                ? <span className="flex items-center gap-2">Remove access?
                    <button type="button" onClick={() => { setConfirm(null); run(() => removeDeveloper(d.id)); }} className="font-semibold text-[#B42318]">Remove</button>
                    <button type="button" onClick={() => setConfirm(null)} className="text-slate">Cancel</button></span>
                : <button type="button" onClick={() => setConfirm(d.id)} className="text-slate hover:text-[#B42318]">Remove access</button>}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <form action={(f) => { setMsg(null); action(f); }} className="flex flex-col gap-3 rounded-control bg-sidebar p-3.5">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[13px] font-medium">Name<Input name="name" placeholder="e.g. Zenaice" /></label>
            <label className="flex flex-col gap-1 text-[13px] font-medium">Email<Input name="email" type="email" required placeholder="name@email.com" /></label>
            <label className="flex flex-col gap-1 text-[13px] font-medium">Area<Select name="area" defaultValue="content">{AREAS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select></label>
          </div>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" name="send_email" className="size-4 accent-[#1A6647]" />Email them the invite <span className="text-slate">(otherwise copy the link and send it on WhatsApp)</span></label>
          <div className="flex gap-2">
            <Button type="submit" className="h-9" disabled={inviting}>{inviting ? "Inviting…" : "Invite"}</Button>
            {devs.length > 0 && <Button type="button" variant="secondary" className="h-9" onClick={() => setOpen(false)}>Cancel</Button>}
          </div>
        </form>
      )}

      {shown?.error && <Alert>{shown.error}</Alert>}
      {shown?.ok && (
        <Alert tone="success">
          <span className="flex flex-col gap-1.5">
            <span>{shown.note}</span>
            {shown.link && (
              <span className="flex flex-wrap items-center gap-2">
                <code className="max-w-full select-all break-all rounded-[6px] border border-line bg-white px-2 py-1 font-mono text-[12px] text-ink">{shown.link}</code>
                <button type="button" onClick={() => navigator.clipboard?.writeText(shown.link!)} className="inline-flex items-center gap-1 font-medium"><Icon name="clipboard" size={14} />Copy</button>
              </span>
            )}
          </span>
        </Alert>
      )}
    </section>
  );
}
