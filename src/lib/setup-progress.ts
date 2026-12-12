/** What the server knows about first-run setup (see `loadSetupState`). */
export interface SetupState {
  integrationStatus: "connected" | "disconnected" | "error";
  /** The Entra app exists and its credentials are in the vault (permissions may still be propagating). */
  deployed: boolean;
  tenantDisplayName?: string;
  primaryDomain?: string;
  hasMailSend: boolean;
  /** Sender mailbox stored in the vault. */
  senderMailbox?: string;
  /** Addresses a report with no recipients of its own would go to (the default group). */
  defaultRecipients: string[];
  jobsCount: number;
}

export const SETUP_STEP_LABELS = ["Connect Microsoft 365", "Send a test email", "Turn on reports"] as const;

/** Which setup steps are done, and the step to open next. Shared by the card and the corner pill. */
export function setupProgress(state: SetupState) {
  const done = [
    state.deployed || state.integrationStatus === "connected",
    Boolean(state.senderMailbox) && state.hasMailSend,
    state.jobsCount > 0,
  ];
  return {
    done,
    doneCount: done.filter(Boolean).length,
    // Never skip the test email: once connected, open on it even when a mailbox is already set.
    firstOpen: done[0] ? 1 : 0,
    complete: done.every(Boolean),
  };
}

/**
 * Browser storage key for the setup card's "Later" and "welcomed" flags, per signed-in user.
 * localStorage belongs to the address (https://localhost:8100), not the install, so a plain key
 * let a "Later" from an earlier install at the same address hide a fresh install's wizard.
 * Each install creates its own users, so the user id scopes it to this install.
 */
export function setupCardKey(flag: "minimized" | "welcomed", userId: string | null): string {
  return userId ? `argus.setup-card.${flag}.${userId}` : `argus.setup-card.${flag}`;
}
