import { driftBaselinesDao, driftItemsDao } from "@/db/dao/drift";
import { settingsDao } from "@/db/dao/settings";
import type { DriftBaselineResource } from "@/db/schema";
import { loadDriftPacks, type DriftPack } from "@/plugins/yaml-drift-packs";
import { resolveProtectedAccounts } from "@/services/automations/protected-accounts";
import type { AutomationGraphTransport } from "@/services/automations/types";
import { fetchRecentDirectoryAudits, matchAuditAttribution } from "./audit";

export type CheckTransport = Pick<AutomationGraphTransport, "get" | "getOne">;

function asReadOnlyAutomationTransport(t: CheckTransport): AutomationGraphTransport {
  const deny = (): never => {
    throw new Error("Drift checks are read-only");
  };
  return {
    get: (path) => t.get(path),
    getOne: (path) => t.getOne(path),
    post: deny,
    patch: deny,
    delete: deny,
  };
}

interface RoleDef {
  id: string;
  displayName?: string;
}

interface RoleAssign {
  id: string;
  principalId: string;
  roleDefinitionId: string;
}

interface CaPolicy {
  id: string;
  displayName?: string;
  state?: string;
  conditions?: {
    users?: {
      includeUsers?: string[];
      excludeUsers?: string[];
      excludeGroups?: string[];
    };
  };
}

async function resolvePrincipalLabel(t: CheckTransport, principalId: string, cache: Map<string, string>): Promise<string> {
  const hit = cache.get(principalId);
  if (hit) return hit;
  try {
    const { data } = await t.getOne<{ displayName?: string; userPrincipalName?: string }>(
      `/directoryObjects/${encodeURIComponent(principalId)}?$select=displayName,userPrincipalName`,
    );
    const label = data?.userPrincipalName || data?.displayName || principalId;
    cache.set(principalId, label);
    return label;
  } catch {
    cache.set(principalId, principalId);
    return principalId;
  }
}

/**
 * Snapshot current privileged role holders so baseline approval records the starting state
 * of tier-0 roles alongside UTCM resources.
 */
export async function capturePrivilegedRoleBaselineResources(
  pack: DriftPack,
  t: CheckTransport,
): Promise<DriftBaselineResource[]> {
  const check = pack.watch.find(
    (w): w is { check: "privileged-role-holders"; roles: string[]; include: ("active" | "eligible")[] } =>
      "check" in w && w.check === "privileged-role-holders",
  );
  if (!check) return [];

  const defs = await t.get<RoleDef>("/roleManagement/directory/roleDefinitions?$select=id,displayName");
  const wanted = new Map(check.roles.map((r) => [r.toLowerCase(), r]));
  const roleById = new Map<string, string>();
  for (const d of defs.value) {
    const canon = d.displayName ? wanted.get(d.displayName.toLowerCase()) : undefined;
    if (canon) roleById.set(d.id, canon);
  }

  const active = await t.get<RoleAssign>("/roleManagement/directory/roleAssignments?$select=id,principalId,roleDefinitionId");
  const eligible = check.include.includes("eligible")
    ? await t
        .get<RoleAssign>("/roleManagement/directory/roleEligibilityScheduleInstances?$select=id,principalId,roleDefinitionId")
        .then((r) => r.value)
        .catch(() => [] as RoleAssign[])
    : [];

  const holdersByRole = new Map<string, Set<string>>();
  for (const row of [...active.value, ...eligible]) {
    const roleName = roleById.get(row.roleDefinitionId);
    if (!roleName || !row.principalId) continue;
    const set = holdersByRole.get(roleName) ?? new Set<string>();
    set.add(row.principalId.toLowerCase());
    holdersByRole.set(roleName, set);
  }

  return check.roles.map((roleName) => ({
    resourceType: "argus.check.privileged-role-holders",
    displayName: roleName,
    properties: { holders: [...(holdersByRole.get(roleName) ?? [])].sort() },
  }));
}

/**
 * Check `privileged-role-holders`: compare active (and optionally PIM eligible) role holders
 * against the pack's approved baseline holders and Settings → Protected accounts.
 */
