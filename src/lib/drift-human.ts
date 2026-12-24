import type { DriftBaseline, DriftBaselineResource, DriftItem, DriftPropertyDiff } from "@/db/schema";
import type { DriftPack } from "@/plugins/yaml-drift-packs";
import type { BarTone } from "@/lib/work-items";
import type { DriftOverview, DriftPackView } from "@/services/drift/overview";

export interface HumanDriftItem {
  id: string;
  packId: string;
  kind: DriftItem["kind"];
  status: DriftItem["status"];
  label: DriftItem["label"];
  area: string;
  urgencyLabel: string;
  barTone: BarTone;
  headline: string;
  beforeHuman: string;
  nowHuman: string;
  actor: string;
  actorIp?: string;
  why: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  technical: {
    resourceType: string;
    resourceName: string;
    resourceKey: string;
    diffs: DriftPropertyDiff[];
    auditEvent?: string;
  };
}

export interface WatchedCategorySummary {
  id: string;
  title: string;
  description: string;
  cadence: string;
  countLabel: string;
}

export interface BaselineResourceGroup {
  id: string;
  title: string;
  count: number;
  defaultOpen: boolean;
  items: Array<{ displayName: string; resourceType: string }>;
}

export const DRIFT_WORKLOAD_LABEL: Record<DriftPack["workload"], string> = {
  entra: "Entra ID",
  intune: "Microsoft Intune",
  exchange: "Exchange Online",
  teams: "Microsoft Teams",
  purview: "Defender & Purview",
};

const AREA_BY_TYPE: Record<string, string> = {
  "microsoft.entra.conditionalaccesspolicy": "Sign-in rules",
  "microsoft.entra.namedlocationpolicy": "Trusted locations",
  "microsoft.entra.authenticationmethodpolicy": "Authentication",
  "microsoft.entra.authenticationstrengthpolicy": "Authentication",
  "microsoft.entra.securitydefaults": "Sign-in rules",
  "microsoft.entra.authorizationpolicy": "Tenant security",
  "microsoft.entra.crosstenantaccesspolicyconfigurationdefault": "Tenant security",
  "microsoft.entra.externalidentitypolicy": "Tenant security",
  "microsoft.entra.roledefinition": "Admin roles",
  "argus.check.privileged-role-holders": "Admin roles",
  "argus.check.break-glass-excluded-from-ca": "Emergency access",
};

const AREA_BY_WORKLOAD: Array<[string, string]> = [
  ["microsoft.intune.devicecompliance", "Device compliance"],
  ["microsoft.intune.appprotection", "App protection"],
  ["microsoft.intune.", "Endpoint security"],
  ["microsoft.exchange.transport", "Mail flow & transport"],
  ["microsoft.exchange.accepteddomain", "Domains & DKIM"],
  ["microsoft.exchange.remotedomain", "Domains & DKIM"],
  ["microsoft.exchange.dkim", "Domains & DKIM"],
  ["microsoft.exchange.", "Mail security"],
  ["microsoft.teams.guest", "External & guest access"],
  ["microsoft.teams.federation", "External & guest access"],
  ["microsoft.teams.app", "Teams apps"],
  ["microsoft.teams.", "Meetings & messaging"],
  ["microsoft.securityandcompliance.dlp", "Data loss prevention"],
  ["microsoft.securityandcompliance.retention", "Retention & audit"],
  ["microsoft.securityandcompliance.audit", "Retention & audit"],
  ["microsoft.securityandcompliance.protectionalert", "Protection alerts"],
  ["microsoft.securityandcompliance.", "Sensitivity labels"],
];

function areaForType(resourceType: string): string {
  if (AREA_BY_TYPE[resourceType]) return AREA_BY_TYPE[resourceType];
  const prefixMatch = AREA_BY_WORKLOAD.find(([prefix]) => resourceType.startsWith(prefix));
  return prefixMatch ? prefixMatch[1] : "Security settings";
}

const LABEL_META: Record<DriftItem["label"], { urgencyLabel: string; barTone: BarTone }> = {
  suspicious: { urgencyLabel: "Urgent", barTone: "danger" },
  review: { urgencyLabel: "Needs review", barTone: "warn" },
  expected: { urgencyLabel: "Expected", barTone: "info" },
};

function cleanName(raw: string): string {
  return raw
    .replace(/^AAD(?:ConditionalAccessPolicy|NamedLocationPolicy|AuthenticationMethodPolicy|AuthenticationStrengthPolicy|RoleDefinition)-/u, "")
    .replace(/^AAD(SecurityDefaults|AuthorizationPolicy|CrossTenantAccessPolicyConfigurationDefault|ExternalIdentityPolicy)$/u, "$1")
    .trim();
}

