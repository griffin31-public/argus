import { z } from "zod";
import { ValidationError } from "./errors";
import { SCHEDULE_PRESETS, isValidCron } from "./cron";
import { ACTIVITY_AREAS, ACTIVITY_OUTCOMES } from "./activity";
import { ROLES } from "./auth/roles";
import { ALERT_KINDS, EMPTY_IDS } from "./alerts";
import { isEmailAddress } from "./email";

// In the browser, Zod would probe for eval (new Function), which the Content Security Policy
// forbids and reports. Its non-eval path gives the same results.
if (typeof window !== "undefined") z.config({ jitless: true });

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const alertIdsSchema = z.array(z.string().min(1)).max(200);

/** A user or API token role (admin, viewer). */
export const roleSchema = z.enum(ROLES);

/**
 * Like `.partial()`, but unwraps `.default(...)` so omitted keys in PUT/PATCH
 * payloads remain `undefined` instead of resetting to defaults (Zod v4 applies
 * `.default()` inside `.optional()` even when a key is absent).
 */
export function partialPatch<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const next: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodTypeAny) : (field as z.ZodTypeAny);
    next[key] = inner.optional();
  }
  return z.object(next) as unknown as z.ZodObject<{
    [K in keyof T]: z.ZodOptional<T[K] extends z.ZodDefault<infer Inner> ? Inner : T[K]>;
  }>;
}

export const conditionalRulesSchema = z
  .object({
    mode: z.enum(["always", "count_gt", "count_changed", "anomaly", "new_items", "metric_delta"]),
    threshold: z.number().int().nonnegative().optional(),
    // metric_delta fields (spec-alerting).
    metric: z.string().min(1).max(80).optional(),
    direction: z.enum(["drop", "rise", "either"]).optional(),
    delta: z.number().positive().optional(),
  })
  .refine((r) => r.mode !== "metric_delta" || (Boolean(r.metric) && r.delta != null), {
    message: "metric_delta requires a metric and a positive delta",
    path: ["metric"],
  });

const jobBaseSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(""),
  reportType: z.string().min(1),
  params: z.record(z.string(), z.unknown()).default({}),
  scheduleType: z.enum(["preset", "cron"]),
  schedulePreset: z.string().nullable().optional(),
  cronExpression: z.string().nullable().optional(),
  conditionalRules: conditionalRulesSchema.default({ mode: "always" }),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  status: z.enum(["active", "disabled"]).default("active"),
  // "none" = compute-only: runs without email by design (plan H4).
  deliveryMode: z.enum(["email", "none"]).default("email"),
});

type Schedule = { scheduleType?: string | null; schedulePreset?: string | null; cronExpression?: string | null };

/** What is wrong with a schedule, by field (empty when it is valid). */
function scheduleProblems(s: Schedule): Record<string, string> {
  if (s.scheduleType === "preset" && !(s.schedulePreset && Object.hasOwn(SCHEDULE_PRESETS, s.schedulePreset))) {
    return { schedulePreset: `schedulePreset must be one of: ${Object.keys(SCHEDULE_PRESETS).join(", ")}` };
  }
  if (s.scheduleType === "cron" && !(s.cronExpression && isValidCron(s.cronExpression))) {
    return { cronExpression: "a valid 5-field cronExpression is required when scheduleType is 'cron'" };
  }
  return {};
}

/** For a PUT: the schedule after the patch is applied must still be valid. */
export function assertValidSchedule(current: Schedule, patch: Schedule): void {
  const problems = scheduleProblems({ ...current, ...patch });
  if (Object.keys(problems).length) throw new ValidationError("Invalid schedule", problems);
}

export const jobInputSchema = jobBaseSchema
  .extend({ alertIds: alertIdsSchema.optional() })
  .superRefine((v, ctx) => {
    for (const [path, message] of Object.entries(scheduleProblems(v))) ctx.addIssue({ code: "custom", path: [path], message });
  });

/** Partial schema for PUT (any subset of fields; no cross-field refinement). */
export const jobUpdateSchema = partialPatch(jobBaseSchema);

export type JobInput = z.infer<typeof jobInputSchema>;

const automationPolicyBaseSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(""),
  automationType: z.string().min(1),
  mode: z.enum(["audit", "enforce"]).default("audit"),
  params: z.record(z.string(), z.unknown()).default({}),
  scheduleType: z.enum(["manual", "preset", "cron"]).default("preset"),
  schedulePreset: z.string().nullable().optional(),
  cronExpression: z.string().nullable().optional(),
  maxActionsPerRun: z.number().int().min(1).max(500).default(25),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  status: z.enum(["active", "disabled"]).default("active"),
});

