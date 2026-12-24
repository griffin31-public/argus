import { getRawDb } from "../client";
import type { LogCursor } from "./executions";
import { humanize } from "./activity-logs";
import {
  durationLabel,
  runSummary,
  type ActivityAreaFilter,
  type ActivityDetailField,
  type ActivityFeedItem,
  type ActivityOutcomeFilter,
} from "@/lib/activity";
import { automationRunOutcome, MODE_LABEL, OUTCOME_BAR, runHref, type BarTone } from "@/lib/work-items";
import { RUN_PAGE_MAX } from "@/lib/validation";
import { CATALOG_REMOVAL_ACTION } from "@/lib/removed-catalog";

export interface ActivityFeedFilters {
  area?: ActivityAreaFilter;
  outcome?: ActivityOutcomeFilter;
  q?: string;
  from?: string;
  to?: string;
}

type Param = string | number;

interface Branch {
  sql: string;
  params: Param[];
}

const EVENT_AREA_SQL = `CASE
  WHEN action LIKE 'auth.%' OR action LIKE 'user.%' OR action = 'bootstrap' THEN 'users'
  WHEN action LIKE 'mail%' OR action LIKE 'mailbox_%' THEN 'mail'
  WHEN action LIKE 'maintenance%' OR action LIKE 'backup.%' OR action LIKE 'alert.%' OR action LIKE 'worker.%' OR action LIKE 'settings.%' THEN 'system'
  WHEN provider IS NOT NULL OR action LIKE '%permission_grant%' OR action LIKE '%authorize%' OR action LIKE '%deploy%' OR action LIKE 'ai.%' OR action LIKE 'agent.%' THEN 'integrations'
  ELSE 'system'
END`;

/** Only whitelisted JSON fields are searchable so secret values cannot be probed via `q`. */
const SAFE_EVENT_SEARCH_SQL = `LOWER(
  action || ' ' || COALESCE(provider, '') || ' ' ||
  CASE WHEN detail IS NOT NULL AND json_valid(detail) THEN
    COALESCE(json_extract(detail, '$.username'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.actor'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.recipient'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.sender'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.mailbox'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.from'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.to'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.role'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.name'), '') || ' ' ||
    COALESCE(json_extract(detail, '$.displayName'), '')
  ELSE '' END
)`;

const REPORT_OUTCOMES: Record<Exclude<ActivityOutcomeFilter, "all">, string[]> = {
  attention: ["warning", "failed", "interrupted"],
  failed: ["failed", "interrupted"],
};

const AUTO_OUTCOMES: Record<Exclude<ActivityOutcomeFilter, "all">, string[]> = {
  attention: ["drift_detected", "warning", "failed", "halted", "interrupted"],
  failed: ["failed", "halted", "interrupted"],
};

const EVENT_OUTCOMES: Record<Exclude<ActivityOutcomeFilter, "all">, string[]> = {
  attention: ["partial", "error"],
  failed: ["error"],
};

const EVENT_SUB_AREAS = ["users", "mail", "integrations", "system"] as const;
type EventSubArea = (typeof EVENT_SUB_AREAS)[number];

interface SourceSpec {
  ts: string;
  id: string;
  status: string;
  outcomes: Record<Exclude<ActivityOutcomeFilter, "all">, string[]>;
  /** SQL fragments ANDed with `LIKE ?` (one bound param each). */
  search: string[];
}

/** WHERE clause shared by all three sources: outcome, time range, search, keyset cursor. */
function buildWhere(src: SourceSpec, f: ActivityFeedFilters, after: LogCursor | null, extra: Branch[] = []): Branch {
  const conds = extra.map((e) => e.sql);
  const params = extra.flatMap((e) => e.params);
  const outcome = f.outcome ?? "all";
  if (outcome !== "all") {
    const st = src.outcomes[outcome];
    conds.push(`${src.status} IN (${st.map(() => "?").join(", ")})`);
    params.push(...st);
  }
  if (f.from) {
    conds.push(`${src.ts} >= ?`);
    params.push(f.from);
  }
  if (f.to) {
    conds.push(`${src.ts} <= ?`);
    params.push(f.to);
  }
  const q = f.q?.trim().toLowerCase();
  if (q) {
    conds.push(`(${src.search.map((e) => `${e} LIKE ?`).join(" OR ")})`);
    params.push(...src.search.map(() => `%${q}%`));
  }
  if (after) {
    conds.push(`(${src.ts}, ${src.id}) < (?, ?)`);
    params.push(after.timestamp, after.id);
  }
  return { sql: conds.length ? ` WHERE ${conds.join(" AND ")}` : "", params };
}

