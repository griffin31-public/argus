import { requireReport } from "./registry";

/** A single sign-in audit record (subset of Graph /auditLogs/signIns). */
export interface SignIn {
  id: string;
  userPrincipalName: string;
  appDisplayName?: string;
  appId?: string;
  ipAddress?: string;
  status?: { errorCode?: number; failureReason?: string };
  location?: { city?: string; countryOrRegion?: string };
  clientAppUsed?: string;
  createdDateTime?: string;
}

/** Daily Sign-in Anomalies, defined in reports/sign-in-anomalies.yaml. */
export const signInAnomaliesReport = requireReport("sign-in-anomalies");