function shortVal(v: unknown): string {
  if (v === undefined || v === null) return "Not set";
  if (typeof v === "boolean") return v ? "Enabled" : "Disabled";
  if (typeof v === "string") return v.length > 48 ? `${v.slice(0, 45)}…` : v;
  if (Array.isArray(v)) return v.length === 0 ? "Empty" : `${v.length} item(s)`;
  return JSON.stringify(v).slice(0, 48);
}

const WORKLOAD_ITEM_NOUN: Array<[string, { noun: string; why: string }]> = [
  ["microsoft.intune.devicecompliance", { noun: "Device compliance rule", why: "Device health or encryption requirements for sign-in changed." }],
  ["microsoft.intune.antivirus", { noun: "Defender Antivirus policy", why: "Endpoint malware protection settings differ from your baseline." }],
  ["microsoft.intune.attacksurfacereduction", { noun: "Attack Surface Reduction rule", why: "Windows hardening protections changed on managed devices." }],
  ["microsoft.intune.appprotection", { noun: "Mobile app protection policy", why: "Work app data-containment controls on mobile devices changed." }],
  ["microsoft.intune.", { noun: "Endpoint security profile", why: "An Intune endpoint security configuration no longer matches your baseline." }],
  ["microsoft.exchange.antiphish", { noun: "Anti-phishing policy", why: "Mail impersonation or spoof protection rules changed." }],
  ["microsoft.exchange.hostedcontentfilter", { noun: "Anti-spam policy", why: "Inbound spam filtering or quarantine rules were modified." }],
  ["microsoft.exchange.malwarefilter", { noun: "Malware filter policy", why: "Attachment malware filtering settings changed." }],
  ["microsoft.exchange.safelinks", { noun: "Safe Links policy", why: "URL time-of-click scanning protections were modified." }],
  ["microsoft.exchange.safeattachment", { noun: "Safe Attachments policy", why: "Attachment sandboxing protections were modified." }],
  ["microsoft.exchange.transportrule", { noun: "Mail transport rule", why: "An Exchange mail-flow rule was added, changed, or disabled." }],
  ["microsoft.exchange.remotedomain", { noun: "External mail domain setting", why: "Auto-forwarding or external mail format rules changed." }],
  ["microsoft.exchange.accepteddomain", { noun: "Accepted email domain", why: "Tenant email domain ownership or routing changed." }],
  ["microsoft.exchange.dkim", { noun: "DKIM signing config", why: "Outbound email cryptographic signing changed." }],
  ["microsoft.exchange.", { noun: "Exchange setting", why: "An Exchange Online configuration changed from your baseline." }],
  ["microsoft.teams.federation", { noun: "Teams external access setting", why: "External domain federation permissions changed in Teams." }],
  ["microsoft.teams.guest", { noun: "Teams guest control", why: "Guest meeting, calling, or messaging permissions changed." }],
  ["microsoft.teams.apppermission", { noun: "Teams app permission policy", why: "Which third-party or custom apps users can run changed." }],
  ["microsoft.teams.", { noun: "Teams policy", why: "A Teams collaboration or meeting safety policy changed." }],
  ["microsoft.securityandcompliance.dlp", { noun: "DLP policy", why: "Data Loss Prevention rules protecting sensitive data changed." }],
  ["microsoft.securityandcompliance.retention", { noun: "Retention policy", why: "Compliance data retention or deletion boundaries changed." }],
  ["microsoft.securityandcompliance.audit", { noun: "Purview audit configuration", why: "Unified audit logging configuration changed." }],
  ["microsoft.securityandcompliance.protectionalert", { noun: "Defender alert rule", why: "A Microsoft 365 security alert rule was modified." }],
  ["microsoft.securityandcompliance.", { noun: "Information protection policy", why: "Sensitivity labels or label publishing rules changed." }],
];

