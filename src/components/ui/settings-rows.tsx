import { cn } from "@/lib/utils";

/** A titled group of settings rows (docs/DESIGN.md: "Settings page"). */
export function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-fg-muted">{title}</h2>
      <div className="divide-y divide-border/40 overflow-hidden rounded-lg border border-border/60 bg-surface">{children}</div>
    </section>
  );
}

/** One setting: name, its current value, `›`. Clicking opens its side panel. Without onOpen it is read-only (e.g. Coming soon). */
export function SettingsRow({
  title,
  value,
  onOpen,
  testId,
  tone,
}: {
  title: string;
  value: React.ReactNode;
  onOpen?: () => void;
  testId?: string;
  tone?: "warn" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      data-testid={testId}
      className={cn(
        "flex w-full items-center gap-4 px-4 py-3.5 text-left text-sm transition-colors",
        onOpen ? "hover:bg-surface-2/40" : "cursor-default opacity-70",
      )}
    >
      <span className="w-56 shrink-0 font-medium text-fg">{title}</span>
      <span className={cn("min-w-0 flex-1 truncate text-fg-muted", tone === "warn" && "text-warning", tone === "danger" && "text-danger")}>{value}</span>
      {onOpen && <span aria-hidden className="text-fg-muted">›</span>}
    </button>
  );
}