export const automationPolicyInputSchema = automationPolicyBaseSchema
  .extend({ alertIds: alertIdsSchema.optional() })
  .superRefine((v, ctx) => {
    for (const [path, message] of Object.entries(scheduleProblems(v))) ctx.addIssue({ code: "custom", path: [path], message });
  });

export const automationPolicyUpdateSchema = partialPatch(automationPolicyBaseSchema);

export type AutomationPolicyInput = z.infer<typeof automationPolicyInputSchema>;

/** One protected account: a user (UPN or object ID), a group (object ID) or an app (appId). */
export const protectedPrincipalSchema = z
  .object({
    kind: z.enum(["user", "group", "app"]),
    value: z.string().trim().min(1).max(256),
    note: z.string().trim().max(120).optional(),
    breakGlass: z.boolean().optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const ok = p.kind === "user" ? GUID_RE.test(p.value) || /^[^@\s]+@[^@\s]+$/.test(p.value) : GUID_RE.test(p.value);
    if (!ok) {
      const want = p.kind === "user" ? "a UPN or an object ID" : p.kind === "group" ? "a group object ID" : "an application (client) ID";
      ctx.addIssue({ code: "custom", path: ["value"], message: `"${p.value}" is not ${want}` });
    }
    if (p.breakGlass && p.kind === "app") ctx.addIssue({ code: "custom", path: ["breakGlass"], message: "only users and groups can be break-glass" });
  });

export const protectedPrincipalsSchema = z
  .array(protectedPrincipalSchema)
  .max(200)
  .refine((list) => new Set(list.map((p) => `${p.kind}:${p.value.toLowerCase()}`)).size === list.length, "each entry may appear only once");

/** 200 KB of image, base64-encoded (4/3), plus the data URL prefix. */
export const ORG_LOGO_MAX_BYTES = 200 * 1024;
export const ORG_LOGO_MAX_CHARS = Math.ceil((ORG_LOGO_MAX_BYTES * 4) / 3) + 32;
const ORG_LOGO_PATTERN = /^data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/]+=*)$/;

function decodedBase64Bytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/** Optional organization logo: PNG, JPEG or GIF data URL up to 200 KB. */
export const organizationLogoSchema = z
  .string()
  .max(ORG_LOGO_MAX_CHARS, "Logo image must be 200 KB or smaller")
  .refine((v) => {
    const m = ORG_LOGO_PATTERN.exec(v);
    return Boolean(m && decodedBase64Bytes(m[2]) <= ORG_LOGO_MAX_BYTES);
  }, "Logo must be a PNG, JPEG or GIF image, 200 KB or smaller");

/** A time zone Intl (and so the scheduler and every date on the pages) understands. */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone. Use an IANA name such as Europe/London or UTC.");

export const settingsInputSchema = z.object({
  language: z.enum(["en", "he"]).optional(),
  permissionStatus: z.enum(["ok", "missing", "error"]).optional(),
  timezone: timeZoneSchema.optional(),
  retentionDays: z.number().int().min(7).max(3650).optional(),
  fromAddress: z.string().email().nullable().optional(),
  replyTo: z.string().email().nullable().optional(),
  organizationDisplayName: z.string().trim().max(120).nullable().optional(),
  organizationLogo: organizationLogoSchema.nullable().optional(),
  // Failure alerts: notify admins after N consecutive failures (0 = disabled).
  alertThreshold: z.number().int().min(0).max(50).optional(),
  protectedPrincipals: protectedPrincipalsSchema.optional(),
  protectedMode: z.enum(["report", "skip"]).optional(),
});

export const maintenanceWindowInputSchema = z
  .object({
    name: z.string().min(1).max(120),
    kind: z.enum(["recurring", "oneoff"]),
    dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
    startMinute: z.number().int().min(0).max(1439).nullable().optional(),
    endMinute: z.number().int().min(1).max(1440).nullable().optional(),
    startsAt: z.string().nullable().optional(),
    endsAt: z.string().nullable().optional(),
    enabled: z.boolean().default(true),
  })
  // shape-level guard; deeper caps (length, no-wrap) enforced by validateWindow in the DAO.
  .refine((w) => w.kind !== "recurring" || (w.dayOfWeek != null && w.startMinute != null && w.endMinute != null), {
    message: "recurring windows need dayOfWeek, startMinute, endMinute",
    path: ["kind"],
  })
  .refine((w) => w.kind !== "oneoff" || (Boolean(w.startsAt) && Boolean(w.endsAt)), {
    message: "one-off windows need startsAt and endsAt",
    path: ["kind"],
  });
