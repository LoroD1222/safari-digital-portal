"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { AREAS, isArea, needsReview, type Area } from "@/lib/team-tasks";
import { siteOrigin } from "@/lib/origin";
import { emailConfigured, send } from "@/lib/email";

export type DevInviteState = { ok?: boolean; error?: string; email?: string; link?: string; emailed?: boolean; note?: string };

const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const migrate = (m: string) => (/developer/.test(m) && /enum|invalid input/i.test(m) ? "Run 0040_developer_role.sql in Supabase first." : m);

// Same safe link as client invites: opening it doesn't use it up, only "Set up my account" does.
function safeLink(origin: string, tokenHash: string, type: "invite" | "recovery") {
  const base = process.env.PORTAL_URL?.replace(/\/$/, "") || origin;
  return `${base}/auth/confirm?${new URLSearchParams({ token_hash: tokenHash, type })}`;
}

async function emailDeveloper(email: string, link: string | null, origin: string) {
  if (!emailConfigured()) return false;
  const login = (process.env.PORTAL_URL?.replace(/\/$/, "") || origin) + "/login";
  return send([email], link ? {
    toDeveloper: true,
    subject: "You're invited to Safari Digital's tasks",
    heading: "Welcome to Safari Digital",
    intro: "Lovro invited you to the Safari Digital team portal. You'll see your tasks and what each client is due this month, and get feedback there.",
    rows: [["Your login", email]],
    path: "/login", url: link, button: "Set your password",
    footer: "The button works once and expires after 24 hours. If it has expired, ask Lovro for a new link.",
  } : {
    toDeveloper: true,
    subject: "You now have team access to the Safari Digital portal",
    heading: "You've been added to the team",
    intro: "Sign in with your existing password to see your tasks.",
    path: "/login", url: login, button: "Sign in",
  }, origin);
}

async function needsPassword(userId: string) {
  const admin = createAdminClient();
  const { data } = await admin.auth.admin.getUserById(userId);
  await admin.auth.admin.updateUserById(userId, { user_metadata: { ...(data?.user?.user_metadata ?? {}), needs_password: true } });
}

// Invite a developer, or turn an existing (unlinked) account into one.
export async function inviteDeveloper(_: DevInviteState, form: FormData): Promise<DevInviteState> {
  await requireAdmin();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim().slice(0, 120) || null;
  const sendEmail = form.get("send_email") === "on";
  const area: Area = isArea(form.get("area")) ? (form.get("area") as Area) : "dev";
  if (!isEmail(email)) return { error: "Enter their email address." };
  const admin = createAdminClient();
  const origin = await siteOrigin();
  // Sales works on Safari Digital's own account: cold calling, calendar, its inquiries and pipeline, plus tasks.
  // Everyone else gets a team login: tasks and what clients are due.
  let home: string | null = null;
  if (area === "sales") {
    const { data: own } = await admin.from("clients").select("id").eq("is_internal", true).order("created_at").limit(1).maybeSingle();
    if (!own) return { error: "Mark Safari Digital's own client page as internal first, then invite sales." };
    home = own.id as string;
  }
  const { data: existing } = await admin.from("profiles").select("id, role, client_id").ilike("email", email).maybeSingle();
  let userId: string, link: string | null = null;
  if (existing) {
    if (existing.role === "admin") return { error: "That email is a Safari Digital admin account. Admins already see Tasks." };
    if (existing.client_id) {
      // A login on Safari Digital's own account becomes a developer (and stops getting that account's emails).
      const { data: c } = await admin.from("clients").select("name, is_internal").eq("id", existing.client_id).maybeSingle();
      if (!c?.is_internal) return { error: `That account is a portal login for ${c?.name ?? "a client"}. Remove it there first, or use another email.` };
    }
    userId = existing.id as string;
    const { data: au } = await admin.auth.admin.getUserById(userId);
    if (!au?.user?.last_sign_in_at) {
      const res = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: `${origin}/auth/confirm` } });
      if (res.error) return { error: "Couldn't create the invite. " + res.error.message };
      await needsPassword(userId);
      link = safeLink(origin, res.data.properties.hashed_token, "recovery");
    }
  } else {
    const { data, error } = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo: `${origin}/auth/confirm` } });
    if (error || !data?.user) return { error: "Couldn't create the invite. " + (error?.message ?? "") };
    userId = data.user.id;
    await needsPassword(userId);
    link = safeLink(origin, data.properties.hashed_token, "invite");
  }
  const { error } = await admin.from("profiles").update({ role: home ? "client" : "developer", client_id: home, ...(name ? { full_name: name } : {}) }).eq("id", userId);
  if (error) return { error: migrate(error.message) };
  // An area without an owner is now theirs, with the open tasks waiting in it.
  const { data: own } = await admin.from("team_areas").select("owner").eq("area", area).maybeSingle();
  if (!own?.owner) await giveArea(area, userId);
  const emailed = sendEmail ? await emailDeveloper(email, link, origin) : false;
  revalidatePath("/admin/tasks");
  return {
    ok: true, email, link: link ?? undefined, emailed,
    note: emailed ? `Invite emailed to ${email}.` : link ? "Copy the link below and send it to them (WhatsApp is fine)." : `${email} can now sign in and will see Tasks.`,
  };
}