export async function runPrivilegedRoleCheck(
  packId: string,
  check: { check: "privileged-role-holders"; roles: string[]; include: ("active" | "eligible")[] },
  t: CheckTransport,
): Promise<{ found: number; resolved: number }> {
  const latest = driftBaselinesDao.latest(packId);
  const baselineHoldersByRole = new Map<string, Set<string>>();
  for (const r of latest?.resources ?? []) {
    if (r.resourceType === "argus.check.privileged-role-holders" && Array.isArray(r.properties.holders)) {
      baselineHoldersByRole.set(
        r.displayName.toLowerCase(),
        new Set((r.properties.holders as string[]).map((h) => h.toLowerCase())),
      );
    }
  }

  const settings = settingsDao.get();
  const protectedEntries = settings.protectedPrincipals;
  const resolvedProtected = protectedEntries.length > 0
    ? await resolveProtectedAccounts(asReadOnlyAutomationTransport(t), protectedEntries, settings.protectedMode, ["users", "breakGlass"]).catch(
        () => null,
      )
    : null;
  const protectedIds = new Set<string>([
    ...(resolvedProtected?.users ?? []),
    ...(resolvedProtected?.breakGlassUsers ?? []),
    ...(resolvedProtected?.breakGlassUserIds ?? []),
  ].map((s) => s.toLowerCase()));

  // Without a role baseline AND without configured protected accounts, skip rather than flagging every existing admin.
  if (baselineHoldersByRole.size === 0 && protectedIds.size === 0) {
    return { found: 0, resolved: 0 };
  }

  const defs = await t.get<RoleDef>("/roleManagement/directory/roleDefinitions?$select=id,displayName");
  const wanted = new Map(check.roles.map((r) => [r.toLowerCase(), r]));
  const roleById = new Map<string, string>();
  for (const d of defs.value) {
    const canon = d.displayName ? wanted.get(d.displayName.toLowerCase()) : undefined;
    if (canon) roleById.set(d.id, canon);
  }

  const active = check.include.includes("active")
    ? (await t.get<RoleAssign>("/roleManagement/directory/roleAssignments?$select=id,principalId,roleDefinitionId")).value
    : [];
  const eligible = check.include.includes("eligible")
    ? await t
        .get<RoleAssign>("/roleManagement/directory/roleEligibilityScheduleInstances?$select=id,principalId,roleDefinitionId")
        .then((r) => r.value)
        .catch(() => [] as RoleAssign[])
    : [];

  const principalCache = new Map<string, string>();
  const activeKeys = new Set<string>();
  let found = 0;

  const inspect = async (rows: RoleAssign[], kindTag: "active" | "eligible") => {
    for (const row of rows) {
      const roleName = roleById.get(row.roleDefinitionId);
      if (!roleName || !row.principalId) continue;
      const pid = row.principalId.toLowerCase();
      const roleApproved = baselineHoldersByRole.get(roleName.toLowerCase());
      if (roleApproved?.has(pid) || protectedIds.has(pid)) continue;

      const label = await resolvePrincipalLabel(t, row.principalId, principalCache);
      if (protectedIds.has(label.toLowerCase()) || roleApproved?.has(label.toLowerCase())) continue;

      const resourceKey = `role:${roleName}:${row.principalId}:${kindTag}`;
      activeKeys.add(`${resourceKey}|new`);
      driftItemsDao.upsertOpen({
        packId,
        kind: "new",
        resourceType: "argus.check.privileged-role-holders",
        resourceName: roleName,
        resourceKey,
        diffs: [{ property: `${kindTag}Holder`, expected: "Approved admin list", current: label }],
        label: kindTag === "active" ? "suspicious" : "review",
        context: {
          actor: "Entra Role Management",
          assignmentType: kindTag,
          principalId: row.principalId,
          reason:
            kindTag === "active"
              ? "Permanent active administrator assignment was found outside your approved baseline."
              : "A new PIM eligible administrator assignment was found outside your approved baseline.",
        },
      });
      found++;
    }
  };

  await inspect(active, "active");
  await inspect(eligible, "eligible");

  const resolved = driftItemsDao.resolveAbsentOpen(
    packId,
    (r) => r.resourceType === "argus.check.privileged-role-holders",
    activeKeys,
  );
  return { found, resolved };
}

/**
 * Check `break-glass-excluded-from-ca`: ensure every enabled "All users" Conditional Access policy
 * excludes all configured break-glass users or their break-glass group.
 */
