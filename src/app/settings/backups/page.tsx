import { redirect } from "next/navigation";

/** Old Settings tab: Backups has its own page in the sidebar. */
export default function Page() {
  redirect("/backups");
}