function summarizeTranslation(item: DriftItem): { headline: string; beforeHuman: string; nowHuman: string; defaultWhy: string } {
  const name = cleanName(item.resourceName);
  const first = item.diffs[0];

  if (item.resourceType === "argus.check.privileged-role-holders") {
    const who = typeof first?.current === "string" ? first.current : name;
    return {
      headline: `New ${name} admin added`,
      beforeHuman: "Approved admins",
      nowHuman: `+ ${who}`,
      defaultWhy: "An unapproved account was granted privileged administrator access.",
    };
  }

  if (item.resourceType === "argus.check.break-glass-excluded-from-ca") {
    return {
      headline: `Emergency account not excluded from ${name}`,
      beforeHuman: "Excluded",
      nowHuman: "Not excluded",
      defaultWhy: "Your break-glass account could be locked out by this sign-in rule.",
    };
  }

  if (item.resourceType === "microsoft.entra.conditionalaccesspolicy") {
    const stateDiff = item.diffs.find((d) => d.property.toLowerCase() === "state");
    if (item.kind === "new") {
      return {
        headline: `New sign-in rule created: ${name}`,
        beforeHuman: "Did not exist",
        nowHuman: "Added",
        defaultWhy: "A new Conditional Access policy was added to the tenant.",
      };
    }
    if (item.kind === "missing") {
      return {
        headline: `Sign-in rule removed: ${name}`,
        beforeHuman: "Active in baseline",
        nowHuman: "Removed",
        defaultWhy: "A saved Conditional Access policy is no longer present.",
      };
    }
    if (stateDiff) {
      const exp = String(stateDiff.expected ?? "");
      const cur = String(stateDiff.current ?? "");
      if (cur.toLowerCase() === "disabled") {
        return {
          headline: `Sign-in rule turned off: ${name}`,
          beforeHuman: exp === "enabled" ? "Enabled" : shortVal(stateDiff.expected),
          nowHuman: "Turned off",
          defaultWhy: "Turning off a Conditional Access policy can leave sign-ins unprotected.",
        };
      }
    }
    return {
      headline: `Sign-in rule changed: ${name}`,
      beforeHuman: first ? shortVal(first.expected) : "Saved rule",
      nowHuman: first ? shortVal(first.current) : "Modified",
      defaultWhy: "Conditional Access policy settings differ from your saved baseline.",
    };
  }

  if (item.resourceType === "microsoft.entra.securitydefaults") {
    const enabledDiff = item.diffs.find((d) => d.property.toLowerCase() === "isenabled");
    if (enabledDiff && enabledDiff.current === false) {
      return {
        headline: "Security Defaults was turned off",
        beforeHuman: "On",
        nowHuman: "Turned off",
        defaultWhy: "Baseline tenant-wide MFA and legacy auth blocks were disabled.",
      };
    }
    return {
      headline: "Security Defaults setting changed",
      beforeHuman: first ? shortVal(first.expected) : "Saved",
      nowHuman: first ? shortVal(first.current) : "Changed",
      defaultWhy: "Security Defaults changed from your saved setup.",
    };
  }

  if (item.resourceType === "microsoft.entra.authorizationpolicy") {
    const tenantCreate = item.diffs.find((d) => d.property.toLowerCase() === "defaultuserroleallowedtocreatetenants");
    if (tenantCreate && tenantCreate.current === true) {
      return {
        headline: "Regular users can now create new tenants",
        beforeHuman: "Blocked for regular users",
        nowHuman: "Allowed for anyone",
        defaultWhy: "Weakens tenant governance by allowing non-admins to spin up directories.",
      };
    }
    return {
      headline: "Tenant security settings changed",
      beforeHuman: first ? shortVal(first.expected) : "Saved",
      nowHuman: first ? shortVal(first.current) : "Changed",
      defaultWhy: "Tenant-wide user or guest authorization rules changed.",
    };
  }

  if (item.resourceType === "microsoft.entra.namedlocationpolicy") {
    if (item.kind === "new") {
      return {
        headline: `New trusted location added: ${name}`,
        beforeHuman: "Did not exist",
        nowHuman: "Added",
        defaultWhy: "A new trusted network or IP range was created.",
      };
    }
    return {
      headline: `Trusted location changed: ${name}`,
      beforeHuman: first ? shortVal(first.expected) : "Saved IPs",
      nowHuman: first ? shortVal(first.current) : "Updated",
      defaultWhy: "Trusted IP ranges or countries changed in Entra ID.",
    };
  }

  if (item.resourceType === "microsoft.entra.authenticationmethodpolicy" || item.resourceType === "microsoft.entra.authenticationstrengthpolicy") {
    return {
      headline: `Sign-in method rule changed: ${name}`,
      beforeHuman: first ? shortVal(first.expected) : "Saved",
      nowHuman: first ? shortVal(first.current) : "Updated",
      defaultWhy: "Allowed MFA or authentication strength options changed.",
    };
  }

  if (item.resourceType === "microsoft.entra.crosstenantaccesspolicyconfigurationdefault" || item.resourceType === "microsoft.entra.externalidentitypolicy") {
    return {
      headline: "External & cross-tenant access rules changed",
      beforeHuman: first ? shortVal(first.expected) : "Saved",
      nowHuman: first ? shortVal(first.current) : "Updated",
      defaultWhy: "External B2B or cross-tenant trust defaults were modified.",
    };
  }

  if (item.resourceType === "microsoft.entra.roledefinition") {
    return {
      headline: `Directory role permissions changed: ${name}`,
      beforeHuman: first ? shortVal(first.expected) : "Saved role",
      nowHuman: first ? shortVal(first.current) : "Modified",
      defaultWhy: "A built-in or custom Entra role definition changed.",
    };
  }

  const workloadRule = WORKLOAD_ITEM_NOUN.find(([prefix]) => item.resourceType.startsWith(prefix));
  const noun = workloadRule ? workloadRule[1].noun : "Setting";
  const defaultWhy = workloadRule ? workloadRule[1].why : "This tenant configuration no longer matches your saved setup.";

  return {
    headline:
      item.kind === "new"
        ? `New ${noun.toLowerCase()} added: ${name}`
        : item.kind === "missing"
          ? `${noun} removed: ${name}`
          : `${noun} changed: ${name}`,
    beforeHuman: first ? shortVal(first.expected) : item.kind === "new" ? "Did not exist" : "Saved",
    nowHuman: first ? shortVal(first.current) : item.kind === "new" ? "Added" : item.kind === "missing" ? "Removed" : "Changed",
    defaultWhy,
  };
}

