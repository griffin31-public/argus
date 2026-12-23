import { cn } from "@/lib/utils";

/** A titled group of settings rows (docs/DESIGN.md: "Settings page"). */
export function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2>
      <div className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-surface">{children}</div>
    </section>
  );
}

/** One setting: name, its current value, `›`. Clicking opens its side panel. With href it is a link to another site, `↗`. With neither it is read-only (e.g. Coming soon). */
export function SettingsRow({
  title,
  value,
  onOpen,
  href,
  testId,
  tone,
}: {
  title: string;
  value: React.ReactNode;
  onOpen?: () => void;
  href?: string;
  testId?: string;
  tone?: "warn" | "danger";
}) {
  const className = cn(
    "flex w-full items-center gap-4 px-4 py-3.5 text-left text-sm transition-colors",
    onOpen || href ? "hover:bg-bg-subtle/70" : "cursor-default opacity-70",
  );
  const content = (
    <>
      <span className="w-56 shrink-0 font-medium text-fg">{title}</span>
      <span className={cn("min-w-0 flex-1 truncate text-fg-muted", tone === "warn" && "text-warning", tone === "danger" && "text-danger")}>{value}</span>
      {onOpen && <span aria-hidden className="text-fg-muted">›</span>}
      {href && <span aria-hidden className="text-fg-muted">↗</span>}
    </>
  );

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" data-testid={testId} className={className}>
        {content}
      </a>
    );
  }
  return (
    <button type="button" onClick={onOpen} disabled={!onOpen} data-testid={testId} className={className}>
      {content}
    </button>
  );
}
