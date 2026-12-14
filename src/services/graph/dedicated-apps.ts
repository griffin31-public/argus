import { automationApp } from "./automation-client";
import { agentsApp } from "./agents-client";
import { activeDriftApp, driftApp, driftOnReportingApp } from "./drift-client";
import type { EntraAppClient } from "./entra-app-client";

/** Dedicated Entra apps by integration provider id (not the reporting app). */
export const DEDICATED_APPS: readonly EntraAppClient[] = [automationApp, agentsApp, driftApp];

/** Every app client whose token cache must drop when its vault keys change. */
export const ALL_APP_CLIENTS: readonly EntraAppClient[] = [...DEDICATED_APPS, driftOnReportingApp];

/** The client for a dedicated integration; drift follows the admin's app choice. */
export function dedicatedApp(provider: string): EntraAppClient | undefined {
  if (provider === driftApp.profile.provider) return activeDriftApp();
  return DEDICATED_APPS.find((app) => app.profile.provider === provider);
}

/** True when drift runs on the Reporting app: no app, certificate or credentials of its own to manage. */
export function isSharedApp(app: EntraAppClient): boolean {
  return app.profile.vaultPrefix === "";
}
