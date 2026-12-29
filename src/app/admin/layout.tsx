import { AppShell } from "@/components/app-shell";
import { AccountFooter } from "@/components/account-footer";
import { LiveInquiries } from "@/components/live-inquiries";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const viewer = await requireAdmin();
  // Dev tasks waiting for a review (0 until 0039_dev_tasks.sql has run).
  const { count: toReview } = await (await createClient()).from("dev_tasks").select("id", { count: "exact", head: true }).eq("status", "review");
  return (
    <AppShell
      navLabel="Admin"
      badge="Admin"
      nav={[
        { href: "/admin", label: "Overview", icon: "home", exact: true },
        { href: "/admin/clients", label: "Clients", icon: "users" },
        { href: "/admin/content", label: "Content", icon: "film" },
        { href: "/admin/inquiries", label: "Inquiries", icon: "inbox" },
        { href: "/admin/calendar", label: "Calendar", icon: "calendar" },
        { href: "/admin/calls", label: "Cold calling", icon: "phone" },
        { href: "/admin/due", label: "Due this month", icon: "clipboard" },
        { href: "/admin/tasks", label: "Tasks", icon: "check", badge: toReview ?? 0 },
        { href: "/admin/requests", label: "Requests", icon: "message" },
        { href: "/admin/invoices", label: "Invoices", icon: "receipt" },
        { href: "/admin/payments", label: "Payments", icon: "clock" },
        { href: "/admin/settings", label: "Settings", icon: "settings" },
      ]}
      footer={<AccountFooter name={viewer.fullName ?? viewer.email} sub="Safari Digital" dark />}
    >
      {children}
      <LiveInquiries href="/admin/inquiries" />
    </AppShell>
  );
}
