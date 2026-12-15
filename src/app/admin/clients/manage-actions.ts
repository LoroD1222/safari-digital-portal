"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";
import { emailList, notifyClient } from "@/lib/email";
import type { Campaign, OnboardingStatus, WebsiteStage } from "@/lib/types";
import type { Answers } from "@/lib/onboarding";
import { syncClient } from "@/lib/meta";
import { resendFailed, sendTestEvent } from "@/lib/meta-events";
import { checkSenderDomain } from "@/lib/followups";
import { clientResend, cleanKey } from "@/lib/resend-keys";
import { createAdminClient } from "@/lib/supabase/admin";

export type FormState = { error?: string; saved?: boolean; message?: string };

const STAGES: WebsiteStage[] = ["info_received", "design", "awaiting_approval", "development", "live"];
const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v.trim() : ""; };
const count = (f: FormData, k: string) => { const s = str(f, k); if (!s) return null; const n = Math.round(Number(s)); return Number.isFinite(n) && n >= 0 ? Math.min(n, 999) : NaN; };
const done = () => revalidatePath("/", "layout");

export async function saveWebsiteProject(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const stage = str(form, "website_stage") as WebsiteStage;
  const preview = str(form, "website_preview_url");
  const cms = str(form, "cms_url");
  if (cms && !/^https:\/\//.test(cms)) return { error: "The Sanity Studio link must start with https://" };
  if (!STAGES.includes(stage)) return { error: "Choose a stage." };
  if (preview && !/^https?:\/\//.test(preview)) return { error: "The preview link must start with https://" };
  const supabase = await createClient();
  if (stage === "awaiting_approval" && !preview) return { error: "Add the design preview link so the client can review it." };
  const { data: before } = await supabase.from("clients").select("website_stage, design_review").eq("id", clientId).single();
  const askReview = stage === "awaiting_approval" && before?.design_review !== "pending";
  const { error } = await supabase.from("clients").update({
    website_stage: stage, website_preview_url: preview || null, cms_url: cms || null,
    ...(askReview ? { design_review: "pending", design_feedback: null } : {}),
  }).eq("id", clientId);
  if (error) return { error: error.message.includes("cms_url") ? "Run 0006_cms.sql in Supabase first." : error.message.includes("website_stage") ? "Run 0005_portal.sql in Supabase first." : error.message };
  if (askReview) {
    await logActivity({ clientId, actor: "admin", message: "Website design ready for your review", clientLink: "/portal/website" });
    await notifyClient(clientId, {
      subject: "Your website design is ready to review",
      intro: "Your new website design is ready. Take a look and approve it, or tell us what to change.",
      path: "/portal/website", button: "Review the design",
    });
    done();
    return { saved: true, message: "Saved and sent to the client for review." };
  }
  if (before?.website_stage !== stage) {
    const label = { info_received: "Information received", design: "Design in progress", awaiting_approval: "Awaiting your approval", development: "Development", live: "Website launched" }[stage];
    await logActivity({ clientId, actor: "admin", message: stage === "live" ? "Your website is live" : `Website moved to: ${label}`, clientLink: "/portal/website" });
  }
  done();
  return { saved: true };
}

export async function requestDesignReview(clientId: string): Promise<FormState> {
  await requireAdmin();
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("website_preview_url").eq("id", clientId).single();
  if (!c?.website_preview_url) return { error: "Add a preview link first." };
  const { error } = await supabase.from("clients").update({ design_review: "pending", design_feedback: null, website_stage: "awaiting_approval" }).eq("id", clientId);
  if (error) return { error: error.message };
  await logActivity({ clientId, actor: "admin", message: "Website design ready for your review", clientLink: "/portal/website" });
  await notifyClient(clientId, {
    subject: "Your website design is ready to review",
    intro: "Your new website design is ready. Take a look and approve it, or tell us what to change.",
    path: "/portal/website", button: "Review the design",
  });
  done();
  return { saved: true, message: "Sent to the client for review." };
}

export async function savePlan(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const reels = count(form, "plan_reels");
  const posts = count(form, "plan_posts");
  if (Number.isNaN(reels) || Number.isNaN(posts)) return { error: "Use whole numbers." };
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ plan_reels: reels, plan_posts: posts }).eq("id", clientId);
  if (error) return { error: error.message };
  done();
  return { saved: true };
}

