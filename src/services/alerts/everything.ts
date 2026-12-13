import { alertsDao, EMPTY_COVERS } from "@/db/dao/alerts";
import { usersDao } from "@/db/dao/users";
import type { Alert } from "@/db/schema";

/** The alert setup creates on a fresh install (DESIGN.md → Alerts). */
export const EVERYTHING_ALERT_NAME = "Everything";

/**
 * Fresh install: the first admin gets the "Everything" alert (every job, only when something is
 * found). It emails them once their account has an email address. Does nothing if it exists.
 */
export function createEverythingAlertFor(userId: string): void {
  if (alertsDao.findByName(EVERYTHING_ALERT_NAME)) return;
  alertsDao.create({ name: EVERYTHING_ALERT_NAME, covers: { ...EMPTY_COVERS, all: true }, userIds: [userId], emails: [], when: "found" });
}

/**
 * Make sure the "Everything" alert (every job, only when something is found) exists and
 * emails `email`: as the Argus user with that address when there is one, else as an address.
 */
export function ensureEverythingAlert(email: string): Alert {
  const address = email.trim().toLowerCase();
  const user = usersDao.list().find((u) => u.email?.trim().toLowerCase() === address);
  const existing = alertsDao.findByName(EVERYTHING_ALERT_NAME);
  if (!existing) {
    return alertsDao.create({
      name: EVERYTHING_ALERT_NAME,
      covers: { ...EMPTY_COVERS, all: true },
      userIds: user ? [user.id] : [],
      emails: user ? [] : [address],
      when: "found",
    });
  }
  if (user && !existing.userIds.includes(user.id)) return alertsDao.update(existing.id, { userIds: [...existing.userIds, user.id] }) ?? existing;
  if (!user && !existing.emails.includes(address)) return alertsDao.update(existing.id, { emails: [...existing.emails, address] }) ?? existing;
  return existing;
}
