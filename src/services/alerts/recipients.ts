import { alertsDao } from "@/db/dao/alerts";
import type { Alert, AlertKind } from "@/db/schema";

/** What happened in a run, as far as alerts care (DESIGN.md → Alerts). */
export interface RunOutcome {
  kind: AlertKind;
  id: string;
  /** Something was found: a report's condition passed and it isn't empty, changes, findings. */
  found: boolean;
  /** The run, or one of its actions, failed. */
  failed: boolean;
}

/** Does this alert want an email for this outcome? */
export function alertFires(alert: Pick<Alert, "when">, outcome: Pick<RunOutcome, "found" | "failed">): boolean {
  if (alert.when === "every_run") return true;
  if (alert.when === "found") return outcome.found;
  return outcome.failed;
}

/** The people of these alerts: deduplicated, lowercased emails. */
function peopleOf(list: Alert[]): string[] {
  const userEmails = alertsDao.userEmails();
  const emails = list.flatMap((a) => [...a.userIds.flatMap((id) => userEmails.get(id) ?? []), ...a.emails]);
  return [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
}

/** The people of every alert covering this run that fires for it. */
export function alertRecipients(outcome: RunOutcome): string[] {
  return peopleOf(alertsDao.covering(outcome.kind, outcome.id).filter((a) => alertFires(a, outcome)));
}

/** Who gets the "failed N times in a row" email: only "on failure" alerts covering the item. */
export function failureRecipients(kind: AlertKind, id: string): string[] {
  return peopleOf(alertsDao.covering(kind, id).filter((a) => a.when === "failed"));
}

/** Every alert's people, whatever happened: for a test send. */
export function anyAlertRecipients(kind: AlertKind, id: string): string[] {
  return peopleOf(alertsDao.covering(kind, id));
}
