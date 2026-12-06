export { plugin as secureScoreReport } from "@/plugins/reports/secure-score/plugin";
import { requireReport } from "./registry";

export const provisioningSummaryReport = requireReport("provisioning-summary");
export const riskyServicePrincipalsReport = requireReport("risky-service-principals");
