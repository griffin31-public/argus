"use client";

import { useEffect, useState } from "react";
import type { Role } from "@/lib/auth/roles";

export interface CurrentUser {
  username: string | null;
  role: Role;
  displayName: string | null;
  email: string | null;
  recoveryEmail: string | null;
  authSource: "local" | "entra";
  mustChangePassword: boolean;
}

/**
 * Last answer, kept for the life of the tab: every page mounts its own shell, and starting from
 * null on each one made the admin-only sidebar items vanish and pop back on every click.
 */
let lastMe: CurrentUser | null = null;

/** The signed-in user (null only on the very first load). Machine/anonymous identities report as admin. */
export function useCurrentUser(): CurrentUser | null {
  const [me, setMe] = useState<CurrentUser | null>(lastMe);
  useEffect(() => {
    let active = true;
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        lastMe = b.data as CurrentUser;
        if (active) setMe(lastMe);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return me;
}
