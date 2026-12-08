import type { ConditionalRules } from "@/db/schema";

/** The starter reports: shown on the setup card, created by POST /api/onboarding/starter-pack. */
export interface StarterReport {
  reportType: string;
  /** Short name and blurb for the setup card (cadence comes from schedulePreset). */
  label: string;
  what: string;
  /** Job fields. */
  name: string;
  description: string;
  schedulePreset: "daily" | "weekly";
  conditionalRules: ConditionalRules;
  tags: string[];
}

export const STARTER_REPORTS: readonly StarterReport[] = [
  {
    reportType: "risky-users",
    label: "Risky Users",
    what: "Users Microsoft flags as at risk or compromised",
    name: "Risky Users (Daily)",
    description: "Alert when any Entra ID user enters atRisk or confirmedCompromised state.",
    schedulePreset: "daily",
    conditionalRules: { mode: "new_items" },
    tags: ["identity", "security", "starter"],
  },
  {
    reportType: "mfa-registration",
    label: "MFA Registration Coverage",
    what: "Users with no strong sign-in method",
    name: "MFA Registration Coverage (Weekly)",
    description: "Weekly audit of users without strong MFA authentication methods registered.",
    schedulePreset: "weekly",
    conditionalRules: { mode: "always" },
    tags: ["identity", "starter"],
  },
  {
    reportType: "app-secrets-expiry",
    label: "App Secrets & Certificates Expiring",
    what: "App credentials that expire within 30 days",
    name: "App Secrets & Certs Expiring (Weekly)",
    description: "Detect Entra ID application credentials expiring within 30 days.",
    schedulePreset: "weekly",
    conditionalRules: { mode: "count_gt", threshold: 0 },
    tags: ["security", "starter"],
  },
  {
    reportType: "license-utilization",
    label: "License Utilization",
    what: "Paid licenses nobody uses",
    name: "License Utilization (Weekly)",
    description: "Track Microsoft 365 seat utilization and unused paid licenses.",
    schedulePreset: "weekly",
    conditionalRules: { mode: "always" },
    tags: ["infrastructure", "starter"],
  },
];
