import { requireReport } from "./registry";

export const riskyUsersReport = requireReport("risky-users");
export const mfaRegistrationReport = requireReport("mfa-registration");
export { plugin as licenseUtilizationReport } from "@/plugins/reports/license-utilization/plugin";
export { plugin as appSecretsExpiryReport } from "@/plugins/reports/app-secrets-expiry/plugin";
