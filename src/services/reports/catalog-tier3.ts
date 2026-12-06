import { requireReport } from "./registry";

export const riskDetectionsReport = requireReport("risk-detections");
export const spRiskDetectionsReport = requireReport("sp-risk-detections");
export const customAttrAuditsReport = requireReport("custom-attr-audits");
export const spSignInsReport = requireReport("sp-sign-ins");

export const tier3Reports = [riskDetectionsReport, spRiskDetectionsReport, customAttrAuditsReport, spSignInsReport];