export async function runBreakGlassExclusionCheck(
  packId: string,
  t: CheckTransport,
): Promise<{ found: number; resolved: number }> {
  const settings = settingsDao.get();
  const entries = settings.protectedPrincipals;
  const resolved = await resolveProtectedAccounts(asReadOnlyAutomationTransport(t), entries, settings.protectedMode, ["breakGlass"]).catch(
    () => null,
  );
  if (!resolved || (resolved.breakGlassUserIds.length === 0 && resolved.breakGlassGroupIds.length === 0)) {
    const cleaned = driftItemsDao.resolveAbsentOpen(
      packId,
      (r) => r.resourceType === "argus.check.break-glass-excluded-from-ca",
      new Set(),
    );
    return { found: 0, resolved: cleaned };
  }

  const policies = await t.get<CaPolicy>("/identity/conditionalAccess/policies?$select=id,displayName,state,conditions");
  const bgUsers = new Set(resolved.breakGlassUserIds.map((id) => id.toLowerCase()));
  const bgGroups = new Set(resolved.breakGlassGroupIds.map((id) => id.toLowerCase()));
  const activeKeys = new Set<string>();
  let found = 0;

  for (const policy of policies.value) {
    if (policy.state !== "enabled") continue;
    const users = policy.conditions?.users;
    const includeUsers = (users?.includeUsers ?? []).map((u) => u.toLowerCase());
    if (!includeUsers.includes("all")) continue;

    const excludeUsers = new Set((users?.excludeUsers ?? []).map((u) => u.toLowerCase()));
    const excludeGroups = new Set((users?.excludeGroups ?? []).map((g) => g.toLowerCase()));
    const coveredByGroup = [...bgGroups].some((g) => excludeGroups.has(g));
    const missingUsers = [...bgUsers].filter((u) => !excludeUsers.has(u));

    if (!coveredByGroup && (missingUsers.length > 0 || bgGroups.size > 0)) {
      const resourceKey = `ca-breakglass:${policy.id}`;
      activeKeys.add(`${resourceKey}|changed`);
      driftItemsDao.upsertOpen({
        packId,
        kind: "changed",
        resourceType: "argus.check.break-glass-excluded-from-ca",
        resourceName: policy.displayName ?? policy.id,
        resourceKey,
        diffs: [{ property: "ExcludeUsers", expected: "All break-glass accounts excluded", current: "Missing exclusion" }],
        label: "suspicious",
        context: {
          actor: "Conditional Access",
          policyId: policy.id,
          reason: "This enabled All-Users Conditional Access policy does not exclude your emergency break-glass accounts.",
        },
      });
      found++;
    }
  }

  const resolvedCount = driftItemsDao.resolveAbsentOpen(
    packId,
    (r) => r.resourceType === "argus.check.break-glass-excluded-from-ca",
    activeKeys,
  );
  return { found, resolved: resolvedCount };
}

interface NamedLoc {
  id: string;
  displayName?: string;
  isTrusted?: boolean;
}

interface SecurityDefaultsRow {
  isEnabled?: boolean;
}

function cleanResourceLabel(r: DriftBaselineResource): string {
  if (typeof r.properties.DisplayName === "string" && r.properties.DisplayName.trim()) {
    return r.properties.DisplayName.trim();
  }
  return r.displayName
    .replace(/^AAD(?:ConditionalAccessPolicy|NamedLocationPolicy)-/u, "")
    .trim();
}

/**
 * Instant live Entra comparison against the pack's saved baseline for Conditional Access
 * policies (including brand-new `newItems: true` additions, deletions, and state changes),
 * Named Locations, and Security Defaults. Runs on Check now & 30m cycles so admins don't wait
 * 6 hours for Microsoft's UTCM runner.
 */
