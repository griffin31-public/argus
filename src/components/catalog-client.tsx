"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  LinkButton,
  Select,
} from "@/components/ui/primitives";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { TabBar } from "@/components/ui/tabs";
import { IconUsers, WorkloadIcon } from "@/components/icons";
import { useToast } from "@/components/ui/toast";
import { Notice } from "@/components/ui/notice";
import {
  CreatePolicyDialog,
  automationApi,
  type AutomationIntegrationInfo,
  type CatalogAutomationItem,
} from "@/components/automations-client";
import { cn } from "@/lib/utils";
import { HighRiskNote } from "@/components/high-risk";
import { CatalogAgents, agentTemplateMatches, type CatalogAgentTemplate } from "@/components/agents/catalog-agents";
import { CatalogDriftPacks, driftPackMatches } from "@/components/drift/catalog-drift-packs";
import { CatalogDraftsView, MyDraftsButton } from "@/components/catalog-drafts";
import type { CatalogDraft } from "@/lib/catalog-drafts";
import type { DriftPackView } from "@/services/drift/overview";
import { ConnectStep } from "@/components/setup-card/connect-step";
import {
  CATALOG_CATEGORIES,
  automatedStateLabel,
  CATALOG_ORIGIN_LABEL,
  CATALOG_ORIGINS,
  catalogItemKey,
  catalogState,
  countCatalogItems,
  filterCatalogItems,
  firstSentence,
  mergeCatalogItems,
  sortCatalogItems,
  type CatalogCategory,
  type CatalogItem,
  type CatalogItemType,
  type CatalogOrigin,
  type CatalogReportInput,
  type CatalogRunnerRef,
  type CatalogSortMode,
  type CatalogState,
  type CatalogStateFilter,
  type CatalogTypeFilter,
  type CatalogTypeView,
  shortServiceLabel,
} from "@/lib/catalog-items";
import { catalogDocsUrl } from "@/lib/catalog-docs";
import { CADENCE_LABEL } from "@/lib/schedule";

export type CatalogReport = CatalogReportInput;
/** A job that runs a report (or a policy that runs an automation). */
export type CatalogJobRef = CatalogRunnerRef;

type ViewMode = "cards" | "list";
type CategoryFilter = "all" | CatalogCategory;

const STATE_META: Record<CatalogState, { label: string; tone: BarTone }> = {
  automated: { label: "Automated", tone: "ok" },
  paused: { label: "Paused", tone: "warn" },
  available: { label: "Not set up", tone: "muted" },
};

const TYPE_META: Record<CatalogItemType, { label: string; plural: string }> = {
  report: { label: "Report", plural: "Reports" },
  automation: { label: "Automation", plural: "Automations" },
};

const CATEGORY_LABEL: Record<CategoryFilter, string> = {
  all: "All",
  identity: "Identity",
  security: "Security",
  infrastructure: "Infrastructure",
  custom: "Custom",
};

/** Report solution packs (quick-enable each report as a scheduled job). */
const REPORT_SOLUTION_PACKS: readonly { id: string; name: string; tagline: string; reportIds: string[] }[] = [
  {
    id: "secops",
    name: "Security Operations Essentials",
    tagline: "Core threat, score, Conditional Access & DLP signals.",
    reportIds: ["security-alerts-digest", "secure-score", "conditional-access-failures"],
  },
  {
    id: "identity",
    name: "Identity & Zero-Trust Hygiene",
    tagline: "Risky users, MFA gaps, stale B2B guests & app secrets.",
    reportIds: ["risky-users", "mfa-registration", "inactive-guest-users", "app-secrets-expiry"],
  },
  {
    id: "capacity",
    name: "M365 Cost & Capacity Ops",
    tagline: "Reclaim dormant licenses and monitor mailbox/OneDrive quotas.",
    reportIds: ["license-utilization", "dormant-licensed-users", "mailbox-quota", "onedrive-usage"],
  },
];

export type CatalogAutomationPack = { id: string; name: string; tagline: string; automationIds: string[] };

/** A report pack or an automation pack, keyed so both live in one strip. */
type CatalogPack = {
  key: string;
  id: string;
  type: CatalogItemType;
  name: string;
  tagline: string;
  /** Catalog item keys (`report:<id>` / `automation:<id>`). */
  itemKeys: string[];
};

function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-150",
        active
          ? "border-primary/45 bg-primary/12 text-fg"
          : "border-border-subtle bg-surface text-fg-muted hover:border-border hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}


/** How big an automation's changes are (panel only). */
const RISK_LABEL = { high: "Big changes", medium: "Some changes", low: "Small changes" } as const;

/** Marks what didn't ship as an official item: one quiet tag on a Community or Custom card. */
function OriginTag({ origin, testId }: { origin: CatalogItem["origin"]; testId?: string }) {
  if (origin === "builtin") return null;
  return (
    <span
      data-testid={testId}
      data-origin={origin}
      className="inline-flex w-fit items-center gap-1.5 rounded-full border border-border-subtle px-2 py-0.5 text-[11px] font-medium text-fg-muted"
    >
      {origin === "community" && <IconUsers className="h-3 w-3" />}
      {CATALOG_ORIGIN_LABEL[origin]}
    </span>
  );
}

/** One fact in the panel: name on the left, value next to it. */
function Fact({ label, testId, children }: { label: string; testId?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-3.5 py-2.5" data-testid={testId}>
      <dt className="w-26 shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-fg">{children}</dd>
    </div>
  );
}

