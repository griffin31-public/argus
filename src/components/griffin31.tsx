"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { GRIFFIN31_URL, griffin31LineKey } from "@/lib/griffin31";

/** The Griffin31 symbol, decorative: the text or label next to it carries the name. */
function Griffin31Mark({ variant, className }: { variant: "dark" | "light"; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny static mark, no optimizer needed
    <img src={`/brand/griffin31-mark-${variant}.png`} alt="" className={cn("h-4 w-auto shrink-0", className)} />
  );
}

/** Quiet credit at the end of the sidebar's connection row. The sidebar is dark in both themes. */
export function Griffin31Credit() {
  return (
    <a
      href={GRIFFIN31_URL}
      target="_blank"
      rel="noreferrer"
      aria-label="Powered by Griffin31"
      data-testid="griffin31-credit"
      className="group relative -my-1 -mr-1 ml-auto flex shrink-0 rounded-sm p-1"
    >
      <Griffin31Mark variant="light" className="opacity-75 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-full right-0 mb-1.5 whitespace-nowrap rounded-md bg-fg px-2 py-0.5 text-[12px] text-bg opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        Powered by Griffin31
      </span>
    </a>
  );
}

/**
 * One short line in the details of a drift change, and in the warning before a drift pack is turned on.
 * The X hides it in both places for good for this user, in this browser.
 */
export function Griffin31DriftLine({
  userId,
  question = "Not sure this setting is right?",
  className,
}: {
  userId: string | null;
  question?: string;
  className?: string;
}) {
  const key = griffin31LineKey(userId);
  // Reading localStorage here is safe: the drawer renders this only once the browser knows the user.
  const [hidden, setHidden] = useState(() => window.localStorage.getItem(key) === "1");
  if (hidden) return null;

  return (
    <div className={cn("flex items-start gap-2 text-xs text-fg-muted", className)} data-testid="griffin31-drift-line">
      <Griffin31Mark variant="dark" className="mt-0.5 dark:hidden" />
      <Griffin31Mark variant="light" className="mt-0.5 hidden dark:block" />
      <p className="min-w-0 flex-1">
        {question}{" "}
        <a
          href={GRIFFIN31_URL}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-fg-2 underline decoration-border-strong underline-offset-[3px] hover:text-fg hover:decoration-current"
        >
          Griffin31
        </a>{" "}
        checks Microsoft 365 settings against security recommendations.
      </p>
      <button
        type="button"
        onClick={() => {
          window.localStorage.setItem(key, "1");
          setHidden(true);
        }}
        aria-label="Hide this line"
        title="Hide"
        data-testid="griffin31-drift-line-hide"
        className="-mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm hover:bg-fg/[0.07] hover:text-fg"
      >
        ✕
      </button>
    </div>
  );
}
