import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The built-in catalog has no retired (`hidden`) item since the last ones were
 * deleted, so the tests of that mechanism add one of each from this folder: they
 * point the loaders at a copy of `reports/` and `automations/` plus the fixtures,
 * and `restore()` puts the real folders back.
 */
export async function useRetiredFixtures(): Promise<{ restore: () => Promise<void> }> {
  const root = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "argus-retired-catalog-"));
  for (const kind of ["reports", "automations"] as const) {
    cpSync(join(root, kind), join(dir, kind), { recursive: true });
    cpSync(join(root, "tests", "fixtures", "retired-catalog", kind), join(dir, kind), { recursive: true });
  }
  const before = { reports: process.env.ARGUS_BUILTIN_REPORTS_DIR, automations: process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR };
  process.env.ARGUS_BUILTIN_REPORTS_DIR = join(dir, "reports");
  process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR = join(dir, "automations");
  const { reloadReports } = await import("../../../src/services/reports/registry");
  const { reloadAutomations } = await import("../../../src/services/automations/registry");
  reloadReports();
  reloadAutomations();
  return {
    restore: async () => {
      for (const [key, value] of [["ARGUS_BUILTIN_REPORTS_DIR", before.reports], ["ARGUS_BUILTIN_AUTOMATIONS_DIR", before.automations]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      reloadReports();
      reloadAutomations();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
