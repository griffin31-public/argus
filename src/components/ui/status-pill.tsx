import { BarStatus, type BarTone } from "@/components/ui/bar-status";

export type JobStatus = "success" | "warning" | "failed" | "disabled" | "suppressed" | "interrupted" | "drift" | "halted";

/** Single source of truth for a run status's word and bar colour. */
export const STATUS_META: Record<JobStatus, { label: string; tone: BarTone }> = {
  success: { label: "Success", tone: "ok" },
  warning: { label: "Warning", tone: "warn" },
  failed: { label: "Failed", tone: "danger" },
  disabled: { label: "Disabled", tone: "muted" },
  suppressed: { label: "Suppressed", tone: "info" },
  // The process stopped mid-run; delivery outcome unknown, never auto-retried.
  interrupted: { label: "Interrupted", tone: "warn" },
  // Automation runs: an audit found targets out of policy (nothing was changed).
  drift: { label: "Drift found", tone: "warn" },
  // Automation runs: the blast-radius circuit breaker stopped the run before applying.
  halted: { label: "Halted", tone: "danger" },
};

/** DESIGN.md: a status is a short coloured bar plus a word, never a filled pill. */
export function StatusPill({ status, className }: { status: JobStatus; className?: string }) {
  const s = STATUS_META[status];
  return (
    <BarStatus tone={s.tone} className={className}>
      {s.label}
    </BarStatus>
  );
}