export async function newDeveloperLink(email: string): Promise<DevInviteState> {
  await requireAdmin();
  const admin = createAdminClient();
  const origin = await siteOrigin();
  const res = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: `${origin}/auth/confirm` } });
  if (res.error) return { error: "Couldn't create a link. " + res.error.message };
  if (res.data.user) await needsPassword(res.data.user.id);
  const link = safeLink(origin, res.data.properties.hashed_token, "recovery");
  return { ok: true, email, link, emailed: false, note: "Copy the link below and send it to them (WhatsApp is fine)." };
}

async function giveArea(area: Area, owner: string | null) {
  const admin = createAdminClient();
  const { error } = await admin.from("team_areas").upsert({ area, owner });
  if (!error && owner) await admin.from("dev_tasks").update({ assignee: owner }).eq("area", area).is("assignee", null).neq("status", "done");
  return error;
}

// New tasks in an area go to its owner. Tasks someone already has stay with them.
export async function setAreaOwner(area: Area, owner: string | null): Promise<DevInviteState> {
  await requireAdmin();
  if (!isArea(area)) return { error: "Unknown area." };
  const error = await giveArea(area, owner || null);
  for (const p of ["/admin/tasks", "/portal/tasks", "/dev/tasks", "/admin/due"]) revalidatePath(p);
  return error ? { error: /team_areas/.test(error.message) ? "Run 0049_team_tasks.sql in Supabase first." : error.message } : { ok: true, note: `${AREAS.find((a) => a.key === area)!.label} updated.${needsReview(area) ? "" : " They mark their own tasks done."}` };
}

// Take away team access (their tasks stay; reassign them). Their areas wait for a new owner.
export async function removeDeveloper(profileId: string): Promise<DevInviteState> {
  await requireAdmin();
  const admin = createAdminClient();
  // Team logins, and logins on Safari Digital's own account (sales). Never an admin or a client's login.
  const { data: p } = await admin.from("profiles").select("role, client_id, clients(is_internal)").eq("id", profileId).maybeSingle();
  const account = (Array.isArray(p?.clients) ? p.clients[0] : p?.clients) as { is_internal?: boolean } | null | undefined;
  if (!p || (p.role !== "developer" && !(p.role === "client" && account?.is_internal))) return { error: "That isn't a team login." };
  const { error } = await admin.from("profiles").update({ role: "client", client_id: null }).eq("id", profileId);
  if (!error) await admin.from("team_areas").update({ owner: null }).eq("owner", profileId);
  revalidatePath("/admin/tasks");
  return error ? { error: error.message } : { ok: true, note: "Access removed." };
}
