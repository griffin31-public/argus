import { cn } from "@/lib/utils";

/**
 * The one marker for high-risk Graph permissions (they let an app give itself or anyone more
 * access). Every screen that flags them uses this badge and, for the longer warning, HighRiskNote.
 */
export function HighRiskBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn("inline-block rounded bg-danger/15 px-1.5 py-0.5 align-middle font-sans text-[11px] font-semibold text-danger", className)}
      title="Lets the app give itself or anyone more access"
    >
      High risk
    </span>
  );
}

/** A warning box led by the High risk badge. */
export function HighRiskNote({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <div role="note" data-testid={testId} className="flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs leading-relaxed text-fg">
      <HighRiskBadge className="mt-px shrink-0" />
      <div>{children}</div>
    </div>
  );
}
