import { plugin as riskDetectionsReport } from "@/plugins/reports/risk-detections/plugin";
import { plugin as spRiskDetectionsReport } from "@/plugins/reports/sp-risk-detections/plugin";
import { requireReport } from "./registry";

const customAttrAuditsReport = requireReport("custom-attr-audits");
const spSignInsReport = requireReport("sp-sign-ins");

export {
  riskDetectionsReport,
  spRiskDetectionsReport,
  customAttrAuditsReport,
  spSignInsReport,
};

export const tier3Reports = [
  riskDetectionsReport,
  spRiskDetectionsReport,
  customAttrAuditsReport,
  spSignInsReport,
];