export async function requestMissingInfo(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const note = str(form, "onboarding_note").slice(0, 2000);
  if (!note) return { error: "Say what's missing." };
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ onboarding_note: note, onboarding_status: "in_progress" }).eq("id", clientId);
  if (error) return { error: error.message };
  await logActivity({ clientId, actor: "admin", message: "Safari Digital asked for a few more details", clientLink: "/onboarding" });
  await notifyClient(clientId, {
    subject: "We need a few more details",
    intro: "Thanks for your onboarding answers. We need a little more before we can start:",
    detail: note, path: "/onboarding", button: "Add the details",
  });
  done();
  return { saved: true, message: "Sent. The client sees this on their dashboard and in onboarding." };
}

export async function setOnboardingStatus(clientId: string, status: OnboardingStatus) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("clients").update({ onboarding_status: status, ...(status === "setup_complete" ? { onboarding_note: null } : {}) }).eq("id", clientId);
  if (status === "setup_complete") await logActivity({ clientId, actor: "admin", message: "Your setup is complete", clientLink: "/portal" });
  done();
}

export async function createInquiryKey(clientId: string) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("clients").update({ inquiry_form_key: "sdf_" + randomBytes(18).toString("base64url") }).eq("id", clientId);
  done();
}

export async function saveMeta(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const account = str(form, "meta_ad_account_id").replace(/^act_/, "");
  if (account && !/^\d{5,20}$/.test(account)) return { error: "The ad account ID is a number, like 1234567890." };
  const confirmed = form.get("meta_access_confirmed") === "on";
  const supabase = await createClient();
  const { data: before } = await supabase.from("clients").select("meta_access_confirmed").eq("id", clientId).single();
  const { error } = await supabase.from("clients").update({ meta_access_confirmed: confirmed, meta_ad_account_id: account ? `act_${account}` : null }).eq("id", clientId);
  if (error) return { error: error.message };
  if (confirmed && !before?.meta_access_confirmed) {
    await logActivity({ clientId, actor: "admin", message: "Safari Digital confirmed access to your Facebook & Instagram", clientLink: "/portal" });
  }
  done();
  return { saved: true };
}

export async function saveAdReport(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const month = str(form, "month");
  if (!/^\d{4}-\d{2}-01$/.test(month)) return { error: "Choose a month." };
  const spend = Number(str(form, "meta_spend") || "0");
  const inquiries = Number(str(form, "meta_inquiries") || "0");
  if (!Number.isFinite(spend) || spend < 0) return { error: "Ad spend must be a positive number." };
  if (!Number.isInteger(inquiries) || inquiries < 0) return { error: "Meta inquiries must be a whole number." };

  const names = form.getAll("c_name").map(String);
  const campaigns: Campaign[] = [];
  names.forEach((name, i) => {
    if (!name.trim()) return;
    const st = String(form.getAll("c_status")[i] ?? "active");
    campaigns.push({
      name: name.trim().slice(0, 120),
      status: (["active", "paused", "ended"].includes(st) ? st : "active") as Campaign["status"],
      spend: Math.max(0, Number(form.getAll("c_spend")[i]) || 0),
      inquiries: Math.max(0, Math.round(Number(form.getAll("c_inquiries")[i]) || 0)),
    });
  });

  const supabase = await createClient();
  const { error } = await supabase.from("ad_reports").upsert({
    client_id: clientId, month, meta_spend: Math.round(spend * 100) / 100, meta_inquiries: inquiries, campaigns,
    note: str(form, "note").slice(0, 1000) || null, source: "manual", updated_by: viewer.id,
  }, { onConflict: "client_id,month" });
  if (error) return { error: error.message.includes("ad_reports") ? "Run 0005_portal.sql in Supabase first." : error.message };
  await logActivity({ clientId, actor: "admin", message: "Advertising results updated", clientLink: "/portal/marketing/advertising", visibleToClient: true });
  done();
  return { saved: true };
}

export async function syncMetaNow(clientId: string): Promise<FormState> {
  await requireAdmin();
  const r = await syncClient(clientId);
  if (!r.ok) return { error: r.message };
  done();
  return { saved: true, message: "Synced. The client's Advertising page now shows this month's results from Meta." };
}