/** Translate a raw `DriftItem` into calm, plain-English UI fields while retaining technical details. */
export function humanizeDriftItem(item: DriftItem): HumanDriftItem {
  const ctx = item.context ?? {};
  const meta = LABEL_META[item.label];
  const area = areaForType(item.resourceType);
  const trans = summarizeTranslation(item);
  const actor = typeof ctx.actor === "string" && ctx.actor.trim() ? ctx.actor.trim() : "Unknown actor";
  const actorIp = typeof ctx.actorIp === "string" && ctx.actorIp.trim() ? ctx.actorIp.trim() : undefined;
  const auditEvent = typeof ctx.auditEvent === "string" && ctx.auditEvent.trim() ? ctx.auditEvent.trim() : undefined;
  const reason = typeof ctx.reason === "string" && ctx.reason.trim() ? ctx.reason.trim() : trans.defaultWhy;

  return {
    id: item.id,
    packId: item.packId,
    kind: item.kind,
    status: item.status,
    label: item.label,
    area,
    urgencyLabel: meta.urgencyLabel,
    barTone: meta.barTone,
    headline: trans.headline,
    beforeHuman: trans.beforeHuman,
    nowHuman: trans.nowHuman,
    actor,
    ...(actorIp ? { actorIp } : {}),
    why: reason,
    firstSeenAt: item.firstSeenAt,
    lastSeenAt: item.lastSeenAt,
    resolvedBy: item.resolvedBy,
    resolvedAt: item.resolvedAt,
    technical: {
      resourceType: item.resourceType,
      resourceName: item.resourceName,
      resourceKey: item.resourceKey,
      diffs: item.diffs,
      ...(auditEvent ? { auditEvent } : {}),
    },
  };
}

