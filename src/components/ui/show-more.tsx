"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

/** Rows a long list shows at first and adds on each "Load more" (Jobs, Users). */
export const LIST_PAGE_SIZE = 50;

/**
 * Show a long list a page at a time, so thousands of rows don't all go into the page at once.
 * `resetKey` changes whenever the filters change; the list then starts again at one page.
 */
export function useShowMore<T>(items: readonly T[], resetKey: string, pageSize = LIST_PAGE_SIZE) {
  const [state, setState] = useState({ key: resetKey, count: pageSize });
  // Reset during render (not in an effect) so a new filter never flashes the old page count.
  const count = state.key === resetKey ? state.count : pageSize;
  if (state.key !== resetKey) setState({ key: resetKey, count: pageSize });
  return {
    visible: items.slice(0, count),
    shown: Math.min(count, items.length),
    total: items.length,
    more: () => setState({ key: resetKey, count: count + pageSize }),
  };
}

/** Footer under a list: how many rows are shown, and a button for the next page. */
export function ShowMoreFooter({
  shown,
  total,
  onMore,
  testId,
}: {
  shown: number;
  total: number;
  onMore: () => void;
  testId: string;
}) {
  if (shown >= total) return null;
  return (
    <div className="flex items-center justify-center gap-3 border-t border-border-subtle p-2.5" data-testid={testId}>
      <span className="font-mono text-xs text-fg-muted">
        Showing {shown} of {total}
      </span>
      <Button variant="ghost" size="sm" onClick={onMore} data-testid={`${testId}-button`}>
        Load more
      </Button>
    </div>
  );
}
