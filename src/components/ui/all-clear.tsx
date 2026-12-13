import { ArgusMark, IconCoffee } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The calm state when nothing needs a look: the Argus mark, a short line and an optional action. */
export function AllClear({
  detail,
  action,
  className,
  testId = "all-clear",
}: {
  /** One fact in mono, e.g. "12 active jobs with no failures or drift". */
  detail?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        "flex flex-col items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-6 py-7 text-center shadow-sm",
        className,
      )}
    >
      <ArgusMark className="mb-1 h-9 w-9 text-fg" />
      <p className="text-base font-semibold text-fg">All clear</p>
      <p className="inline-flex items-center gap-1.5 text-sm text-fg-2">
        Nothing needs a look. Go get coffee.
        <IconCoffee className="h-4 w-4" />
      </p>
      {detail && <p className="font-mono text-xs text-fg-muted">{detail}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