/**
 * One SELECT per source, each ordered and limited on its own so SQLite walks the
 * started_at / created_at index backwards and stops early instead of sorting all history.
 * `limit` null = no per-branch limit (used by count).
 */
function branches(f: ActivityFeedFilters, after: LogCursor | null, limit: number | null): Branch[] {
  const area = f.area ?? "all";
  const subArea = (EVENT_SUB_AREAS as readonly string[]).includes(area) ? (area as EventSubArea) : null;
  const tail = (ts: string, id: string) => (limit === null ? "" : ` ORDER BY ${ts} DESC, ${id} DESC LIMIT ${limit}`);
  const out: Branch[] = [];

  if (area === "all" || area === "runs" || area === "report") {
    const w = buildWhere(
      {
        ts: "e.started_at",
        id: "e.id",
        status: "e.status",
        outcomes: REPORT_OUTCOMES,
        search: ["LOWER(COALESCE(j.name, 'Deleted report'))", "LOWER(COALESCE(e.error_message, ''))", "LOWER(COALESCE(e.trigger, ''))"],
      },
      f,
      after,
    );
    out.push({
      sql: `SELECT e.id,
                   'report_run' AS kind,
                   'report' AS event_area,
                   COALESCE(j.name, 'Deleted report') AS name,
                   e.status,
                   e.trigger,
                   NULL AS mode,
                   e.started_at AS timestamp,
                   e.ended_at,
                   e.records_processed AS records,
                   NULL AS changes,
                   e.email_sent,
                   e.delivery_status,
                   e.email_recipients,
                   e.suppression_reason,
                   e.error_message,
                   NULL AS provider,
                   NULL AS detail
            FROM executions e
            LEFT JOIN jobs j ON j.id = e.job_id${w.sql}${tail("e.started_at", "e.id")}`,
      params: w.params,
    });
  }

  if (area === "all" || area === "runs" || area === "automation") {
    const w = buildWhere(
      {
        ts: "r.started_at",
        id: "r.id",
        status: "r.status",
        outcomes: AUTO_OUTCOMES,
        search: ["LOWER(COALESCE(p.name, 'Deleted automation'))", "LOWER(COALESCE(r.error_message, ''))", "LOWER(COALESCE(r.mode, ''))"],
      },
      f,
      after,
    );
    out.push({
      sql: `SELECT r.id,
                   'automation_run' AS kind,
                   'automation' AS event_area,
                   COALESCE(p.name, 'Deleted automation') AS name,
                   r.status,
                   r.trigger,
                   r.mode,
                   r.started_at AS timestamp,
                   r.ended_at,
                   r.evaluated_count AS records,
                   CASE WHEN r.mode = 'audit' THEN r.planned_count ELSE r.applied_count END AS changes,
                   r.email_sent,
                   NULL AS delivery_status,
                   r.email_recipients,
                   NULL AS suppression_reason,
                   r.error_message,
                   NULL AS provider,
                   NULL AS detail
            FROM automation_runs r
            LEFT JOIN automation_policies p ON p.id = r.policy_id${w.sql}${tail("r.started_at", "r.id")}`,
      params: w.params,
    });
  }

  if (area === "all" || area === "events" || subArea) {
    const w = buildWhere(
      { ts: "created_at", id: "id", status: "outcome", outcomes: EVENT_OUTCOMES, search: [SAFE_EVENT_SEARCH_SQL] },
      f,
      after,
      subArea ? [{ sql: `(${EVENT_AREA_SQL}) = ?`, params: [subArea] }] : [],
    );
    out.push({
      sql: `SELECT id,
                   'event' AS kind,
                   (${EVENT_AREA_SQL}) AS event_area,
                   action AS name,
                   outcome AS status,
                   NULL AS trigger,
                   NULL AS mode,
                   created_at AS timestamp,
                   NULL AS ended_at,
                   0 AS records,
                   NULL AS changes,
                   0 AS email_sent,
                   NULL AS delivery_status,
                   NULL AS email_recipients,
                   NULL AS suppression_reason,
                   NULL AS error_message,
                   provider,
                   detail
            FROM audit${w.sql}${tail("created_at", "id")}`,
      params: w.params,
    });
  }

  return out;
}

