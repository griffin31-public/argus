/** What an alert covers: every job, every job of a kind, and/or picked ones. */
export const ALERT_KINDS = ["report", "automation", "investigation"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface AlertCovers {
  all: boolean;
  kinds: AlertKind[];
  /** Picked jobs (reports), automation policies and investigations, by id. */
  ids: Record<AlertKind, string[]>;
}

/** every_run: each run; found: only when something is found; failed: only on failure. */
export type AlertWhen = "every_run" | "found" | "failed";

export const EMPTY_IDS: AlertCovers["ids"] = { report: [], automation: [], investigation: [] };

export const EMPTY_COVERS: AlertCovers = { all: false, kinds: [], ids: { ...EMPTY_IDS } };

export function emptyCovers(over: Partial<AlertCovers> = {}): AlertCovers {
  return {
    all: over.all ?? false,
    kinds: [...(over.kinds ?? [])],
    ids: {
      report: [...(over.ids?.report ?? [])],
      automation: [...(over.ids?.automation ?? [])],
      investigation: [...(over.ids?.investigation ?? [])],
    },
  };
}

/** True when `covers` includes this job, automation or investigation. */
export function coversItem(covers: AlertCovers, kind: AlertKind, id: string): boolean {
  return covers.all || covers.kinds.includes(kind) || (covers.ids[kind] ?? []).includes(id);
}
