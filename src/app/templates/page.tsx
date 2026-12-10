"use client";

import { Suspense, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { IconSave, IconSend } from "@/components/icons";
import { AppShell } from "@/components/app-shell";
import {
  TemplateCodeEditor,
  type EditorVariableOption,
  type TemplateCodeEditorHandle,
} from "@/components/template-code-editor";
import { Card, Button, Input, Label, EmptyState, Skeleton, Select } from "@/components/ui/primitives";
import { SHARED_TEMPLATE_TYPE, extractVariables } from "@/services/report-engine/template";
import { STARTER_MARKDOWN_TEMPLATE, isMarkdownTemplate } from "@/lib/markdown-template";
import { markdownToEmailHtml, parseMarkdownTemplate } from "@/services/report-engine/markdown";
import { REPORT_FIELDS, fieldLabel } from "@/lib/template-fields";
import { cn } from "@/lib/utils";

interface Template {
  id: string;
  name: string;
  reportType: string;
  subject: string;
  htmlBody: string;
  textBody: string | null;
  isDefault: boolean;
  language: "en" | "he";
}

interface TemplateVersion {
  id: string;
  version: number;
  subject: string;
  htmlBody: string;
  textBody: string | null;
  createdAt: string;
}

type Tab = "write" | "html" | "preview";
type PreviewDevice = "desktop" | "mobile";
type PreviewDataSource = "fixture" | "live";

interface ReportOption {
  id: string;
  name: string;
}

/** Substituted in every field; the HTML body also gets the pre-rendered blocks. */
const PLAIN_VARS: readonly string[] = [
  ...REPORT_FIELDS.filter((v) => !["anomalyBanner", "diffBanner", "detailsTable"].includes(v)),
  "organization_name",
  "tenantName",
  "trendPercent",
  "trendDirection",
  "anomalyText",
  "diffText",
  "detailsText",
];
const HTML_BLOCK_VARS = ["anomalyBanner", "diffBanner", "detailsTable"] as const;
/** Organization fields the default template uses; empty (not unknown) until set in Settings. */
const ORG_FIELDS = ["logo", "contact_email"];

const isSharedDefault = (t: Pick<Template, "reportType" | "isDefault">) =>
  t.isDefault && t.reportType === SHARED_TEMPLATE_TYPE;
const templateLabel = (t: Template) =>
  t.reportType === SHARED_TEMPLATE_TYPE ? `${t.name} (all reports)` : `${t.name} (${t.reportType})`;

function hasUnclosedBraces(s: string): boolean {
  return (s.match(/\{\{/g) ?? []).length !== (s.match(/\}\}/g) ?? []).length;
}

interface LoadResult {
  list: Template[];
  reports: ReportOption[];
  error?: string;
}

async function fetchTemplatesAndReports(): Promise<LoadResult> {
  try {
    const [res, catalogRes] = await Promise.all([fetch("/api/templates"), fetch("/api/catalog")]);
    const body = await res.json();
    const catalog = await catalogRes.json().catch(() => null);
    if (!res.ok || !body.success) {
      return { list: [], reports: [], error: body.error?.message ?? `Failed to load templates (${res.status})` };
    }
    const reports = catalog?.success ? (catalog.data as ReportOption[]).map(({ id, name }) => ({ id, name })) : [];
    return { list: body.data as Template[], reports };
  } catch (err) {
    return { list: [], reports: [], error: err instanceof Error ? err.message : "Failed to load templates" };
  }
}

const DESKTOP_CANVAS_PX = 712;
const PREVIEW_HEIGHT = 640;

/** Markdown buttons: wrap the selection, or start each selected line. */
const TOOLBAR: { label: string; title: string; run: (e: TemplateCodeEditorHandle) => void; className?: string }[] = [
  { label: "B", title: "Bold", run: (e) => e.wrapSelection("**", "**", "bold text"), className: "font-bold" },
  { label: "I", title: "Italic", run: (e) => e.wrapSelection("_", "_", "italic text"), className: "italic" },
  { label: "H", title: "Heading", run: (e) => e.prefixLines("## "), className: "font-semibold" },
  { label: "•", title: "Bulleted list", run: (e) => e.prefixLines("- ") },
  { label: "1.", title: "Numbered list", run: (e) => e.prefixLines("1. ") },
  { label: "Link", title: "Link", run: (e) => e.wrapSelection("[", "](https://)", "link text") },
];

function InsertFieldMenu({
  groups,
  onPick,
}: {
  groups: { title: string; fields: { name: string; sample?: string }[] }[];
  onPick: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        // Keep the editor's cursor: the field goes where the person was typing.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
        data-testid="insert-field"
      >
        + Insert field
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-20 mt-1 max-h-96 w-80 overflow-auto rounded-lg border border-border bg-surface-elevated p-1 shadow-lg"
          data-testid="insert-field-menu"
        >
          {groups
            .filter((g) => g.fields.length > 0)
            .map((g) => (
              <div key={g.title}>
                <p className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">{g.title}</p>
                {g.fields.map((f) => (
                  <button
                    key={f.name}
                    type="button"
                    role="menuitem"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onPick(f.name);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-sm text-fg hover:bg-surface-2"
                    data-testid={`insert-${f.name}`}
                  >
                    <span className="whitespace-nowrap">{fieldLabel(f.name)}</span>
                    {f.sample && <span className="truncate text-xs text-fg-muted">{f.sample}</span>}
                  </button>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

function FormatNotice({ text, action, onClick, testId }: { text: string; action: string; onClick: () => void; testId: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-[13px] text-fg-muted">
      <span>{text}</span>
      <Button type="button" size="sm" variant="outline" onClick={onClick} data-testid={testId}>
        {action}
      </Button>
    </div>
  );
}

function TemplatesEditor() {
  const reportParam = useSearchParams().get("report");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selected, setSelected] = useState<Template | null>(null);
  const [tab, setTab] = useState<Tab>("write");

  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [html, setHtml] = useState("");

  const [previewHtml, setPreviewHtml] = useState("");
  const [previewSubject, setPreviewSubject] = useState("");
  const [pluginVars, setPluginVars] = useState<string[]>([]);
  const [organizationVars, setOrganizationVars] = useState<string[]>([]);
  const [sampleValues, setSampleValues] = useState<Record<string, string>>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("desktop");
  const [previewDataSource, setPreviewDataSource] = useState<PreviewDataSource>("fixture");
  const [previewContainerWidth, setPreviewContainerWidth] = useState(DESKTOP_CANVAS_PX);

  const [testSendOpen, setTestSendOpen] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testSendMsg, setTestSendMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [saving, setSaving] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [versions, setVersions] = useState<TemplateVersion[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [inspectVersionId, setInspectVersionId] = useState<string | null>(null);
  const [confirmRevertId, setConfirmRevertId] = useState<string | null>(null);
  const [reverting, setReverting] = useState<string | null>(null);
  const [reports, setReports] = useState<ReportOption[]>([]);
  const [previewReportPick, setPreviewReportPick] = useState<string | null>(null);

  // A Markdown template keeps its front matter out of sight: the editor shows the body only.
  const md = useMemo(() => parseMarkdownTemplate(html), [html]);
  const mdHeader = md ? html.slice(0, html.length - md.body.length) : "";
  const generatedHtml = useMemo(() => (md ? markdownToEmailHtml(md) : ""), [md]);

  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewSeq = useRef(0);
  const previewAbort = useRef<AbortController | null>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const versionsSeq = useRef(0);
  const focusedField = useRef<"subject" | "body">("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const codeEditorRef = useRef<TemplateCodeEditorHandle>(null);

  const isDirty = useMemo(() => {
    if (!selected) return false;
    return name !== selected.name || subject !== selected.subject || html !== selected.htmlBody;
  }, [selected, name, subject, html]);

  const isShared = selected?.reportType === SHARED_TEMPLATE_TYPE;
  // Shared templates have no report of their own: preview against the picked / deep-linked / first report.
  const previewReport = isShared ? previewReportPick ?? reportParam ?? reports[0]?.id : selected?.reportType;

  const unknownVars = useMemo(() => {
    const plain = new Set<string>([...PLAIN_VARS, ...pluginVars]);
    const body = new Set<string>([...plain, ...HTML_BLOCK_VARS, ...ORG_FIELDS]);
    return [
      ...new Set([
        ...extractVariables(subject).filter((v) => !plain.has(v)),
        ...extractVariables(html).filter((v) => !body.has(v)),
      ]),
    ];
  }, [subject, html, pluginVars]);

  const syntaxWarning = hasUnclosedBraces(subject) || hasUnclosedBraces(html) ? "A {{field}} is missing its closing braces." : null;

  const editorVariableOptions = useMemo<EditorVariableOption[]>(
    () => [
      ...pluginVars.map((v) => ({ name: v, group: "report" as const, sample: sampleValues[v], description: fieldLabel(v) })),
      ...HTML_BLOCK_VARS.map((v) => ({ name: v, group: "fragment" as const, description: fieldLabel(v) })),
      ...PLAIN_VARS.map((v) => ({ name: v, group: "core" as const, sample: sampleValues[v], description: fieldLabel(v) })),
    ],
    [pluginVars, sampleValues],
  );

  const fieldGroups = useMemo(() => {
    const sample = (name: string) => (HTML_BLOCK_VARS.includes(name as never) ? "block" : sampleValues[name]);
    const org = new Set(organizationVars);
    const core = new Set<string>([...PLAIN_VARS, ...HTML_BLOCK_VARS]);
    return [
      { title: "Every report", fields: REPORT_FIELDS.map((name) => ({ name, sample: sample(name) })) },
      {
        title: "This report",
        fields: pluginVars.filter((v) => !core.has(v) && !org.has(v)).map((name) => ({ name, sample: sample(name) })),
      },
      {
        title: "Organization",
        fields: ["organization_name", ...organizationVars].map((name) => ({ name, sample: sample(name) })),
      },
    ];
  }, [pluginVars, organizationVars, sampleValues]);

  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) setPreviewContainerWidth(el.clientWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded, previewDevice, tab]);

  // Fill the box when it is wider than an email; shrink to fit when it is narrower.
  const canvasWidth = Math.max(DESKTOP_CANVAS_PX, previewContainerWidth - 34);
  const desktopScale = Math.min(1, Math.max(0.45, (previewContainerWidth - 34) / canvasWidth));

  const loadVersions = useCallback(async (templateId: string) => {
    const seq = ++versionsSeq.current;
    try {
      const res = await fetch(`/api/templates/${templateId}/versions`);
      const body = await res.json();
      if (seq !== versionsSeq.current) return;
      setVersions(body.success ? body.data : []);
    } catch {
      if (seq === versionsSeq.current) setVersions([]);
    }
  }, []);

  const applySelected = useCallback(
    (t: Template) => {
      setSelected(t);
      setName(t.name);
      setSubject(t.subject);
      setHtml(t.htmlBody);
      setMsg(null);
      setFieldErrors({});
      setConfirmReset(false);
      setInspectVersionId(null);
      setConfirmRevertId(null);
      void loadVersions(t.id);
    },
    [loadVersions],
  );

  const applyLoaded = useCallback(
    (r: LoadResult) => {
      setLoaded(true);
      setLoadError(r.error ?? null);
      setReports(r.reports);
      setTemplates(r.list);
      const next = r.list.find(isSharedDefault) ?? r.list[0];
      if (next) applySelected(next);
    },
    [applySelected],
  );

  useEffect(() => {
    let active = true;
    void fetchTemplatesAndReports().then((r) => {
      if (active) applyLoaded(r);
    });
    return () => {
      active = false;
    };
  }, [applyLoaded]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const renderPreview = useCallback(async () => {
    if (!selected) return;
    previewAbort.current?.abort();
    const ctrl = new AbortController();
    previewAbort.current = ctrl;
    const seq = ++previewSeq.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await fetch("/api/templates/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({ mode: "html", dataSource: previewDataSource, htmlBody: html, subject, reportType: previewReport }),
      });
      const data = await res.json();
      if (seq !== previewSeq.current) return;
      if (!res.ok || !data.success) {
        setPreviewError(data.error?.message ?? `Preview failed (${res.status})`);
      } else {
        setPreviewHtml(data.data.html ?? "");
        setPreviewSubject(data.data.subject ?? "");
        if (Array.isArray(data.data.availableVars)) setPluginVars(data.data.availableVars as string[]);
        if (Array.isArray(data.data.organizationVars)) setOrganizationVars(data.data.organizationVars as string[]);
        if (data.data.sampleValues && typeof data.data.sampleValues === "object") {
          setSampleValues(data.data.sampleValues as Record<string, string>);
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      if (seq === previewSeq.current) setPreviewError(err instanceof Error ? err.message : "Preview request failed");
    } finally {
      if (seq === previewSeq.current) setPreviewLoading(false);
    }
  }, [previewDataSource, html, subject, selected, previewReport]);

  useEffect(() => {
    if (!selected) return;
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void renderPreview(), previewDataSource === "live" ? 350 : 200);
    return () => clearTimeout(debounce.current);
  }, [renderPreview, selected, previewDataSource]);

  const validateFields = useCallback((): Record<string, string> => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Template name is required";
    if (!subject.trim()) errs.subject = "Subject cannot be blank";
    else if (/[\r\n]/.test(subject)) errs.subject = "Subject must be a single line";
    if (!html.trim()) errs.htmlBody = "The email body cannot be blank";
    return errs;
  }, [name, subject, html]);

  const save = useCallback(async () => {
    if (!selected || saving) return;
    const errs = validateFields();
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setMsg("Error: Fix the fields marked in red before saving.");
      return;
    }
    setSaving(true);
    setMsg(null);
    setFieldErrors({});
    try {
      const res = await fetch(`/api/templates/${selected.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          subject: subject.trim(),
          htmlBody: html,
          textBody: selected.textBody,
          language: selected.language,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const updated: Template = data.data;
        setSelected(updated);
        setName(updated.name);
        setSubject(updated.subject);
        setHtml(updated.htmlBody);
        setTemplates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        setMsg("Saved.");
        void loadVersions(updated.id);
      } else {
        if (data.error?.fields) setFieldErrors(data.error.fields);
        setMsg(`Error: ${data.error?.message ?? "Save failed"}`);
      }
    } catch (err) {
      setMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  }, [selected, saving, validateFields, name, subject, html, loadVersions]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isDirty && !saving) void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDirty, saving, save]);

  async function cloneSelected() {
    if (!selected || cloning) return;
    const baseName = (name.trim() || selected.name).slice(0, 110);
    setCloning(true);
    setMsg(null);
    try {
      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: `${baseName} (copy)`,
          reportType: selected.reportType,
          subject: subject.trim() || selected.subject,
          htmlBody: html.trim() ? html : selected.htmlBody,
          textBody: selected.textBody,
          isDefault: false,
          language: selected.language,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const created: Template = data.data;
        setTemplates((prev) => [...prev, created]);
        applySelected(created);
        setMsg("Made a copy.");
      } else {
        setMsg(`Error: ${data.error?.message ?? "Copy failed"}`);
      }
    } catch (err) {
      setMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCloning(false);
    }
  }

  async function deleteSelected() {
    if (!selected || selected.isDefault || deleting) return;
    setDeleting(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/templates/${selected.id}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        const remaining = templates.filter((t) => t.id !== selected.id);
        setTemplates(remaining);
        if (remaining[0]) applySelected(remaining.find(isSharedDefault) ?? remaining[0]);
        else setSelected(null);
      } else {
        setMsg(`Error: ${data.error?.message ?? "Delete failed"}`);
      }
    } catch (err) {
      setMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeleting(false);
    }
  }

  async function resetToDefault() {
    if (!selected || resetting) return;
    setResetting(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/templates/${selected.id}/reset`, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        const updated: Template = data.data;
        setTemplates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        applySelected(updated);
        setMsg("Reset to the built-in default.");
      } else {
        setMsg(`Error: ${data.error?.message ?? "Reset failed"}`);
      }
    } catch (err) {
      setMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  }

  async function revert(versionId: string) {
    if (!selected) return;
    setReverting(versionId);
    setMsg(null);
    try {
      const res = await fetch(`/api/templates/${selected.id}/versions/${versionId}/revert`, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        const t: Template = data.data;
        setTemplates((prev) => prev.map((x) => (x.id === t.id ? t : x)));
        applySelected(t);
        setMsg(`Reverted to v${versions.find((v) => v.id === versionId)?.version ?? "?"}.`);
      } else {
        setMsg(`Error: ${data.error?.message ?? "Revert failed"}`);
      }
    } catch (err) {
      setMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReverting(null);
      setConfirmRevertId(null);
    }
  }

  async function sendTestDraft() {
    if (!selected || sendingTest) return;
    setSendingTest(true);
    setTestSendMsg(null);
    try {
      const res = await fetch("/api/templates/test-send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(testTo.trim() ? { to: testTo.trim() } : {}),
          reportType: previewReport,
          subject: subject.trim() || selected.subject,
          htmlBody: html.trim() ? html : selected.htmlBody,
          dataSource: previewDataSource,
        }),
      });
      const data = await res.json();
      setTestSendMsg(
        data.success
          ? { ok: true, text: `Sent a test email to ${data.data.to}.` }
          : { ok: false, text: data.error?.message ?? "Could not send the test email." },
      );
    } catch (err) {
      setTestSendMsg({ ok: false, text: err instanceof Error ? err.message : "Test send failed" });
    } finally {
      setSendingTest(false);
    }
  }

  function insertField(variable: string) {
    const token = `{{${variable}}}`;
    const target = subjectRef.current;
    if (focusedField.current === "subject" && target && typeof target.selectionStart === "number") {
      const start = target.selectionStart;
      const end = target.selectionEnd ?? start;
      setSubject(`${subject.slice(0, start)}${token}${subject.slice(end)}`);
      requestAnimationFrame(() => {
        target.focus();
        target.setSelectionRange(start + token.length, start + token.length);
      });
      return;
    }
    codeEditorRef.current?.insertText(token);
  }

  // Markdown is the default. "Edit the HTML by hand" turns the Markdown into the same HTML the
  // email gets, so nothing is lost; going back to Markdown starts from the saved Markdown or the default.
  function toHtml() {
    if (!md) return;
    setHtml(markdownToEmailHtml(md));
    setMsg("This template is now HTML. Nothing changes until you save.");
  }

  function toMarkdown() {
    setHtml(selected && isMarkdownTemplate(selected.htmlBody) ? selected.htmlBody : STARTER_MARKDOWN_TEMPLATE);
    setMsg("Back to Markdown. Nothing changes until you save.");
    setTab("write");
  }

  function bodyEditor(kind: "markdown" | "html", value: string, onChange: (next: string) => void) {
    return (
      <div>
        <div className="flex flex-wrap items-center gap-1 border-b border-border-subtle bg-surface-2/40 px-4 py-2">
          {kind === "markdown" &&
            TOOLBAR.map((b) => (
              <button
                key={b.title}
                type="button"
                title={b.title}
                aria-label={b.title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => codeEditorRef.current && b.run(codeEditorRef.current)}
                className={cn("min-w-8 rounded-md px-2 py-1 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg", b.className)}
              >
                {b.label}
              </button>
            ))}
          <div className="ml-auto">
            <InsertFieldMenu groups={fieldGroups} onPick={insertField} />
          </div>
        </div>
        <div className="p-4">
          <TemplateCodeEditor
            key={kind}
            ref={codeEditorRef}
            value={value}
            onChange={onChange}
            variables={editorVariableOptions}
            kind={kind}
            fieldLabel={kind === "markdown" ? fieldLabel : undefined}
            testId={kind === "markdown" ? "editor-markdown" : "editor-html"}
            onFocus={() => {
              focusedField.current = "body";
            }}
            onBlur={() => setFieldErrors(validateFields())}
          />
          <div className="mt-2 space-y-1 text-[13px]">
            {fieldErrors.htmlBody && <p className="text-danger">{fieldErrors.htmlBody}</p>}
            {syntaxWarning && <p className="text-warning">{syntaxWarning}</p>}
            {unknownVars.length > 0 && (
              <p className="text-warning">These fields are not known and will be empty: {unknownVars.map((v) => `{{${v}}}`).join(", ")}</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const inspectedVersion = versions.find((v) => v.id === inspectVersionId) ?? null;

  if (loaded && loadError) {
    return (
      <EmptyState
        title="Could not load templates"
        hint={loadError}
        action={
          <Button variant="outline" size="sm" onClick={() => void fetchTemplatesAndReports().then(applyLoaded)}>
            Retry
          </Button>
        }
      />
    );
  }
  if (loaded && templates.length === 0) {
    return <EmptyState title="No templates" hint="The shared report template is created on first run." />;
  }
  if (!loaded) return <Skeleton className="h-96" />;

  const tabClass = (t: Tab) =>
    cn(
      "-mb-px border-b-2 px-3.5 py-2 text-sm font-medium transition-colors",
      tab === t ? "border-primary text-fg" : "border-transparent text-fg-muted hover:text-fg",
    );

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select
          aria-label="Template"
          value={selected?.id ?? ""}
          onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            if (t) applySelected(t);
          }}
          className="w-auto max-w-full"
          data-testid="template-picker"
        >
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {templateLabel(t)}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setTestSendOpen((v) => !v);
              setTestSendMsg(null);
            }}
            data-testid="template-test-send-toggle"
          >
            <IconSend className="h-3.5 w-3.5" /> Send test
          </Button>
          <Button onClick={() => void save()} disabled={saving || !isDirty} data-testid="save-template">
            <IconSave className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>

      {testSendOpen && (
        <Card className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
          <Input
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="Send to (empty uses the admin contact)"
            className="min-w-[220px] flex-1"
            data-testid="template-test-to"
          />
          <Button type="button" disabled={sendingTest} onClick={() => void sendTestDraft()} data-testid="template-test-send-btn">
            {sendingTest ? "Sending…" : "Send"}
          </Button>
          {testSendMsg && (
            <span className={cn("w-full text-[13px]", testSendMsg.ok ? "text-success" : "text-danger")}>{testSendMsg.text}</span>
          )}
        </Card>
      )}

      {msg && (
        <p className={cn("text-[13px]", msg.startsWith("Error") ? "text-danger" : "text-fg-muted")} data-testid="template-save-msg">
          {msg}
        </p>
      )}

      <Card className="min-w-0 overflow-visible">
        <div className="space-y-4 border-b border-border-subtle px-5 py-4">
          {selected && !isSharedDefault(selected) && (
            <div>
              <Label htmlFor="template-name">Name</Label>
              <Input
                id="template-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setFieldErrors(validateFields())}
                data-testid="template-name"
              />
              {fieldErrors.name && <p className="mt-1 text-[13px] text-danger">{fieldErrors.name}</p>}
            </div>
          )}
          <div>
            <Label htmlFor="template-subject">Subject</Label>
            <Input
              id="template-subject"
              ref={subjectRef}
              value={subject}
              onFocus={() => {
                focusedField.current = "subject";
              }}
              onBlur={() => setFieldErrors(validateFields())}
              onChange={(e) => setSubject(e.target.value)}
              className="font-mono text-[13px]"
              data-testid="template-subject"
            />
            {fieldErrors.subject && <p className="mt-1 text-[13px] text-danger">{fieldErrors.subject}</p>}
          </div>
        </div>

        <div role="tablist" className="flex gap-1 border-b border-border-subtle px-4">
          {(
            [
              ["write", "Write"],
              ["html", "HTML"],
              ["preview", "Preview"],
            ] as const
          ).map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tabClass(t)} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
              {label}
              {t === "write" && isDirty ? " •" : ""}
            </button>
          ))}
        </div>

        {tab === "write" &&
          (md ? (
            bodyEditor("markdown", md.body, (body) => setHtml(`${mdHeader}${body}`))
          ) : (
            <FormatNotice
              text="This template is written in HTML. Edit it in the HTML tab, or start over in Markdown."
              action="Write in Markdown instead"
              onClick={toMarkdown}
              testId="to-markdown"
            />
          ))}

        {tab === "html" &&
          (md ? (
            <div>
              <FormatNotice
                text="This is the HTML Argus makes from what you wrote. To change the HTML by hand, switch this template to HTML."
                action="Edit the HTML by hand"
                onClick={toHtml}
                testId="to-html"
              />
              <div className="px-4 pb-4">
                <TemplateCodeEditor key="html-generated" value={generatedHtml} onChange={() => {}} variables={[]} readOnly testId="html-generated" />
              </div>
            </div>
          ) : (
            bodyEditor("html", html, setHtml)
          ))}

        {tab === "preview" && (
          <div>
            <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-2.5 text-[13px] text-fg-muted">
              <span>Preview with</span>
              {isShared && reports.length > 0 && (
                <Select
                  aria-label="Preview as report"
                  value={previewReport ?? ""}
                  onChange={(e) => setPreviewReportPick(e.target.value)}
                  className="h-8 w-auto max-w-[260px] py-0 text-[13px]"
                  data-testid="preview-report"
                >
                  {reports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              )}
              <Select
                aria-label="Preview data"
                value={previewDataSource}
                onChange={(e) => setPreviewDataSource(e.target.value as PreviewDataSource)}
                className="h-8 w-auto py-0 text-[13px]"
                data-testid="preview-source"
              >
                <option value="fixture">Sample data</option>
                <option value="live">Live tenant data</option>
              </Select>
              <Select
                aria-label="Preview size"
                value={previewDevice}
                onChange={(e) => setPreviewDevice(e.target.value as PreviewDevice)}
                className="ml-auto h-8 w-auto py-0 text-[13px]"
                data-testid="preview-device"
              >
                <option value="desktop">Desktop</option>
                <option value="mobile">Mobile</option>
              </Select>
            </div>
            <div className="border-b border-border-subtle px-5 py-2 text-[13px]">
              <span className="text-fg-muted">Subject: </span>
              <span className="text-fg" data-testid="preview-subject">
                {previewSubject || "—"}
              </span>
              {previewLoading && <span className="ml-2 text-fg-muted">updating…</span>}
            </div>
            {previewError && (
              <div className="border-b border-danger/30 bg-danger/10 px-5 py-2 text-[13px] text-danger" data-testid="preview-error">
                {previewError}
              </div>
            )}
            <div ref={previewWrapRef} className="bg-bg-subtle/60 p-4">
              {previewDevice === "mobile" ? (
                <div className="mx-auto w-[375px] max-w-full overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                  <iframe title="preview" sandbox="" srcDoc={previewHtml} className="w-full border-0 bg-white" style={{ height: PREVIEW_HEIGHT }} data-testid="preview-html" />
                </div>
              ) : (
                <div className="relative w-full overflow-hidden rounded-lg border border-border-subtle bg-white" style={{ height: PREVIEW_HEIGHT }}>
                  <iframe
                    title="preview"
                    sandbox=""
                    srcDoc={previewHtml}
                    data-testid="preview-html"
                    className="border-0 bg-white"
                    style={{
                      width: `${canvasWidth}px`,
                      height: `${Math.round(PREVIEW_HEIGHT / desktopScale)}px`,
                      transform: `scale(${desktopScale})`,
                      transformOrigin: "top left",
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-5 py-3 text-[13px] text-fg-muted">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="hover:text-fg" onClick={() => setShowHistory((s) => !s)} data-testid="version-history-toggle">
              Version history ({versions.length})
            </button>
            <button type="button" className="hover:text-fg disabled:opacity-50" disabled={cloning} onClick={() => void cloneSelected()} data-testid="clone-template">
              {cloning ? "Copying…" : "Make a copy"}
            </button>
            {confirmReset ? (
              <span className="flex items-center gap-2">
                <button type="button" className="text-danger" disabled={resetting} onClick={() => void resetToDefault()} data-testid="confirm-reset-template">
                  {resetting ? "Resetting…" : "Confirm reset"}
                </button>
                <button type="button" className="hover:text-fg" onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" className="hover:text-fg" onClick={() => setConfirmReset(true)} data-testid="reset-template">
                Reset to default
              </button>
            )}
            {selected && !selected.isDefault && (
              <button type="button" className="hover:text-danger" disabled={deleting} onClick={() => void deleteSelected()} data-testid="delete-template">
                Delete
              </button>
            )}
          </div>
        </div>

        {showHistory && (
          <div className="border-t border-border-subtle px-5 py-3" data-testid="version-history">
            {versions.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No earlier versions yet. Each save keeps one.</p>
            ) : (
              <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                {versions.map((v) => (
                  <li key={v.id} className="space-y-2 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 text-[13px]">
                        <span className="font-mono text-fg">v{v.version}</span>
                        <span className="ml-2 text-fg-muted">{new Date(v.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setInspectVersionId((id) => (id === v.id ? null : v.id))}>
                          {inspectVersionId === v.id ? "Hide" : "Show"}
                        </Button>
                        {confirmRevertId === v.id ? (
                          <>
                            <Button variant="danger" size="sm" disabled={reverting !== null} data-testid={`revert-${v.version}`} onClick={() => void revert(v.id)}>
                              {reverting === v.id ? "Reverting…" : "Confirm"}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirmRevertId(null)}>
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button variant="ghost" size="sm" disabled={reverting !== null} data-testid={`revert-${v.version}`} onClick={() => setConfirmRevertId(v.id)}>
                            Revert
                          </Button>
                        )}
                      </div>
                    </div>
                    {inspectedVersion?.id === v.id && (
                      <pre className="max-h-48 overflow-auto rounded-md border border-border-subtle bg-surface-2/60 p-2 font-mono text-[12px] text-fg-muted">
                        {v.htmlBody}
                      </pre>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function TemplatesPage() {
  return (
    <AppShell title="Templates">
      <Suspense fallback={<Skeleton className="h-96" />}>
        <TemplatesEditor />
      </Suspense>
    </AppShell>
  );
}
