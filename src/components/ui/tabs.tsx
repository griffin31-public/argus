"use client";

import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  count?: number;
}

/**
 * Full-width tab bar in a card, equal-width tabs, 2px accent underline on the active one.
 * DESIGN.md: tabs only switch what a list shows; never use them to split a page.
 */
export function TabBar<T extends string>({
  tabs,
  value,
  onChange,
  label,
  testIdPrefix,
  className,
}: {
  tabs: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the tab list. */
  label: string;
  testIdPrefix?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("flex w-full overflow-x-auto rounded-lg border border-border bg-surface shadow-sm", className)}
    >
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
              "flex flex-1 items-center justify-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm transition-colors",
              active ? "border-primary text-fg" : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t.label}
            {t.count !== undefined && <span className="font-mono text-xs text-fg-muted">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
