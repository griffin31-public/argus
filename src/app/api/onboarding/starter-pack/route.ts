import { jobsDao } from "@/db/dao/jobs";
import { recipientGroupsDao } from "@/db/dao/recipient-groups";
import { DEFAULT_RECIPIENT_GROUP_NAME, ensureArgusGroup, groupEffectiveEmails } from "@/services/graph/groups";
import { usersDao } from "@/db/dao/users";
import { vaultService } from "@/services/vault/vault";
import { USER_HEADER } from "@/lib/auth/access";
import { activationDecision } from "@/services/job-readiness";
import { addOrReplaceJob } from "@/services/scheduler";
import { ok, fail } from "@/lib/api";
import type { ConditionalRules } from "@/db/schema";
import { ValidationError } from "@/lib/errors";
import { isEmailAddress } from "@/db/dao/users";
import { z } from "zod";

export const dynamic = "force-dynamic";

const STARTER_JOBS: Array<{
  name: string;
  description: string;
  reportType: string;
  scheduleType: "preset";
  schedulePreset: string;
  conditionalRules: ConditionalRules;
  tags: string[];
}> = [
  {
    name: "Risky Users (Daily)",
    description: "Alert when any Entra ID user enters atRisk or confirmedCompromised state.",
    reportType: "risky-users",
    scheduleType: "preset",
    schedulePreset: "daily",
    conditionalRules: { mode: "new_items" },
    tags: ["identity", "security", "starter"],
  },
  {
    name: "MFA Registration Coverage (Weekly)",
    description: "Weekly audit of users without strong MFA authentication methods registered.",
    reportType: "mfa-registration",
    scheduleType: "preset",
    schedulePreset: "weekly",
    conditionalRules: { mode: "always" },
    tags: ["identity", "starter"],
  },
  {
    name: "App Secrets & Certs Expiring (Weekly)",
    description: "Detect Entra ID application credentials expiring within 30 days.",
    reportType: "app-secrets-expiry",
    scheduleType: "preset",
    schedulePreset: "weekly",
    conditionalRules: { mode: "count_gt", threshold: 0 },
    tags: ["security", "starter"],
  },
  {
    name: "License Utilization (Weekly)",
    description: "Track Microsoft 365 seat utilization and unused paid licenses.",
    reportType: "license-utilization",
    scheduleType: "preset",
    schedulePreset: "weekly",
    conditionalRules: { mode: "always" },
    tags: ["infrastructure", "starter"],
  },
];

/**
 * Who gets reports when nobody is set up yet: the signed-in admin's email,
 * else the sender mailbox. Without this the starter jobs would land paused.
 */
function fallbackRecipient(req: Request): string | undefined {
  const username = req.headers.get(USER_HEADER);
  const user = username ? usersDao.findByUsername(username) : undefined;
  const candidates = [user?.email, user?.recoveryEmail, vaultService.isConfigured() ? vaultService.get("mailbox") : undefined];
  return candidates.map((c) => c?.trim()).find((c): c is string => !!c && c.includes("@"));
}

/** Optional body from the setup card: which starter reports, and who gets them when nobody is set up yet. */
const bodySchema = z.object({
  reportTypes: z.array(z.string().max(64)).max(STARTER_JOBS.length).optional(),
  recipient: z.string().trim().max(254).optional(),
});

async function readBody(req: Request): Promise<z.infer<typeof bodySchema>> {
  const text = await req.text();
  if (!text.trim()) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError("Validation failed");
  if (parsed.data.recipient && !isEmailAddress(parsed.data.recipient)) {
    throw new ValidationError("Invalid email", { recipient: "Enter a valid email address" });
  }
  return parsed.data;
}

/** POST /api/onboarding/starter-pack — idempotently create the recommended baseline jobs (all 4, or the chosen ones). */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const wanted = body.reportTypes ? new Set(body.reportTypes) : null;
    const starters = STARTER_JOBS.filter((s) => !wanted || wanted.has(s.reportType));
    const existingTypes = new Set(jobsDao.findAll().map((j) => j.reportType));
    // Starter reports always go to the Argus group; whoever they are for joins it if it is empty.
    const willCreate = starters.some((s) => !existingTypes.has(s.reportType));
    const before = recipientGroupsDao.findByName(DEFAULT_RECIPIENT_GROUP_NAME);
    const wasEmpty = !before || groupEffectiveEmails(before).length === 0;
    const recipient = body.recipient || fallbackRecipient(req);
    const ensured = willCreate ? ensureArgusGroup(recipient) : before;
    // An address typed on the setup card joins the group even when it already has people.
    const typed = body.recipient?.trim();
    const group =
      ensured && typed && !groupEffectiveEmails(ensured).some((e) => e.toLowerCase() === typed.toLowerCase())
        ? (recipientGroupsDao.update(ensured.id, { staticMembers: [...ensured.staticMembers, typed] }) ?? ensured)
        : ensured;
    const defaultRecipient = willCreate && wasEmpty && recipient ? recipient : null;
    const created = [];
    for (const spec of starters) {
      if (existingTypes.has(spec.reportType)) continue;
      const jobSpec = spec;
      const recipientGroupIds = group ? [group.id] : [];
      const decision = activationDecision("active", { recipients: [], recipientGroupIds, deliveryMode: "email" });
      const job = jobsDao.create({
        ...jobSpec,
        params: {},
        recipients: [],
        recipientGroupIds,
        status: decision.status,
      });
      addOrReplaceJob(job.id);
      created.push({ ...job, blockers: decision.blockers.map((b) => ({ ...b, repairHref: `/jobs/${job.id}/edit` })) });
    }
    return ok({
      createdCount: created.length,
      pausedCount: created.filter((j) => j.status !== "active").length,
      skippedCount: starters.length - created.length,
      defaultRecipient,
      jobs: created,
    });
  } catch (err) {
    return fail(err);
  }
}