export function CatalogClient({
  reports,
  initialJobsByReport = {},
  automations = [],
  policiesByAutomation = {},
  automationPacks = [],
  automationIntegration = null,
  initialType = "all",
  firstInvestigation = false,
  quarantinedCount = 0,
  agents = null,
  drafts = null,
  drift = null,
}: {
  reports: CatalogReport[];
  initialJobsByReport?: Record<string, CatalogJobRef[]>;
  automations?: CatalogAutomationItem[];
  /** Automation policies grouped by automation id (from the server; refreshed via router.refresh()). */
  policiesByAutomation?: Record<string, CatalogRunnerRef[]>;
  automationPacks?: CatalogAutomationPack[];
  automationIntegration?: AutomationIntegrationInfo | null;
  initialType?: CatalogTypeView;
  firstInvestigation?: boolean;
  quarantinedCount?: number;
  /** Built-in AI investigations (null hides the Investigations type). */
  agents?: {
    aiEnabled: boolean;
    templates: CatalogAgentTemplate[];
    addedByTemplate: Record<string, { id: string; name: string }[]>;
  } | null;
  /** Report drafts (`data/community-drafts/`); "My drafts" shows only when there are some. */
  drafts?: { folder: string; items: CatalogDraft[] } | null;
  /** Drift packs shown in the Drift tab and in Everything. */
  drift?: {
    configured: boolean;
    packs: DriftPackView[];
  } | null;
}) {
  const router = useRouter();
  const toast = useToast();

  const [query, setQuery] = useState("");
  const [typeView, setTypeFilterState] = useState<CatalogTypeView>(initialType);
  const agentView = typeView === "agent";
  const driftView = typeView === "drift";
  const draftView = typeView === "draft";
  /** Views with their own content instead of the report/automation grid and its filters. */
  const ownView = agentView || driftView || draftView;
  /** Item filtering ignores dedicated sections (Drift packs & Investigations). */
  const typeFilter: CatalogTypeFilter = ownView ? "all" : typeView;
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [serviceFilter, setServiceFilter] = useState<string>("all");
  const [originFilter, setOriginFilter] = useState<"all" | CatalogOrigin>("all");
  const [activePackKey, setActivePackKey] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<CatalogSortMode>("recommended");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [stateFilter, setStateFilter] = useState<CatalogStateFilter>("all");
  const [previewOnly, setPreviewOnly] = useState(false);
  const [gapOnly, setGapOnly] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState<CatalogAutomationItem | null>(null);
  const [packsOpen, setPacksOpen] = useState(false);

  const [jobsByReport, setJobsByReport] = useState<Record<string, CatalogJobRef[]>>(initialJobsByReport);
  // A report added in the side panel refreshes the page's data: take the new job list so the
  // card and drawer show "Already in Jobs" at once (compared by value, the default prop is a new {}).
  const initialJobsKey = JSON.stringify(initialJobsByReport);
  const [seenJobsKey, setSeenJobsKey] = useState(initialJobsKey);
  if (seenJobsKey !== initialJobsKey) {
    setSeenJobsKey(initialJobsKey);
    setJobsByReport(initialJobsByReport);
  }
  const [enabling, setEnabling] = useState(false);
  const [enableMsg, setEnableMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [enablingPackKey, setEnablingPackKey] = useState<string | null>(null);
  const [packMsg, setPackMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [permStatus, setPermStatus] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    void fetch("/api/settings/permissions")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) {
          setPermStatus("missing");
          setMissing([]);
          return;
        }
        const status = (b.data?.status as string) ?? "missing";
        setPermStatus(status === "ok" ? "ok" : status === "error" ? "error" : "missing");
        setMissing(Array.isArray(b.data?.missing) ? b.data.missing : []);
      })
      .catch(() => {
        setPermStatus("missing");
        setMissing([]);
      });
  }, []);

  /** Change the type filter and mirror it in the URL (`/catalog?type=…`) without a navigation. */
  function setTypeFilter(next: CatalogTypeView) {
    setTypeFilterState(next);
    setActivePackKey(null);
    try {
      const url = new URL(window.location.href);
      if (next === "all") url.searchParams.delete("type");
      else url.searchParams.set("type", next);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    } catch {
      /* URL sync is a convenience only */
    }
  }

  const reportMissingSet = useMemo(() => new Set(missing), [missing]);
  const automationMissingSet = useMemo(
    () => new Set(automationIntegration?.missingScopes ?? []),
    [automationIntegration],
  );
  const automationGrantedSet = useMemo(
    () => new Set(automationIntegration?.grantedScopes ?? []),
    [automationIntegration],
  );

  const items = useMemo(() => mergeCatalogItems(reports, automations), [reports, automations]);
  const itemByKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const automationById = useMemo(() => new Map(automations.map((a) => [a.id, a])), [automations]);

  const runnersOf = useMemo(
    () => (item: CatalogItem): CatalogRunnerRef[] =>
      (item.type === "report" ? jobsByReport[item.id] : policiesByAutomation[item.id]) ?? [],
    [jobsByReport, policiesByAutomation],
  );
  const stateOf = useMemo(() => (item: CatalogItem) => catalogState(runnersOf(item)), [runnersOf]);
  const missingFor = (item: CatalogItem) => (item.type === "report" ? reportMissingSet : automationMissingSet);
  const hasGap = (item: CatalogItem) => item.requiredPermissions.some((p) => missingFor(item).has(p));

  const counts = useMemo(() => countCatalogItems(items, stateOf), [items, stateOf]);
  /** Category / state / service chip counts follow the type filter so the numbers match the grid. */
  const typedItems = useMemo(
    () => (typeFilter === "all" ? items : items.filter((i) => i.type === typeFilter)),
    [items, typeFilter],
  );
  const typedCounts = useMemo(() => countCatalogItems(typedItems, stateOf), [typedItems, stateOf]);

  const serviceCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const i of typedItems) {
      const svc = shortServiceLabel(i.service);
      c.set(svc, (c.get(svc) ?? 0) + 1);
    }
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [typedItems]);

  const packs = useMemo<CatalogPack[]>(
    () => [
      ...REPORT_SOLUTION_PACKS.map((p) => ({
        key: `report-pack:${p.id}`,
        id: p.id,
        type: "report" as const,
        name: p.name,
        tagline: p.tagline,
        itemKeys: p.reportIds.map((id) => catalogItemKey("report", id)),
      })),
      ...automationPacks.map((p) => ({
        key: `automation-pack:${p.id}`,
        id: p.id,
        type: "automation" as const,
        name: p.name,
        tagline: p.tagline,
        itemKeys: p.automationIds.map((id) => catalogItemKey("automation", id)),
      })),
    ],
    [automationPacks],
  );
  const agentMatches = useMemo(
    () => (agents?.templates ?? []).filter((t) => agentTemplateMatches(t, query)),
    [agents, query],
  );
  const driftMatches = useMemo(
    () => (drift?.packs ?? []).filter((p) => driftPackMatches(p, query)),
    [drift, query],
  );
  const visiblePacks = ownView ? [] : typeFilter === "all" ? packs : packs.filter((p) => p.type === typeFilter);
  const activePack = activePackKey ? packs.find((p) => p.key === activePackKey) ?? null : null;

  const hasPreviewItems = useMemo(() => items.some((i) => i.maturity === "preview"), [items]);
  const reportGapVisible = permStatus !== "loading" && permStatus !== "ok" && missing.length > 0;
  const showGapToggle = reportGapVisible || automationMissingSet.size > 0;
  /** Shown once above the grid instead of on every automation card. */
  const automationNotConnected = Boolean(automationIntegration && !automationIntegration.configured);

  const filtered = useMemo(() => {
    const base = filterCatalogItems(
      items,
      {
        query,
        type: typeFilter,
        category,
        service: serviceFilter,
        origin: originFilter,
        state: stateFilter,
        keys: activePack ? new Set(activePack.itemKeys) : null,
        previewOnly,
      },
      stateOf,
    ).filter((i) => !gapOnly || hasGap(i));
    return sortCatalogItems(base, sortMode, (i) => runnersOf(i).length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    items,
    query,
    typeFilter,
    category,
    serviceFilter,
    originFilter,
    stateFilter,
    activePack,
    previewOnly,
    gapOnly,
    sortMode,
    stateOf,
    runnersOf,
    reportMissingSet,
    automationMissingSet,
  ]);

  const selected = selectedKey ? itemByKey.get(selectedKey) ?? null : null;

  /** Filters that only reports and automations have. The type is the page's mode (deep-linked), so it isn't one. */
  const itemFilter =
    category !== "all" ||
    serviceFilter !== "all" ||
    originFilter !== "all" ||
    activePackKey !== null ||
    stateFilter !== "all" ||
    previewOnly ||
    gapOnly;
  const anyFilter = query.trim() !== "" || itemFilter;

  // Everything also lists drift packs and investigations, which only the search applies to.
  const everything = typeView === "all" && !itemFilter;
  const showDrift = everything && driftMatches.length > 0;
  const showAgents = !ownView && Boolean(agents?.aiEnabled) && agentMatches.length > 0;
  const nothingMatches = filtered.length === 0 && !(everything && (showDrift || showAgents));

  function clearFilters() {
    setQuery("");
    setCategory("all");
    setServiceFilter("all");
    setOriginFilter("all");
    setActivePackKey(null);
    setStateFilter("all");
    setPreviewOnly(false);
    setGapOnly(false);
  }

  function openDrawer(key: string) {
    setSelectedKey(key);
    setEnableMsg(null);
  }

  async function quickEnable(report: CatalogItem): Promise<{ ok: boolean; error?: string }> {
    setEnabling(true);
    setEnableMsg(null);
    try {
      const res = await fetch("/api/catalog/quick-enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportType: report.id }),
      });
      const body = await res.json();
      if (body.success && body.data?.id) {
        setJobsByReport((prev) => ({
          ...prev,
          [report.id]: [
            ...(prev[report.id] ?? []),
            { id: body.data.id as string, name: body.data.name as string, status: body.data.status as string },
          ],
        }));
        const blockers = (body.data.blockers ?? []) as Array<{ message: string; repairHref: string }>;
        if (blockers.length > 0) {
          setEnableMsg({ ok: false, text: `Created "${body.data.name}" paused — ${blockers[0].message}`, href: blockers[0].repairHref });
        } else {
          toast.push(`Added "${body.data.name}" to Jobs (${report.recommendedSchedule}).`, "success", {
            label: "Open in Jobs",
            href: `/jobs?edit=job:${encodeURIComponent(body.data.id as string)}`,
          });
        }
        return { ok: true };
      }
      const message = (body.error?.message as string | undefined) ?? "Could not enable report.";
      setEnableMsg({ ok: false, text: message });
      return { ok: false, error: message };
    } finally {
      setEnabling(false);
    }
  }

  async function enableReportPack(pack: CatalogPack) {
    const remaining = pack.itemKeys
      .map((k) => itemByKey.get(k))
      .filter((i): i is CatalogItem => Boolean(i) && (jobsByReport[i!.id]?.length ?? 0) === 0)
      .map((i) => i.id);
    if (remaining.length === 0) return;

    setEnablingPackKey(pack.key);
    setPackMsg(null);
    let enabledCount = 0;
    let firstError = "";

    try {
      for (const reportId of remaining) {
        const res = await fetch("/api/catalog/quick-enable", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reportType: reportId }),
        });
        const body = await res.json();
        if (body.success && body.data?.id) {
          enabledCount += 1;
          setJobsByReport((prev) => ({
            ...prev,
            [reportId]: [
              ...(prev[reportId] ?? []),
              { id: body.data.id as string, name: body.data.name as string, status: body.data.status as string },
            ],
          }));
        } else if (!firstError) {
          firstError = (body.error?.message as string | undefined) ?? "Pack activation partial failure.";
        }
      }

      if (enabledCount > 0 && !firstError) {
        setPackMsg({ ok: true, text: `Enabled ${enabledCount} report${enabledCount === 1 ? "" : "s"} from "${pack.name}".` });
      } else if (enabledCount > 0) {
        setPackMsg({ ok: false, text: `Enabled ${enabledCount}/${remaining.length} reports in "${pack.name}": ${firstError}` });
      } else {
        setPackMsg({ ok: false, text: firstError || "Could not enable pack reports." });
      }
    } finally {
      setEnablingPackKey(null);
    }
  }

  /** Automation packs keep using POST /api/automations { packId, mode: "audit" } (skips automations already set up). */
  async function deployAutomationPack(pack: CatalogPack) {
    setEnablingPackKey(pack.key);
    setPackMsg(null);
    try {
      await automationApi("/api/automations", {
        method: "POST",
        body: JSON.stringify({ packId: pack.id, mode: "audit" }),
      });
      setPackMsg({ ok: true, text: `Deployed "${pack.name}" in Audit mode — nothing changes until you enforce.` });
      router.refresh();
    } catch (err) {
      setPackMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setEnablingPackKey(null);
    }
  }

  async function createPolicy(body: Record<string, unknown>): Promise<string | null> {
    try {
      return (await automationApi<{ id: string }>("/api/automations", { method: "POST", body: JSON.stringify(body) })).id;
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
      return null;
    }
  }

  function policyCreated() {
    toast.push("Automation set up in Audit mode — it reports what it would change and changes nothing.", "success");
    setCreating(null);
    router.refresh();
  }

  function startSetup(item: CatalogItem) {
    const def = automationById.get(item.id);
    if (def) setCreating(def);
  }

  /** Plain status for the card; scope names and counts live in the drawer. */
  function readinessFor(item: CatalogItem): { label: string; hasGap: boolean; ready: boolean } {
    const gap = { label: "Needs permission", hasGap: true, ready: false };
    if (item.type === "automation") {
      if (automationIntegration && !automationIntegration.configured) return gap;
      if (item.requiredPermissions.some((p) => automationMissingSet.has(p))) return gap;
      const ready = automationIntegration?.status === "connected";
      return { label: ready ? "Ready" : "Not connected", hasGap: false, ready };
    }
    const concrete = item.requiredPermissions.filter((p) => !p.startsWith("("));
    if (concrete.length === 0) return { label: "Ready", hasGap: false, ready: true };
    if (concrete.some((p) => reportMissingSet.has(p))) return gap;
    const ready = permStatus === "ok";
    return { label: ready ? "Ready" : "Not connected", hasGap: false, ready };
  }


  function renderStateTag(item: CatalogItem, compact = false) {
    const runners = runnersOf(item);
    const state = catalogState(runners);
    const noun = item.type === "automation" ? "polic" : "job";
    const label = compact || state !== "automated" ? STATE_META[state].label : automatedStateLabel(runners);
    return (
      <span
        className="inline-flex shrink-0"
        data-testid={compact ? undefined : `catalog-kind-tag-${item.id}`}
        data-kind={state}
        title={
          state === "automated"
            ? runners
                .filter((r) => r.status === "active")
                .map((r) => `${r.name}${r.mode ? ` — ${r.mode === "enforce" ? "Enforce" : "Audit"}` : ""}${r.schedule ? ` — ${r.schedule}` : ""}`)
                .join("\n")
            : state === "paused"
              ? `${runners.length} paused ${noun}${noun === "polic" ? (runners.length === 1 ? "y" : "ies") : runners.length === 1 ? "" : "s"}`
              : item.type === "automation"
                ? "Not set up yet — set it up to run in Audit mode first"
                : "Not automated yet — set up a job to run it on a schedule"
        }
      >
        <BarStatus tone={STATE_META[state].tone} className="text-xs">{label}</BarStatus>
      </span>
    );
  }


  /** One line when all is granted; when something is missing, which ones and where to grant them. */
  function renderPermissions(item: CatalogItem) {
    const total = item.requiredPermissions.length;
    if (total === 0) return "None needed";
    const isAutomation = item.type === "automation";
    const missingHere = item.requiredPermissions.filter((p) => missingFor(item).has(p));
    if (missingHere.length > 0) {
      return (
        <div className="space-y-1.5">
          <BarStatus tone="warn">
            {total === 1 ? "1 permission, missing" : `${missingHere.length} of ${total} ${missingHere.length === 1 ? "is" : "are"} missing`}
          </BarStatus>
          <ul className="space-y-0.5 font-mono text-xs">
            {missingHere.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <Link
            href={`/settings/integrations/${isAutomation ? "automation" : "reporting"}`}
            className="inline-block font-medium text-primary-press hover:underline"
          >
            Grant in Integrations →
          </Link>
        </div>
      );
    }
    const count = `${total} permission${total === 1 ? "" : "s"}`;
    const granted = isAutomation ? item.requiredPermissions.every((p) => automationGrantedSet.has(p)) : permStatus === "ok";
    if (granted) return <BarStatus tone="ok">{`${count}, ${total === 1 ? "granted" : "all granted"}`}</BarStatus>;
    const notConnected = isAutomation ? automationNotConnected : permStatus === "missing";
    return notConnected ? `${count}, asked for when you connect ${isAutomation ? "the app" : "Microsoft 365"}` : count;
  }

  /** The jobs (or automations) that run an item, each with its schedule and a link to edit it. */
  function renderRunners(item: CatalogItem) {
    return runnersOf(item).map((r, i) => {
      const facts = [
        r.mode ? (r.mode === "enforce" ? "Enforce" : "Audit") : null,
        r.schedule,
        r.status === "active" ? null : r.status,
      ].filter(Boolean);
      return (
        <span key={r.id} className={item.type === "automation" ? "block" : undefined}>
          {i > 0 && item.type === "report" && ", "}
          <Link
            href={`?edit=${item.type === "automation" ? "automation" : "job"}:${encodeURIComponent(r.id)}`}
            className="font-medium underline"
          >
            {r.name}
          </Link>
          {facts.length > 0 && ` (${facts.join(", ")})`}
        </span>
      );
    });
  }

  function renderPrimaryCta(item: CatalogItem, list = false) {
    if (item.type === "automation") {
      return (
        <button
          type="button"
          data-testid={`catalog-setup-${item.id}`}
          onClick={(e) => {
            e.stopPropagation();
            startSetup(item);
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className={
            list
              ? "font-sans font-medium text-primary-press hover:underline"
              : "inline-flex items-center gap-1 font-medium text-fg-muted transition-colors hover:text-primary-press group-hover:text-primary-press"
          }
        >
          <span>Set up</span>
          <span className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
        </button>
      );
    }
    return (
      <Link
        href={`?new=report:${encodeURIComponent(item.id)}`}
        data-testid={`catalog-create-${item.id}`}
        onClick={(e) => e.stopPropagation()}
        className={
          list
            ? "font-sans font-medium text-primary-press hover:underline"
            : "inline-flex items-center gap-1 font-medium text-fg-muted transition-colors hover:text-primary-press group-hover:text-primary-press"
        }
      >
        <span>{runnersOf(item).length > 0 ? "Add another" : "Add report"}</span>
        <span className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
      </Link>
    );
  }

  const selectedRunners = selected ? runnersOf(selected) : [];
  return (
    <>
      {/* One column: what kind of thing, then search and filters, then the grid (the one allowed two-up layout). */}
      <div className="space-y-3" data-testid="catalog-toolbar">
        <TabBar
          label="What to show"
          testIdPrefix="catalog-type"
          value={typeView}
          onChange={(t) => setTypeFilter(t)}
          aside={
            drafts && drafts.items.length > 0 ? (
              <MyDraftsButton count={drafts.items.length} active={draftView} onClick={() => setTypeFilter(draftView ? "all" : "draft")} />
            ) : undefined
          }
          tabs={[
            { id: "all" as CatalogTypeView, label: "Everything", count: counts.types.all },
            { id: "report" as CatalogTypeView, label: TYPE_META.report.plural, count: counts.types.report },
            { id: "automation" as CatalogTypeView, label: TYPE_META.automation.plural, count: counts.types.automation },
            ...(drift && drift.packs.length > 0
              ? [{ id: "drift" as CatalogTypeView, label: "Drift packs", count: drift.packs.length }]
              : []),
            ...(agents && (agents.aiEnabled || agentView)
              ? [{ id: "agent" as CatalogTypeView, label: "AI investigations", count: agents.templates.length }]
              : []),
          ]}
        />

        {!draftView && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              agentView
                ? "Search investigations…"
                : driftView
                  ? "Search drift packs…"
                  : "Search reports, automations, and drift packs…"
            }
            aria-label="Search the catalog"
            data-testid="catalog-search"
            className="w-full"
          />
        </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!ownView && (
            <>
              <Select
                aria-label="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value as CategoryFilter)}
                data-testid="catalog-category"
                className="w-auto"
              >
                <option value="all">All categories</option>
                {CATALOG_CATEGORIES.filter((c) => typedCounts.categories[c] > 0).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]} ({typedCounts.categories[c]})
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Workload"
                value={serviceFilter}
                onChange={(e) => setServiceFilter(e.target.value)}
                data-testid="catalog-service"
                className="w-auto"
              >
                <option value="all">All workloads</option>
                {serviceCounts.map(([svc, count]) => (
                  <option key={svc} value={svc}>
                    {shortServiceLabel(svc)} ({count})
                  </option>
                ))}
              </Select>
              {typedCounts.origins.builtin < typedItems.length && (
                <Select
                  aria-label="Source"
                  value={originFilter}
                  onChange={(e) => setOriginFilter(e.target.value as "all" | CatalogOrigin)}
                  data-testid="catalog-origin"
                  className="w-auto"
                >
                  <option value="all">All sources</option>
                  {CATALOG_ORIGINS.filter((o) => typedCounts.origins[o] > 0).map((o) => (
                    <option key={o} value={o}>
                      {CATALOG_ORIGIN_LABEL[o]} ({typedCounts.origins[o]})
                    </option>
                  ))}
                </Select>
              )}
              <Select
                aria-label="Status"
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value as CatalogStateFilter)}
                data-testid="catalog-kind"
                className="w-auto"
              >
                <option value="all">Any status</option>
                {(["automated", "paused", "available"] as const).map((k) =>
                  typedCounts.states[k] > 0 || k !== "paused" ? (
                    <option key={k} value={k}>
                      {STATE_META[k].label} ({typedCounts.states[k]})
                    </option>
                  ) : null,
                )}
              </Select>
              {(hasPreviewItems || showGapToggle) && (
                <Select
                  aria-label="Show"
                  value={previewOnly ? "preview" : gapOnly ? "gap" : "all"}
                  onChange={(e) => {
                    setPreviewOnly(e.target.value === "preview");
                    setGapOnly(e.target.value === "gap");
                  }}
                  data-testid="catalog-more"
                  className="w-auto"
                >
                  <option value="all">Ready and preview</option>
                  {hasPreviewItems && <option value="preview">Preview only</option>}
                  {showGapToggle && <option value="gap">Missing permissions ({typedItems.filter(hasGap).length})</option>}
                </Select>
              )}
            </>
          )}
        </div>

        {!ownView && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-fg-muted">
            <span className="font-mono" data-testid="catalog-count">
              {filtered.length === items.length ? `${items.length} items` : `${filtered.length} of ${items.length} items`}
              {quarantinedCount > 0 && ` · ${quarantinedCount} quarantined`}
            </span>
            {activePack && (
              <Chip active onClick={() => setActivePackKey(null)} testId="catalog-pack-active">
                <span>Pack: {activePack.name}</span>
                <span className="font-mono text-[11px]">×</span>
              </Chip>
            )}
            {anyFilter && (
              <button type="button" onClick={clearFilters} className="font-medium text-primary-press hover:underline" data-testid="toolbar-clear-filters">
                Reset filters
              </button>
            )}
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {visiblePacks.length > 0 && (
                <Button variant="outline" onClick={() => setPacksOpen(true)} data-testid="catalog-packs">
                  Solution packs <span className="font-mono text-fg-muted">{visiblePacks.length}</span>
                </Button>
              )}
                <Select
                  aria-label="Sort catalog"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as CatalogSortMode)}
                  data-testid="catalog-sort"
                  className="w-auto"
                >
                  <option value="recommended">Recommended</option>
                  <option value="active-first">Active first</option>
                  <option value="name">Name A–Z</option>
                </Select>
                <Select
                  aria-label="View"
                  value={viewMode}
                  onChange={(e) => setViewMode(e.target.value as ViewMode)}
                  data-testid="catalog-view"
                  className="w-auto"
                >
                  <option value="cards">Cards</option>
                  <option value="list">List</option>
                </Select>
            </span>
          </div>
        )}
      </div>

      <div className="mt-4 min-w-0">
          {draftView ? (
            drafts && drafts.items.length > 0 ? (
              <CatalogDraftsView drafts={drafts.items} folder={drafts.folder} />
            ) : (
              <EmptyState title="No drafts" hint="Report drafts show here when your coding agent puts them in the drafts folder." />
            )
          ) : agentView && agents ? (
            <CatalogAgents firstRun={firstInvestigation} aiEnabled={agents.aiEnabled} templates={agentMatches} addedByTemplate={agents.addedByTemplate} />
          ) : driftView && drift ? (
            driftMatches.length === 0 ? (
              <EmptyState
                title="No drift packs match"
                hint="Try clearing the search query to see every drift pack."
                action={
                  query.trim() ? (
                    <Button variant="outline" size="sm" onClick={() => setQuery("")} data-testid="clear-filters">
                      Clear search
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <CatalogDriftPacks configured={drift.configured} packs={drift.packs} query={query} />
            )
          ) : (
          <>
      {nothingMatches ? (
        <EmptyState
          title="Nothing in the catalog matches"
          hint="Try clearing search or filters to see every report and automation."
          action={
            anyFilter ? (
              <Button variant="outline" size="sm" onClick={clearFilters} data-testid="clear-filters">
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? null : viewMode === "cards" ? (
        <div className="@container">
          <div className="grid gap-3 @2xl:grid-cols-2" data-testid="catalog-grid">
          {filtered.map((item) => {
            const readiness = readinessFor(item);
            const cadence = CADENCE_LABEL[item.recommendedSchedule];

            return (
              <div
                key={item.key}
                role="button"
                tabIndex={0}
                data-testid={`catalog-card-${item.id}`}
                data-item-type={item.type}
                data-category={item.category}
                onClick={() => openDrawer(item.key)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openDrawer(item.key);
                  }
                }}
                className="group flex h-full min-w-0 cursor-pointer flex-col gap-2.5 rounded-lg border border-border-subtle bg-surface p-4 shadow-sm transition-colors duration-150 hover:border-border-strong focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {/* Title row: icon + name, with only the signals that matter at a glance on the right */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-subtle">
                      {/* Single SVG inside card tile (AC-UI9) */}
                      <WorkloadIcon icon={item.icon} className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold leading-snug text-fg">{item.name}</h3>
                      <p className="truncate text-xs text-fg-muted">
                        {shortServiceLabel(item.service)}
                        {item.maturity === "preview" && <span data-testid={`catalog-preview-${item.id}`}> · Preview</span>}
                      </p>
                    </div>
                  </div>
                  <OriginTag origin={item.origin} testId={`catalog-origin-tag-${item.id}`} />
                </div>

                <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-fg-muted">{firstSentence(item.description)}</p>

                {/* One quiet meta line + CTA (CTA must not open the drawer) */}
                <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-xs text-fg-muted">
                  <span className="flex min-w-0 items-center gap-3 truncate">
                    {catalogState(runnersOf(item)) !== "available" && renderStateTag(item)}
                    <span className="truncate">
                      {item.origin === "community" && (
                        <span className="font-medium text-fg" data-testid={`catalog-author-${item.id}`}>
                          {item.author} ·{" "}
                        </span>
                      )}
                      {readiness.hasGap && !(item.type === "automation" && automationNotConnected) ? (
                        <span className="font-medium text-warning" title="Grant the missing permissions in Settings → Integrations">
                          {readiness.label}
                        </span>
                      ) : item.type === "automation" ? (
                        "Automation"
                      ) : (
                        cadence
                      )}
                    </span>
                  </span>
                  {renderPrimaryCta(item)}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-sm" data-testid="catalog-list">
          <div className="divide-y divide-border-subtle">
            {filtered.map((item) => {
              const readiness = readinessFor(item);
              const cadence = CADENCE_LABEL[item.recommendedSchedule];
              return (
                <div
                  key={item.key}
                  role="button"
                  tabIndex={0}
                  data-testid={`catalog-row-${item.id}`}
                  data-item-type={item.type}
                  onClick={() => openDrawer(item.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openDrawer(item.key);
                    }
                  }}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-bg-subtle/70"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-subtle">
                      <WorkloadIcon icon={item.icon} className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-fg">{item.name}</span>
                        <span className="text-xs text-fg-muted">
                          {CATEGORY_LABEL[item.category]} · {item.service}
                        </span>
                        <OriginTag origin={item.origin} />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-fg-muted">{firstSentence(item.description)}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-4 text-xs">
                    {catalogState(runnersOf(item)) !== "available" && renderStateTag(item, true)}
                    <span className="hidden text-fg-muted md:inline">{cadence}</span>
                    <span className={readiness.hasGap ? "text-warning" : "text-fg-muted"}>{readiness.label}</span>
                    {renderPrimaryCta(item, true)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
          {showDrift && drift && (
            <div className="mt-6 first:mt-0">
              <CatalogDriftPacks heading configured={drift.configured} packs={drift.packs} query={query} />
            </div>
          )}
          {showAgents && agents && (
            <div className="mt-6 first:mt-0">
              <CatalogAgents heading aiEnabled templates={agentMatches} addedByTemplate={agents.addedByTemplate} />
            </div>
          )}
          </>
          )}
      </div>

      {/* Solution packs: ready-made bundles, stacked in the side panel. */}
      {packsOpen && (
        <SidePanel
          title="Solution packs"
          subtitle={`${visiblePacks.length} ready-made bundles · automations start in Audit`}
          onClose={() => setPacksOpen(false)}
          testId="catalog-packs-panel"
        >
          {packMsg && (
            <p role="status" className={cn("text-sm", packMsg.ok ? "text-success" : "text-warning")} data-testid="catalog-pack-msg">
              {packMsg.text}
            </p>
          )}
          <div className="space-y-3">
            {visiblePacks.map((pack) => {
              const packItems = pack.itemKeys
                .map((k) => itemByKey.get(k))
                .filter((i): i is CatalogItem => Boolean(i));
              const activeInPack = packItems.filter((i) => runnersOf(i).length > 0).length;
              const remainingCount = packItems.length - activeInPack;
              const isBusy = enablingPackKey === pack.key;
              const isAutomation = pack.type === "automation";
              return (
                <div
                  key={pack.key}
                  data-testid={`catalog-pack-${pack.id}`}
                  data-pack-type={pack.type}
                  className="space-y-3 rounded-lg border border-border-subtle bg-surface p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-fg">{pack.name}</h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">{pack.tagline}</p>
                    </div>
                    <span className="shrink-0 text-xs text-fg-muted" data-testid={`catalog-pack-type-${pack.id}`}>
                      {isAutomation ? "Automation pack" : "Report pack"}
                    </span>
                  </div>
                  <ul className="space-y-1 text-xs text-fg">
                    {packItems.map((item) => (
                      <li key={item.key} className="flex items-center gap-2">
                        <WorkloadIcon icon={item.icon} className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.name}</span>
                        {runnersOf(item).length > 0 && <span className="ml-auto shrink-0 text-success">Set up</span>}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
                    <BarStatus tone={remainingCount === 0 ? "ok" : "muted"} className="text-xs">
                      <span className="font-mono">{remainingCount === 0 ? "All set up" : `${activeInPack}/${packItems.length} set up`}</span>
                    </BarStatus>
                    <span className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setActivePackKey(pack.key);
                          setPacksOpen(false);
                        }}
                      >
                        Show in catalog
                      </Button>
                      {remainingCount > 0 && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={enablingPackKey !== null}
                          data-testid={`catalog-pack-enable-${pack.id}`}
                          onClick={() => void (isAutomation ? deployAutomationPack(pack) : enableReportPack(pack))}
                        >
                          {isBusy
                            ? isAutomation
                              ? "Adding…"
                              : "Enabling…"
                            : isAutomation
                              ? `Add ${remainingCount} in Audit`
                              : `Enable ${remainingCount}`}
                        </Button>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </SidePanel>
      )}

      {/* Details of one report or automation */}
      {selected && (
        <SidePanel
          key={selected.key}
          testId="catalog-drawer-panel"
          wide
          onClose={() => setSelectedKey(null)}
          icon={
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface">
              <WorkloadIcon icon={selected.icon} className="h-5 w-5" />
            </span>
          }
          title={<span data-testid="catalog-drawer-name">{selected.name}</span>}
          subtitle={`${TYPE_META[selected.type].label} · ${CATEGORY_LABEL[selected.category]} · ${selected.service}`}
          footer={
            <PanelActions onCancel={() => setSelectedKey(null)} cancelLabel="Close">
              {selected.type === "automation" ? (
                <>
                  {selectedRunners.length > 0 && (
                    <LinkButton href="/jobs" variant="outline" size="md">
                      View in Jobs
                    </LinkButton>
                  )}
                  <Button type="button" variant="solid" data-testid="catalog-drawer-setup" onClick={() => startSetup(selected)}>
                    Set up automation
                  </Button>
                </>
              ) : (
                selectedRunners.length > 0 ? (
                  // Already in Jobs: no one-click add, so a second job is always a choice made in the form.
                  <>
                    <LinkButton href="/jobs" variant="outline" size="md" data-testid="catalog-drawer-view-jobs">
                      View in Jobs
                    </LinkButton>
                    <LinkButton href={`?new=report:${encodeURIComponent(selected.id)}`} variant="solid" size="md" data-testid="catalog-drawer-create">
                      Add another
                    </LinkButton>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={enabling}
                      onClick={() => void quickEnable(selected)}
                      data-testid="catalog-drawer-quick-enable"
                    >
                      {enabling ? "Enabling…" : "Quick enable"}
                    </Button>
                    <LinkButton href={`?new=report:${encodeURIComponent(selected.id)}`} variant="solid" size="md" data-testid="catalog-drawer-create">
                      Add report
                    </LinkButton>
                  </>
                )
              )}
            </PanelActions>
          }
        >
          <div className="space-y-5" data-testid="catalog-drawer" data-item-type={selected.type}>
              {enableMsg && selected.type === "report" && (
                <Notice tone={enableMsg.href ? "warn" : "danger"} title={enableMsg.href ? "Added, but paused" : "Could not add"} testId="catalog-drawer-enable-msg">
                  {enableMsg.text}
                  {enableMsg.href && (
                    <>
                      {" "}
                      <a href={enableMsg.href} className="font-medium underline">
                        Fix it →
                      </a>
                    </>
                  )}
                </Notice>
              )}
              {selected.type === "report" && selectedRunners.length > 0 && !enableMsg && (
                <Notice tone="info" title="Already in Jobs" testId="catalog-drawer-already-in-jobs">
                  Runs as {renderRunners(selected)}
                  . Add another only if you want it on a different schedule or with other settings.
                </Notice>
              )}
              {/* A custom report has no website page, so its whole text stays here. */}
              <p className="text-sm leading-relaxed text-fg-2" data-testid="catalog-drawer-description">
                {selected.origin === "custom" ? selected.description : firstSentence(selected.description)}
              </p>

              {selected.type === "automation" && automationIntegration && !automationIntegration.configured && (
                <div
                  className="rounded-lg border border-info/30 bg-info/5 px-3.5 py-3 text-sm"
                  data-testid="catalog-drawer-automation-app"
                >
                  <p className="font-semibold text-fg">One-time setup: let Argus make changes</p>
                  <p className="mb-2.5 mt-0.5 text-fg-muted">
                    Automations use a separate app that can write. Nothing changes until Enforce.
                  </p>
                  <ConnectStep
                    provider="microsoft365-automation"
                    label="Connect the automation app"
                    handByHandHref="/settings/integrations/automation"
                    connected={false}
                    tenant=""
                    onConnected={() => router.refresh()}
                  />
                </div>
              )}

              {(selected.tier0Permissions?.length ?? 0) > 0 && (
                <HighRiskNote testId="catalog-tier0-warning">
                  This automation needs {selected.tier0Permissions!.join(", ")}. With it, the automation app can give itself
                  or anyone more access, so protect it like a Global Admin: certificate credentials only, a Conditional Access
                  policy for the app, and alerts on its sign-ins.
                </HighRiskNote>
              )}

              <dl
                className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface text-sm"
                data-testid="catalog-drawer-facts"
              >
                {selected.riskLevel && (
                  <Fact label="Changes" testId={`catalog-risk-${selected.id}`}>
                    {RISK_LABEL[selected.riskLevel]}. Starts in Audit, which changes nothing
                  </Fact>
                )}
                {selected.prerequisites.length > 0 && (
                  <Fact label="Requires" testId="catalog-prerequisites">
                    {selected.prerequisites.map((p) => (
                      <span key={p} className="block">
                        {p}
                      </span>
                    ))}
                  </Fact>
                )}
                <Fact label="Permissions" testId="catalog-drawer-perms">
                  {renderPermissions(selected)}
                </Fact>
                {(selected.protects?.length ?? 0) > 0 &&
                  (selected.protects!.includes("breakGlass") ? (
                    <Fact label="Break-glass" testId="catalog-protects">
                      Uses the entries in <Link href="/settings" className="font-medium underline">Protected accounts</Link> when its
                      own setting is empty
                    </Fact>
                  ) : (
                    <Fact label="Never changes" testId="catalog-protects">
                      {selected.protects!.includes("users") ? "Users and groups" : "Apps"} in{" "}
                      <Link href="/settings" className="font-medium underline">Protected accounts</Link>
                    </Fact>
                  ))}
                {/* A report that runs says so in the notice above, once. */}
                {(selected.type === "automation" || selectedRunners.length === 0) && (
                  <Fact label="In use" testId="catalog-drawer-in-use">
                    {selectedRunners.length === 0 ? "Not yet" : renderRunners(selected)}
                  </Fact>
                )}
              </dl>

              {selected.origin !== "custom" && (
                <a
                  href={catalogDocsUrl(selected.type, selected.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-sm font-medium text-primary-press hover:underline"
                  data-testid="catalog-drawer-docs"
                >
                  Full details on the website ↗
                </a>
              )}

              <p className="text-xs text-fg-muted" data-testid="catalog-drawer-version">
                {[
                  selected.type === "report" ? "Read-only" : null,
                  `v${selected.version}`,
                  selected.maturity === "preview" ? "Preview" : null,
                  selected.origin === "builtin" ? null : CATALOG_ORIGIN_LABEL[selected.origin],
                  selected.origin === "community" ? selected.author : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
          </div>
        </SidePanel>
      )}

      {creating && (
        <CreatePolicyDialog
          item={creating}
          onClose={() => setCreating(null)}
          onCreate={createPolicy}
          onCreated={policyCreated}
        />
      )}
    </>
  );
}
