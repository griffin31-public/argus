import { redirect } from "next/navigation";

/** Automation runs are listed in the unified Activity timeline. */
export default function Page() {
  redirect("/activity?area=automation");
}