interface RawFeedRow {
  id: string;
  kind: ActivityFeedItem["kind"];
  event_area: ActivityFeedItem["area"];
  name: string;
  status: string;
  trigger: string | null;
  mode: "audit" | "enforce" | "rollback" | null;
  timestamp: string;
  ended_at: string | null;
  records: number | null;
  changes: number | null;
  email_sent: number | boolean | null;
  delivery_status: string | null;
  email_recipients: string | null;
  suppression_reason: string | null;
  error_message: string | null;
  provider: string | null;
  detail: string | null;
}

function parseRecipientCount(raw: string | null): number {
  if (!raw) return 0;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.length : 0;
  } catch {
    return 0;
  }
}

function triggerActor(trigger: string | null): string {
  switch (trigger) {
    case "manual":
      return "Manual";
    case "scheduled":
    case "schedule":
      return "Scheduled";
    case "rollback":
      return "Rollback";
    default:
      return "System";
  }
}

function mapRun(r: RawFeedRow): ActivityFeedItem {
  const isReport = r.kind === "report_run";
  // Unknown statuses (e.g. still running) read as "Fine", as before.
  const outcome = r.status === "suppressed" ? "suppressed" : automationRunOutcome(r.status);
  const { tone, label: statusLabel } = outcome === "never" ? OUTCOME_BAR.success : OUTCOME_BAR[outcome];
  const dur = durationLabel(r.timestamp, r.ended_at);
  const durSuffix = dur === "—" ? "" : ` (${dur})`;
  const records = Number(r.records ?? 0);
  const mode = r.mode ?? "audit";

  let subtitle: string;
  if (r.error_message) {
    subtitle = r.error_message;
  } else if (isReport) {
    const rcpts = parseRecipientCount(r.email_recipients);
    const sent = Boolean(r.email_sent) || r.delivery_status === "accepted";
    let deliveryPart = "No email sent";
    if (r.delivery_status === "failed") {
      deliveryPart = "Email delivery failed";
    } else if (sent) {
      deliveryPart = rcpts > 0 ? `Email sent to ${rcpts} ${rcpts === 1 ? "recipient" : "recipients"}` : "Email sent";
    } else if (r.status === "suppressed") {
      deliveryPart = r.suppression_reason ? `Not sent (${r.suppression_reason})` : "Not sent (condition not met)";
    }
    subtitle = `${records} ${records === 1 ? "item" : "items"} · ${deliveryPart}${durSuffix}`;
  } else {
    const base = runSummary({ source: "automation", mode, records, changes: r.changes });
    subtitle = `${base}${r.email_sent ? " · Summary email sent" : ""}${durSuffix}`;
  }

  return {
    id: r.id,
    kind: r.kind,
    area: isReport ? "report" : "automation",
    areaLabel: isReport ? "Report" : `Automation · ${MODE_LABEL[mode] ?? "Audit"}`,
    title: r.name,
    subtitle,
    actor: triggerActor(r.trigger),
    tone,
    statusLabel,
    timestamp: r.timestamp,
    href: runHref(r.id),
    details: [],
    note: null,
    contextLink: null,
  };
}

const PROVIDER_DISPLAY: Record<string, string> = {
  microsoft365: "Microsoft 365",
  "microsoft365-automation": "Microsoft 365 Automation",
  "microsoft365-agents": "Microsoft 365 AI Agents",
  "microsoft365-drift": "Microsoft 365 Drift Monitoring",
  ai: "AI investigations",
  "remote-backup": "Remote backup",
};

const AREA_DISPLAY: Record<EventSubArea, string> = {
  users: "Users",
  mail: "Mail",
  integrations: "Integrations",
  system: "System",
};

const AREA_CONTEXT_LINK: Record<EventSubArea, { label: string; href: string }> = {
  users: { label: "Open Users →", href: "/settings/users" },
  mail: { label: "Open Mail settings →", href: "/settings/integrations" },
  integrations: { label: "Open Integrations →", href: "/settings/integrations" },
  system: { label: "Open Settings →", href: "/settings" },
};

