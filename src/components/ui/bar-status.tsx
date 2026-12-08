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
      <span aria-hidden className={cn("inline-block h-3.5 w-[3px] shrink-0 rounded-full", BAR_CLS[tone])} />
      <span>{children}</span>
    </span>
  );
}

/** Universal Kind cell: Report (plain) or `| Automation · Audit/Enforce` (coloured bar). */
export function WorkItemKindBar({ item }: { item: WorkItem }) {
  if (item.kind === "automation") {
    const mode = item.mode ?? "audit";
    return (
      <BarStatus
        tone={mode === "enforce" ? "warn" : "info"}
        title={MODE_HINT[mode]}
        testId="type-tag"
      >
        Automation · {MODE_LABEL[mode]}
      </BarStatus>
    );
  }
  return (
    <span className="text-sm text-fg-muted" data-testid="type-tag" data-kind={item.kind}>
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
