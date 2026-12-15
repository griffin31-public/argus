import { statSync, statfsSync } from "node:fs";
import { resolve } from "node:path";

export function requireFact(value: unknown): asserts value {
  if (!value) throw Error("Unverified installation fact");
}
type Container = { Id: string; Mounts: { Source: string; RW: boolean }[] };
export function checkWriters(rows: Container[], expected: string[], data: string) {
  const ids = rows
    .filter((row) =>
      row.Mounts.some(
        (m) =>
          m.RW &&
          m.Source &&
          (resolve(m.Source) === data ||
            data.startsWith(resolve(m.Source) + "/") ||
            resolve(m.Source) === "/" ||
            resolve(m.Source).startsWith(data + "/")),
      ),
    )
    .map((row) => row.Id);
  requireFact(
    ids.length === expected.length && new Set(ids).size === ids.length && expected.every((id) => ids.includes(id)),
  );
}
export type Release = { tag: string; sha: string };
export function checkSource(target: Release, peeled: string, version: string, onMain: boolean) {
  requireFact(
    /^[0-9a-f]{40}$/.test(peeled) &&
      target.sha === peeled &&
      target.tag === `v${version}` &&
      /^v\d+\.\d+\.\d+$/.test(target.tag) &&
      onMain,
  );
}
export function checkCapacity(rows: { dev: number; free: number; need: number }[]) {
  const totals = new Map<number, number>();
  for (const row of rows) {
    const need = (totals.get(row.dev) ?? 0) + row.need;
    requireFact(Number.isSafeInteger(need) && need > 0 && row.free >= need);
    totals.set(row.dev, need);
  }
}
export function reserveSpace(paths: [string, number][]) {
  checkCapacity(
    paths.map(([dir, need]) => {
      const { bavail, bsize } = statfsSync(dir);
      return { dev: statSync(dir).dev, free: bavail * bsize, need };
    }),
  );
}
