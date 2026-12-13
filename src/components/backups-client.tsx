"use client";

import { useCallback, useEffect, useState } from "react";
import { IconSave } from "@/components/icons";
import { Button, Input, Label, Select, Skeleton } from "@/components/ui/primitives";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { SettingsGroup, SettingsRow } from "@/components/ui/settings-rows";
import { useCurrentUser } from "@/lib/use-current-user";
import { ConfigExportCard } from "@/components/config-export-card";
import { cn } from "@/lib/utils";
import type { RemoteBackupView } from "@/services/backup-remote/config";

interface Snapshot {
  name: string;
  reason: "daily" | "pre-migrate" | "manual";
  takenAt: string;
  bytes: number;
}

interface BackupsView {
  dir: string;
  schedule: string;
  keepDaily: number;
  snapshots: Snapshot[];
  remote: RemoteBackupView;
}

type Msg = { ok: boolean; text: string } | null;
type Target = "aws" | "s3compat" | "azure";

const REASON_LABEL: Record<Snapshot["reason"], string> = {
  daily: "Daily",
  "pre-migrate": "Before upgrade",
  manual: "Manual",
};

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function fmtSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, init);
    const b = await res.json();
    return b.success ? { ok: true, data: b.data as T } : { ok: false, error: b.error?.message ?? "Request failed" };
  } catch {
    return { ok: false, error: "Request failed" };
  }
}

function Help({ target }: { target: Target }) {
  const steps: Record<Target, React.ReactNode> = {
    aws: (
      <>
        In AWS: create a bucket (turn on versioning), then an IAM user or role with a policy that allows only{" "}
        <code>s3:PutObject</code> on <code>arn:aws:s3:::BUCKET/PREFIX*</code>, and create an access key for it. Add a
        lifecycle rule to expire old copies: Argus only writes, it never deletes.
      </>
    ),
    s3compat: (
      <>
        Works with Cloudflare R2, Backblaze B2, Wasabi, MinIO and other S3-compatible storage. Create a bucket and an
        access key that can write objects to it (R2: an API token with Object Read &amp; Write on that bucket). Use the
        provider&apos;s S3 endpoint URL and region (R2 uses <code>auto</code>). Expire old copies with the
        provider&apos;s lifecycle rules.
      </>
    ),
    azure: (
      <>
        In Azure: create a storage account and a container. On the container, open <em>Shared access tokens</em>, allow
        only <strong>Create</strong> and <strong>Write</strong>, pick an expiry (for example a year; set a reminder to
        renew it) and generate the SAS. Paste the Blob SAS URL, or the container URL and the token separately. Use a
        lifecycle management rule to delete old copies.
      </>
    ),
  };
  return <p className="rounded-lg border border-border-subtle bg-surface-2/60 px-3 py-2 text-[12px] leading-relaxed text-fg-muted">{steps[target]}</p>;
}

