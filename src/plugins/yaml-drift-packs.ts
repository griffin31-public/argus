import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { QuarantinedPlugin } from "./declarative";

/**
 * Drift packs (`drift-packs/<id>.yaml`): a named set of tenant settings Argus
 * watches for drift. Each `watch` entry is either a Tenant Configuration
 * Management (TCM) resource type, compared against an approved baseline by
 * Microsoft's monitor, or an Argus check that TCM can't express (who holds
 * a privileged role, whether break-glass accounts are excluded from CA).
 */

const DRIFT_PACKS_DIR = join(process.cwd(), "drift-packs");

/** TCM resource types: `microsoft.<workload>.<lowercase name>`. */
export const TCM_TYPE = /^microsoft\.[a-z]+\.[a-z0-9]+$/;

const tcmWatchSchema = z
  .object({
    tcm: z.string().regex(TCM_TYPE, "must look like microsoft.<workload>.<lowercase name>"),
    /** Report items that appear and aren't in the baseline (e.g. a new CA policy). */
    newItems: z.boolean().default(false),
  })
  .strict();

const privilegedRoleHoldersSchema = z
  .object({
    check: z.literal("privileged-role-holders"),
    /** Directory role display names, as Entra shows them. */
    roles: z.array(z.string().min(2).max(100)).min(1).max(40),
    /** Permanent (active) assignments, PIM eligible ones, or both. */
    include: z.array(z.enum(["active", "eligible"])).min(1).default(["active", "eligible"]),
  })
  .strict();

/** Break-glass accounts come from Settings → Protected accounts; no params of its own. */
const breakGlassSchema = z.object({ check: z.literal("break-glass-excluded-from-ca") }).strict();

const checkWatchSchema = z.discriminatedUnion("check", [privilegedRoleHoldersSchema, breakGlassSchema]);

const watchSchema = z.union([tcmWatchSchema, checkWatchSchema]);

export const driftPackSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,48}$/),
    name: z.string().min(3).max(80),
    description: z.string().min(10).max(600),
    workload: z.enum(["entra", "intune", "exchange", "teams", "purview"]).default("entra"),
    severity: z.enum(["high", "medium", "low"]),
    /** Licences the tenant needs for every watch in the pack to work. */
    requires: z.array(z.enum(["entraP1", "entraP2", "intune", "exchange", "teams", "purview"])).default([]),
    watch: z.array(watchSchema).min(1).max(60),
    /**
     * A role Microsoft's UTCM service principal needs beyond the read-only ones every deploy gives it.
     * Argus never assigns it on its own: an admin grants it from the pack, after a warning.
     */
    utcmRole: z.literal("Compliance Administrator").optional(),
    /** Properties never reported as drift (noise such as modifiedDateTime). */
    ignore: z.array(z.object({ property: z.string().min(1).max(120) }).strict()).max(60).default([]),
  })
  .strict()
  .superRefine((pack, ctx) => {
    const seen = new Set<string>();
    pack.watch.forEach((w, i) => {
      const key = "tcm" in w ? w.tcm : w.check;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["watch", i], message: `${key} is listed twice` });
      seen.add(key);
    });
  });

export type DriftPack = z.infer<typeof driftPackSchema>;

export interface DriftPackEntry {
  pack: DriftPack;
  file: string;
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/** Load every `drift-packs/*.yaml`. Invalid files are quarantined, never half-loaded. */
export function loadDriftPacks(dirOverride?: string): { entries: DriftPackEntry[]; quarantined: QuarantinedPlugin[] } {
  const dir = dirOverride ?? DRIFT_PACKS_DIR;
  if (!existsSync(dir)) {
    if (dirOverride !== undefined) return { entries: [], quarantined: [] };
    return { entries: [], quarantined: [{ id: "drift-packs", file: dir, errors: [`drift packs folder not found: ${dir}`] }] };
  }
  const entries: DriftPackEntry[] = [];
  const quarantined: QuarantinedPlugin[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const file = join(dir, name);
    const stem = name.replace(/\.ya?ml$/i, "");
    try {
      const parsed = driftPackSchema.safeParse(parseYaml(readFileSync(file, "utf8")));
      if (!parsed.success) {
        quarantined.push({ id: stem, file, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "pack"}: ${i.message}`) });
      } else if (parsed.data.id !== stem) {
        quarantined.push({ id: stem, file, errors: [`file name must be ${parsed.data.id}.yaml (matches id)`] });
      } else {
        entries.push({ pack: parsed.data, file });
      }
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
