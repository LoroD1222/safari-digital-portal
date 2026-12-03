import type { Metadata } from "next";
import TasksPage from "@/app/portal/tasks/page";

export const metadata: Metadata = { title: "My tasks" };

// The developer's dashboard: the same Dev tasks page as admin and the internal account.
export default function DevTasksPage(props: PageProps<"/dev/tasks">) {
  return <TasksPage {...(props as unknown as PageProps<"/portal/tasks">)} />;
}
