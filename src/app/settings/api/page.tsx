import { redirect } from "next/navigation";

/** Old Settings tab: API tokens are a row on Settings. */
export default function Page() {
  redirect("/settings");
}
