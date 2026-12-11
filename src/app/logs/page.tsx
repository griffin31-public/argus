import { redirect } from "next/navigation";

/** Platform and tenant events live in the unified Activity timeline. */
export default function LogsPage() {
  redirect("/activity?area=events");
}
