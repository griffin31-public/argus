"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { IconMicrosoft365 } from "@/components/icons";
import Link from "next/link";
import { Button, Skeleton } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { SidePanel } from "@/components/ui/side-panel";
import { ROLE_LABEL } from "@/lib/auth/roles";
import { useCurrentUser } from "@/lib/use-current-user";
import { dedicatedConsentMessage, integrationPanelHref, integrationStatus, INTEGRATIONS_SETTINGS, M365_INTEGRATIONS, type IntegrationHealth } from "@/lib/integration-settings";
import { IntegrationStatusBadge } from "./integration-layout";
import { ReportingIntegration } from "./reporting-integration";
import { DedicatedIntegration } from "./dedicated-integration";

interface RegistryRow {
  provider: string;
  configured: boolean;
  status: IntegrationHealth;
  config?: {
    provisionedWithReporting?: boolean;
  };
}

async function load<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error("Could not load integration status.");
  return body.data as T;
}

const LEGACY_FRAGMENTS: Record<string, string> = {
  "#integrations-section-reporting": integrationPanelHref("reporting"),
  "#integrations-section-automation": integrationPanelHref("automation"),
  "#integrations-section-agents": integrationPanelHref("ai-agents"),
};

const DEDICATED_VARIANTS = {
  automation: "automation",
  "ai-agents": "agents",
  drift: "drift",
} as const;

/** One integration in the side panel (owner decision: integrations never get their own page). */
function IntegrationPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const params = useSearchParams();
  const me = useCurrentUser();
  const integration = M365_INTEGRATIONS.find((i) => i.id === id);
  if (!integration || !me) return null;
  const query = Object.fromEntries(params.entries());
  const shell = {
    title: integration.title,
    subtitle: integration.id === "reporting" ? "Required · read-only Graph app" : "Optional · its own Entra app",
    icon: <IconMicrosoft365 className="h-5 w-5 shrink-0" />,
    onClose,
    testId: `${integration.id}-integration-detail`,
  };
  if (me.role !== "admin") {
    return (
      <SidePanel {...shell} wide>
        <p className="text-sm text-fg-muted" data-testid="integration-not-admin">
          Only admins can set up or change an integration. Your role is <span className="font-medium text-fg">{ROLE_LABEL[me.role]}</span>.
        </p>
      </SidePanel>
    );
  }
  return integration.id === "reporting" ? (
    <ReportingIntegration shell={shell} showConsent={Boolean(query.authorized || query.admin_consent || query.error)} />
  ) : (
    <DedicatedIntegration shell={shell} variant={DEDICATED_VARIANTS[integration.id]} consent={dedicatedConsentMessage(query)} />
  );
}

export function IntegrationOverview() {
  const router = useRouter();
  const open = useSearchParams().get("open");
  const isAdmin = useCurrentUser()?.role === "admin";
  const [data, setData] = useState<RegistryRow[] | null>(null);
  const [error, setError] = useState(false);
  const refresh = useCallback(() =>
    load<RegistryRow[]>("/api/integrations").then(
      (rows) => {
        setData(rows);
        setError(false);
      },
      () => setError(true),
    ), []);

  useEffect(() => {
    const href = LEGACY_FRAGMENTS[window.location.hash];
    if (href) {
      router.replace(href);
      return;
    }
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, router]);

  return (
    <div className="space-y-5" data-testid="integrations-panel">
      <p className="text-sm text-fg-muted">How Argus connects to Microsoft 365. Each app has its own permissions{isAdmin ? "; click one to set it up or change it" : ""}.</p>
      {error && <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="text-sm text-danger">Could not load integration status.</p>
        <Button variant="outline" size="sm" onClick={() => { setError(false); void refresh(); }}>Retry</Button>
      </div>}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold tracking-tight text-fg">Microsoft 365</h2>
        <div className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-sm">
          {(() => {
            const driftRow = data?.find((row) => row.provider === "microsoft365-drift");
            const driftOnReporting = Boolean(driftRow?.config?.provisionedWithReporting);
            return M365_INTEGRATIONS.filter((integration) => !(integration.id === "drift" && driftOnReporting)).map((integration) => {
              const row = data?.find((r) => r.provider === integration.provider);
              const configured = Boolean(row?.configured);
              const health = row?.status ?? "disconnected";
              const { action } = integrationStatus(configured, health);
              const needText = integration.id === "reporting"
                ? (driftOnReporting ? "Required · Includes security drift watch" : "Required")
                : "Optional";
              const name = (
                <span className="flex min-w-0 items-center gap-2.5 sm:w-72 sm:shrink-0">
                  <IconMicrosoft365 className="h-5 w-5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-fg">{integration.title}</span>
                    <span className="block text-xs text-fg-muted" data-testid={`${integration.id}-integration-need`}>
                      {needText}
                    </span>
                  </span>
                </span>
              );
              const rowCls = "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-sm";
              // AI is not in the first release: not clickable, same note as Settings → AI.
              if (integration.id === "ai-agents") {
                return (
                  <div key={integration.id} className={cn(rowCls, "opacity-70")} data-testid={`${integration.id}-integration-overview`}>
                    {name}
                    <span className="min-w-0 flex-1 text-fg-muted" data-testid="ai-agents-coming-soon">Coming soon</span>
                  </div>
                );
              }
              const badge = (
                <span className="min-w-0 flex-1">
                  {data && !error ? <IntegrationStatusBadge configured={configured} health={health} /> : !error && <Skeleton className="h-5 w-24" />}
                </span>
              );
              // Only an admin can open the setup panel; a viewer reads the status here.
              if (!isAdmin) {
                return (
                  <div key={integration.id} className={rowCls} data-testid={`${integration.id}-integration-overview`}>
                    {name}
                    {badge}
                  </div>
                );
              }
              return (
                <div key={integration.id} data-testid={`${integration.id}-integration-overview`}>
                <Link
                  href={integrationPanelHref(integration.id)}
                  scroll={false}
                  aria-label={`${action} ${integration.title}`}
                  className={cn(rowCls, "transition-colors hover:bg-bg-subtle/70")}
                >
                  {name}
                  {badge}
                  <span className="text-sm text-fg-muted">{action}</span>
                  <span aria-hidden className="text-fg-muted">›</span>
                </Link>
                </div>
              );
            });
          })()}
        </div>
      </section>
      {open && <IntegrationPanel key={open} id={open} onClose={() => { router.replace(INTEGRATIONS_SETTINGS, { scroll: false }); void refresh(); }} />}
    </div>
  );
}
