import { requireReport } from "./registry";

export const riskyUsersReport = requireReport("risky-users");
export const mfaRegistrationReport = requireReport("mfa-registration");
export const licenseUtilizationReport = requireReport("license-utilization");
export const appSecretsExpiryReport = requireReport("app-secrets-expiry");
