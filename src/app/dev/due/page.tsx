import type { Metadata } from "next";
import DuePage from "@/app/portal/due/page";

export const metadata: Metadata = { title: "Due this month" };

export default function Page(props: PageProps<"/dev/due">) {
  return <DuePage {...(props as unknown as PageProps<"/portal/due">)} />;
}
