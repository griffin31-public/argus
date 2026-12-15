import { STABLE_TAG_RE } from "./releases";
export type Route = { from: string; to: string; layout: "stock-bind-v2" };

export function managed(from: string | null | undefined, to: string | null | undefined, routes: readonly Route[] = []) {
  return !!from && !!to && routes.some((r) => r.from === from && r.to === to && r.layout === "stock-bind-v2");
}

/** Only the manifest in the exact target commit may attest a tested upgrade path. */
export async function eligible(
  read: (path: string) => Promise<Response>,
  sha: string,
  from: string | null | undefined,
  to: string,
) {
  if (!from || !STABLE_TAG_RE.test(from) || !STABLE_TAG_RE.test(to) || !/^[a-f0-9]{40}$/u.test(sha)) return false;
  try {
    const response = await read(`contents/release/upgrade-paths.json?ref=${sha}`);
    if (!response.ok) return false;
    const routes = await response.json();
    return (
      Array.isArray(routes) &&
      routes.every(
        (r) =>
          r &&
          Object.keys(r).sort().join(",") === "from,layout,to" &&
          typeof r.from === "string" &&
          STABLE_TAG_RE.test(r.from) &&
          r.to === to &&
          r.layout === "stock-bind-v2",
      ) &&
      managed(from, to, routes)
    );
  } catch {
    return false;
  }
}
