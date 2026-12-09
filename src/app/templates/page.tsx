"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle, Button, Input, Label, Select, Skeleton } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/notice";
import { SHARED_TEMPLATE_TYPE } from "@/services/report-engine/default-template";
import { ARGUS_EMAIL_LOGO } from "@/lib/argus-email-logo";

/** Same limit the settings API checks: 200 KB of image. */
const MAX_LOGO_BYTES = 200 * 1024;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/gif"];

interface Template {
  reportType: string;
  subject: string;
  htmlBody: string;
  isDefault: boolean;
}
interface ReportOption {
  id: string;
  name: string;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}

function Branding({ onSaved }: { onSaved: () => void }) {
  const [logo, setLogo] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((b) => {
        if (b?.success) {
          setLogo(b.data.reportLogo ?? null);
          setEmail(b.data.reportContactEmail ?? "");
        }
      })
      .finally(() => setLoaded(true));
  }, []);

  async function pickLogo(file: File | undefined) {
    setMsg(null);
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) return setMsg({ ok: false, text: "Use a PNG, JPEG or GIF image." });
    if (file.size > MAX_LOGO_BYTES) return setMsg({ ok: false, text: "The logo must be 200 KB or smaller." });
    setLogo(await readAsDataUrl(file));
  }

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportLogo: logo, reportContactEmail: email.trim() || null }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        const field = body?.error?.fields ? Object.values(body.error.fields)[0] : null;
        setMsg({ ok: false, text: String(field ?? body?.error?.message ?? `Could not save (${res.status})`) });
        return;
      }
      setMsg({ ok: true, text: "Saved. Every report email now uses it." });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) return <Skeleton className="h-64" />;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your organization</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <Label>Logo</Label>
          <div className="flex flex-wrap items-center gap-4">
            <div
              className="flex h-20 w-56 items-center justify-center rounded-lg border border-dashed border-border bg-white p-3"
              data-testid="branding-logo-preview"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, not a page asset */}
              <img src={logo ?? ARGUS_EMAIL_LOGO} alt={logo ? "Organization logo" : "Argus logo"} className="max-h-12 max-w-full object-contain" />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => fileRef.current?.click()} data-testid="branding-logo-upload">
                {logo ? "Replace logo" : "Upload your logo"}
              </Button>
              {logo && (
                <Button variant="ghost" onClick={() => setLogo(null)} data-testid="branding-logo-remove">
                  Use the Argus logo
                </Button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={LOGO_TYPES.join(",")}
              className="hidden"
              data-testid="branding-logo-file"
              onChange={(e) => {
                void pickLogo(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <p className="text-sm text-fg-muted">{logo ? "Shown at the top of every report email." : "Until you upload your own, report emails show the Argus logo."} PNG, JPEG or GIF, up to 200 KB.</p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="branding-email">Contact email</Label>
          <Input
            id="branding-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="it-support@example.com"
            className="max-w-md"
            data-testid="branding-contact-email"
          />
          <p className="text-sm text-fg-muted">
            Shown under every report: &ldquo;Questions about this report? Contact &hellip;&rdquo;. Leave it empty to hide the line.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button variant="solid" onClick={() => void save()} disabled={saving} data-testid="branding-save">
            {saving ? "Saving…" : "Save"}
          </Button>
          {msg && (
            <span className={`text-sm ${msg.ok ? "text-fg-muted" : "text-danger"}`} data-testid="branding-msg">
              {msg.text}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Preview({ version }: { version: number }) {
  const reportParam = useSearchParams().get("report");
  const [template, setTemplate] = useState<Template | null>(null);
  const [reports, setReports] = useState<ReportOption[]>([]);
  const [report, setReport] = useState<string | null>(reportParam);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [source, setSource] = useState<"fixture" | "live">("fixture");
  const [html, setHtml] = useState("");
  const [subject, setSubject] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([fetch("/api/templates").then((r) => r.json()), fetch("/api/catalog").then((r) => r.json()).catch(() => null)]).then(
      ([t, c]) => {
        const list = (t?.success ? t.data : []) as Template[];
        setTemplate(list.find((x) => x.isDefault && x.reportType === SHARED_TEMPLATE_TYPE) ?? list[0] ?? null);
        const opts = c?.success ? (c.data as ReportOption[]).map(({ id, name }) => ({ id, name })) : [];
        setReports(opts);
        setReport((r) => r ?? opts[0]?.id ?? null);
      },
    );
  }, []);

  const render = useCallback(async () => {
    setError(null);
    const res = await fetch("/api/templates/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "html", dataSource: source, htmlBody: template?.htmlBody, subject: template?.subject, reportType: report ?? undefined }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) return setError(body?.error?.message ?? `Preview failed (${res.status})`);
    setHtml(body.data.html ?? "");
    setSubject(body.data.subject ?? "");
  }, [source, template, report]);

  useEffect(() => {
    if (template) void render();
  }, [render, template, version]);

  return (
    <Card>
      <CardHeader className="flex-wrap gap-2">
        <CardTitle>Preview</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {reports.length > 0 && (
            <Select aria-label="Preview as report" value={report ?? ""} onChange={(e) => setReport(e.target.value)} className="w-auto max-w-[220px]" data-testid="preview-report">
              {reports.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          )}
          <Select aria-label="Preview size" value={device} onChange={(e) => setDevice(e.target.value as "desktop" | "mobile")} className="w-auto" data-testid="preview-device">
            <option value="desktop">Desktop</option>
            <option value="mobile">Mobile</option>
          </Select>
          <Select aria-label="Preview data" value={source} onChange={(e) => setSource(e.target.value as "fixture" | "live")} className="w-auto" data-testid="preview-source">
            <option value="fixture">Sample data</option>
            <option value="live">Live tenant data</option>
          </Select>
        </div>
      </CardHeader>
      <div className="border-y border-border-subtle bg-bg-subtle/60 px-4 py-2.5 text-sm">
        <span className="text-fg-muted">Subject: </span>
        <span className="text-fg" data-testid="preview-subject">{subject || "—"}</span>
      </div>
      {error && (
        <div className="px-4 pt-3">
          <Notice tone="danger" title="Could not show the preview" testId="preview-error">{error}</Notice>
        </div>
      )}
      <CardContent className="flex justify-center bg-bg-subtle/40 p-4">
        <iframe
          title="Report email preview"
          sandbox=""
          srcDoc={html}
          data-testid="preview-html"
          className={`h-[720px] rounded-lg border border-border-subtle bg-white ${device === "mobile" ? "w-[375px]" : "w-full max-w-[760px]"}`}
        />
      </CardContent>
    </Card>
  );
}

function TemplatesContent() {
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-4">
      <Branding onSaved={() => setVersion((v) => v + 1)} />
      <Preview version={version} />
    </div>
  );
}

export default function TemplatesPage() {
  return (
    <AppShell
      title="Templates"
      description="Every report email uses one fixed layout. Add your logo and a contact address, and they appear on every report."
    >
      <Suspense fallback={<Skeleton className="h-96" />}>
        <TemplatesContent />
      </Suspense>
    </AppShell>
  );
}