export async function runLiveEntraBaselineDiff(
  packId: string,
  t: CheckTransport,
): Promise<{ found: number; resolved: number }> {
  const pack = loadDriftPacks().entries.find((e) => e.pack.id === packId)?.pack;
  const baseline = driftBaselinesDao.latest(packId);
  if (!pack || !baseline) return { found: 0, resolved: 0 };

  const caWatch = pack.watch.find(
    (w): w is { tcm: string; newItems: boolean } => "tcm" in w && w.tcm === "microsoft.entra.conditionalaccesspolicy",
  );
  const locWatch = pack.watch.find(
    (w): w is { tcm: string; newItems: boolean } => "tcm" in w && w.tcm === "microsoft.entra.namedlocationpolicy",
  );
  const sdWatch = pack.watch.find(
    (w): w is { tcm: string; newItems: boolean } => "tcm" in w && w.tcm === "microsoft.entra.securitydefaults",
  );
  if (!caWatch && !locWatch && !sdWatch) return { found: 0, resolved: 0 };

  const audits = await fetchRecentDirectoryAudits(t);
  const existingExternal = new Set(
    driftItemsDao
      .list({ packId, status: "open" })
      .filter((r) => r.context?.source !== "live-diff" && !r.resourceType.startsWith("argus.check."))
      .map((r) => {
        const clean = r.resourceName.replace(/^AAD(?:ConditionalAccessPolicy|NamedLocationPolicy)-/u, "").toLowerCase();
        return `${r.resourceType}|${clean}|${r.kind}`;
      }),
  );

  const activeKeys = new Set<string>();
  let found = 0;

  if (caWatch) {
    const live = await t
      .get<CaPolicy>("/identity/conditionalAccess/policies?$select=id,displayName,state")
      .then((r) => r.value)
      .catch(() => null);
    if (live) {
      const rt = "microsoft.entra.conditionalaccesspolicy";
      const baseByName = new Map<string, { label: string; res: DriftBaselineResource }>();
      for (const r of baseline.resources) {
        if (r.resourceType !== rt) continue;
        const label = cleanResourceLabel(r);
        baseByName.set(label.toLowerCase(), { label, res: r });
      }
      const seenNorm = new Set<string>();

      for (const policy of live) {
        const label = (policy.displayName ?? policy.id).trim();
        const norm = label.toLowerCase();
        seenNorm.add(norm);
        const base = baseByName.get(norm);

        if (!base) {
          if (!caWatch.newItems) continue;
          if (existingExternal.has(`${rt}|${norm}|new`)) continue;
          const resourceKey = `live:${rt}:${norm}`;
          activeKeys.add(`${resourceKey}|new`);
          const attr = matchAuditAttribution(audits, label, { Id: policy.id });
          driftItemsDao.upsertOpen({
            packId,
            kind: "new",
            resourceType: rt,
            resourceName: label,
            resourceKey,
            diffs: [{ property: "State", expected: undefined, current: policy.state ?? "unknown" }],
            label: policy.state === "enabled" ? "suspicious" : "review",
            context: { source: "live-diff", policyId: policy.id, ...attr },
          });
          found++;
          continue;
        }

        const baseState = typeof base.res.properties.State === "string" ? base.res.properties.State : undefined;
        if (baseState && policy.state && baseState.toLowerCase() !== policy.state.toLowerCase()) {
          if (existingExternal.has(`${rt}|${norm}|changed`)) continue;
          const resourceKey = `live:${rt}:${norm}`;
          activeKeys.add(`${resourceKey}|changed`);
          const attr = matchAuditAttribution(audits, label, { Id: policy.id });
          driftItemsDao.upsertOpen({
            packId,
            kind: "changed",
            resourceType: rt,
            resourceName: label,
            resourceKey,
            diffs: [{ property: "State", expected: baseState, current: policy.state }],
            label: policy.state === "disabled" ? "suspicious" : "review",
            context: { source: "live-diff", policyId: policy.id, ...attr },
          });
          found++;
        }
      }

      for (const [norm, { label, res }] of baseByName) {
        if (seenNorm.has(norm)) continue;
        if (existingExternal.has(`${rt}|${norm}|missing`)) continue;
        const resourceKey = `live:${rt}:${norm}`;
        activeKeys.add(`${resourceKey}|missing`);
        const baseState = typeof res.properties.State === "string" ? res.properties.State : "Present";
        const attr = matchAuditAttribution(audits, label);
        driftItemsDao.upsertOpen({
          packId,
          kind: "missing",
          resourceType: rt,
          resourceName: label,
          resourceKey,
          diffs: [{ property: "State", expected: baseState, current: undefined }],
          label: "suspicious",
          context: { source: "live-diff", ...attr },
        });
        found++;
      }
    }
  }

  if (locWatch) {
    const live = await t
      .get<NamedLoc>("/identity/conditionalAccess/namedLocations?$select=id,displayName,isTrusted")
      .then((r) => r.value)
      .catch(() => null);
    if (live) {
      const rt = "microsoft.entra.namedlocationpolicy";
      const baseByName = new Map<string, { label: string; res: DriftBaselineResource }>();
      for (const r of baseline.resources) {
        if (r.resourceType !== rt) continue;
        const label = cleanResourceLabel(r);
        baseByName.set(label.toLowerCase(), { label, res: r });
      }
      const seenNorm = new Set<string>();

      for (const loc of live) {
        const label = (loc.displayName ?? loc.id).trim();
        const norm = label.toLowerCase();
        seenNorm.add(norm);
        const base = baseByName.get(norm);

        if (!base) {
          if (!locWatch.newItems) continue;
          if (existingExternal.has(`${rt}|${norm}|new`)) continue;
          const resourceKey = `live:${rt}:${norm}`;
          activeKeys.add(`${resourceKey}|new`);
          const attr = matchAuditAttribution(audits, label, { Id: loc.id });
          driftItemsDao.upsertOpen({
            packId,
            kind: "new",
            resourceType: rt,
            resourceName: label,
            resourceKey,
            diffs: [{ property: "IsTrusted", expected: undefined, current: loc.isTrusted ?? false }],
            label: "review",
            context: { source: "live-diff", locationId: loc.id, ...attr },
          });
          found++;
          continue;
        }

        if (typeof base.res.properties.IsTrusted === "boolean" && typeof loc.isTrusted === "boolean") {
          if (base.res.properties.IsTrusted !== loc.isTrusted) {
            if (existingExternal.has(`${rt}|${norm}|changed`)) continue;
            const resourceKey = `live:${rt}:${norm}`;
            activeKeys.add(`${resourceKey}|changed`);
            const attr = matchAuditAttribution(audits, label, { Id: loc.id });
            driftItemsDao.upsertOpen({
              packId,
              kind: "changed",
              resourceType: rt,
              resourceName: label,
              resourceKey,
              diffs: [{ property: "IsTrusted", expected: base.res.properties.IsTrusted, current: loc.isTrusted }],
              label: "suspicious",
              context: { source: "live-diff", locationId: loc.id, ...attr },
            });
            found++;
          }
        }
      }

      for (const [norm, { label }] of baseByName) {
        if (seenNorm.has(norm)) continue;
        if (existingExternal.has(`${rt}|${norm}|missing`)) continue;
        const resourceKey = `live:${rt}:${norm}`;
        activeKeys.add(`${resourceKey}|missing`);
        const attr = matchAuditAttribution(audits, label);
        driftItemsDao.upsertOpen({
          packId,
          kind: "missing",
          resourceType: rt,
          resourceName: label,
          resourceKey,
          diffs: [{ property: "IsTrusted", expected: "Present", current: undefined }],
          label: "review",
          context: { source: "live-diff", ...attr },
        });
        found++;
      }
    }
  }

  if (sdWatch) {
    const baseSd = baseline.resources.find((r) => r.resourceType === "microsoft.entra.securitydefaults");
    if (baseSd && typeof baseSd.properties.IsEnabled === "boolean") {
      const liveSd = await t
        .getOne<SecurityDefaultsRow>("/policies/identitySecurityDefaultsEnforcementPolicy?$select=isEnabled")
        .then((r) => r.data)
        .catch(() => null);
      if (liveSd && typeof liveSd.isEnabled === "boolean" && liveSd.isEnabled !== baseSd.properties.IsEnabled) {
        const rt = "microsoft.entra.securitydefaults";
        if (!existingExternal.has(`${rt}|security defaults|changed`)) {
          const resourceKey = `live:${rt}:singleton`;
          activeKeys.add(`${resourceKey}|changed`);
          const attr = matchAuditAttribution(audits, "Security Defaults");
          driftItemsDao.upsertOpen({
            packId,
            kind: "changed",
            resourceType: rt,
            resourceName: "Security Defaults",
            resourceKey,
            diffs: [{ property: "IsEnabled", expected: baseSd.properties.IsEnabled, current: liveSd.isEnabled }],
            label: liveSd.isEnabled === false ? "suspicious" : "review",
            context: { source: "live-diff", ...attr },
          });
          found++;
        }
      }
    }
  }

  const resolvedCount = driftItemsDao.resolveAbsentOpen(
    packId,
    (r) => r.context?.source === "live-diff",
    activeKeys,
  );
  return { found, resolved: resolvedCount };
}
