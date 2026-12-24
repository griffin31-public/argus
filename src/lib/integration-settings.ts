export const INTEGRATIONS_SETTINGS = "/settings/integrations";

export const M365_INTEGRATIONS = [
  { id: "reporting", provider: "microsoft365", title: "Microsoft 365 Reporting", href: `${INTEGRATIONS_SETTINGS}/reporting` },
  { id: "automation", provider: "microsoft365-automation", title: "Microsoft 365 Automation", href: `${INTEGRATIONS_SETTINGS}/automation` },
  { id: "ai-agents", provider: "microsoft365-agents", title: "Microsoft 365 AI Agents", href: `${INTEGRATIONS_SETTINGS}/ai-agents` },
  { id: "drift", provider: "microsoft365-drift", title: "Microsoft 365 Drift Monitoring", href: `${INTEGRATIONS_SETTINGS}/drift` },
] as const;

export type IntegrationId = (typeof M365_INTEGRATIONS)[number]["id"];

export function integrationPanelHref(id: IntegrationId): string {
  return `${INTEGRATIONS_SETTINGS}?open=${id}`;
}

export function isIntegrationId(value: string): value is IntegrationId {
  return M365_INTEGRATIONS.some((i) => i.id === value);
}

export const REPORTING_SETTINGS = M365_INTEGRATIONS[0].href;
export const AUTOMATION_SETTINGS = M365_INTEGRATIONS[1].href;
export const AI_AGENTS_SETTINGS = M365_INTEGRATIONS[2].href;
export const DRIFT_SETTINGS = M365_INTEGRATIONS[3].href;

export type IntegrationHealth = "connected" | "disconnected" | "error";

export function integrationStatus(configured: boolean, health: IntegrationHealth) {
  if (!configured) return { label: "Not set up", action: "Set up", tone: "neutral" } as const;
  if (health === "connected") return { label: "Connected", action: "Manage", tone: "success" } as const;
  if (health === "error") return { label: "Needs attention", action: "Manage", tone: "danger" } as const;
  return { label: "Not verified", action: "Manage", tone: "warning" } as const;
}

/** Routing hints for Entra admin-consent returns; never used to authorize anything. */
export const DEDICATED_CONSENT_PATHS = {
  "microsoft365-automation": AUTOMATION_SETTINGS,
  "microsoft365-agents": AI_AGENTS_SETTINGS,
  "microsoft365-drift": DRIFT_SETTINGS,
} as const;

export function dedicatedConsentId(state: string | string[] | undefined): IntegrationId | null {
  if (state === "microsoft365-automation") return "automation";
  if (state === "microsoft365-agents") return "ai-agents";
  if (state === "microsoft365-drift") return "drift";
  return null;
}

export function dedicatedConsentPath(state: string | string[] | undefined) {
  if (typeof state === "string" && Object.hasOwn(DEDICATED_CONSENT_PATHS, state)) {
    return DEDICATED_CONSENT_PATHS[state as keyof typeof DEDICATED_CONSENT_PATHS];
  }
  return null;
}

export function dedicatedConsentMessage(query: Record<string, string | string[] | undefined>) {
  if (typeof query.error === "string" && query.error) {
    return { ok: false, text: typeof query.error_description === "string" && query.error_description ? query.error_description : query.error };
  }
  if (typeof query.admin_consent === "string" && query.admin_consent.toLowerCase() === "true") {
    return { ok: true, text: "Microsoft returned consent. Test the connection to verify its permissions." };
  }
  return null;
}

/** "22 Dec 2028": the one date format of the integration and drift pack panels. */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
