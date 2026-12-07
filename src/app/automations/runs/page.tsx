import { redirect } from "next/navigation";

/** Automation runs are listed in Activity. */
export default function Page() {
  redirect("/activity?source=automation");
}