export async function saveMetaDataset(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = str(form, "meta_dataset_id");
  if (id && !/^\d{10,20}$/.test(id)) return { error: "The dataset ID is a number, like 1995031924787890." };
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ meta_dataset_id: id || null }).eq("id", clientId);
  if (error) return { error: /meta_dataset_id/.test(error.message) ? "Run 0008_meta_events.sql in Supabase first." : error.message };
  // Meta tokens start with "EA" (EAA…, EAG… for newer Events Manager tokens). Drop any spaces or line breaks from copying.
  const token = str(form, "meta_capi_token").replace(/\s+/g, "");
  const clear = form.get("clear_capi_token") === "on";
  if (token || clear) {
    if (token && !/^EA[A-Za-z0-9_-]{40,}$/.test(token)) return { error: "That doesn't look like a Meta access token (they start with EA). Copy it again from Events Manager → Settings → Conversions API." };
    const { error: e2 } = await supabase.from("client_private").upsert({ client_id: clientId, meta_capi_token: clear ? null : token });
    if (e2) return { error: /meta_capi_token/.test(e2.message) ? "Run 0009_dataset_token.sql in Supabase first." : e2.message };
  }
  done();
  return { saved: true, message: id ? "Saved. New inquiries and status changes now go to Meta." : "Saved. Events to Meta are off for this client." };
}

export async function sendMetaTestEvent(clientId: string, testCode: string): Promise<FormState> {
  await requireAdmin();
  const code = testCode.trim();
  if (!/^[A-Za-z0-9]{3,20}$/.test(code)) return { error: "Paste the test code from Events Manager → Test events (looks like TEST12345)." };
  const supabase = await createClient();
  const { data } = await supabase.from("clients").select("meta_dataset_id").eq("id", clientId).single();
  if (!data?.meta_dataset_id) return { error: "Save the dataset ID first." };
  const res = await sendTestEvent(clientId, data.meta_dataset_id, code);
  return res.ok ? { saved: true, message: "Test event sent. It should appear in Events Manager → Test events within a minute." } : { error: res.error };
}

export async function resendMetaEvents(clientId: string): Promise<FormState> {
  await requireAdmin();
  const r = await resendFailed(clientId);
  revalidatePath(`/admin/clients/${clientId}`);
  if (!r.tried) return { saved: true, message: "No failed leads from the last 7 days to resend." };
  if (r.sent === r.tried) return { saved: true, message: `Resent ${r.sent} lead${r.sent === 1 ? "" : "s"} to Meta.` };
  return { error: `${r.sent} of ${r.tried} sent. ${r.lastError ?? ""}`.trim() };
}

