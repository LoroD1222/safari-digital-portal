import type { Metadata } from "next";
import TasksPage from "@/app/portal/tasks/page";

export const metadata: Metadata = { title: "Dev tasks" };

// Same page as Safari Digital's internal account (/portal/tasks), for admins.
export default function AdminTasksPage(props: PageProps<"/admin/tasks">) {
  return <TasksPage {...(props as unknown as PageProps<"/portal/tasks">)} />;
}
