import type { ReactNode } from "react";
import { Button, Card } from "@/components/ui/primitives";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { formatDay, integrationStatus, type IntegrationHealth } from "@/lib/integration-settings";
import { cn } from "@/lib/utils";

/** What the integrations page gives an integration to draw its own side panel with. */
export interface IntegrationShell {
  title: string;
  subtitle: string;
  icon: ReactNode;
  onClose: () => void;
  testId: string;
}

export interface ExtraRole {
  name: string;
  grantedAt: string;
}

const TONES: Record<ReturnType<typeof integrationStatus>["tone"], BarTone> = {
  neutral: "muted",
  success: "ok",
  danger: "danger",
  warning: "warn",
};

const ENTRA_ROLES_URL = "https://entra.microsoft.com/#view/Microsoft_AAD_IAM/RolesManagementMenuBlade/~/AllRoles";

/** Connection status as a 2px bar plus a word (DESIGN.md: no filled pills). */
export function IntegrationStatusBadge({ configured, health, testId }: { configured: boolean; health: IntegrationHealth; testId?: string }) {
  const { label, tone } = integrationStatus(configured, health);
  return <BarStatus tone={TONES[tone]} testId={testId}>{label}</BarStatus>;
}

/** One line of a panel card: name, grey value and, when it opens something, `›`. */
export function PanelRow({ label, children, onOpen, testId }: { label: string; children: ReactNode; onOpen?: () => void; testId?: string }) {
  const cls = "flex w-full items-center gap-3 px-5 py-3 text-left text-sm";
  const content = (
    <>
      <span className="w-28 shrink-0 text-fg">{label}</span>
      <span className="min-w-0 flex-1 text-fg-muted [overflow-wrap:anywhere]">{children}</span>
      {onOpen && <span aria-hidden className="text-fg-muted">›</span>}
    </>
  );
  if (!onOpen) return <div className={cls} data-testid={testId}>{content}</div>;
  return (
    <button type="button" onClick={onOpen} data-testid={testId} className={cn(cls, "transition-colors hover:bg-bg-subtle/70")}>
      {content}
    </button>
  );
}

/** A card of rows, with an optional title and status on top. */
export function PanelCard({ title, aside, testId, intro, children }: {
  title?: string;
  aside?: ReactNode;
  testId?: string;
  intro?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card data-testid={testId} className="overflow-hidden">
      <div className="divide-y divide-border-subtle">
        {title && (
          <div className="flex items-center justify-between gap-3 px-5 py-4">
            <h3 className="text-base font-semibold tracking-tight text-fg">{title}</h3>
            {aside}
          </div>
        )}
        {intro && <div className="space-y-3 px-5 py-4 text-sm leading-relaxed">{intro}</div>}
        {children}
      </div>
    </Card>
  );
}

/** App, tenant and certificate: the same three rows in every connected integration. */
export function AppRows({ app, tenant, authMode, certExpiresAt }: {
  app: ReactNode;
  tenant?: string;
  authMode?: string;
  certExpiresAt?: string | null;
}) {
  const expired = isExpired(certExpiresAt);
  return (
    <>
      <PanelRow label="App in Entra">{app}</PanelRow>
      <PanelRow label="Tenant">{tenant || "Test the connection to see it"}</PanelRow>
      {authMode === "secret" ? (
        <PanelRow label="Client secret">Saved. A certificate is safer: use Update app.</PanelRow>
      ) : (
        <PanelRow label="Certificate" testId="integration-certificate">
          {certExpiresAt
            ? <span className={expired ? "text-danger" : undefined}>{expired ? "Expired on" : "Valid until"} {formatDay(certExpiresAt)}</span>
            : "Saved"}
        </PanelRow>
      )}
    </>
  );
}

export function isExpired(iso?: string | null): boolean {
  return Boolean(iso) && Date.parse(iso!) <= Date.now();
}

/** Shown only once a role was given, with the way to take it back. */
export function ExtraRoleRows({ roles }: { roles: ExtraRole[] }) {
  return roles.map((r) => (
    <PanelRow key={r.name} label="Extra role" testId="integration-extra-role">
      <span className="text-fg">{r.name}</span>, given on {formatDay(r.grantedAt)} for the retention pack. It can also change
      compliance settings. To remove it, open{" "}
      <a href={ENTRA_ROLES_URL} target="_blank" rel="noreferrer" className="text-primary-press underline">Roles in Entra ↗</a>
    </PanelRow>
  ));
}

/** "Update app": says what happens before it opens Microsoft. */
export function UpdateAppPanel({ text, busy, onClose, onStart, testId }: {
  text: ReactNode;
  busy: boolean;
  onClose: () => void;
  onStart: () => void;
  testId: string;
}) {
  return (
    <SidePanel
      title="Update app"
      subtitle="New certificate and any missing permissions"
      onClose={onClose}
      testId={`${testId}-panel`}
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="button" variant="solid" disabled={busy} onClick={onStart} data-testid={`${testId}-start`}>Sign in and update</Button>
        </PanelActions>
      }
    >
      <div className="space-y-3 text-sm leading-relaxed text-fg-2">{text}</div>
    </SidePanel>
  );
}
