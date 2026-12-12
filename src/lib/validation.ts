import { z } from "zod";
import { ValidationError } from "./errors";
import { isValidCron } from "./cron";
import { ACTIVITY_AREAS, ACTIVITY_OUTCOMES } from "./activity";
import { ROLES } from "./auth/roles";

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
  templateId: z.string().nullable().optional(),
  recipients: z.array(z.string().email()).default([]),
  recipientGroupIds: z.array(z.string().min(1)).default([]),
  conditionalRules: conditionalRulesSchema.default({ mode: "always" }),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  status: z.enum(["active", "disabled"]).default("active"),
  // "none" = compute-only: runs without email by design (plan H4).
  deliveryMode: z.enum(["email", "none"]).default("email"),
});

export const jobInputSchema = jobBaseSchema
  .refine((j) => j.scheduleType !== "preset" || Boolean(j.schedulePreset), {
    message: "schedulePreset is required when scheduleType is 'preset'",
    path: ["schedulePreset"],
  })
  .refine((j) => j.scheduleType !== "cron" || (j.cronExpression && isValidCron(j.cronExpression)), {
    message: "a valid cronExpression is required when scheduleType is 'cron'",
    path: ["cronExpression"],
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
  recipients: z.array(z.string().email()).default([]),
  recipientGroupIds: z.array(z.string().min(1)).default([]),
  notifyOn: z.enum(["always", "changes_only", "failures_only"]).default("changes_only"),
  maxActionsPerRun: z.number().int().min(1).max(500).default(25),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  status: z.enum(["active", "disabled"]).default("active"),
});

export const automationPolicyInputSchema = automationPolicyBaseSchema
  .refine((p) => p.scheduleType !== "preset" || Boolean(p.schedulePreset), {
    message: "schedulePreset is required when scheduleType is 'preset'",
    path: ["schedulePreset"],
  })
  .refine((p) => p.scheduleType !== "cron" || (p.cronExpression && isValidCron(p.cronExpression)), {
    message: "a valid cronExpression is required when scheduleType is 'cron'",
    path: ["cronExpression"],
  });

export const automationPolicyUpdateSchema = partialPatch(automationPolicyBaseSchema);

export type AutomationPolicyInput = z.infer<typeof automationPolicyInputSchema>;

const PROTECTED_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    const ok = p.kind === "user" ? PROTECTED_GUID.test(p.value) || /^[^@\s]+@[^@\s]+$/.test(p.value) : PROTECTED_GUID.test(p.value);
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
export const TEMPLATE_IMAGE_MAX_CHARS = Math.ceil((200 * 1024 * 4) / 3) + 32;
const TEMPLATE_IMAGE = /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+\/]+=*$/;

/**
 * Template variables: lower-case names, short text values, and images as PNG/JPEG/GIF
 * data URLs up to 200 KB (used as {{logo}} and the like).
 */
export const templateVariablesSchema = z
  .record(
    z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lower-case letters, digits and _ (start with a letter)"),
    z.string().max(TEMPLATE_IMAGE_MAX_CHARS).refine(
      (v) => !v.startsWith("data:") || TEMPLATE_IMAGE.test(v),
      "Images must be PNG, JPEG or GIF, 200 KB or smaller",
    ).refine((v) => v.startsWith("data:") || v.length <= 500, "Text values must be 500 characters or fewer"),
  )
  .refine((r) => Object.keys(r).length <= 30, "At most 30 variables");

export const settingsInputSchema = z.object({
  globalRecipients: z.array(z.string().email()).optional(),
  globalRecipientGroupIds: z.array(z.string().min(1)).optional(),
  adminContacts: z.array(z.string().email()).optional(),
  language: z.enum(["en", "he"]).optional(),
  permissionStatus: z.enum(["ok", "missing", "error"]).optional(),
  timezone: z.string().min(1).max(64).optional(),
  retentionDays: z.number().int().min(7).max(3650).optional(),
  fromAddress: z.string().email().nullable().optional(),
  replyTo: z.string().email().nullable().optional(),
  organizationDisplayName: z.string().trim().max(120).nullable().optional(),
  templateVariables: templateVariablesSchema.optional(),
  // Failure alerts: notify admins after N consecutive failures (0 = disabled).
  alertThreshold: z.number().int().min(0).max(50).optional(),
  suppressEmptyReports: z.boolean().optional(),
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

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
        /^((auto|agent)_)?(tenantId|clientId)$/u.test(key) &&
        !GUID_RE.test(val)
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} must be a valid UUID/GUID` });
      }
      if (key === "mailbox" && !EMAIL_RE.test(val)) {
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

export const templateInputSchema = z.object({
  name: z.string().trim().min(1, "Template name is required").max(120),
  reportType: z.string().trim().min(1).max(80).default("generic"),
  subject: z
    .string()
    .trim()
    .min(1, "Subject cannot be blank")
    .max(300)
    .refine((s) => !/[\r\n]/.test(s), "Subject must be a single line"),
  htmlBody: z.string().trim().min(1, "HTML body cannot be blank").max(200_000),
  textBody: z.string().max(100_000).nullable().optional(),
  isDefault: z.boolean().default(false),
  language: z.enum(["en", "he"]).default("en"),
});

export const templateUpdateSchema = partialPatch(
  templateInputSchema.omit({ isDefault: true, reportType: true }),
);

export const recipientGroupCreateSchema = z
  .object({
    action: z.enum(["bootstrap", "create"]).default("create"),
    mode: z.enum(["create_entra", "link_entra", "local"]).default("local"),
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(500).default(""),
    entraGroupId: z.string().optional(),
    staticMembers: z.array(z.string().email()).default([]),
  })
  .superRefine((v, ctx) => {
    if (v.action === "bootstrap") return;
    if (!v.name?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["name"], message: "Group name is required" });
    }
    if (v.mode === "link_entra" && !GUID_RE.test((v.entraGroupId ?? "").trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["entraGroupId"],
        message: "Select an Entra ID group to link",
      });
    }
  });

export const recipientGroupUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  staticMembers: z.array(z.string().email()).optional(),
  /** Change the kind of group after it was made; people are kept. */
  mode: z.enum(["create_entra", "link_entra", "local"]).optional(),
  entraGroupId: z.string().min(1).optional(),
});

export const recipientGroupMemberSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("entra"), userId: z.string().min(1) }),
  z.object({ kind: z.literal("static"), email: z.string().email() }),
]);

export const recipientGroupMembersBatchSchema = z.object({
  addEntraUserIds: z.array(z.string().min(1)).default([]),
  removeEntraUserIds: z.array(z.string().min(1)).default([]),
  addStaticEmails: z.array(z.string().email()).default([]),
  removeStaticEmails: z.array(z.string().email()).default([]),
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