// The address follow-up emails go from. Ready only when its domain is verified in Resend.
export async function saveFollowupSender(clientId: string, _: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const email = str(form, "from_email").toLowerCase();
  const name = str(form, "from_name").slice(0, 80);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a full email address, e.g. bookings@theircompany.com" };
  // The client's own Resend account: empty fields keep what's saved.
  const newKey = cleanKey(str(form, "resend_key"));
  const newSecret = cleanKey(str(form, "webhook_secret"));
  const admin = createAdminClient();
  if (form.get("remove_key") === "on") {
    await admin.from("client_resend").delete().eq("client_id", clientId);
  } else if (newKey || newSecret) {
    if (newKey && !/^re_[A-Za-z0-9_]{10,}$/.test(newKey)) return { error: "That doesn't look like a Resend API key. They start with re_." };
    if (newSecret && !/^whsec_/.test(newSecret)) return { error: "That doesn't look like a Resend webhook signing secret. They start with whsec_." };
    const current = await clientResend(clientId);
    if (!newKey && !current) return { error: "Add the client's Resend API key first." };
    const { error: kErr } = await admin.from("client_resend").upsert({
      client_id: clientId, api_key: newKey || current!.apiKey, webhook_secret: newSecret || current?.webhookSecret || null, updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    if (kErr) return { error: /client_resend|schema cache/.test(kErr.message) ? "Run 0029_client_resend.sql in Supabase first." : kErr.message };
  }
  const own = await clientResend(clientId);
  let check: { ready: boolean; message: string; blocked?: boolean } = email ? await checkSenderDomain(email, own?.apiKey) : { ready: false, message: "Removed. No follow-up emails will be sent for this client." };
  // The key can't list domains, but the admin checked Resend by hand: trust that.
  if (email && !check.ready && check.blocked && form.get("manual_ok") === "on") {
    check = { ready: true, message: `Marked ready by hand. Follow-ups will go from ${email}; if the domain isn't really verified, Resend refuses them and they show as Failed.` };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("followup_settings").upsert({
    client_id: clientId, from_email: email || null, from_name: name || null,
    sender_ready: check.ready, sender_checked_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }, { onConflict: "client_id" });
  if (error) return { error: /followup_settings|schema cache/.test(error.message) ? "Run 0020_followups.sql in Supabase first." : error.message };
  done();
  return check.ready ? { saved: true, message: check.message } : { error: email ? `Saved, but emails can't go yet. ${check.message}` : check.message };
}

// Safari Digital corrects or fills in the client's onboarding answers. Only the fields the editor knows
// change; the client's checklist progress and anything else saved stays as it is.
export async function saveOnboardingAnswers(clientId: string, next: Answers): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const text = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : undefined) || undefined;
  const words = (v: unknown) => Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean).map((x) => x.slice(0, 80)))].slice(0, 30) : [];
  const pick = <T extends string>(v: unknown, ok: readonly T[]) => (ok as readonly unknown[]).includes(v) ? (v as T) : undefined;
  const b = next.business ?? {}, m = next.marketing ?? {}, w = next.website ?? {}, f = next.files ?? {}, o = next.seo ?? {};
  const typed = text(b.inquiry_email, 600);
  const list = emailList(typed);
  if (typed && list.length !== typed.split(/[,;\s]+/).filter(Boolean).length) return { ok: false, error: "One of the inquiry emails doesn't look like an email address. Separate them with commas." };
  const email = list.join(", ") || undefined;
  const budget = text(m.budget, 20)?.replace(/[$,\s]/g, "");
  if (budget && !/^\d+(\.\d+)?$/.test(budget)) return { ok: false, error: "Write the ad budget as a number of dollars, e.g. 500." };

  const admin = createAdminClient();
  const { data: cur, error: readErr } = await admin.from("onboarding_responses").select("data").eq("client_id", clientId).maybeSingle();
  if (readErr) return { ok: false, error: readErr.message };
  const old = (cur?.data ?? {}) as Answers;
  const data: Answers = {
    ...old,
    business: { ...old.business,
      contact_name: text(b.contact_name, 120), whatsapp: text(b.whatsapp, 40), about: text(b.about),
      offers: words(b.offers), markets: words(b.markets), inquiry_dest: pick(b.inquiry_dest, ["whatsapp", "email", "both"] as const), inquiry_email: email,
    },
    marketing: { ...old.marketing,
      instagram: text(m.instagram, 200), facebook: text(m.facebook, 200), no_instagram: !!m.no_instagram,
      people_added: !!m.people_added, payment_added: !!m.payment_added, budget, ad_goals: words(m.ad_goals), promote: text(m.promote),
    },
    website: { ...old.website,
      current_site: text(w.current_site, 200), domain_choice: pick(w.domain_choice, ["have", "need", "unsure"] as const),
      domain: text(w.domain, 200), registrar: text(w.registrar, 120), wanted_domain: text(w.wanted_domain, 200),
      goals: words(w.goals), pages: words(w.pages), likes: text(w.likes),
    },
    seo: { ...old.seo,
      site: text(o.site, 200), platform: pick(o.platform, ["wordpress", "wix", "squarespace", "safari_digital", "other", "unsure"] as const),
      platform_other: text(o.platform_other, 120), tours: text(o.tours), keywords: words(o.keywords), markets: words(o.markets), competitors: text(o.competitors),
      has_gsc: pick(o.has_gsc, ["yes", "no", "unsure"] as const), gsc_added: !!o.gsc_added, ga_added: !!o.ga_added, site_access_added: !!o.site_access_added,
    },
    files: { ...old.files,
      mode: pick(f.mode, ["drive", "upload"] as const), drive_link: text(f.drive_link, 500), drive_shared: !!f.drive_shared, reviews: text(f.reviews),
    },
  };
  if (data.files?.drive_link && !/^https?:\/\//i.test(data.files.drive_link)) return { ok: false, error: "The Drive folder link should start with https://" };
  const { error } = await admin.from("onboarding_responses").upsert({ client_id: clientId, data, updated_at: new Date().toISOString() }, { onConflict: "client_id" });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/clients/${clientId}`);
  return { ok: true };
}
