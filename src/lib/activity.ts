import type { BarTone } from "@/lib/work-items";

export const ACTIVITY_AREAS = [
  "all",
  "runs",
  "report",
  "automation",
  "events",
  "users",
  "mail",
  "integrations",
  "system",
] as const;

export type ActivityAreaFilter = (typeof ACTIVITY_AREAS)[number];

export const ACTIVITY_OUTCOMES = ["all", "attention", "failed"] as const;
export type ActivityOutcomeFilter = (typeof ACTIVITY_OUTCOMES)[number];

export interface ActivityDetailField {
  label: string;
  value: string;
}

export interface ActivityFeedItem {
  id: string;
  kind: "report_run" | "automation_run" | "event";
  area: "report" | "automation" | "users" | "mail" | "integrations" | "system";
  areaLabel: string;
  title: string;
  subtitle: string | null;
  actor: string;
  tone: BarTone;
  statusLabel: string;
  timestamp: string;
  href: string | null;
  details: ActivityDetailField[];
  note: string | null;
  contextLink: { label: string; href: string } | null;
}

/** Fields of an activity run that the shared formatters need. */
export interface RunLike {
  source: "report" | "automation";
  mode: "audit" | "enforce" | "rollback" | null;
  records: number;
  changes: number | null;
}

/** "1.2s" between two ISO timestamps, or "—" while running or when the times are unusable. */
export function durationLabel(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return "—";
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** "128 rows" for reports; "40 checked · 3 planned" / "· 3 changed" for automations. */
export function runSummary(r: RunLike): string {
  if (r.source === "report") return `${r.records} row${r.records === 1 ? "" : "s"}`;
  const n = r.changes ?? 0;
  return `${r.records} checked · ${n} ${r.mode === "audit" ? "planned" : "changed"}`;
}

/** Format an ISO timestamp as a fixed-width local `YYYY-MM-DD HH:mm:ss` string for log scanning. */
export function formatLogTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
