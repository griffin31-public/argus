import { redirect } from "next/navigation";

/** Automations are listed on Jobs next to reports. */
export default function Page() {
  redirect("/jobs");
}
