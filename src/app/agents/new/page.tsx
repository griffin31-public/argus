import { redirect } from "next/navigation";

/** Old page: a new investigation opens in the side panel on /agents (DESIGN.md: no edit pages). */
export default function Page() {
  redirect("/agents?new=investigation");
}
