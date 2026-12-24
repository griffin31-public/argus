"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { IconAlert } from "@/components/icons";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { SettingsGroup, SettingsRow } from "@/components/ui/settings-rows";
import { ApiTokensAdmin } from "@/components/api-tokens-admin";
import { ProtectedAccountsPanel } from "@/components/protected-accounts-card";
import { call } from "@/components/users/types";
import { useCurrentUser } from "@/lib/use-current-user";
import { GRIFFIN31_URL } from "@/lib/griffin31";
import { ARGUS_LOGO_PNG } from "@/services/report-engine/argus-logo";

const LOGO_MAX_BYTES = 200 * 1024;
const LOGO_MIME_TYPES = ["image/png", "image/jpeg", "image/gif"];

interface GeneralState {
  timezone: string;
  retentionDays: string;
  fromAddress: string;
  replyTo: string;
  organizationDisplayName: string;
  detectedOrganizationName: string;
  organizationLogo: string | null;
  alertThreshold: string;
  appVersion: string;
  masterKeyPresent: boolean;
}

/** `GET /api/settings`, the fields this page shows. */
type SettingsResponse = Partial<Omit<GeneralState, "retentionDays" | "alertThreshold"> & { retentionDays: number; alertThreshold: number }>;

const EMPTY: GeneralState = {
  timezone: "UTC",
  retentionDays: "90",
  fromAddress: "",
  replyTo: "",
  organizationDisplayName: "",
  detectedOrganizationName: "",
  organizationLogo: null,
  alertThreshold: "0",
  appVersion: "—",
  masterKeyPresent: true,
};

const TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Jerusalem",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface MaintenanceWindowRow {
  id: string;
  name: string;
  kind: "recurring" | "oneoff";
  dayOfWeek: number | null;
  startMinute: number | null;
  endMinute: number | null;
  startsAt: string | null;
  endsAt: string | null;
  enabled: boolean;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function fmtMinute(min: number | null): string {
  if (min == null) return "00:00";
  const h = String(Math.floor(min / 60)).padStart(2, "0");
  const m = String(min % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function describeWindow(w: MaintenanceWindowRow): string {
  if (w.kind === "recurring") {
    const day = DAYS[w.dayOfWeek ?? 0] ?? "Sun";
    return `Every ${day} ${fmtMinute(w.startMinute)}–${fmtMinute(w.endMinute)}`;
  }
  return `${w.startsAt?.slice(0, 16).replace("T", " ") ?? ""} → ${w.endsAt?.slice(0, 16).replace("T", " ") ?? ""}`;
}

export default function GeneralSettingsPage() {
  const isAdmin = useCurrentUser()?.role === "admin";
  const [state, setState] = useState<GeneralState>(EMPTY);
  // Only true with the saved settings on screen: a save writes every field.
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"org" | "email" | "alerts" | "quiet" | "protected" | "api" | null>(null);

  const [windows, setWindows] = useState<MaintenanceWindowRow[]>([]);
  const [winKind, setWinKind] = useState<"recurring" | "oneoff">("recurring");
  const [winName, setWinName] = useState("");
  const [winDow, setWinDow] = useState("0");
  const [winStartTime, setWinStartTime] = useState("02:00");
  const [winEndTime, setWinEndTime] = useState("04:00");
  const [winStartsAt, setWinStartsAt] = useState("");
  const [winEndsAt, setWinEndsAt] = useState("");
  const [winBusy, setWinBusy] = useState(false);
  const [winErr, setWinErr] = useState<string | null>(null);

  const load = useCallback(() => call("/api/settings").then((r) => {
    setLoadError(r.ok ? null : r.message ?? "Request failed");
    if (!r.ok) return;
    const d = r.data as SettingsResponse;
    setState({
      timezone: d.timezone ?? "UTC",
      retentionDays: String(d.retentionDays ?? 90),
      fromAddress: d.fromAddress ?? "",
      replyTo: d.replyTo ?? "",
      organizationDisplayName: d.organizationDisplayName ?? "",
      detectedOrganizationName: d.detectedOrganizationName ?? "",
      organizationLogo: d.organizationLogo ?? null,
      alertThreshold: String(d.alertThreshold ?? 0),
      appVersion: d.appVersion ?? "—",
      masterKeyPresent: d.masterKeyPresent ?? true,
    });
    setLoaded(true);
  }), []);

  useEffect(() => {
    void load();
    void fetch("/api/maintenance-windows")
      .then((r) => r.json())
      .then((b) => b.success && setWindows(b.data));
  }, [load]);

  async function addWindow() {
    setWinBusy(true);
    setWinErr(null);
    const payload =
      winKind === "recurring"
        ? {
            name: winName.trim(),
            kind: "recurring" as const,
            dayOfWeek: Number(winDow),
            startMinute: toMinutes(winStartTime),
            endMinute: toMinutes(winEndTime),
            enabled: true,
          }
        : {
            name: winName.trim(),
            kind: "oneoff" as const,
            startsAt: winStartsAt ? new Date(winStartsAt).toISOString() : "",
            endsAt: winEndsAt ? new Date(winEndsAt).toISOString() : "",
            enabled: true,
          };
    try {
      const res = await fetch("/api/maintenance-windows", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const b = await res.json();
      if (b.success) {
        setWindows((prev) => [...prev, b.data]);
        setWinName("");
      } else {
        setWinErr(b.error?.message ?? "Failed to create window");
      }
    } catch (e) {
      setWinErr(e instanceof Error ? e.message : String(e));
    } finally {
      setWinBusy(false);
    }
  }

  async function toggleWindow(w: MaintenanceWindowRow) {
    const res = await fetch(`/api/maintenance-windows/${w.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: !w.enabled }),
    });
    const b = await res.json();
    if (b.success) {
      setWindows((prev) => prev.map((x) => (x.id === w.id ? b.data : x)));
    }
  }

  async function deleteWindow(id: string) {
    const res = await fetch(`/api/maintenance-windows/${id}`, { method: "DELETE" });
    const b = await res.json();
    if (b.success) {
      setWindows((prev) => prev.filter((x) => x.id !== id));
    }
  }

  async function save() {
    setSaving(true);
    setMsg(null);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        language: "en",
        timezone: state.timezone,
        retentionDays: Number(state.retentionDays) || 90,
        fromAddress: state.fromAddress.trim() || null,
        replyTo: state.replyTo.trim() || null,
        organizationDisplayName: state.organizationDisplayName.trim() || null,
        organizationLogo: state.organizationLogo,
        alertThreshold: Number(state.alertThreshold) || 0,
      }),
    });
    const body = await res.json();
    setMsg(body.success ? "Saved." : `Error: ${body.error?.message ?? "failed"}`);
    setSaving(false);
    return body.success === true;
  }

  function readOrgLogo(file: File | undefined) {
    setLogoError(null);
    if (!file) return;
    if (!LOGO_MIME_TYPES.includes(file.type)) {
      setLogoError("Use a PNG, JPEG or GIF image.");
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setLogoError("The image must be 200 KB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setState((s) => ({ ...s, organizationLogo: String(reader.result) }));
    reader.readAsDataURL(file);
  }

  const close = () => {
    setPanel(null);
    setMsg(null);
    setLogoError(null);
  };
  async function saveAndClose() {
    const ok = await save();
    if (ok) close();
  }
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
  const activeWindows = windows.filter((w) => w.enabled);
  const threshold = Number(state.alertThreshold) || 0;
  const saveBar = (
    <>
      {msg && <span className="mr-auto text-xs text-fg-muted">{msg}</span>}
      {loadError && <span className="mr-auto text-xs text-danger">Could not load settings</span>}
      <PanelActions onCancel={close}>
        <Button variant="solid" onClick={() => void saveAndClose()} disabled={saving || !loaded} data-testid="save-general">
          {saving ? "Saving…" : "Save"}
        </Button>
      </PanelActions>
    </>
  );

  return (
    <div className="space-y-6" data-testid="general-panel">
      {/* Master key status (UX-F2) */}
      {loaded && !state.masterKeyPresent && (
        <div className="flex items-start gap-3 rounded-lg border border-danger/30 bg-danger/5 p-4" data-testid="master-key-alert">
          <IconAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-fg">ARGUS_MASTER_KEY is not set</p>
            <p className="text-xs text-fg-muted leading-relaxed">
              Generate a 32-byte key with <code className="font-mono text-danger/80">openssl rand -hex 32</code> and provide it to the container before storing credentials in Integrations.
            </p>
          </div>
        </div>
      )}

      {loadError ? (
        <div className="flex flex-wrap items-center gap-3" role="alert" data-testid="settings-load-error">
          <p className="text-sm text-danger">Could not load settings: {loadError}</p>
          <Button variant="outline" size="sm" onClick={() => void load()}>Retry</Button>
        </div>
      ) : (
        <SettingsGroup title="General">
          <SettingsRow
            title="Organization"
            value={`${state.organizationDisplayName || state.detectedOrganizationName || "Name from Microsoft 365"} · ${state.timezone.replace(/_/g, " ")}${state.organizationLogo ? " · Logo set" : ""}`}
            onOpen={() => {
              setLogoError(null);
              setPanel("org");
            }}
            testId="row-org"
          />
          <SettingsRow
            title="Email sender"
            value={`${state.fromAddress || "The connected mailbox"}${state.replyTo ? ` · Reply-To ${state.replyTo}` : ""}`}
            onOpen={() => setPanel("email")}
            testId="row-email"
          />
          <SettingsRow
            title="Failure email and history"
            value={`${threshold ? `After ${threshold} ${threshold === 1 ? "failure" : "failures in a row"}` : "Escalation off"} · keep ${state.retentionDays} days`}
            onOpen={() => setPanel("alerts")}
            testId="row-alerts"
          />
          <SettingsRow
            title="Quiet times"
            value={activeWindows.length ? `${activeWindows.length} active: ${activeWindows.map((w) => w.name).join(", ")}` : "None"}
            onOpen={() => setPanel("quiet")}
            testId="row-quiet"
          />
          {isAdmin && (
            <SettingsRow
              title="Protected accounts"
              value="Users, groups and apps no automation changes"
              onOpen={() => setPanel("protected")}
              testId="row-protected"
            />
          )}
        </SettingsGroup>
      )}

      <SettingsGroup title="API">
        <SettingsRow title="API tokens" value="Access for scripts and other tools" onOpen={() => setPanel("api")} testId="row-api" />
      </SettingsGroup>

      <SettingsGroup title="Griffin31">
        <SettingsRow
          title="About Griffin31"
          value="The team behind Argus. Checks Microsoft 365 settings against security recommendations."
          href={GRIFFIN31_URL}
          testId="row-griffin31"
        />
      </SettingsGroup>

      <p className="text-xs text-fg-muted" data-testid="app-version">Version {state.appVersion}</p>

      {panel === "org" && (
        <SidePanel testId="org-panel" title="Organization" subtitle="Name, time zone and email logo" onClose={close} footer={saveBar}>
          <div>
            <Label>Organization name</Label>
            <Input
              value={state.organizationDisplayName}
              onChange={(e) => setState((s) => ({ ...s, organizationDisplayName: e.target.value }))}
              placeholder={state.detectedOrganizationName || "e.g. Acme Corp"}
              data-testid="organization-display-name"
            />
            <p className="mt-1 text-[12px] text-fg-muted">
              Shown in report headers and emails. Empty uses the name from Microsoft 365
              {state.detectedOrganizationName ? ` (${state.detectedOrganizationName})` : ""}.
            </p>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2">
              <Label className="mb-0">Time zone</Label>
              {browserTz && TIMEZONES.includes(browserTz) && browserTz !== state.timezone && (
                <button type="button" onClick={() => setState((s) => ({ ...s, timezone: browserTz }))} className="text-[12px] font-medium text-primary hover:underline">
                  Use {browserTz.replace(/_/g, " ")}
                </button>
              )}
            </div>
            <Select value={state.timezone} onChange={(e) => setState((s) => ({ ...s, timezone: e.target.value }))} data-testid="timezone" className="mt-1.5">
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz.replace(/_/g, " ")}</option>
              ))}
            </Select>
            <p className="mt-1 text-[12px] text-fg-muted">Schedules run and show in this zone.</p>
          </div>
          <div>
            <Label>Organization logo</Label>
            {state.organizationLogo ? (
              <div className="space-y-2.5">
                <div className="rounded-md border border-border bg-white p-3.5" data-testid="org-logo-preview">
                  <div className="flex min-h-[34px] items-center gap-3.5">
                    {/* eslint-disable-next-line @next/next/no-img-element -- static data URL preview */}
                    <img src={ARGUS_LOGO_PNG} alt="Argus" width={118} height={32} className="block h-8 w-[118px] shrink-0 border-0" />
                    <span className="h-7 w-px shrink-0 bg-[#e2e8f0]" aria-hidden="true" />
                    {/* eslint-disable-next-line @next/next/no-img-element -- uploaded organization logo preview */}
                    <img
                      src={state.organizationLogo}
                      alt="Organization logo"
                      className="block max-h-8 max-w-[180px] h-auto w-auto border-0"
                    />
                  </div>
                  <p className="mt-2.5 border-t border-[#f1f5f9] pt-2 text-[11.5px] text-[#64748b]">
                    Shown next to the Argus logo in report emails.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-border-strong hover:bg-bg-subtle">
                    Replace logo
                    <input
                      type="file"
                      accept={LOGO_MIME_TYPES.join(",")}
                      className="sr-only"
                      data-testid="org-logo-replace"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        readOrgLogo(file);
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-danger"
                    data-testid="org-logo-remove"
                    onClick={() => {
                      setLogoError(null);
                      setState((s) => ({ ...s, organizationLogo: null }));
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-md border border-dashed border-border-strong bg-surface p-3.5">
                <span className="text-xs text-fg-muted">No logo set — emails show only Argus.</span>
                <label className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-border-strong hover:bg-bg-subtle">
                  Upload logo
                  <input
                    type="file"
                    accept={LOGO_MIME_TYPES.join(",")}
                    className="sr-only"
                    data-testid="org-logo-upload"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      readOrgLogo(file);
                    }}
                  />
                </label>
              </div>
            )}
            {logoError && (
              <p className="mt-1.5 text-[12px] text-danger" data-testid="org-logo-error">
                {logoError}
              </p>
            )}
            <p className="mt-1.5 text-[12px] text-fg-muted">
              PNG, JPEG or GIF up to 200 KB. Used in report emails only — the app keeps Argus branding.
            </p>
          </div>
        </SidePanel>
      )}

      {panel === "email" && (
        <SidePanel testId="email-panel" title="Email sender" subtitle="Who reports come from" onClose={close} footer={saveBar}>
          <div>
            <Label>Send from</Label>
            <Input type="email" value={state.fromAddress} onChange={(e) => setState((s) => ({ ...s, fromAddress: e.target.value }))} placeholder="The connected mailbox" data-testid="from-address" />
            <p className="mt-1 text-[12px] text-fg-muted">Leave empty to use the mailbox set up under Integrations.</p>
          </div>
          <div>
            <Label>Reply-To</Label>
            <Input type="email" value={state.replyTo} onChange={(e) => setState((s) => ({ ...s, replyTo: e.target.value }))} placeholder="Optional, e.g. soc@contoso.com" data-testid="reply-to" />
          </div>
        </SidePanel>
      )}

      {panel === "alerts" && (
        <SidePanel testId="alerts-panel" title="Failure email and history" subtitle="When Argus tells you something is wrong" onClose={close} footer={saveBar}>
          <div>
            <Label>Include escalation details after consecutive report failures</Label>
            <Select value={state.alertThreshold} onChange={(e) => setState((s) => ({ ...s, alertThreshold: e.target.value }))} data-testid="alert-threshold">
              {[...new Set(["0", "1", "3", "5", "10", state.alertThreshold])].map((v) => (
                <option key={v} value={v}>{v === "0" ? "Escalation off" : v === "1" ? "After 1 failure" : `After ${v} failures in a row`}</option>
              ))}
            </Select>
            <p className="mt-1 text-[12px] text-fg-muted">
              Every run and Only on failure still notify immediately, even with escalation off.{" "}
              <Link href="/alerts" className="text-primary-press hover:underline">Alerts</Link>
            </p>
          </div>
          <div>
            <Label>Keep run history for</Label>
            <Select value={state.retentionDays} onChange={(e) => setState((s) => ({ ...s, retentionDays: e.target.value }))} data-testid="retention-days">
              {[...new Set(["30", "90", "180", "365", state.retentionDays])].map((v) => (
                <option key={v} value={v}>{v === "365" ? "1 year" : `${v} days`}</option>
              ))}
            </Select>
            <p className="mt-1 text-[12px] text-fg-muted">Older runs are deleted every night. The audit log is kept a year or more.</p>
          </div>
        </SidePanel>
      )}

      {panel === "quiet" && (
        <SidePanel testId="quiet-panel" title="Quiet times" subtitle="Maintenance windows"
          onClose={close}
          footer={
            <PanelActions onCancel={close} cancelLabel="Close">
              <Button variant="solid" onClick={() => void addWindow()} disabled={winBusy || !winName.trim()} data-testid="mw-add">
                {winBusy ? "Adding…" : "Add quiet time"}
              </Button>
            </PanelActions>
          }
        >
          <p className="text-xs text-fg-muted">
            No report emails during these times. Times are in {state.timezone.replace(/_/g, " ")}.
          </p>
          {windows.length > 0 && (
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
              {windows.map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5" data-testid={`mw-row-${w.id}`}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-fg">{w.name}{w.enabled ? "" : " (paused)"}</span>
                    <span className="block text-[12px] text-fg-muted">{describeWindow(w)}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={() => void toggleWindow(w)}>{w.enabled ? "Pause" : "Resume"}</Button>
                    <Button variant="ghost" size="sm" className="text-danger" onClick={() => void deleteWindow(w.id)}>Remove</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <PanelSection title="Add a quiet time">
            <div>
              <Label>Name</Label>
              <Input value={winName} onChange={(e) => setWinName(e.target.value)} placeholder="Sunday patching" data-testid="mw-name" />
            </div>
            <div>
              <Label>Repeats</Label>
              <Select value={winKind} onChange={(e) => setWinKind(e.target.value as "recurring" | "oneoff")} data-testid="mw-kind">
                <option value="recurring">Every week</option>
                <option value="oneoff">Once</option>
              </Select>
            </div>
            {winKind === "recurring" ? (
              <>
                <div>
                  <Label>Day</Label>
                  <Select value={winDow} onChange={(e) => setWinDow(e.target.value)} data-testid="mw-dow">
                    {DAYS.map((d, i) => (
                      <option key={d} value={String(i)}>{d}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>From</Label>
                  <Input type="time" value={winStartTime} onChange={(e) => setWinStartTime(e.target.value)} data-testid="mw-start" />
                </div>
                <div>
                  <Label>To</Label>
                  <Input type="time" value={winEndTime} onChange={(e) => setWinEndTime(e.target.value)} data-testid="mw-end" />
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label>Starts</Label>
                  <Input type="datetime-local" value={winStartsAt} onChange={(e) => setWinStartsAt(e.target.value)} data-testid="mw-starts-at" />
                </div>
                <div>
                  <Label>Ends</Label>
                  <Input type="datetime-local" value={winEndsAt} onChange={(e) => setWinEndsAt(e.target.value)} data-testid="mw-ends-at" />
                </div>
              </>
            )}
            {winErr && <p className="text-xs text-danger" data-testid="mw-error">{winErr}</p>}
          </PanelSection>
        </SidePanel>
      )}

      {panel === "protected" && <ProtectedAccountsPanel onClose={close} />}

      {panel === "api" && (
        <SidePanel testId="api-panel" title="API tokens" subtitle="Access for scripts and other tools" onClose={close} wide>
          <ApiTokensAdmin />
        </SidePanel>
      )}
    </div>
  );
}
