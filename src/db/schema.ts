import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { AlertCovers, AlertKind, AlertWhen } from "../lib/alerts";
import type { UpdateHighlightCategory } from "../services/update/releases";
export type { AlertCovers, AlertKind, AlertWhen, UpdateHighlightCategory };

/**
 * Argus schema (PRD §7). Conventions:
 * - PKs are app-generated UUIDv4 strings.
 * - JSON columns are `text({ mode: "json" })` with explicit `$type`.
 * - Timestamps are ISO-8601 UTC strings; created/updated default to now.
 * - `executions` and `logs` are append-only.
 */

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export type Recipients = string[];

/** One entry of the tenant-wide protected accounts list (Settings → Automations). */
export interface ProtectedPrincipal {
  /** A user (UPN or object ID), a group (object ID, its members are protected) or an app (appId). */
  kind: "user" | "group" | "app";
  value: string;
  note?: string;
  /** Break-glass account or group: the default for the Conditional Access guardrails. */
  breakGlass?: boolean;
}
/** The last answer of the update check against GitHub Releases (src/services/update/check.ts). */
export interface UpdateCheckResult {
  /** When Argus last asked GitHub (ISO). */
  checkedAt: string;
  /** The running commit that was compared with the latest release. */
  commit: string;
  /**
   * up-to-date: no newer release · available: a newer stable release exists ·
   * custom: the commit isn't comparable (a fork or local changes) · unreachable: GitHub didn't answer.
   */
  state: "up-to-date" | "available" | "custom" | "unreachable" | "incomplete";
  /** Latest stable release tag on GitHub (e.g. "v0.7.1"). */
  latestVersion?: string;
  /** Web URL to the latest GitHub Release page. */
  releaseUrl?: string;
  /** Number of stable releases between the running version and latestVersion. */
  releasesAhead?: number;
  /** True when any skipped or target release contains a Security section. */
  hasSecurity?: boolean;
  /** Categorized highlights (Security, New features, Bug fixes, Changed) across pending releases. */
  highlights?: UpdateHighlightCategory[];
  /** available: how many commits the target release has that this install doesn't. */
  behindBy?: number;
  /** available: the target release commit and its date (ISO). */
  /** Binds an approval to the full instructions, including skipped releases. */
  managedPath?: boolean;
  notesHash?: string;
  latestCommit?: string;
  latestDate?: string;
  /** available: the newest change titles, newest first (at most 10). */
  changes?: { sha: string; title: string; date: string }[];
  /** available: database migrations among the changes. */
  migrations?: number;
  /** available: the "Upgrading" notes from CHANGELOG.md or release notes, as Markdown. */
  upgradeNotes?: string;
  /** available: GitHub truncated the compare commits or files list, so notes/migrations may be incomplete. */
  truncated?: boolean;
  /** unreachable: a short reason. */
  error?: string;
}
export type Tags = string[];
export type ConditionalRules = {
  mode: "always" | "count_gt" | "count_changed" | "anomaly" | "new_items" | "metric_delta";
  threshold?: number;
  // metric_delta: fire when a named metric moves by `delta` units in `direction`
  // versus the prior successful run. metric is a key in summary.variables, or "count".
  // Delta-vs-prior is inherently per-transition (a sustained level produces delta 0),
  // so it does not re-fire on a held breach.
  metric?: string;
  direction?: "drop" | "rise" | "either";
  delta?: number;
};

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  reportType: text("report_type").notNull(),
  params: text("params", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  scheduleType: text("schedule_type", { enum: ["preset", "cron"] }).notNull(),
  schedulePreset: text("schedule_preset"),
  cronExpression: text("cron_expression"),
  conditionalRules: text("conditional_rules", { mode: "json" })
    .$type<ConditionalRules>()
    .notNull()
    .default({ mode: "always" }),
  tags: text("tags", { mode: "json" }).$type<Tags>().notNull().default([]),
  status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
  // "email": results are delivered by email; "none": compute-only (history, conditions,
  // webhooks) — intentionally no recipients needed (plan H4).
  deliveryMode: text("delivery_mode", { enum: ["email", "none"] }).notNull().default("email"),
  // When set and in the future, the scheduler skips this job's fires until it passes (auto-resume).
  snoozedUntil: text("snoozed_until"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

/**
 * Who gets email, and when (owner decision, DESIGN.md → Alerts). People are Argus users
 * (sent to their account's email) and/or any email address.
 */
export const alerts = sqliteTable("alerts", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  covers: text("covers", { mode: "json" })
    .$type<AlertCovers>()
    .notNull()
    .default({ all: false, kinds: [], ids: { report: [], automation: [], investigation: [] } }),
  pendingEmails: text("pending_emails", { mode: "json" }).$type<string[]>().notNull().default([]),
  userIds: text("user_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  emails: text("emails", { mode: "json" }).$type<Recipients>().notNull().default([]),
  when: text("when", { enum: ["every_run", "found", "failed"] }).$type<AlertWhen>().notNull().default("found"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const executions = sqliteTable("executions", {
  id: text("id").primaryKey(),
  jobId: text("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  // "interrupted": the process stopped mid-run (reconciled at boot; never re-sent automatically).
  status: text("status", { enum: ["success", "warning", "failed", "suppressed", "interrupted"] }).notNull(),
  // What started the run (plan H3/H5). Null on rows from before this column existed.
  trigger: text("trigger", { enum: ["scheduled", "manual"] }),
  // Delivery outcome, separate from the run result: "accepted" means Graph accepted
  // the sendMail request, not that anyone received it. "unknown" after an interruption.
  deliveryStatus: text("delivery_status", { enum: ["not_attempted", "accepted", "failed", "unknown"] }),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
  recordsProcessed: integer("records_processed").notNull().default(0),
  graphApiLatencyMs: integer("graph_api_latency_ms").notNull().default(0),
  errorMessage: text("error_message"),
  outputHtml: text("output_html"),
  emailSent: integer("email_sent", { mode: "boolean" }).notNull().default(false),
  emailRecipients: text("email_recipients", { mode: "json" }).$type<Recipients>(),
  suppressionReason: text("suppression_reason"),
  baselineSnapshot: text("baseline_snapshot", { mode: "json" }).$type<Record<string, number>>(),
  // Numeric report variables (summary.variables + count) captured per run so
  // metric_delta rules can diff a named metric against the prior run (spec-alerting).
  metricsSnapshot: text("metrics_snapshot", { mode: "json" }).$type<Record<string, number>>(),
  webhookDelivered: integer("webhook_delivered", { mode: "boolean" }).notNull().default(false),
  webhookError: text("webhook_error"),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  // Hot paths: executionsDao.forJob (by job, newest first) + recent feed (AC-DB2).
  jobStarted: index("idx_executions_job_started").on(t.jobId, t.startedAt),
  started: index("idx_executions_started").on(t.startedAt),
}));

/**
 * Failure-alert incidents (plan H7): one row per failure streak per job. Opened
 * when the streak reaches the alert threshold, closed when the job recovers.
 * Delivery attempts are tracked here; "accepted" = Graph accepted the send.
 */
export const alertIncidents = sqliteTable("alert_incidents", {
  id: text("id").primaryKey(),
  jobId: text("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  openedAt: text("opened_at").notNull(),
  closedAt: text("closed_at"),
  failureCount: integer("failure_count").notNull().default(0),
  lastExecutionId: text("last_execution_id"),
  notifyStatus: text("notify_status", { enum: ["pending", "accepted", "failed", "suppressed"] })
    .notNull()
    .default("pending"),
  notifyAttempts: integer("notify_attempts").notNull().default(0),
  lastAttemptAt: text("last_attempt_at"),
  nextAttemptAt: text("next_attempt_at"),
  lastError: text("last_error"),
  suppressionReason: text("suppression_reason"),
}, (t) => ({
  jobOpen: index("idx_alert_incidents_job").on(t.jobId, t.closedAt),
}));

export type AlertIncident = typeof alertIncidents.$inferSelect;

export const logs = sqliteTable("logs", {
  id: text("id").primaryKey(),
  executionId: text("execution_id")
    .notNull()
    .references(() => executions.id, { onDelete: "cascade" }),
  level: text("level", { enum: ["info", "warning", "error"] }).notNull(),
  message: text("message").notNull(),
  timestamp: text("timestamp").notNull().default(nowIso),
}, (t) => ({
  // logsDao.forExecution (by execution, time-ordered) + logsDao.query (AC-DB2).
  execution: index("idx_logs_execution").on(t.executionId, t.timestamp),
  timestamp: index("idx_logs_timestamp").on(t.timestamp),
}));

/**
 * Per-execution snapshot of a report's structured result rows, keyed by a stable
 * row identity (spec-history-and-diff). Enables true row-level diff against the
 * prior run (added/removed identities) instead of count arithmetic. Append-only;
 * pruned on the same retention window as baselines. Only written when a report
 * returns `summary.rows`.
 */
export const executionRows = sqliteTable("execution_rows", {
  id: text("id").primaryKey(),
  executionId: text("execution_id")
    .notNull()
    .references(() => executions.id, { onDelete: "cascade" }),
  jobId: text("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  rowKey: text("row_key").notNull(),
  rowData: text("row_data", { mode: "json" }).$type<Record<string, string | number>>().notNull(),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  // diff: latest prior snapshot's keys for a job, newest first; prune by age.
  jobCreated: index("idx_execution_rows_job_created").on(t.jobId, t.createdAt),
  execution: index("idx_execution_rows_execution").on(t.executionId),
}));

export const baselines = sqliteTable("baselines", {
  id: text("id").primaryKey(),
  jobId: text("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  metricName: text("metric_name").notNull(),
  metricValue: real("metric_value").notNull(),
  windowDays: integer("window_days").notNull().default(7),
  calculatedAt: text("calculated_at").notNull().default(nowIso),
}, (t) => ({
  // baselinesDao.history (job + metric, newest first) and prune (AC-DB2).
  jobMetricCalc: index("idx_baselines_job_metric_calc").on(t.jobId, t.metricName, t.calculatedAt),
}));

/**
 * Maintenance windows (spec-alerting): planned periods during which report sends
 * are muted. Global scope (v1). `recurring` = weekly by dayOfWeek + minute range;
 * `oneoff` = an absolute ISO start/end range. A muted run still executes and
 * persists as `suppressed` (forensic record) — it is never skipped.
 */
export const maintenanceWindows = sqliteTable("maintenance_windows", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["recurring", "oneoff"] }).notNull(),
  // recurring: 0=Sunday..6=Saturday, and minutes-from-midnight [start,end) in settings.timezone.
  dayOfWeek: integer("day_of_week"),
  startMinute: integer("start_minute"),
  endMinute: integer("end_minute"),
  // oneoff: absolute ISO-8601 UTC instants.
  startsAt: text("starts_at"),
  endsAt: text("ends_at"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const vault = sqliteTable("vault", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  value: text("value").notNull(), // AES-256-GCM ciphertext (base64)
  iv: text("iv").notNull(), // base64
  tag: text("tag").notNull(), // base64 auth tag
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const integrations = sqliteTable("integrations", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull().unique(),
  name: text("name").notNull(),
  status: text("status", { enum: ["connected", "disconnected", "error"] })
    .notNull()
    .default("disconnected"),
  config: text("config", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  lastHealthCheck: text("last_health_check"),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const webhooks = sqliteTable("webhooks", {
  id: text("id").primaryKey(),
  integrationId: text("integration_id")
    .notNull()
    .references(() => integrations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull(),
  secret: text("secret"),
  includeFullHtml: integer("include_full_html", { mode: "boolean" }).notNull().default(true),
  payloadTemplate: text("payload_template"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  lastDeliveryStatus: text("last_delivery_status", { enum: ["success", "failed"] }),
  lastDeliveryAt: text("last_delivery_at"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(), // singleton: "singleton"
  masterKeyHash: text("master_key_hash"),
  lastPermissionCheck: text("last_permission_check"),
  permissionStatus: text("permission_status", { enum: ["ok", "missing", "error"] })
    .notNull()
    .default("missing"),
  language: text("language", { enum: ["en", "he"] }).notNull().default("en"),
  timezone: text("timezone").notNull().default("UTC"),
  retentionDays: integer("retention_days").notNull().default(90),
  fromAddress: text("from_address"),
  replyTo: text("reply_to"),
  organizationDisplayName: text("organization_display_name"),
  // Optional PNG/JPEG/GIF data URL shown alongside the Argus logo in report emails.
  organizationLogo: text("organization_logo"),
  missingPermissions: text("missing_permissions", { mode: "json" }).$type<string[]>().notNull().default([]),
  // Escalation details after consecutive failures (0 disables escalation only).
  alertThreshold: integer("alert_threshold").notNull().default(0),
  // Accounts and apps no automation may change, and how runs show them ("report": a skipped line, "skip": only a count).
  protectedPrincipals: text("protected_principals", { mode: "json" }).$type<ProtectedPrincipal[]>().notNull().default([]),
  protectedMode: text("protected_mode", { enum: ["report", "skip"] }).notNull().default("report"),
  // Twice a day, ask GitHub whether main has newer changes (Settings switch; ARGUS_UPDATE_CHECK=off wins).
  updateCheckEnabled: integer("update_check_enabled", { mode: "boolean" }).notNull().default(true),
  // The last answer of that check (src/services/update/check.ts), read by every page instead of GitHub.
  updateCheck: text("update_check", { mode: "json" }).$type<UpdateCheckResult>(),
});

/** User accounts (username + password). Passwords are argon2id hashes (Bun.password). */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
  lastLoginAt: text("last_login_at"),
  // admin: everything · viewer: read-only.
  role: text("role", { enum: ["admin", "viewer"] }).notNull().default("admin"),
  // Set when an admin disables the account; disabled users are signed out on their next request.
  disabledAt: text("disabled_at"),
  displayName: text("display_name"),
  email: text("email"),
  // Set when the password is a one-time password from an admin; cleared when the user sets their own.
  mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
  // Sessions issued before this time are signed out (password change/reset, disable, "sign out everywhere").
  sessionsRevokedAt: text("sessions_revoked_at"),
});

export type User = typeof users.$inferSelect;
export type UserRole = User["role"];

/**
 * Sessions ended by signing out, until their cookie would have expired anyway. Session
 * tokens are stateless, so this is what makes a copied cookie stop working after logout.
 * `id` is "<username>|<issuedAt ms>".
 */
export const endedSessions = sqliteTable("ended_sessions", {
  id: text("id").primaryKey(),
  endedAt: text("ended_at").notNull().default(nowIso),
  expiresAt: text("expires_at").notNull(),
});

/**
 * API tokens for outside callers (`Authorization: Bearer argus_pat_…`). Only a
 * SHA-256 hash of the token is stored; the token itself is shown once, at creation.
 * Each token has its own role, an optional expiry, and can be revoked at any time.
 */
export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  // First characters of the token (e.g. "argus_pat_Ab12Cd34"), safe to show for identification.
  prefix: text("prefix").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  role: text("role", { enum: ["admin", "viewer"] }).notNull().default("viewer"),
  createdBy: text("created_by"),
  createdAt: text("created_at").notNull().default(nowIso),
  // Null = never expires.
  expiresAt: text("expires_at"),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
  revokedBy: text("revoked_by"),
}, (t) => ({
  created: index("idx_api_tokens_created").on(t.createdAt),
}));

export type ApiToken = typeof apiTokens.$inferSelect;

export const audit = sqliteTable("audit", {
  id: text("id").primaryKey(),
  action: text("action").notNull(), // e.g. "permission_grant"
  provider: text("provider"), // e.g. "microsoft365"
  outcome: text("outcome", { enum: ["success", "partial", "error"] }).notNull(),
  detail: text("detail", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  // auditDao.list (newest first).
  created: index("idx_audit_created").on(t.createdAt),
}));

/**
 * One row per Graph sendMail call: proof Microsoft accepted it (request ids, app, auth mode)
 * and, when a bounce (NDR) comes back to the sender mailbox, why it was not delivered.
 * `id` is the x-argus-id header Argus puts on the message, so a bounce can be matched to it.
 */
export const mailSends = sqliteTable("mail_sends", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["report", "test", "alert", "auth", "other"] }).notNull().default("other"),
  executionId: text("execution_id").references(() => executions.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(),
  recipients: text("recipients", { mode: "json" }).$type<Recipients>().notNull(),
  subject: text("subject").notNull(),
  clientRequestId: text("client_request_id"),
  graphRequestId: text("graph_request_id"),
  graphStatus: integer("graph_status"),
  appId: text("app_id"),
  authMode: text("auth_mode"),
  status: text("status", { enum: ["accepted", "bounced"] }).notNull().default("accepted"),
  bouncedAt: text("bounced_at"),
  bounceRecipient: text("bounce_recipient"),
  bounceCode: text("bounce_code"),
  bounceDiagnostic: text("bounce_diagnostic"),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  created: index("idx_mail_sends_created").on(t.createdAt),
  execution: index("idx_mail_sends_execution").on(t.executionId),
}));

export type MailSend = typeof mailSends.$inferSelect;
export type NewMailSend = typeof mailSends.$inferInsert;


export interface AutomationRollbackSpec {
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  description: string;
}

/**
 * Automation policies: configured instances of catalog automations (`argus.automation/v1`).
 * Defaults to `mode = "audit"` (Dry-Run / What-If) and enforces `maxActionsPerRun` as a
 * blast-radius circuit breaker before mutating Microsoft Graph.
 */
export const automationPolicies = sqliteTable("automation_policies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  automationType: text("automation_type").notNull(),
  mode: text("mode", { enum: ["audit", "enforce"] }).notNull().default("audit"),
  params: text("params", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  scheduleType: text("schedule_type", { enum: ["manual", "preset", "cron"] }).notNull().default("preset"),
  schedulePreset: text("schedule_preset"),
  cronExpression: text("cron_expression"),
  maxActionsPerRun: integer("max_actions_per_run").notNull().default(25),
  tags: text("tags", { mode: "json" }).$type<Tags>().notNull().default([]),
  status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
  snoozedUntil: text("snoozed_until"),
  // Set when the policy is deleted. The row stays so its runs and applied changes
  // keep their journal and can still be rolled back.
  deletedAt: text("deleted_at"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const automationRuns = sqliteTable("automation_runs", {
  id: text("id").primaryKey(),
  policyId: text("policy_id")
    .notNull()
    .references(() => automationPolicies.id, { onDelete: "cascade" }),
  mode: text("mode", { enum: ["audit", "enforce", "rollback"] }).notNull(),
  trigger: text("trigger", { enum: ["manual", "schedule", "rollback"] }).notNull().default("manual"),
  // "interrupted": Argus stopped mid-run (reconciled at boot, never re-run automatically).
  status: text("status", { enum: ["success", "drift_detected", "warning", "failed", "halted", "interrupted"] }).notNull(),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
  evaluatedCount: integer("evaluated_count").notNull().default(0),
  plannedCount: integer("planned_count").notNull().default(0),
  appliedCount: integer("applied_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  graphApiLatencyMs: integer("graph_api_latency_ms").notNull().default(0),
  errorMessage: text("error_message"),
  summaryText: text("summary_text"),
  outputHtml: text("output_html"),
  emailSent: integer("email_sent", { mode: "boolean" }).notNull().default(false),
  emailRecipients: text("email_recipients", { mode: "json" }).$type<Recipients>(),
  webhookDelivered: integer("webhook_delivered", { mode: "boolean" }).notNull().default(false),
  webhookError: text("webhook_error"),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  policyStarted: index("idx_automation_runs_policy_started").on(t.policyId, t.startedAt),
  started: index("idx_automation_runs_started").on(t.startedAt),
}));

/**
 * Per-target planned/applied change record with mandatory pre/post JSON snapshots
 * and optional rollback payload so operators can inspect exact diffs or undo mutations.
 */
export const automationActions = sqliteTable("automation_actions", {
  id: text("id").primaryKey(),
  runId: text("run_id")
    .notNull()
    .references(() => automationRuns.id, { onDelete: "cascade" }),
  policyId: text("policy_id")
    .notNull()
    .references(() => automationPolicies.id, { onDelete: "cascade" }),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  targetLabel: text("target_label").notNull(),
  actionType: text("action_type").notNull(),
  status: text("status", { enum: ["planned", "unconfirmed", "applied", "skipped", "failed", "rolled_back"] }).notNull(),
  reason: text("reason").notNull(),
  beforeState: text("before_state", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  afterState: text("after_state", { mode: "json" }).$type<Record<string, unknown>>(),
  rollbackPayload: text("rollback_payload", { mode: "json" }).$type<AutomationRollbackSpec | null>(),
  /** A tenant change Argus cannot undo (no rollbackPayload); shown as "Irreversible" in the plan and UI. */
  irreversible: integer("irreversible", { mode: "boolean" }).notNull().default(false),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  run: index("idx_automation_actions_run").on(t.runId),
  policyCreated: index("idx_automation_actions_policy").on(t.policyId, t.createdAt),
}));

export const automationLogs = sqliteTable("automation_logs", {
  id: text("id").primaryKey(),
  runId: text("run_id")
    .notNull()
    .references(() => automationRuns.id, { onDelete: "cascade" }),
  level: text("level", { enum: ["info", "warning", "error"] }).notNull(),
  message: text("message").notNull(),
  timestamp: text("timestamp").notNull().default(nowIso),
}, (t) => ({
  run: index("idx_automation_logs_run").on(t.runId, t.timestamp),
}));

/** Severity of one AI investigation finding. */
export type AgentFindingSeverity = "info" | "low" | "medium" | "high" | "critical";

export interface AgentFinding {
  severity: AgentFindingSeverity;
  title: string;
  detail: string;
  /** Concrete facts the agent saw (counts, names, timestamps). */
  evidence: string[];
  /** Users, apps, devices or groups the finding is about. */
  affected: string[];
  recommendation: string;
}

/** One tool call an agent made during a run (shown for transparency). */
export interface AgentStep {
  tool: string;
  input: Record<string, unknown>;
  /** Short preview of what the tool returned. */
  output: string;
  ok: boolean;
  ms: number;
}

/**
 * AI investigations (agents): an instruction + allowed tools + optional schedule.
 * Tools are read-only (reports, Graph GETs); a suggested tenant change becomes an
 * `agent_proposals` row an admin approves.
 */
export const agents = sqliteTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** Built-in catalog template this agent was created from, if any. */
  templateId: text("template_id"),
  instructions: text("instructions").notNull(),
  /** Null uses the default AI connection. Never fall back from an explicit override. */
  modelConnectionId: text("model_connection_id"),
  tools: text("tools", { mode: "json" }).$type<string[]>().notNull().default([]),
  /** Report ids the run_report tool may use; empty = any report in the catalog. */
  reportIds: text("report_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  maxSteps: integer("max_steps").notNull().default(12),
  scheduleType: text("schedule_type", { enum: ["manual", "preset", "cron"] }).notNull().default("manual"),
  schedulePreset: text("schedule_preset"),
  cronExpression: text("cron_expression"),
  status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
  createdBy: text("created_by"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});

export const agentRuns = sqliteTable("agent_runs", {
  id: text("id").primaryKey(),
  agentId: text("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  trigger: text("trigger", { enum: ["manual", "schedule"] }).notNull().default("manual"),
  triggeredBy: text("triggered_by"),
  status: text("status", { enum: ["running", "success", "failed", "interrupted"] }).notNull(),
  provider: text("provider"),
  model: text("model"),
  summary: text("summary"),
  findings: text("findings", { mode: "json" }).$type<AgentFinding[]>().notNull().default([]),
  steps: text("steps", { mode: "json" }).$type<AgentStep[]>().notNull().default([]),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  errorMessage: text("error_message"),
  emailSent: integer("email_sent", { mode: "boolean" }).notNull().default(false),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
}, (t) => ({
  agentStarted: index("idx_agent_runs_agent_started").on(t.agentId, t.startedAt),
  started: index("idx_agent_runs_started").on(t.startedAt),
}));

/** A tenant change an agent suggested: an automation run in Enforce, waiting for an admin. */
export const agentProposals = sqliteTable("agent_proposals", {
  id: text("id").primaryKey(),
  runId: text("run_id")
    .notNull()
    .references(() => agentRuns.id, { onDelete: "cascade" }),
  agentId: text("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  automationType: text("automation_type").notNull(),
  params: text("params", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  /** Automation policy created on approval (starts in Audit, like every policy). */
  policyId: text("policy_id"),
  decidedBy: text("decided_by"),
  decidedAt: text("decided_at"),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  statusCreated: index("idx_agent_proposals_status").on(t.status, t.createdAt),
}));

// Inferred row types for use across services/DAOs.
export type Job = typeof jobs.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type NewAlert = typeof alerts.$inferInsert;
export type NewJob = typeof jobs.$inferInsert;
export type Execution = typeof executions.$inferSelect;
export type NewExecution = typeof executions.$inferInsert;
export type Log = typeof logs.$inferSelect;
export type NewLog = typeof logs.$inferInsert;
export type MaintenanceWindow = typeof maintenanceWindows.$inferSelect;
export type NewMaintenanceWindow = typeof maintenanceWindows.$inferInsert;
export type ExecutionRow = typeof executionRows.$inferSelect;
export type NewExecutionRow = typeof executionRows.$inferInsert;
export type Baseline = typeof baselines.$inferSelect;
export type VaultRow = typeof vault.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type Webhook = typeof webhooks.$inferSelect;
export type NewWebhook = typeof webhooks.$inferInsert;
export type Settings = typeof settings.$inferSelect;
export type Audit = typeof audit.$inferSelect;
export type NewAudit = typeof audit.$inferInsert;
export type AutomationPolicy = typeof automationPolicies.$inferSelect;
export type NewAutomationPolicy = typeof automationPolicies.$inferInsert;
export type AutomationRun = typeof automationRuns.$inferSelect;
export type NewAutomationRun = typeof automationRuns.$inferInsert;
export type AutomationAction = typeof automationActions.$inferSelect;
export type NewAutomationAction = typeof automationActions.$inferInsert;
export type AutomationLog = typeof automationLogs.$inferSelect;
export type NewAutomationLog = typeof automationLogs.$inferInsert;
export type Agent = typeof agents.$inferSelect;
export type NewAgent = typeof agents.$inferInsert;
export type AgentRun = typeof agentRuns.$inferSelect;
export type AgentProposal = typeof agentProposals.$inferSelect;

/**
 * Durable run queue (review findings 2, 14, 16). The web process only inserts a
 * row; a worker claims it with a lease, runs it and records the result id. A
 * lease that is not renewed (worker stopped or crashed) is retried up to
 * `maxAttempts`. The partial unique index keeps one queued/running row per
 * target, which is the per-job lock across processes.
 */
export type RunQueueKind = "job" | "automation" | "agent";
export type RunQueueStatus = "queued" | "running" | "done" | "failed";
export const runQueue = sqliteTable("run_queue", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["job", "automation", "agent"] }).notNull(),
  targetId: text("target_id").notNull(),
  /** Run options the handler needs (trigger, deliver, mode override, actor). */
  payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull().default("queued"),
  /** Higher first. "Run now" (10) goes ahead of a scheduled backlog (0). */
  priority: integer("priority").notNull().default(0),
  /**
   * Set for scheduled fires (`<kind>:<id>@<fire minute>`): the same cron boundary
   * is queued once, even with two schedulers or a catch-up after a restart.
   */
  dedupeKey: text("dedupe_key"),
  /** Incremented on each claim; also the fencing token for complete/fail/renew. */
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  /** Not claimable before this instant (retry backoff). */
  availableAt: text("available_at").notNull(),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: text("lease_expires_at"),
  /** Execution / automation run / agent run id once the handler created it. */
  resultId: text("result_id"),
  lastError: text("last_error"),
  /** ArgusError code of a final failure, so the web can answer with the same status. */
  errorCode: text("error_code"),
  createdAt: text("created_at").notNull().default(nowIso),
  startedAt: text("started_at"),
  finishedAt: text("finished_at"),
}, (t) => ({
  claim: index("idx_run_queue_claim").on(t.status, t.priority, t.availableAt),
  dedupe: uniqueIndex("uq_run_queue_dedupe").on(t.dedupeKey),
  activeTarget: uniqueIndex("uq_run_queue_active_target")
    .on(t.kind, t.targetId)
    .where(sql`status IN ('queued', 'running')`),
  finished: index("idx_run_queue_finished").on(t.finishedAt),
}));
export type RunQueueItem = typeof runQueue.$inferSelect;

/** Liveness of worker processes (health page, "is anyone picking up runs?"). */
export const workerHeartbeats = sqliteTable("worker_heartbeats", {
  id: text("id").primaryKey(),
  role: text("role").notNull(),
  pid: integer("pid").notNull(),
  hostname: text("hostname").notNull().default(""),
  startedAt: text("started_at").notNull(),
  seenAt: text("seen_at").notNull(),
});
export type WorkerHeartbeat = typeof workerHeartbeats.$inferSelect;

/**
 * Drift monitoring. A pack (`drift-packs/<id>.yaml`) is switched on here; its
 * TCM monitor id is kept so Argus updates the same monitor, never a second one.
 * Changes to drift state go to the shared `audit` table.
 */
export const driftPacks = sqliteTable("drift_packs", {
  /** The pack id from its YAML file. */
  id: text("id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  /** configurationMonitor id in the tenant, once created. */
  monitorId: text("monitor_id"),
  createdAt: text("created_at").notNull().default(nowIso),
  updatedAt: text("updated_at").notNull().default(nowIso),
});
export type DriftPackRow = typeof driftPacks.$inferSelect;

/** One approved resource in a baseline: what TCM compares the tenant against. */
export interface DriftBaselineResource {
  resourceType: string;
  displayName: string;
  properties: Record<string, unknown>;
}

/** Approved baselines, versioned per pack. The highest version is the one in force. */
export const driftBaselines = sqliteTable("drift_baselines", {
  id: text("id").primaryKey(),
  packId: text("pack_id")
    .notNull()
    .references(() => driftPacks.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  resources: text("resources", { mode: "json" }).$type<DriftBaselineResource[]>().notNull(),
  /** Snapshot job the baseline was taken from, if any. */
  snapshotJobId: text("snapshot_job_id"),
  approvedBy: text("approved_by").notNull(),
  approvedAt: text("approved_at").notNull(),
  createdAt: text("created_at").notNull().default(nowIso),
}, (t) => ({
  packVersion: uniqueIndex("uq_drift_baselines_pack_version").on(t.packId, t.version),
}));
export type DriftBaseline = typeof driftBaselines.$inferSelect;

export interface DriftPropertyDiff {
  property: string;
  expected?: unknown;
  current?: unknown;
}

/** One drift Argus found: a changed, new or missing resource, and what was done about it. */
export const driftItems = sqliteTable("drift_items", {
  id: text("id").primaryKey(),
  packId: text("pack_id")
    .notNull()
    .references(() => driftPacks.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["changed", "new", "missing"] }).notNull(),
  resourceType: text("resource_type").notNull(),
  resourceName: text("resource_name").notNull(),
  /** TCM resourceInstanceIdentifier (or the Argus check's own key), to match repeat sightings. */
  resourceKey: text("resource_key").notNull(),
  diffs: text("diffs", { mode: "json" }).$type<DriftPropertyDiff[]>().notNull().default([]),
  status: text("status", { enum: ["open", "accepted", "ignored", "reverted"] }).notNull().default("open"),
  /** Argus's read of the change: planned work, needs a look, or looks wrong. */
  label: text("label", { enum: ["expected", "review", "suspicious"] }).notNull().default("review"),
  /** Who changed it and when (audit log), change tickets, sign-in risk: whatever explains the label. */
  context: text("context", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  resolvedBy: text("resolved_by"),
  resolvedAt: text("resolved_at"),
}, (t) => ({
  packStatus: index("idx_drift_items_pack_status").on(t.packId, t.status),
  // One open item per resource and kind; a later sighting updates it.
  openKey: uniqueIndex("uq_drift_items_open")
    .on(t.packId, t.resourceKey, t.kind)
    .where(sql`status = 'open'`),
}));
export type DriftItem = typeof driftItems.$inferSelect;
