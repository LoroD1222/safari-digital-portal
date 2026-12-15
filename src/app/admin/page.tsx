import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TZS_PER_USD, formatMoney, invoiceState, mrrUsd, type Invoice, WEBSITE_PRICE, type WebsitePackage, type Client, type ClientPrivate, type ContentItem, type SupportRequest } from "@/lib/types";
import { getSettings } from "@/lib/settings";
import { monthBounds } from "@/lib/dates";
import { ButtonLink, EmptyState, PageHeader, Stat } from "@/components/ui";
import { ActivityList, AttentionList, Section, type AttentionItem } from "@/components/blocks";
import { Icon } from "@/components/icons";
import { MrrChart } from "@/components/mrr-chart";
import { plansByClient, type SeoPlanMonth } from "@/lib/seo-plan";

export const metadata: Metadata = { title: "Overview" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Dar_es_Salaam" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function AdminOverview() {
  const viewer = await requireAdmin();
  const supabase = await createClient();
  const [{ data: cs }, { data: content }, { data: reqs }, { data: act }, { data: bills, error: billsError }] = await Promise.all([
    supabase.from("clients").select("*").order("updated_at", { ascending: false }),
    supabase.from("content_items").select("id, client_id, title, status, updated_at").in("status", ["awaiting_approval", "changes_requested", "approved"]),
    supabase.from("requests").select("*").neq("status", "completed").order("last_message_at", { ascending: false }),
    supabase.from("activity").select("id, client_id, message, created_at, admin_link, actor_role").order("created_at", { ascending: false }).limit(8),
    supabase.from("client_private").select("*"),
  ]);
  const { data: planRows } = await supabase.from("seo_plan").select("*"); // missing before 0032: no SEO in MRR
  // Our own business (internal) isn't a client: out of counts and income.
  const everyone = (cs ?? []) as Client[];
  const clients = everyone.filter((c) => !c.is_internal);
  const items = (content ?? []) as ContentItem[];
  const requests = (reqs ?? []) as SupportRequest[];
  const name = Object.fromEntries(everyone.map((c) => [c.id, c.name]));
  const seoIds = new Set(clients.filter((c) => c.seo_enabled).map((c) => c.id));
  const plans = plansByClient(((planRows ?? []) as (SeoPlanMonth & { client_id: string })[]).filter((r) => seoIds.has(r.client_id)),
    clients.filter((c) => c.seo_enabled).map((c) => ({ client_id: c.id, seo_start: c.seo_start })));
  const rate = Number((await getSettings()).tzs_per_usd) || DEFAULT_TZS_PER_USD;
  const revenue = mrrUsd(clients, (bills ?? []) as ClientPrivate[], { plans, rate });
  const totals = revenue.total > 0;
  const activeCount = clients.filter((c) => c.account_status !== "paused").length;
  const history = totals || revenue.upcoming ? revenue.history : [];

  const live = clients.filter((c) => c.account_status !== "paused");
  const awaitingOnboarding = live.filter((c) => c.onboarding_status !== "setup_complete");
  const awaitingApproval = items.filter((i) => i.status === "awaiting_approval");

  const attention: AttentionItem[] = [];
  for (const c of live.filter((c) => c.onboarding_status === "submitted")) attention.push({ key: `ob-${c.id}`, title: `${c.name} — onboarding submitted`, detail: "Ready to review", href: `/admin/clients/${c.id}?tab=onboarding` });
  for (const i of items.filter((i) => i.status === "changes_requested")) attention.push({ key: `ch-${i.id}`, title: `${name[i.client_id] ?? "Client"} — changes requested`, detail: i.title, href: `/admin/content/${i.id}`, tone: "red" });
  for (const c of live.filter((c) => c.design_review === "changes_requested" && c.website_stage === "awaiting_approval")) attention.push({ key: `ds-${c.id}`, title: `${c.name} — design feedback`, detail: c.design_feedback ?? undefined, href: `/admin/clients/${c.id}`, tone: "red" });
  for (const r of requests.filter((r) => r.last_message_role === "client" && r.status !== "waiting_for_client")) attention.push({ key: `rq-${r.id}`, title: `${name[r.client_id] ?? "Client"} — ${r.status === "submitted" ? "new request" : "replied"}`, detail: r.subject, href: `/admin/requests/${r.id}` });
  for (const c of live.filter((c) => c.marketing_package && !c.meta_access_confirmed && ["submitted", "being_reviewed", "setup_complete"].includes(c.onboarding_status))) attention.push({ key: `meta-${c.id}`, title: `${c.name} — Meta access not confirmed`, detail: "Check Business Suite, then confirm in Connections", href: `/admin/clients/${c.id}?tab=connections`, tone: "blue" });
  for (const i of items.filter((i) => i.status === "approved")) attention.push({ key: `ap-${i.id}`, title: `${name[i.client_id] ?? "Client"} — approved, ready to schedule`, detail: i.title, href: `/admin/content/${i.id}`, tone: "blue" });

  const { data: invs } = await supabase.from("invoices").select("id, client_id, number, total, due_date, status").in("status", ["draft", "sent"]);
  const drafts = (invs ?? []).filter((i) => i.status === "draft");
  if (drafts.length) attention.push({ key: "inv-drafts", title: `${drafts.length} ${drafts.length === 1 ? "invoice needs" : "invoices need"} your approval`, detail: "Check, then approve and send", href: "/admin/invoices?status=draft", tone: "blue" });
  for (const i of (invs ?? []).filter((i) => i.status === "sent" && invoiceState(i as Pick<Invoice, "status" | "due_date">) === "overdue")) {
    attention.push({ key: `inv-${i.id}`, title: `${name[i.client_id] ?? "Client"} — invoice overdue`, detail: `${i.number} · ${formatMoney(Number(i.total), "USD")}`, href: `/admin/invoices/${i.id}`, tone: "red" });
  }

  // Website income from each client's settings: their website price (after discount),
  // in the month they started (billing start date, or the day they were added). USD.
  const months = Array.from({ length: 12 }, (_, i) => monthBounds(i - 11));
  const priv = Object.fromEntries(((bills ?? []) as ClientPrivate[]).map((b) => [b.client_id, b]));
  const websites = clients.filter((c) => c.website_package).map((c) => {
    const b = priv[c.id];
    const fee = b?.website_fee != null ? Number(b.website_fee) : WEBSITE_PRICE[c.website_package as WebsitePackage] ?? 0;
    return { fee, day: (b?.website_built_on ?? b?.billing_start ?? c.created_at).slice(0, 10) };
  }).filter((w) => w.fee > 0);
  // Extra landing pages count too, in the month they were built.
  for (const b of (bills ?? []) as ClientPrivate[]) {
    if (b.landing_fee != null && Number(b.landing_fee) > 0) {
      const c = clients.find((x) => x.id === b.client_id);
      websites.push({ fee: Number(b.landing_fee), day: (b.landing_built_on ?? b.billing_start ?? c?.created_at ?? new Date().toISOString()).slice(0, 10) });
    }
  }
  const inWindow = websites.filter((w) => w.day >= months[0].start);
  const websiteSeries = months.map((m) => ({
    month: m.start, label: m.label.split(" ")[0].slice(0, 3),
    value: Math.round(inWindow.filter((w) => w.day >= m.start && w.day < m.next).reduce((t, w) => t + w.fee, 0) * 100) / 100,
  }));
  const websiteYear = websiteSeries.reduce((t, d) => t + d.value, 0);
  const websiteThisMonth = websiteSeries[websiteSeries.length - 1].value;

  const first = (viewer.fullName ?? "").split(" ")[0];
  return (
    <>
      <PageHeader title={`${greeting()}${first ? `, ${first}` : ""}`} subtitle="Here's what needs doing today." />
      <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <Stat label="MRR" value={totals ? formatMoney(revenue.total, "USD") : "—"}
          note={billsError ? "Run 0007_billing.sql in Supabase" : totals ? `${revenue.paying + revenue.upcoming} of ${revenue.billable} clients priced${revenue.upcoming ? ` · incl. ${revenue.upcoming} starting later` : ""}` : "Add each client's monthly price"} href="/admin/clients" />
        <Stat label="Active clients" value={activeCount} href="/admin/clients" />
        <Stat label="Awaiting onboarding" value={awaitingOnboarding.length} href="/admin/clients" />
        <Stat label="Content awaiting approval" value={awaitingApproval.length} href="/admin/content?status=awaiting_approval" />
        <Stat label="Open requests" value={requests.length} href="/admin/requests" />
      </section>
      {history.length > 0 && (
        <MrrChart data={history} currency="USD"
          note={revenue.hasTzs ? `In USD, from each client's price and start date. TZS prices converted at ${rate.toLocaleString("en-US")} TZS = 1 USD.` : undefined} />
      )}
      <MrrChart id="web" data={websiteSeries} currency="USD" title="Website income · last 12 months"
        note="Each client's website price (after discount), in the month it was built"
        headline={formatMoney(websiteYear, "USD")}
        subline={`${inWindow.length} ${inWindow.length === 1 ? "website" : "websites"} · ${formatMoney(websiteThisMonth, "USD")} this month`} />
      {clients.length === 0 ? (
        <EmptyState title="No clients yet" body="Add your first client to start tracking their onboarding, content and inquiries."
          action={<ButtonLink href="/admin/clients/new"><Icon name="plus" size={16} />Add client</ButtonLink>} />
      ) : (
        <div className="flex flex-wrap gap-8">
          <div className="min-w-[280px] flex-[1_1_400px]">
            <Section title="Needs attention">
              <AttentionList items={attention.slice(0, 12)} empty="Nothing waiting on you right now." />
            </Section>
          </div>
          <div className="min-w-[260px] flex-[1_1_280px]">
            <Section title="Recent activity">
              <ActivityList empty="Client activity will show up here."
                items={(act ?? []).map((a) => ({ id: a.id, message: a.message, created_at: a.created_at, href: a.admin_link, who: name[a.client_id] }))} />
            </Section>
          </div>
        </div>
      )}
    </>
  );
}
