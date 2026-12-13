import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { integrationStatus, type IntegrationHealth } from "@/lib/integration-settings";

const TONES: Record<ReturnType<typeof integrationStatus>["tone"], BarTone> = {
  neutral: "muted",
  success: "ok",
  danger: "danger",
  warning: "warn",
};

/** Connection status as a 2px bar plus a word (DESIGN.md: no filled pills). */
export function IntegrationStatusBadge({ configured, health, testId }: { configured: boolean; health: IntegrationHealth; testId?: string }) {
  const { label, tone } = integrationStatus(configured, health);
  return <BarStatus tone={TONES[tone]} testId={testId}>{label}</BarStatus>;
}

export function ConnectionPanel({
  configured, health, ready, reason, testId, actions, children,
}: {
  configured: boolean;
  health: IntegrationHealth;
  ready: boolean;
  reason?: string | null;
  testId: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connection</CardTitle>
        {ready && <IntegrationStatusBadge configured={configured} health={health} testId={testId} />}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="break-words text-xs text-fg-muted">
          {!ready ? "Loading connection…" : !configured ? "Set up this integration to connect it to Microsoft 365."
            : health === "error" ? reason || "The last connection check failed. Test the connection for details."
            : health === "disconnected" ? "Credentials are saved. Test the connection to verify them."
            : "The last connection check passed."}
        </p>
        {ready && actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        {children}
      </CardContent>
    </Card>
  );
}
