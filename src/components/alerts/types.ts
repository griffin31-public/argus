import type { Alert } from "@/db/schema";
import { ALERT_KINDS, coversItem, type AlertCovers, type AlertKind, type AlertWhen } from "@/lib/alerts";

export type { Alert, AlertCovers, AlertKind, AlertWhen };

export const KINDS: readonly AlertKind[] = ALERT_KINDS;

export const KIND_PLURAL: Record<AlertKind, string> = {
  report: "reports",
  automation: "automations",
  investigation: "investigations",
};

export const WHEN_LABEL: Record<AlertWhen, string> = {
  every_run: "Every run",
  found: "Only when something is found",
  failed: "Only on failure",
};

export const WHEN_HINT: Record<AlertWhen, string> = {
  every_run: "An email after every run, even when nothing was found.",
  found: "A report found rows, an automation made changes, or an investigation has findings.",
  failed: "A run or an action failed, or a job failed several times in a row (see Settings).",
};

export function covers(alert: Pick<Alert, "covers">, kind: AlertKind, id: string): boolean {
  return coversItem(alert.covers, kind, id);
}

const count = (n: number, kind: AlertKind) => `${n} ${n === 1 ? kind : KIND_PLURAL[kind]}`;

/** "Every job", "All reports", "3 reports, 1 automation". */
export function coversLabel(c: AlertCovers): string {
  if (c.all) return "Every job";
  const parts = [
    ...c.kinds.map((k) => `All ${KIND_PLURAL[k]}`),
    ...KINDS.filter((k) => !c.kinds.includes(k) && (c.ids[k] ?? []).length > 0).map((k) => count(c.ids[k].length, k)),
  ];
  return parts.length > 0 ? parts.join(", ") : "Nothing yet";
}
