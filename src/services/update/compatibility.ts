import { STABLE_TAG_RE } from "./releases";
export type Route = { from: string; to: string; layout: "stock-bind-v2" };

/** Only the list in the exact target commit may say that an upgrade path was tested. */
export function managed(from: string | null | undefined, to: string | null | undefined, routes: readonly Route[] = []) {
  return !!from && !!to && routes.some((r) => r.from === from && r.to === to && r.layout === "stock-bind-v2");
}

export function validRoutes(value: unknown, to: string): value is Route[] {
  return (
    Array.isArray(value) &&
    value.every(
      (r) =>
        r &&
        Object.keys(r).sort().join(",") === "from,layout,to" &&
        typeof r.from === "string" &&
        STABLE_TAG_RE.test(r.from) &&
        r.to === to &&
        r.layout === "stock-bind-v2",
    )
  );
}