/** Plain-English categories for the "What's watched" view. */
export function summarizeWatchedGroups(
  pack: DriftPack,
  baseline: DriftBaseline | null | undefined,
): { groups: WatchedCategorySummary[]; roleDefinitionsCount: number } {
  const resources = baseline?.resources ?? [];
  const countOf = (types: string[]) => resources.filter((r) => types.includes(r.resourceType)).length;
  const countPrefix = (prefixes: string[]) =>
    resources.filter((r) => prefixes.some((p) => r.resourceType.startsWith(p))).length;

  const workloadGroups = (): WatchedCategorySummary[] => {
    if (pack.workload === "intune") {
      const compCount = countPrefix(["microsoft.intune.devicecompliance"]);
      const avCount = countPrefix([
        "microsoft.intune.antivirus",
        "microsoft.intune.attacksurface",
        "microsoft.intune.deviceconfigurationendpoint",
        "microsoft.intune.endpointdetection",
      ]);
      const mamCount = countPrefix(["microsoft.intune.appprotection"]);
      return [
        {
          id: "intune-compliance",
          title: "Device compliance gates",
          description: resources.length
            ? `Watches your ${compCount} Windows, macOS, iOS, and Android compliance policies`
            : "Watches Windows, macOS, iOS, and Android compliance policies",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${compCount} policies` : "Ready",
        },
        {
          id: "intune-av",
          title: "Defender Antivirus, ASR & EDR",
          description: "Watches antivirus baselines, attack surface reduction rules, and EDR onboarding",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${avCount} profiles` : "Ready",
        },
        {
          id: "intune-mam",
          title: "Mobile app protection",
          description: "Watches iOS and Android corporate data containment policies",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${mamCount} policies` : "Ready",
        },
      ];
    }
    if (pack.workload === "exchange") {
      const threatCount = countPrefix([
        "microsoft.exchange.antiphish",
        "microsoft.exchange.hostedcontentfilter",
        "microsoft.exchange.malwarefilter",
        "microsoft.exchange.safelinks",
        "microsoft.exchange.safeattachment",
        "microsoft.exchange.atp",
      ]);
      const flowCount = countPrefix(["microsoft.exchange.transport"]);
      const domCount = countPrefix([
        "microsoft.exchange.accepteddomain",
        "microsoft.exchange.remotedomain",
        "microsoft.exchange.dkim",
      ]);
      return [
        {
          id: "exo-threat",
          title: "Anti-phish, spam, malware & Safe Links",
          description: "Watches Exchange Online Protection and Defender for Office 365 policies",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${threatCount} policies` : "Ready",
        },
        {
          id: "exo-flow",
          title: "Mail-flow rules & transport config",
          description: "Watches mail routing rules and tenant-wide transport restrictions",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${flowCount} rules` : "Ready",
        },
        {
          id: "exo-domains",
          title: "Domains & DKIM signing",
          description: "Watches accepted/remote domains, forwarding defaults, and DKIM keys",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${domCount} settings` : "Ready",
        },
      ];
    }
    if (pack.workload === "teams") {
      const extCount = countPrefix(["microsoft.teams.federation", "microsoft.teams.guest"]);
      const meetCount = countPrefix(["microsoft.teams.meeting", "microsoft.teams.messaging"]);
      const appCount = countPrefix(["microsoft.teams.app"]);
      return [
        {
          id: "teams-ext",
          title: "External federation & guest access",
          description: "Watches who outside your org can message, call, or join Teams meetings",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${extCount} settings` : "Ready",
        },
        {
          id: "teams-meet",
          title: "Meetings & messaging safety",
          description: "Watches lobby bypass, recording, chat deletion, and messaging controls",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${meetCount} policies` : "Ready",
        },
        {
          id: "teams-apps",
          title: "Teams app permissions",
          description: "Watches third-party and custom Teams app permission rules",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${appCount} policies` : "Ready",
        },
      ];
    }
    // Its own pack: the only purview resource type it watches is the retention policy.
    if (pack.id === "purview-retention") {
      return [
        {
          id: "purview-retention",
          title: "Retention policies",
          description: "New, changed and deleted policies",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${resources.length} policies` : "Ready",
        },
      ];
    }
    if (pack.workload === "purview") {
      const dlpCount = countPrefix(["microsoft.securityandcompliance.dlp"]);
      const retCount = countPrefix([
        "microsoft.securityandcompliance.retention",
        "microsoft.securityandcompliance.audit",
      ]);
      const lblCount = countPrefix([
        "microsoft.securityandcompliance.sensitivitylabel",
        "microsoft.securityandcompliance.labelpolicy",
        "microsoft.securityandcompliance.protectionalert",
      ]);
      return [
        {
          id: "purview-dlp",
          title: "Data Loss Prevention (DLP)",
          description: "Watches DLP compliance policies and rule scopes across M365",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${dlpCount} rules` : "Ready",
        },
        {
          id: "purview-ret",
          title: "Retention & audit logging",
          description: "Watches compliance retention boundaries and unified audit settings",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${retCount} policies` : "Ready",
        },
        {
          id: "purview-labels",
          title: "Sensitivity labels & protection alerts",
          description: "Watches published sensitivity labels and security protection alerts",
          cadence: "Every 6h (Microsoft)",
          countLabel: resources.length ? `${lblCount} items` : "Ready",
        },
      ];
    }

    const caCount = countOf(["microsoft.entra.conditionalaccesspolicy"]);
    const locCount = countOf(["microsoft.entra.namedlocationpolicy"]);
    const authCount = countOf([
      "microsoft.entra.authenticationmethodpolicy",
      "microsoft.entra.authenticationstrengthpolicy",
      "microsoft.entra.securitydefaults",
    ]);
    const tenantCount = countOf([
      "microsoft.entra.authorizationpolicy",
      "microsoft.entra.crosstenantaccesspolicyconfigurationdefault",
      "microsoft.entra.externalidentitypolicy",
    ]);
    const list: WatchedCategorySummary[] = [
      {
        id: "signin-rules",
        title: "Sign-in & MFA rules",
        description: resources.length
          ? `Watches your ${caCount} Conditional Access policies and ${locCount} trusted locations`
          : "Watches Conditional Access policies and trusted network locations",
        cadence: "Every 30m · 6h (Microsoft)",
        countLabel: resources.length ? `${caCount + locCount} rules` : "Ready",
      },
      {
        id: "auth-methods",
        title: "Authentication & Security Defaults",
        description: "Watches MFA methods, passwordless rules, and Security Defaults",
        cadence: "Every 30m · 6h (Microsoft)",
        countLabel: resources.length ? `${authCount} policies` : "Ready",
      },
      {
        id: "tenant-security",
        title: "Tenant & guest security",
        description: "Watches tenant creation limits, guest invites, and external trust",
        cadence: "Every 6h (Microsoft)",
        countLabel: resources.length ? `${tenantCount} policies` : "Ready",
      },
    ];
    if (pack.watch.some((w) => "check" in w)) {
      list.push({
        id: "admin-breakglass",
        title: "Admin & break-glass accounts",
        description: "Watches who holds Global Admin / tier-0 roles and emergency exclusions",
        cadence: "Every 30m",
        countLabel: "Live check",
      });
    }
    return list;
  };

  const roleDefinitionsCount = countOf(["microsoft.entra.roledefinition"]);
  return { groups: workloadGroups(), roleDefinitionsCount };
}

