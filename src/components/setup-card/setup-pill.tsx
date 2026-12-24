"use client";

import { SETUP_STEP_LABELS } from "@/lib/setup-progress";

/** The "Finish setting up Argus" corner button: progress ring plus the next step. Below the phone menu (z-40). */
export function SetupPillButton({ doneCount, next, onClick }: { doneCount: number; next: number; onClick: () => void }) {
  const pct = Math.round((doneCount / 3) * 100);
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="setup-pill"
      className="fixed bottom-6 right-6 z-30 flex min-h-12 items-center gap-3 rounded-full border border-border bg-surface py-2 pl-2.5 pr-4 text-left text-xs shadow-xl transition-colors hover:bg-surface-2"
    >
      <span
        aria-hidden
        className="flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-bold text-fg"
        style={{ background: `conic-gradient(hsl(var(--primary)) ${pct}%, hsl(var(--border)) 0)`, boxShadow: "inset 0 0 0 4px hsl(var(--surface))" }}
      >
        {doneCount}/3
      </span>
      <span className="flex flex-col">
        <span className="text-[13px] font-semibold text-fg">Finish setting up Argus</span>
        <span className="text-fg-muted">Next: {SETUP_STEP_LABELS[next]}</span>
      </span>
    </button>
  );
}