const PLAIN_ACTION_LABEL: Record<string, string> = {
  bootstrap: "Initial admin account created",
  "auth.setup": "Initial admin account created",
  "auth.password_changed": "Password changed",
  "auth.sessions_revoked": "Active sessions signed out",
  "user.create": "User added",
  "user.invite": "User invited",
  "user.invite_resent": "Invitation resent",
  "user.invite_accepted": "Invitation accepted",
  "user.delete": "User removed",
  "user.disable": "User disabled",
  "user.enable": "User enabled",
  "user.role_change": "User role changed",
  "user.password_reset": "Password reset",
  permission_grant: "Graph permissions granted",
  automation_permission_grant: "Automation permissions granted",
  admin_authorize: "Microsoft 365 admin consent granted",
  azure_one_click_deploy: "Reporting app deployed",
  automation_one_click_deploy: "Automation app deployed",
  agents_permission_grant: "AI Agents permissions granted",
  agents_one_click_deploy: "AI Agents app deployed",
  drift_permission_grant: "Drift Monitoring permissions granted",
  drift_one_click_deploy: "Drift Monitoring app deployed",
  drift_role_grant: "Extra role given for Drift Monitoring",
  automation_enforce_run: "Automation enforce run finished",
  automation_action_rollback: "Automation change rolled back",
  mailbox_select: "Sender mailbox selected",
  mailbox_verify: "Sender mailbox verified",
  mailbox_test_send: "Test email sent",
  mail_scope_applied: "Sender mailbox restriction applied",
  mail_bounced: "Email delivery bounced",
  mail_bounce_unmatched: "Unmatched bounce notification",
  "webhook.create": "Webhook added",
  "webhook.update": "Webhook changed",
  "webhook.delete": "Webhook removed",
  "alert.incident_closed": "Failure alert resolved",
  "maintenance.backup": "Scheduled backup completed",
  "maintenance.retention": "Log retention cleanup completed",
  "maintenance.vault": "Saved credentials moved to the new vault format",
  "backup.remote_uploaded": "Backup uploaded to remote storage",
  "backup.remote_saved": "Remote backup configured",
  "backup.remote_removed": "Remote backup removed",
  "backup.import": "Configuration backup imported",
  "settings.update": "Settings changed",
  "vault.update": "Credentials saved",
  "integration.disconnect": "Integration disconnected",
  [CATALOG_REMOVAL_ACTION]: "Saved job changed: its report was removed",
};

/** Older builds wrote these actions with dots; read them as the current names. */
const LEGACY_ACTION: Record<string, string> = {
  "mail.bounced": "mail_bounced",
  "mail.bounce_unmatched": "mail_bounce_unmatched",
  maintenance_backup: "maintenance.backup",
  maintenance_retention: "maintenance.retention",
};

