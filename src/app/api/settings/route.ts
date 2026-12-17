import { hasMasterKey } from "@/config/env";
import { settingsDao } from "@/db/dao/settings";
import { auditDao } from "@/db/dao/audit";
import { USER_HEADER } from "@/lib/auth/access";
import { integrationsDao } from "@/db/dao/integrations";
import { resolveOrganizationName } from "@/lib/org-name";
import { rescheduleAll } from "@/services/scheduler";
import { ok, fail } from "@/lib/api";
import { parseBody, settingsInputSchema } from "@/lib/validation";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const m365 = integrationsDao.findByProvider("microsoft365");
    const detectedOrganizationName = resolveOrganizationName({
      tenantDisplayName: m365?.config?.tenantDisplayName,
      primaryDomain: m365?.config?.primaryDomain,
      fallback: "",
    });
    return ok({
      ...settingsDao.get(),
      detectedOrganizationName: detectedOrganizationName || null,
      appVersion: pkg.version,
      masterKeyPresent: hasMasterKey(),
    });
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: Request) {
  try {
    const patch = await parseBody(req, settingsInputSchema);
    const before = settingsDao.get();
    const updated = settingsDao.update(patch);
    if (
      (patch.protectedPrincipals !== undefined && JSON.stringify(patch.protectedPrincipals) !== JSON.stringify(before.protectedPrincipals)) ||
      (patch.protectedMode !== undefined && patch.protectedMode !== before.protectedMode)
    ) {
      auditDao.record({
        action: "settings.protected-accounts",
        outcome: "success",
        detail: { actor: req.headers.get(USER_HEADER) ?? "unknown", entries: updated.protectedPrincipals, mode: updated.protectedMode },
      });
    }
    const changed = Object.keys(patch).filter(
      (k) => JSON.stringify(before[k as keyof typeof before]) !== JSON.stringify(updated[k as keyof typeof updated]),
    );
    if (changed.length) {
      auditDao.record({ action: "settings.update", outcome: "success", detail: { actor: req.headers.get(USER_HEADER) ?? "unknown", changed } });
    }
    if (patch.timezone !== undefined) rescheduleAll(); // ST-4: re-fire jobs in the new zone
    return ok(updated);
  } catch (err) {
    return fail(err);
  }
}
