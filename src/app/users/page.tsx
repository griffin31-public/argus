import { redirect } from "next/navigation";

/** Users is a Settings tab now. */
export default function OldUsersPage() {
  redirect("/settings/users");
}
