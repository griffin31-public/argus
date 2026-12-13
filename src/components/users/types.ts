import type { Role } from "@/lib/auth/roles";

export interface UserRow {
  id: string;
  username: string;
  role: Role;
  disabledAt: string | null;
  displayName: string | null;
  email: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export type Notice = { tone: "ok" | "warn" | "error"; text: string } | null;

export type CallResult = { ok: boolean; data?: unknown; message?: string };

export type Status = "active" | "pending" | "disabled";

/** "pending": still on the one-time password from an admin (has not chosen their own yet). */
export function statusOf(u: UserRow): Status {
  if (u.disabledAt) return "disabled";
  if (u.mustChangePassword) return "pending";
  return "active";
}

export const STATUS_META: Record<Status, { label: string; cls: string }> = {
  active: { label: "Active", cls: "border-success/30 text-success" },
  pending: { label: "New password pending", cls: "border-info/30 text-info" },
  disabled: { label: "Disabled", cls: "border-border text-fg-muted" },
};

export async function call(url: string, init?: RequestInit): Promise<CallResult> {
  try {
    const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const b = await res.json().catch(() => ({}));
    if (b.success) return { ok: true, data: b.data };
    const field = b.error?.fields ? (Object.values(b.error.fields)[0] as string) : undefined;
    return { ok: false, message: field ?? b.error?.message ?? `Request failed (${res.status})` };
  } catch {
    return { ok: false, message: "Could not reach Argus" };
  }
}
