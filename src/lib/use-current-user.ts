"use client";

import { useEffect, useState } from "react";
import type { Role } from "@/lib/auth/roles";

export interface CurrentUser {
  /** The user's id; null for machine and anonymous identities. */
  id: string | null;
  username: string | null;
  role: Role;
  displayName: string | null;
  email: string | null;
  mustChangePassword: boolean;
}

/**
 * Last answer, kept for the life of the tab: every page mounts its own shell, and starting from
 * null on each one made the admin-only sidebar items vanish and pop back on every click.
 */
let lastMe: CurrentUser | null = null;

/** One request at a time: the shell and the page both ask on mount. */
let pending: Promise<CurrentUser | null> | null = null;

function loadMe(): Promise<CurrentUser | null> {
  pending ??= fetch("/api/auth/me")
    .then((r) => r.json())
    .then((b) => (b.success ? (lastMe = b.data as CurrentUser) : null))
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** The signed-in user (null only on the very first load). Machine/anonymous identities report as admin. */
export function useCurrentUser(): CurrentUser | null {
  const [me, setMe] = useState<CurrentUser | null>(lastMe);
  useEffect(() => {
    let active = true;
    void loadMe().then((u) => {
      if (u && active) setMe(u);
    });
    return () => {
      active = false;
    };
  }, []);
  return me;
}