/** Group extracted baseline resources cleanly for approval across all supported M365 workloads. */
export function groupBaselineResources(resources: DriftBaselineResource[]): BaselineResourceGroup[] {
  const buckets: Array<{ id: string; title: string; match: (rt: string) => boolean; defaultOpen: boolean }> = [
    { id: "ca", title: "Sign-in & MFA rules", match: (rt) => rt === "microsoft.entra.conditionalaccesspolicy", defaultOpen: true },
    { id: "locations", title: "Trusted locations", match: (rt) => rt === "microsoft.entra.namedlocationpolicy", defaultOpen: true },
    {
      id: "policies",
      title: "Authentication & tenant policies",
      match: (rt) =>
        [
          "microsoft.entra.authenticationmethodpolicy",
          "microsoft.entra.authenticationstrengthpolicy",
          "microsoft.entra.securitydefaults",
          "microsoft.entra.authorizationpolicy",
          "microsoft.entra.crosstenantaccesspolicyconfigurationdefault",
          "microsoft.entra.externalidentitypolicy",
        ].includes(rt),
      defaultOpen: false,
    },
    { id: "roles", title: "Entra role definitions", match: (rt) => rt === "microsoft.entra.roledefinition", defaultOpen: false },
    { id: "intune-comp", title: "Device compliance", match: (rt) => rt.startsWith("microsoft.intune.devicecompliance"), defaultOpen: true },
    {
      id: "intune-sec",
      title: "Endpoint security & antivirus",
      match: (rt) =>
        rt.startsWith("microsoft.intune.") &&
        !rt.startsWith("microsoft.intune.devicecompliance") &&
        !rt.startsWith("microsoft.intune.appprotection"),
      defaultOpen: true,
    },
    { id: "intune-mam", title: "App protection", match: (rt) => rt.startsWith("microsoft.intune.appprotection"), defaultOpen: true },
    {
      id: "exo-threat",
      title: "Anti-phish, spam & malware",
      match: (rt) =>
        [
          "microsoft.exchange.antiphish",
          "microsoft.exchange.hostedcontentfilter",
          "microsoft.exchange.malwarefilter",
          "microsoft.exchange.safelinks",
          "microsoft.exchange.safeattachment",
          "microsoft.exchange.atp",
        ].some((p) => rt.startsWith(p)),
      defaultOpen: true,
    },
    { id: "exo-flow", title: "Mail flow & transport", match: (rt) => rt.startsWith("microsoft.exchange.transport"), defaultOpen: true },
    {
      id: "exo-domains",
      title: "Domains & DKIM",
      match: (rt) =>
        rt.startsWith("microsoft.exchange.accepteddomain") ||
        rt.startsWith("microsoft.exchange.remotedomain") ||
        rt.startsWith("microsoft.exchange.dkim"),
      defaultOpen: true,
    },
    {
      id: "teams-ext",
      title: "External & guest access",
      match: (rt) => rt.startsWith("microsoft.teams.federation") || rt.startsWith("microsoft.teams.guest"),
      defaultOpen: true,
    },
    {
      id: "teams-meet",
      title: "Meetings & messaging",
      match: (rt) => rt.startsWith("microsoft.teams.meeting") || rt.startsWith("microsoft.teams.messaging"),
      defaultOpen: true,
    },
    { id: "teams-apps", title: "Teams apps", match: (rt) => rt.startsWith("microsoft.teams.app"), defaultOpen: true },
    { id: "purview-dlp", title: "Data loss prevention", match: (rt) => rt.startsWith("microsoft.securityandcompliance.dlp"), defaultOpen: true },
    {
      id: "purview-ret",
      title: "Retention & audit",
      match: (rt) =>
        rt.startsWith("microsoft.securityandcompliance.retention") || rt.startsWith("microsoft.securityandcompliance.audit"),
      defaultOpen: true,
    },
    {
      id: "purview-labels",
      title: "Sensitivity labels & alerts",
      match: (rt) =>
        rt.startsWith("microsoft.securityandcompliance.sensitivitylabel") ||
        rt.startsWith("microsoft.securityandcompliance.labelpolicy") ||
        rt.startsWith("microsoft.securityandcompliance.protectionalert"),
      defaultOpen: true,
    },
  ];

  const out: BaselineResourceGroup[] = [];
  const used = new Set<string>();
  for (const b of buckets) {
    const matched = resources.filter((r) => b.match(r.resourceType));
    for (const r of matched) used.add(`${r.resourceType}:${r.displayName}`);
    if (matched.length > 0) {
      out.push({
        id: b.id,
        title: b.title,
        count: matched.length,
        defaultOpen: b.defaultOpen,
        items: matched.map((r) => ({ displayName: cleanName(r.displayName), resourceType: r.resourceType })),
      });
    }
  }
  const other = resources.filter((r) => !used.has(`${r.resourceType}:${r.displayName}`));
  if (other.length > 0) {
    out.push({
      id: "other",
      title: "Other settings",
      count: other.length,
      defaultOpen: false,
      items: other.map((r) => ({ displayName: cleanName(r.displayName), resourceType: r.resourceType })),
    });
  }
  return out;
}

