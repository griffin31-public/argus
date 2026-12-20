"use client";

import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  count?: number;
}

/**
 * Tabs for what a list shows: compact labels on the left with a 2px accent
 * line under the active one, on one bottom rule. `aside` sits at the right end
 * of the rule (e.g. the Catalog's "My drafts").
 * DESIGN.md: tabs only switch what a list shows; never use them to split a page.
 */
export function TabBar<T extends string>({
  tabs,
  value,
  onChange,
  label,
  testIdPrefix,
  className,
  aside,
}: {
  tabs: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the tab list. */
  label: string;
  testIdPrefix?: string;
  className?: string;
  aside?: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-end justify-between gap-4 border-b border-border", className)}>
      <div role="tablist" aria-label={label} className="flex min-w-0 gap-6 overflow-x-auto">
        {tabs.map((t) => {
          const active = value === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={testIdPrefix ? `${testIdPrefix}-${t.id}` : undefined}
              onClick={() => onChange(t.id)}
              className={cn(
                "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-0.5 pb-2.5 pt-1 text-sm transition-colors",
                active ? "border-primary font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg",
              )}
            >
              {t.label}
              {t.count !== undefined && <span className="font-mono text-xs font-normal text-fg-muted">{t.count}</span>}
            </button>
          );
        })}
      </div>
      {aside && <div className="mb-2 shrink-0">{aside}</div>}
    </div>
  );
}
