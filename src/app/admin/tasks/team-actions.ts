"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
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
    subject: "You're invited to Safari Digital's dev tasks",
    heading: "Welcome to Safari Digital",
    intro: "Lovro invited you to the Safari Digital portal as a developer. You'll see the websites, landing pages and fixes assigned to you, send them for review and get feedback there.",
    rows: [["Your login", email]],
    path: "/login", url: link, button: "Set your password",
    footer: "The button works once and expires after 24 hours. If it has expired, ask Lovro for a new link.",
  } : {
    toDeveloper: true,
    subject: "You now have developer access to the Safari Digital portal",
    heading: "You've been added as a developer",
    intro: "Sign in with your existing password to see your dev tasks.",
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
  if (!isEmail(email)) return { error: "Enter the developer's email address." };
  const admin = createAdminClient();
  const origin = await siteOrigin();
  const { data: existing } = await admin.from("profiles").select("id, role, client_id").ilike("email", email).maybeSingle();
  let userId: string, link: string | null = null;
  if (existing) {
    if (existing.role === "admin") return { error: "That email is a Safari Digital admin account. Admins already see Dev tasks." };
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
  const { error } = await admin.from("profiles").update({ role: "developer", client_id: null, ...(name ? { full_name: name } : {}) }).eq("id", userId);
  if (error) return { error: migrate(error.message) };
  // Tasks nobody has yet go to the new developer (0041 assigns every new task to James).
  await admin.from("dev_tasks").update({ assignee: userId }).is("assignee", null);
  const emailed = sendEmail ? await emailDeveloper(email, link, origin) : false;
  revalidatePath("/admin/tasks");
  return {
    ok: true, email, link: link ?? undefined, emailed,
    note: emailed ? `Invite emailed to ${email}.` : link ? "Copy the link below and send it to them (WhatsApp is fine)." : `${email} can now sign in and will see Dev tasks.`,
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

// Take away developer access (their tasks stay; reassign them).
export async function removeDeveloper(profileId: string): Promise<DevInviteState> {
  await requireAdmin();
  const { error } = await createAdminClient().from("profiles").update({ role: "client" }).eq("id", profileId).eq("role", "developer");
  revalidatePath("/admin/tasks");
  return error ? { error: error.message } : { ok: true, note: "Access removed." };
}
