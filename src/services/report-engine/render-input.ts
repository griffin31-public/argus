import { integrationsDao } from "@/db/dao/integrations";
import { settingsDao } from "@/db/dao/settings";
import { resolveOrganizationName } from "@/lib/org-name";
import type { ReportSummary } from "@/services/reports/types";
import { draftIdOf } from "@/lib/catalog-drafts";
import { computeTrend } from "./baseline";
import type { RenderInput } from "./default-template";

/**
 * The email's render input, built in one place so a real run and a test of a
 * report render the same email from the same facts. Pure: everything it needs
 * is passed in.
 */
export interface RenderFacts {
  report: {
    name: string;
    category?: string;
    /** Community reports get their own email layout: these come from the plugin. */
    id?: string;
    source?: string;
    description?: string;
    headline?: string;
    author?: string;
    requiredPermissions?: string[];
  };
  summary: ReportSummary;
  executionId: string;
  /** Why the rule sent (or didn't), e.g. "37 items, over 0". */
  decisionReason: string;
  /** Some items could not be checked this run: no trend or changes are shown. */
  incomplete: boolean;
  /** The last run's count, or null when there is none (first run, or a test with no history). */
  previousCount: number | null;
  isAnomaly?: boolean;
  baselineMean?: number;
  addedCount?: number;
  removedCount?: number;
  /** Organization name, time zone, logo and public address: `renderContext()`. */
  context: RenderContext;
}

export interface RenderContext {
  organizationName: string;
  timezone?: string;
  organizationLogo?: string | null;
  publicOrigin?: string | null;
}

/** Organization name, time zone, logo and public address from Settings and the Microsoft 365 integration. */
export function renderContext(tenantName?: string): RenderContext {
  const settings = settingsDao.get();
  const m365 = integrationsDao.findByProvider("microsoft365");
  return {
    organizationName:
      tenantName ??
      resolveOrganizationName({
        settingsOrgName: settings.organizationDisplayName,
        tenantDisplayName: m365?.config?.tenantDisplayName,
        primaryDomain: m365?.config?.primaryDomain,
      }),
    timezone: settings.timezone,
    organizationLogo: settings.organizationLogo,
    publicOrigin: settings.publicOrigin,
  };
}

export function buildRenderInput(f: RenderFacts): RenderInput {
  const { summary, incomplete } = f;
  const trend = computeTrend(summary.count, incomplete ? summary.count : (f.previousCount ?? summary.count));
  return {
    reportName: f.report.name,
    organizationName: f.context.organizationName,
    category: f.report.category,
    executionId: f.executionId,
    count: summary.count,
    executiveSummary: `${summary.count} item(s) detected.${incomplete ? " Some items could not be checked this run, so changes since the last run are not shown." : ""} ${f.decisionReason}.`,
    trendPercent: trend.percent,
    trendDirection: trend.direction,
    ...(incomplete ? { trendNotEvaluated: true } : {}),
    isAnomaly: f.isAnomaly ?? false,
    baselineMean: f.baselineMean ?? 0,
    variables: summary.variables,
    rows: summary.rows,
    isFirstRun: f.previousCount === null,
    addedCount: f.addedCount ?? 0,
    removedCount: f.removedCount ?? 0,
    // Rows, not the main number: that can be a score, or count sign-ins grouped into rows.
    totalCount: (summary.allRows ?? summary.rows)?.length ?? summary.count,
    timezone: f.context.timezone,
    organizationLogo: f.context.organizationLogo,
    publicOrigin: f.context.publicOrigin,
    ...communityPart(f.report),
  };
}

/** `{ community }` for a community report's render input (its own email layout), else nothing. */
export function communityPart(report: RenderFacts["report"]): Pick<RenderInput, "community"> {
  if (report.source !== "community" || !report.id) return {};
  const draft = draftIdOf(report.id) !== null;
  return {
    community: {
      id: report.id,
      // A draft's name carries "Draft: " for the Jobs list and subject; the email says so on its own line.
      title: draft ? report.name.replace(/^Draft: /, "") : report.name,
      ...(draft ? { draft: true } : {}),
      summary: report.description ?? "",
      ...(report.headline ? { headline: report.headline } : {}),
      ...(report.author ? { author: report.author } : {}),
      ...(report.requiredPermissions ? { permissions: [...report.requiredPermissions] } : {}),
    },
  };
}
