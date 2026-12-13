import { UsersAdmin } from "@/components/users-admin";

export const dynamic = "force-dynamic";

/** Settings → Users: who can sign in and what they can do (admins only). */
export default function UsersSettingsPage() {
  return <UsersAdmin />;
}
