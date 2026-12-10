/** Shared list-table classes: header cell, body cell, toolbar row and clickable row. */
export const TH = "h-10 px-3 text-left text-xs font-medium text-fg-muted first:pl-4 last:pr-4";
export const TD = "px-3 py-2.5 first:pl-4 last:pr-4";
export const TOOLBAR = "flex flex-wrap items-center gap-2 px-4 py-3.5";
export const ROW_LINK = "group cursor-pointer transition-colors hover:bg-bg-subtle/70";
/**
 * Row actions: hidden until the row is hovered or something in it has keyboard focus.
 * Always shown on touch screens, which have no hover. Needs `group` on the <tr>.
 */
export const ROW_ACTIONS =
  "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100";