export const ACTIVE_SNAPSHOT_STATUSES = new Set(["notStarted", "running", "inProgress"]);

export type DriftFailureReason = "limit" | "license" | "permissions" | "role" | "unsupported" | "error";

export interface DriftPackFailure {
  reason: DriftFailureReason;
  badge: string;
  summary: string;
  action: string;
  technical: string;
  at?: string;
}

const UTCM_SP_ID = "03b07b79-c5bc-4b5e-9bfa-13acf4a99998";
const SCOPE_TOKEN_RE = /[A-Za-z]+\.[A-Za-z.]+\.(?:All|Directory|AuthenticationMethod)/g;

/** Translate raw Graph / UTCM snapshot or create errors into calm plain English with next steps. */
export function explainDriftFailure(input: {
  workload: DriftPack["workload"];
  rawError?: string;
  errorDetails?: string[];
}): DriftPackFailure {
  const workloadLabel = DRIFT_WORKLOAD_LABEL[input.workload];
  const parts = [
    input.rawError?.trim() ?? "",
    ...(input.errorDetails ?? []).map((d) => d.trim()),
  ].filter(Boolean);
  const technical = [...new Set(parts)].join("\n").slice(0, 2000) || "Unknown error";

  const limit = technical.match(/daily resource limit of ([\d,.]+)/i);
  if (limit) {
    const count = (raw: string | undefined) => (raw ? String(Math.round(Number(raw.replace(/,/g, "").replace(/\.$/, "")))) : null);
    const used = count(technical.match(/current usage:\s*([\d,.]+)/i)?.[1]);
    const needed = count(technical.match(/requested additional:\s*([\d,.]+)/i)?.[1]);
    return {
      reason: "limit",
      badge: "Daily limit reached",
      summary: "Microsoft isn't monitoring this pack, because it would go over your tenant's daily limit.",
      action:
        `Microsoft monitors up to ${count(limit[1])} settings a day in this tenant` +
        (used && needed ? `. ${used} are in use, and this pack needs ${needed} more` : "") +
        ". Delete a monitor nobody uses in Microsoft 365, such as one from an old Argus, then try again.",
      technical,
    };
  }

  if (
    /licen[cs]e|not entitled|no valid.*(subscription|plan)|subscription.*not found|tenant.*not.*(licensed|enabled)|does not have.*(e5|p2|purview|intune|defender)/i.test(
      technical,
    )
  ) {
    return {
      reason: "license",
      badge: "Missing license",
      summary: `Your tenant doesn't appear to have the Microsoft 365 license required for ${workloadLabel}.`,
      action: `Add an eligible ${workloadLabel} license in Microsoft 365, then retry.`,
      technical,
    };
  }

  const scopeMatches = [...technical.matchAll(/must have one of the following scopes:\s*([^-\n\r"]+)/gi)];
  if (scopeMatches.length > 0 || /Application is not authorized/i.test(technical)) {
    const readScopes = new Set<string>();
    const allScopes = new Set<string>();
    for (const m of scopeMatches) {
      const clause = m[1] ?? "";
      const found = clause.match(SCOPE_TOKEN_RE) ?? [];
      const clauseReads = found.filter((s) => /\.Read\./i.test(s) || /\.Read$/i.test(s));
      for (const s of clauseReads.length > 0 ? clauseReads : found) readScopes.add(s);
      for (const s of found) allScopes.add(s);
    }
    const chosen = readScopes.size > 0 ? [...readScopes] : [...allScopes];
    const scopesList = chosen.length > 0 ? chosen.join(", ") : `${workloadLabel} read scopes`;
    return {
      reason: "permissions",
      badge: "Missing permissions",
      summary: `Microsoft's UTCM service principal is missing ${workloadLabel} read permissions.`,
      action: `Grant ${scopesList} to Microsoft's UTCM service principal (${UTCM_SP_ID}) in Settings → Integrations or Entra, then retry.`,
      technical,
    };
  }

  const unsupportedMatches = [...technical.matchAll(/ResourceType '([^']+)' is not supported/gi)];
  if (unsupportedMatches.length > 0) {
    const types = [...new Set(unsupportedMatches.map((m) => m[1]).filter(Boolean))];
    return {
      reason: "unsupported",
      badge: "Unsupported",
      summary: "Microsoft UTCM doesn't support one or more setting types in this tenant yet.",
      action: `Rejected by Microsoft Graph: ${types.join(", ")}.`,
      technical,
    };
  }

  if (
    /Errors encountered while establishing connection with underlying workload|Access Denied|Forbidden|Unauthorized|Insufficient privileges/i.test(
      technical,
    )
  ) {
    switch (input.workload) {
      case "teams":
        return {
          reason: "role",
          badge: "Needs tenant role",
          summary: "Teams access denied for Microsoft's UTCM service principal.",
          action: `Assign the Teams Reader (or Global Reader) Entra role to UTCM (${UTCM_SP_ID}), then retry.`,
          technical,
        };
      case "exchange":
        return {
          reason: "role",
          badge: "Needs tenant role",
          summary: "Exchange Online couldn't connect for Microsoft's UTCM service principal.",
          action: `Grant Exchange.ManageAsApp and an Exchange read-only RBAC role (e.g. View-Only Configuration) to UTCM (${UTCM_SP_ID}), then retry.`,
          technical,
        };
      case "purview":
        return {
          reason: "role",
          badge: "License or role needed",
          summary: "Purview / Compliance isn't licensed or UTCM lacks read access.",
          action: `Verify this tenant has a Purview license and grant Exchange.ManageAsApp plus a Security & Compliance read-only RBAC role to UTCM (${UTCM_SP_ID}), then retry.`,
          technical,
        };
      case "intune":
        return {
          reason: "role",
          badge: "Missing permissions",
          summary: "Intune access denied for Microsoft's UTCM service principal.",
          action: `Grant DeviceManagementConfiguration.Read.All and DeviceManagementApps.Read.All to UTCM (${UTCM_SP_ID}) and verify an Intune license is active.`,
          technical,
        };
      case "entra":
      default:
        return {
          reason: "role",
          badge: "Missing permissions",
          summary: "Entra ID read access denied for Microsoft's UTCM service principal.",
          action: "Re-run Drift permission setup in Settings → Integrations, then retry.",
          technical,
        };
    }
  }

  const firstLine = input.rawError?.split(/\r?\n/)[0]?.trim() ?? "";
  return {
    reason: "error",
    badge: "Setup failed",
    summary: /\/configurationMonitors\b/i.test(technical)
      ? `Microsoft didn't start monitoring ${workloadLabel}.`
      : `Could not read ${workloadLabel} settings from Microsoft.`,
    action: firstLine ? firstLine.slice(0, 220) : "Check server logs or technical details and try again.",
    technical,
  };
}

/** Format elapsed seconds/minutes since an ISO timestamp for calm progress indicators. */
export function formatElapsedSince(iso: string, nowMs: number): string {
  const start = Date.parse(iso);
  if (Number.isNaN(start)) return "0s";
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

/** On, with saved settings, and with the Microsoft monitor it needs. */
export function isPackWatching(pack: Pick<DriftPackView, "enabled" | "baseline" | "missingMonitor">): boolean {
  return pack.enabled && Boolean(pack.baseline) && !pack.missingMonitor;
}

export interface JobsDriftState {
  configured: boolean;
  lastCheckedAt: string | null;
  packs: DriftPackView[];
  openCountByPack: Record<string, number>;
}

/** Extract active/paused/bootstrapping/failed Drift monitors and open finding counts for /jobs. */
export function toJobsDriftState(overview: DriftOverview): JobsDriftState {
  const packs = overview.packs.filter(
    (p) => p.enabled || p.baseline !== null || Boolean(p.snapshot) || Boolean(p.lastError),
  );
  const openCountByPack: Record<string, number> = {};
  for (const item of overview.items) {
    if (item.status === "open") {
      openCountByPack[item.packId] = (openCountByPack[item.packId] ?? 0) + 1;
    }
  }
  return {
    configured: overview.configured,
    lastCheckedAt: overview.lastCheckedAt,
    packs,
    openCountByPack,
  };
}