/** Parse only safe, non-secret scalar fields from `audit.detail`. */
function safeDetailObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function formatAuditEvent(r: RawFeedRow): ActivityFeedItem {
  // EVENT_AREA_SQL only yields event sub-areas for audit rows.
  const area = r.event_area as EventSubArea;
  const action = LEGACY_ACTION[r.name] ?? r.name;
  const d = safeDetailObject(r.detail);
  const str = (k: string): string => (typeof d[k] === "string" && d[k] ? (d[k] as string) : "");
  const bool = (k: string): boolean => d[k] === true;

  const isError = r.status === "error";
  const isWarn = r.status === "partial";
  const tone: BarTone = isError ? "danger" : isWarn ? "warn" : "muted";
  const statusLabel = isError ? "Error" : isWarn ? "Needs a look" : "Info";

  const username = str("username");
  const actorRaw = str("actor");
  const from = str("from");
  const to = str("to");
  const role = str("role");
  const method = str("method");
  const mailbox = str("mailbox");
  const sender = str("sender");
  const recipient = str("recipient");
  const code = str("code");
  const diagnostic = str("diagnostic");
  const executionId = str("executionId");
  const graphRequestId = str("graphRequestId");
  const displayName = str("displayName") || str("name");
  const manual = bool("manual");
  const providerDisplay = r.provider ? (PROVIDER_DISPLAY[r.provider] ?? r.provider) : "";

  let title = PLAIN_ACTION_LABEL[action] ?? humanize(action);
  let subtitle: string | null = null;
  let actor = actorRaw || username || providerDisplay || "System";
  let note: string | null = null;
  let contextLink: { label: string; href: string } | null = AREA_CONTEXT_LINK[area];

  if (action === "auth.login") {
    const viaMs = method === "microsoft";
    if (isError) {
      title = viaMs ? "Microsoft sign-in failed" : "Sign-in failed";
      subtitle = username || (viaMs ? "Account not invited or consent cancelled" : null);
      actor = username || (viaMs ? "Microsoft SSO" : "Unknown");
      note = "A sign-in attempt was rejected due to an invalid username, password, or uninvited Microsoft account.";
    } else {
      title = viaMs ? "Signed in with Microsoft" : "Signed in";
      subtitle = username || null;
      actor = username || "User";
    }
  } else if (action === "user.role_change") {
    title = to ? `Role changed to ${to}` : "User role changed";
    subtitle = [username, from ? `previously ${from}` : ""].filter(Boolean).join(" · ") || null;
    actor = actorRaw || "Admin";
  } else if (action === "user.invite") {
    title = role ? `User invited as ${role}` : "User invited";
    subtitle = username || null;
    actor = actorRaw || "Admin";
  } else if (action.startsWith("user.") || action.startsWith("auth.")) {
    subtitle = [username, role ? `Role: ${role}` : ""].filter(Boolean).join(" · ") || null;
    actor = actorRaw || username || "Admin";
  } else if (action === "mail_bounced") {
    title = "Email delivery bounced";
    subtitle = [recipient, code ? `SMTP ${code}` : "recipient rejected"].filter(Boolean).join(" · ") || null;
    actor = providerDisplay || "Microsoft 365";
    note =
      "Exchange Online rejected this recipient address. Verify the recipient address in Groups or check your sender mailbox configuration.";
    if (executionId) {
      contextLink = { label: "Open bounced run →", href: runHref(executionId) };
    }
  } else if (action === "mail_bounce_unmatched") {
    title = "Unmatched bounce notification";
    subtitle = [recipient || sender, code ? `SMTP ${code}` : "not linked to a tracked run"].filter(Boolean).join(" · ") || null;
    actor = providerDisplay || "Microsoft 365";
    note =
      "Argus detected a non-delivery report in the sender mailbox that did not match a tracked report run (often from an older test message or manual send).";
  } else if (action === "mailbox_test_send") {
    title = isError ? "Test email failed" : "Test email sent";
    subtitle = from && to ? `${from} → ${to}` : to || from || null;
    actor = actorRaw || providerDisplay || "Admin";
  } else if (action === "mailbox_select" || action === "mailbox_verify") {
    if (isError) title = "Sender mailbox verification failed";
    subtitle = mailbox || null;
    actor = actorRaw || providerDisplay || "Admin";
  } else if (action === "mail_scope_applied") {
    title = isError ? "Sender mailbox restriction failed" : "Sender mailbox restriction applied";
    subtitle = mailbox ? `Scoped to ${mailbox}` : "Exchange ApplicationAccessPolicy applied";
    actor = actorRaw || providerDisplay || "Admin";
  } else if (action === "maintenance.backup") {
    title = isError ? "Database backup failed" : manual ? "Manual backup created" : "Scheduled backup completed";
    subtitle = isError ? "Check disk space and backup directory permissions" : "SQLite snapshot saved";
    actor = actorRaw || (manual ? "Admin" : "System");
    contextLink = { label: "Open Backups →", href: "/backups" };
  } else if (action === "maintenance.retention") {
    title = isError ? "Log retention cleanup failed" : "Log retention cleanup completed";
    subtitle = "Expired logs and snapshots pruned";
    actor = "System";
  } else if (action === "maintenance.vault") {
    if (isError) title = "Saved credentials couldn't be moved to the new vault format";
    actor = "System";
  } else if (action === CATALOG_REMOVAL_ACTION) {
    // Written by migration 0040 (and backup import) for each job or policy whose catalog item was deleted.
    const removedName = str("removedName") || str("removedId");
    const replacementName = str("replacementName") || str("replacementId");
    const moved = str("change") === "moved";
    const isPolicy = str("kind") === "automation";
    title = moved
      ? `Job moved to ${replacementName}`
      : isPolicy
        ? "Automation policy paused: its automation was removed"
        : "Job paused: its report was removed";
    subtitle = [displayName, removedName ? `${removedName} is no longer in Argus` : ""].filter(Boolean).join(" · ") || null;
    note = moved
      ? `${removedName} was removed from Argus, so this job now runs ${replacementName} with matching settings. Its first run after the move may list every row as new.`
      : isPolicy
        ? `${removedName} was removed from Argus and nothing replaces it. The policy is paused; its runs stay viewable and applied changes can still be rolled back.`
        : `${removedName} was removed from Argus and nothing replaces it. The job is paused and keeps its history. Delete it when you no longer need it.`;
    const jobId = str("jobId");
    const policyId = str("policyId");
    if (jobId) contextLink = { label: "Open job →", href: `/jobs?edit=job:${encodeURIComponent(jobId)}` };
    else if (policyId) contextLink = { label: "Open policy →", href: `/jobs?edit=automation:${encodeURIComponent(policyId)}` };
    actor = "System";
  } else {
    if (isError && !/failed|bounced|rejected|error/i.test(title)) {
      title = `${title} failed`;
    }
    subtitle = displayName || username || mailbox || recipient || providerDisplay || null;
  }

  // Build whitelisted details table for the Event Details SidePanel
  const details: ActivityDetailField[] = [];
  const pushIf = (label: string, val: string) => {
    if (val) details.push({ label, value: val });
  };

  pushIf("User", username);
  if (actorRaw && actorRaw !== username) pushIf("Performed by", actorRaw);
  if (action === "user.role_change") {
    pushIf("Previous role", from);
    pushIf("New role", to);
  } else {
    pushIf("From", from);
    pushIf("To", to);
  }
  pushIf("Role", role);
  pushIf("Sign-in method", method === "microsoft" ? "Microsoft Entra SSO" : method);
  pushIf("Mailbox", mailbox);
  pushIf("Sender", sender);
  pushIf("Recipient", recipient);
  pushIf("SMTP status", code);
  pushIf("Diagnostic", diagnostic);
  pushIf("Resource", displayName);
  pushIf("Integration", providerDisplay);
  pushIf("Graph request ID", graphRequestId);
  if (action === CATALOG_REMOVAL_ACTION) {
    pushIf("Removed", str("removedId"));
    pushIf("Replaced by", str("replacementId"));
  }
  details.push({ label: "Action key", value: r.name });
  details.push({ label: "Event ID", value: r.id });

  return {
    id: r.id,
    kind: "event",
    area,
    areaLabel: AREA_DISPLAY[area],
    title,
    subtitle,
    actor,
    tone,
    statusLabel,
    timestamp: r.timestamp,
    href: null,
    details,
    note,
    contextLink,
  };
}