/** Backups (sidebar): settings rows, each opening its side panel (docs/DESIGN.md). */
export function BackupsClient() {
  const [panel, setPanel] = useState<"snapshots" | "offsite" | "export" | null>(null);
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";

  const [view, setView] = useState<BackupsView | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [target, setTarget] = useState<Target>("aws");
  const [enabled, setEnabled] = useState(true);
  const [encrypt, setEncrypt] = useState(true);
  const [prefix, setPrefix] = useState("argus/");
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [containerUrl, setContainerUrl] = useState("");
  const [sasToken, setSasToken] = useState("");

  const [busy, setBusy] = useState<null | "save" | "test" | "now" | "remove">(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [nowMsg, setNowMsg] = useState<Msg>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const applyRemote = useCallback((r: RemoteBackupView) => {
    setEnabled(r.provider ? r.enabled : true);
    setEncrypt(r.encrypt);
    setPrefix(r.prefix);
    if (r.provider === "azure") {
      setTarget("azure");
      setContainerUrl(r.azure?.containerUrl ?? "");
    } else if (r.provider === "s3") {
      setTarget(r.s3?.endpoint ? "s3compat" : "aws");
      setBucket(r.s3?.bucket ?? "");
      setRegion(r.s3?.region ?? "");
      setEndpoint(r.s3?.endpoint ?? "");
    }
    setAccessKeyId("");
    setSecretAccessKey("");
    setSasToken("");
  }, []);

  const reload = useCallback(async () => {
    const r = await api<BackupsView>("/api/db-backups");
    if (r.ok) setView(r.data);
  }, []);

  useEffect(() => {
    if (!me || !isAdmin) return;
    void api<BackupsView>("/api/db-backups").then((r) => {
      if (!r.ok) return setLoadErr(r.error);
      setView(r.data);
      applyRemote(r.data.remote);
    });
  }, [me, isAdmin, applyRemote]);

  async function test(): Promise<void> {
    setBusy("test");
    const r = await api<{ ok: boolean; error: string | null; object: string; latencyMs: number }>("/api/db-backups/remote/test", { method: "POST" });
    setBusy(null);
    if (!r.ok) setMsg({ ok: false, text: r.error });
    else if (r.data.ok) setMsg({ ok: true, text: `Wrote ${r.data.object} in ${(r.data.latencyMs / 1000).toFixed(1)}s.` });
    else setMsg({ ok: false, text: r.data.error ?? "Test failed" });
    await reload();
  }

  async function save() {
    setBusy("save");
    setMsg(null);
    const body =
      target === "azure"
        ? { provider: "azure", enabled, encrypt, prefix, azure: { containerUrl, ...(sasToken.trim() ? { sasToken } : {}) } }
        : {
            provider: "s3",
            enabled,
            encrypt,
            prefix,
            s3: {
              bucket,
              region,
              endpoint: target === "s3compat" ? endpoint : null,
              ...(accessKeyId.trim() ? { accessKeyId } : {}),
              ...(secretAccessKey.trim() ? { secretAccessKey } : {}),
            },
          };
    const r = await api<RemoteBackupView>("/api/db-backups/remote", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(null);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    applyRemote(r.data);
    await test();
  }

  async function remove() {
    setBusy("remove");
    const r = await api<RemoteBackupView>("/api/db-backups/remote", { method: "DELETE" });
    setBusy(null);
    if (r.ok) {
      applyRemote(r.data);
      setMsg({ ok: true, text: "Remote storage removed and its credentials deleted." });
      await reload();
    }
  }

  async function backupNow() {
    setBusy("now");
    setNowMsg(null);
    const r = await api<BackupsView & { taken: { name: string; bytes: number } | null; upload: { object: string } | null; uploadError: string | null }>(
      "/api/db-backups",
      { method: "POST" },
    );
    setBusy(null);
    if (!r.ok) return setNowMsg({ ok: false, text: r.error });
    setView(r.data);
    if (r.data.uploadError) setNowMsg({ ok: false, text: `Snapshot saved, but the upload failed: ${r.data.uploadError}` });
    else setNowMsg({ ok: true, text: r.data.upload ? `Saved and uploaded as ${r.data.upload.object}.` : "Snapshot saved." });
  }

  if (me && !isAdmin) {
    return (
      <p className="text-sm text-fg-muted" data-testid="backups-readonly">
        Only admins can see and change backups.
      </p>
    );
  }
  if (loadErr) return <p className="text-sm text-danger">{loadErr}</p>;
  if (!view) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-40" />
        <Skeleton className="h-80" />
      </div>
    );
  }

  const remote = view.remote;
  const s3 = target !== "azure";
  const keyStored = remote.credentials.s3AccessKey && remote.credentials.s3Secret;
  const canSave =
    !busy &&
    (s3
      ? bucket.trim() !== "" && (target === "aws" || endpoint.trim() !== "") && (keyStored || (accessKeyId.trim() !== "" && secretAccessKey.trim() !== ""))
      : containerUrl.trim() !== "" && (remote.credentials.azureSas || sasToken.trim() !== "" || containerUrl.includes("sig=")));
  const last = remote.lastUpload;

  const remoteStatus = !remote.provider ? "Off" : !remote.enabled ? "Paused" : last ? (last.ok ? "On" : "Last upload failed") : "Not uploaded yet";
  const latest = view.snapshots[0];

  return (
    <div className="space-y-6" data-testid="backups-panel">
      <SettingsGroup title="On this server">
        <SettingsRow
          title="Database backups"
          value={latest ? `Last ${fmtDate(latest.takenAt)} · newest ${view.keepDaily} daily copies kept` : "None yet: the first one is taken tonight"}
          onOpen={() => setPanel("snapshots")}
          testId="row-snapshots"
        />
      </SettingsGroup>
      <SettingsGroup title="Off this server">
        <SettingsRow
          title="Off-server copy"
          value={<span data-testid="remote-status">{remoteStatus}</span>}
          tone={last && !last.ok ? "danger" : undefined}
          onOpen={() => setPanel("offsite")}
          testId="row-offsite"
        />
        <SettingsRow title="Export and import" value="Move settings to another Argus" onOpen={() => setPanel("export")} testId="row-export" />
      </SettingsGroup>

      {panel === "snapshots" && (
        <SidePanel
          testId="snapshots-panel"
          title="Database backups"
          subtitle="Copies on this server"
          onClose={() => setPanel(null)}
          footer={
            <PanelActions onCancel={() => setPanel(null)} cancelLabel="Close">
              <Button variant="solid" onClick={() => void backupNow()} disabled={busy !== null} data-testid="backup-now">
                <IconSave className="h-3.5 w-3.5" />
                {busy === "now" ? "Backing up…" : "Back up now"}
              </Button>
            </PanelActions>
          }
        >
          <p className="text-xs leading-relaxed text-fg-muted">
            Daily at 03:17, newest {view.keepDaily} kept. Restoring needs the same{" "}
            <code className="text-[12px]">ARGUS_MASTER_KEY</code>: keep a copy off this server.
          </p>
          {nowMsg && <p className={cn("text-xs", nowMsg.ok ? "text-success" : "text-danger")} data-testid="backup-now-result">{nowMsg.text}</p>}
          {view.snapshots.length === 0 ? (
            <p className="text-xs text-fg-muted/70">No snapshots yet. The first one is taken tonight, or now with Back up now.</p>
          ) : (
            <table className="w-full text-left text-sm" data-testid="backup-list">
              <thead className="border-b border-border-subtle text-xs text-fg-muted">
                <tr>
                  <th className="py-1.5 font-medium">Taken</th>
                  <th className="py-1.5 font-medium">Kind</th>
                  <th className="py-1.5 text-right font-medium">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {view.snapshots.slice(0, 12).map((s) => (
                  <tr key={s.name} title={s.name}>
                    <td className="py-1.5 text-fg">{fmtDate(s.takenAt)}</td>
                    <td className="py-1.5 text-fg-muted">{REASON_LABEL[s.reason]}</td>
                    <td className="py-1.5 text-right font-mono text-xs text-fg-muted">{fmtSize(s.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SidePanel>
      )}

      {panel === "offsite" && (
        <SidePanel
          testId="offsite-panel"
          title="Off-server copy"
          subtitle={remoteStatus}
          onClose={() => setPanel(null)}
          footer={
            <PanelActions onCancel={() => setPanel(null)}>
              <Button variant="outline" onClick={() => void test()} disabled={!remote.configured || busy !== null} data-testid="bk-test">
                Test connection
              </Button>
              <Button variant="solid" onClick={() => void save()} disabled={!canSave} data-testid="bk-save">
                {busy === "save" ? "Saving…" : busy === "test" ? "Testing…" : "Save and test"}
              </Button>
            </PanelActions>
          }
        >
          <p className="text-xs leading-relaxed text-fg-muted">
            Optional. Uploads each backup to your own storage, with a write-only key.
          </p>
          {last && (
            <p className={cn("text-[12px]", last.ok ? "text-fg-muted" : "text-danger")} data-testid="remote-last">
              Last upload {fmtDate(last.at)}: {last.ok ? `${last.object}${last.bytes ? ` (${fmtSize(last.bytes)})` : ""}` : last.error}
            </p>
          )}

          <div>
            <Label>Storage</Label>
            <Select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value as Target);
                setMsg(null);
              }}
              data-testid="remote-target"
            >
              <option value="aws">Amazon S3</option>
              <option value="s3compat">S3-compatible (R2, MinIO, Wasabi…)</option>
              <option value="azure">Azure Blob Storage</option>
            </Select>
          </div>

          <Help target={target} />

          {s3 ? (
            <div className="grid gap-4">
              {target === "s3compat" && (
                <div>
                  <Label htmlFor="bk-endpoint">Endpoint URL</Label>
                  <Input id="bk-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://<account>.r2.cloudflarestorage.com" data-testid="bk-endpoint" />
                </div>
              )}
              <div>
                <Label htmlFor="bk-bucket">Bucket</Label>
                <Input id="bk-bucket" value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="argus-backups" data-testid="bk-bucket" />
              </div>
              <div>
                <Label htmlFor="bk-region">Region</Label>
                <Input id="bk-region" value={region} onChange={(e) => setRegion(e.target.value)} placeholder={target === "aws" ? "eu-west-1" : "auto"} data-testid="bk-region" />
              </div>
              <div>
                <Label htmlFor="bk-akid">Access key ID</Label>
                <Input id="bk-akid" autoComplete="off" value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} placeholder={remote.credentials.s3AccessKey ? "•••••••• stored" : "AKIA…"} data-testid="bk-akid" />
              </div>
              <div>
                <Label htmlFor="bk-secret">Secret access key</Label>
                <Input id="bk-secret" type="password" autoComplete="off" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} placeholder={remote.credentials.s3Secret ? "•••••••• stored" : ""} data-testid="bk-secret" />
              </div>
            </div>
          ) : (
            <div className="grid gap-4">
              <div>
                <Label htmlFor="bk-container">Container URL or Blob SAS URL</Label>
                <Input id="bk-container" value={containerUrl} onChange={(e) => setContainerUrl(e.target.value)} placeholder="https://<account>.blob.core.windows.net/argus-backups" data-testid="bk-container" />
              </div>
              <div>
                <Label htmlFor="bk-sas">SAS token</Label>
                <Input id="bk-sas" type="password" autoComplete="off" value={sasToken} onChange={(e) => setSasToken(e.target.value)} placeholder={remote.credentials.azureSas ? "•••••••• stored. Paste a new token to replace it." : "sv=…&sp=cw&…&sig=…  (not needed if the URL above has it)"} data-testid="bk-sas" />
              </div>
            </div>
          )}

          <div className="grid gap-4">
            <div>
              <Label htmlFor="bk-prefix">Folder (prefix)</Label>
              <Input id="bk-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="argus/" data-testid="bk-prefix" />
            </div>
            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-fg">
                <input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} className="h-4 w-4 accent-accent" data-testid="bk-encrypt" />
                Encrypt before upload
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-fg">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 accent-accent" data-testid="bk-enabled" />
                Upload after each snapshot
              </label>
            </div>
          </div>
          <p className="-mt-2 text-[12px] text-fg-muted/60">
            Credentials are encrypted in the Argus vault and never shown again. Encrypted copies (<code>.db.enc</code>) open
            only with this server&apos;s master key: <code>bun run db:backup --decrypt in.db.enc out.db</code>.
          </p>

          {msg && <p className={cn("text-xs", msg.ok ? "text-success" : "text-danger")} data-testid="bk-result">{msg.text}</p>}

          {remote.provider && (
            <PanelSection title="Danger zone" className="border-t border-danger/20 pt-5">
              <p className="text-xs text-fg-muted">Stops uploads and deletes the stored storage credentials. Copies already uploaded stay where they are.</p>
              {confirmRemove ? (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="danger" onClick={() => { setConfirmRemove(false); void remove(); }} disabled={busy !== null} data-testid="bk-remove-confirm">
                    Remove
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>Cancel</Button>
                </div>
              ) : (
                <Button size="sm" variant="danger" onClick={() => setConfirmRemove(true)} disabled={busy !== null} data-testid="bk-remove">
                  Remove off-server copy
                </Button>
              )}
            </PanelSection>
          )}
        </SidePanel>
      )}

      {panel === "export" && (
        <SidePanel testId="export-panel" title="Export and import" subtitle="Move settings between installs" onClose={() => setPanel(null)}>
          <ConfigExportCard />
        </SidePanel>
      )}
    </div>
  );
}
