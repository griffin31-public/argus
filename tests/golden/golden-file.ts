import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect } from "bun:test";

/**
 * Compare `actual` with the committed golden JSON at tests/golden/<kind>/<name>.json.
 * Run with GOLDEN_UPDATE=1 to (re)write the files after an intended change, then
 * review the diff like any other code change.
 */
export function expectGolden(kind: "reports" | "automations" | "emails", name: string, actual: unknown): void {
  const file = join(import.meta.dir, kind, `${name}.json`);
  const normalized = JSON.parse(JSON.stringify(actual)) as unknown;
  if (process.env.GOLDEN_UPDATE === "1") {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(normalized, null, 2)}\n`);
    return;
  }
  if (!existsSync(file)) {
    throw new Error(`Missing golden file ${kind}/${name}.json. Run GOLDEN_UPDATE=1 bun test tests/golden to create it.`);
  }
  expect(normalized).toEqual(JSON.parse(readFileSync(file, "utf8")));
}