export const maintenanceWindowUpdateSchema = maintenanceWindowInputSchema;
export const maintenanceWindowPatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  kind: z.enum(["recurring", "oneoff"]).optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  startMinute: z.number().int().min(0).max(1439).nullable().optional(),
  endMinute: z.number().int().min(1).max(1440).nullable().optional(),
  startsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
});

export const vaultInputSchema = z
  .record(z.string().min(1), z.string())
  .superRefine((obj, ctx) => {
    const entries = Object.entries(obj);
    if (entries.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "At least one credential field is required" });
      return;
    }
    for (const [key, raw] of entries) {
      const val = raw.trim();
      if (!val) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} cannot be empty` });
        continue;
      }
      if (
        /(^|_)(tenantId|clientId)$/u.test(key) &&
        !GUID_RE.test(val)
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} must be a valid UUID/GUID` });
      }
      if (key === "mailbox" && !isEmailAddress(val)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "mailbox must be a valid email address" });
      }
    }
  });

export const webhookInputSchema = z.object({
  name: z.string().min(1).max(120),
  url: z.string().url(),
  secret: z.string().nullable().optional(),
  includeFullHtml: z.boolean().default(true),
  payloadTemplate: z.string().nullable().optional(),
  enabled: z.boolean().default(true),
});
export const webhookUpdateSchema = partialPatch(webhookInputSchema);

const idList = z.array(z.string().min(1)).max(1000).default([]);

/** An alert: what it covers, its people, and when (DESIGN.md → Alerts). */
export const alertInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  covers: z.object({
    all: z.boolean().default(false),
    kinds: z.array(z.enum(ALERT_KINDS)).default([]),
    ids: z.object({ report: idList, automation: idList, investigation: idList }).default(EMPTY_IDS),
  }),
  userIds: z.array(z.string().min(1)).max(500).default([]),
  emails: z
    .array(z.string().trim().toLowerCase().pipe(z.email()))
    .max(500)
    .transform((list) => [...new Set(list)])
    .default([]),
  when: z.enum(["every_run", "found", "failed"]),
});

export const alertUpdateSchema = partialPatch(alertInputSchema).extend({
  reviewedEmails: z.array(z.string().trim().toLowerCase()).optional(),
});

export const mailboxActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("select"),
    address: z.string().email(),
    syncFromAddress: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("verify"),
    address: z.string().email(),
    displayName: z.string().max(120).optional(),
  }),
  z.object({
    action: z.literal("test-send"),
    from: z.string().email().optional(),
    to: z.string().email(),
  }),
]);

/** Body of POST /api/automations/:id/run (both fields optional; Enforce needs admin). */
export const automationRunSchema = z.object({
  mode: z.enum(["audit", "enforce"]).optional().describe("Override the policy's mode for this one run"),
  confirmEnforce: z.boolean().optional().describe("Required to run Enforce on a policy that is still in Audit"),
});

/** Largest page of GET /api/runs. */
export const RUN_PAGE_MAX = 200;

/** Query of GET /api/runs. */
export const runsQuerySchema = z.object({
  source: z.enum(["all", "report", "automation"]).default("all"),
  outcome: z.enum(["all", "ok", "attention", "failed"]).default("all"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(RUN_PAGE_MAX).default(50),
  cursor: z.string().min(1).optional(),
});

/** Query of GET /api/activity. */
export const activityQuerySchema = z.object({
  area: z.enum(ACTIVITY_AREAS).default("all"),
  outcome: z.enum(ACTIVITY_OUTCOMES).default("all"),
  q: z.string().trim().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(RUN_PAGE_MAX).default(50),
  cursor: z.string().min(1).optional(),
});

/**
 * Optional paging of a whole list (GET /api/jobs, /api/users). Without `limit` and `cursor`
 * the route returns everything, as before; with either, one page and `meta.nextCursor`.
 */
export const LIST_PAGE_MAX = 500;
export const listPageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(LIST_PAGE_MAX).optional().describe(`Items per page (1-${LIST_PAGE_MAX}). Without limit and cursor, every item is returned.`),
  cursor: z.string().min(1).optional().describe("meta.nextCursor from the previous page"),
});
export type ListPageQuery = z.infer<typeof listPageQuerySchema>;

/** Body of POST /api/api-tokens. */
export const apiTokenCreateSchema = z.object({
  name: z.string().trim().min(1, "Give the token a name").max(80),
  role: roleSchema.default("viewer"),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(90).describe("Days until it expires; null = never"),
});

/** Parse a request JSON body against a schema, throwing ValidationError on failure. */
export async function parseBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    throw new ValidationError("Validation failed", fields);
  }
  return result.data;
}
