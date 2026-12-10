import { cn } from "@/lib/utils";
import type { LastOutcome } from "@/lib/job-filter";
import { MODE_HINT, MODE_LABEL, type WorkItem } from "@/lib/work-items";

export type BarTone = "ok" | "warn" | "danger" | "info" | "muted";

const BAR_CLS: Record<BarTone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  muted: "bg-fg-muted/50",
};

/**
 * DESIGN.md: "A table status is a short coloured bar plus a word (`| Active`), not a filled pill."
 */
export function BarStatus({
  tone,
  children,
  className,
  title,
  testId,
}: {
  tone: BarTone;
  children: React.ReactNode;
  className?: string;
  title?: string;
  testId?: string;
}) {
  return (
    <span title={title} data-testid={testId} className={cn("inline-flex items-center gap-2 text-sm", tone === "muted" ? "text-fg-muted" : "text-fg", className)}>
      <span aria-hidden className={cn("inline-block h-3.5 w-0.5 shrink-0", BAR_CLS[tone])} />
      <span>{children}</span>
    </span>
  );
}

export type ModeTagMode = "audit" | "enforce" | "rollback";

const MODE_TAG_CLS: Record<ModeTagMode, string> = {
  // Audit changes nothing: a dashed outline in the info colour.
  audit: "border border-dashed border-info text-info",
  // Enforce makes real changes: solid.
  enforce: "border border-fg bg-fg text-surface",
  // Rollback undoes a run: quiet outline with a back arrow.
  rollback: "border border-border-strong text-fg-2",
};

/** The automation mode as a small tag: Audit (dashed), Enforce (solid), Rollback (arrow). */
export function ModeTag({ mode, className, testId }: { mode: ModeTagMode; className?: string; testId?: string }) {
  return (
    <span
      title={MODE_HINT[mode]}
      data-testid={testId}
      data-mode={mode}
      className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-[12px] font-medium leading-none", MODE_TAG_CLS[mode], className)}
    >
      {mode === "rollback" && (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M5 3 2 6l3 3M2 6h7.5a4.5 4.5 0 0 1 0 9H6" />
        </svg>
      )}
      {MODE_LABEL[mode]}
    </span>
  );
}

/** Universal Kind cell: `Report` (plain) or `Automation [Audit]` with its mode tag. */
export function WorkItemKindBar({ item }: { item: WorkItem }) {
  if (item.kind === "automation") {
    const mode = item.mode ?? "audit";
    return (
      <span className="inline-flex items-center gap-2 text-sm text-fg-2" data-testid="type-tag" data-kind={item.kind}>
        Automation
        <ModeTag mode={mode} />
      </span>
    );
  }
  return (
    <span className="text-sm text-fg-2" data-testid="type-tag" data-kind={item.kind}>
      Report
    </span>
  );
}

export const OUTCOME_BAR: Record<LastOutcome, { tone: BarTone; label: string }> = {
  success: { tone: "ok", label: "Fine" },
  warning: { tone: "warn", label: "Needs a look" },
  drift: { tone: "warn", label: "Drift" },
  failed: { tone: "danger", label: "Failed" },
  halted: { tone: "danger", label: "Halted" },
  interrupted: { tone: "danger", label: "Interrupted" },
  suppressed: { tone: "muted", label: "Quiet" },
  never: { tone: "muted", label: "Never" },
};
