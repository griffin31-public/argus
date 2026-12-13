import { automationApp } from "./automation-client";
import { agentsApp } from "./agents-client";
import { driftApp } from "./drift-client";
import type { EntraAppClient } from "./entra-app-client";

/** Dedicated Entra apps by integration provider id (not the reporting app). */
export const DEDICATED_APPS: readonly EntraAppClient[] = [automationApp, agentsApp, driftApp];

export function dedicatedApp(provider: string): EntraAppClient | undefined {
  return DEDICATED_APPS.find((app) => app.profile.provider === provider);
}
