"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * The one right-side edit panel (users, alerts, reports, automations).
 * A native modal dialog: Esc, focus trap and backdrop come free; a click on the
 * backdrop closes it.
 */
export function SidePanel({
  title,
  subtitle,
  icon,
  onClose,
  testId,
  wide = false,
  footer,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  onClose: () => void;
  testId?: string;
  /** Forms with many fields get more room. */
  wide?: boolean;
  /** Bottom bar, usually `<PanelActions>`: Cancel first, the main action last on the right. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onClose={(e) => {
        e.stopPropagation();
        if (e.target === ref.current) onClose();
      }}
      // A click on the dialog element itself is a click on the backdrop.
      onClick={(e) => {
        if (e.target === ref.current) {
          e.stopPropagation();
          ref.current?.close();
        }
      }}
      aria-labelledby="side-panel-title"
      data-testid={testId}
      className={cn(
        "fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full border-l border-border-subtle bg-surface-2 p-0 text-fg shadow-elevated backdrop:bg-fg/30 dark:backdrop:bg-black/50",
        wide ? "max-w-2xl" : "max-w-md",
      )}
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-3 border-b border-border-subtle px-5 py-4">
          {icon}
          <div className="min-w-0 flex-1">
            <h2 id="side-panel-title" className="truncate text-lg font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="text-sm text-fg-muted">{subtitle}</p>}
          </div>
          <Button size="sm" variant="ghost" onClick={() => ref.current?.close()} aria-label="Close" data-testid={testId ? `${testId}-close` : undefined}>
            ✕
          </Button>
        </header>
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** A titled block inside a SidePanel. */
export function PanelSection({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn("space-y-2.5", className)}>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {children}
    </section>
  );
}

/**
 * The panel's buttons, in the one order Argus uses: Cancel first, the main action last
 * (on the right, `solid`). Put it in `SidePanel`'s `footer`.
 */
export function PanelActions({
  onCancel,
  cancelLabel = "Cancel",
  children,
}: {
  onCancel: () => void;
  cancelLabel?: string;
  /** The main action, e.g. `<Button variant="solid">Save</Button>`. */
  children: React.ReactNode;
}) {
  return (
    <>
      <Button type="button" variant="outline" onClick={onCancel}>
        {cancelLabel}
      </Button>
      {children}
    </>
  );
}