function toFeedItem(r: RawFeedRow): ActivityFeedItem {
  return r.kind === "event" ? formatAuditEvent(r) : mapRun(r);
}

/**
 * Unified Activity timeline: report runs (1 summary row each), automation runs (1 summary
 * row each), and tenant audit events merged newest first on (timestamp DESC, id DESC).
 * Low-level per-step stdout lines stay inside `/runs/:id` so the global timeline stays clean.
 */
export const activityFeedDao = {
  page(
    filters: ActivityFeedFilters = {},
    opts: { limit?: number; after?: LogCursor | null } = {},
  ): { rows: ActivityFeedItem[]; hasMore: boolean; nextCursor: LogCursor | null } {
    const limit = Math.min(RUN_PAGE_MAX, Math.max(1, Math.floor(opts.limit ?? 50)));
    const parts = branches(filters, opts.after ?? null, limit + 1);
    if (parts.length === 0) return { rows: [], hasMore: false, nextCursor: null };

    const sql = `SELECT * FROM (${parts.map((p) => `SELECT * FROM (${p.sql})`).join(" UNION ALL ")})
                 ORDER BY timestamp DESC, id DESC LIMIT ?`;
    const fetched = getRawDb()
      .query(sql)
      .all(...parts.flatMap((p) => p.params), limit + 1) as RawFeedRow[];

    const hasMore = fetched.length > limit;
    const rows = (hasMore ? fetched.slice(0, limit) : fetched).map(toFeedItem);
    const last = rows[rows.length - 1];
    return {
      rows,
      hasMore,
      nextCursor: hasMore && last ? { timestamp: last.timestamp, id: last.id } : null,
    };
  },

  count(filters: ActivityFeedFilters = {}): number {
    const parts = branches(filters, null, null);
    if (parts.length === 0) return 0;
    const sql = `SELECT ${parts.map((p) => `(SELECT count(*) FROM (${p.sql}))`).join(" + ")} AS n`;
    const row = getRawDb().query(sql).get(...parts.flatMap((p) => p.params)) as { n: number } | null;
    return Number(row?.n ?? 0);
  },
};
