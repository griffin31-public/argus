import { daysAgo } from "./clock";

/**
 * Fake tenants for the automation golden tests. Each scenario gives the policy
 * params and a `read(path)` that answers the automation's GETs (an array for a
 * list call, an object for a single GET, or `fail(...)` to make the call throw).
 * The data is picked to hit every skip, guard and branch in each automation.
 */
export interface AutomationScenario {
  name: string;
  params: Record<string, unknown>;
  read: (path: string) => unknown;
}

export class FakeGraphError extends Error {}
export const fail = (message: string) => () => {
  throw new FakeGraphError(message);
};

const bare = (path: string) => path.split("?")[0];
const g = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const GA = "62e90394-69f5-4237-9190-012177145e10";
const PRA = "e8611ab8-c189-46e8-94e1-60213ab1f814";
const PAA = "7be44c8a-adaf-4e2a-84d6-ab2649e08a13";
const CLOUD_APP = "158c047a-c907-4556-b7ef-446551a6b5f7";
const HYBRID = "8ac3fc64-6eca-42ea-9e69-59f4c7b60eb2";
const CUSTOM_ROLE = "aaaaaaaa-0000-4000-8000-00000000c0de";
const TIER0_DEFAULTS = [GA, PRA, PAA, "194ae4cb-b126-40b2-bd5b-6091b380977d", "b1be1c3e-b65d-4f19-8427-f6fa0d97feb9", "9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3", CLOUD_APP, HYBRID, "8329153b-31d0-4727-b945-745eb3bc5f31", "be2f45a1-457d-42af-a067-6ec1fa63bc45"];
const MS_OWNER = "f8cdef31-a31e-4b4a-93e4-5f571e91255a";
const TENANT = g(9000);

const recent = { lastSignInDateTime: daysAgo(5), lastNonInteractiveSignInDateTime: daysAgo(2) };
const idle = (n: number) => ({ lastSignInDateTime: daysAgo(n), lastNonInteractiveSignInDateTime: daysAgo(n + 1) });

/* ── shared user sets ─────────────────────────────────────────────────── */
const enabledMembers = [
  { id: g(1), userPrincipalName: "active@contoso.example", displayName: "Active", createdDateTime: daysAgo(900), signInActivity: recent, department: "Sales", jobTitle: "Rep" },
  { id: g(2), userPrincipalName: "idle@contoso.example", displayName: "Idle", createdDateTime: daysAgo(900), signInActivity: idle(120), department: "sales ", jobTitle: "Lead" },
  { id: g(3), userPrincipalName: "synced@contoso.example", onPremisesSyncEnabled: true, createdDateTime: daysAgo(900), signInActivity: idle(400), department: "Finance" },
  { id: g(4), userPrincipalName: "VIP@contoso.example", createdDateTime: daysAgo(900), signInActivity: idle(400), department: "Sales" },
  { id: g(5), userPrincipalName: "never-old@contoso.example", createdDateTime: daysAgo(200), department: "Finance" },
  { id: g(6), userPrincipalName: "never-new@contoso.example", createdDateTime: daysAgo(10), department: "Engineering" },
  { id: g(7), userPrincipalName: "boundary@contoso.example", createdDateTime: daysAgo(900), signInActivity: { lastSignInDateTime: daysAgo(90) } },
  { id: "", userPrincipalName: "noid@contoso.example" },
];

const disabledMembers = [
  { id: g(11), userPrincipalName: "gone-long@contoso.example", accountEnabled: false, createdDateTime: daysAgo(900), signInActivity: idle(400) },
  { id: g(12), userPrincipalName: "gone-recent@contoso.example", accountEnabled: false, createdDateTime: daysAgo(900), signInActivity: idle(40) },
  { id: g(13), userPrincipalName: "gone-synced@contoso.example", accountEnabled: false, onPremisesSyncEnabled: true, signInActivity: idle(400) },
  { id: g(14), userPrincipalName: "vip@contoso.example", accountEnabled: false, signInActivity: idle(400) },
];

export const AUTOMATION_SCENARIOS: Record<string, AutomationScenario[]> = {
  "inactive-user-disable": [
    {
      name: "default",
      params: { inactivityDays: 90, excludedUserUpns: ["vip@contoso.example"] },
      read: (p) => (bare(p) === "/users" ? enabledMembers : undefined),
    },
    {
      name: "below-minimum-threshold",
      params: { inactivityDays: 5, excludedUserUpns: [] },
      read: (p) => (bare(p) === "/users" ? enabledMembers : undefined),
    },
    {
      // No sign-in on record is listed for a person, never disabled: no sign-in data, Graph's
      // 0001-01-01 "never", or no creation date. A new account and an excluded one are left out.
      name: "no-sign-in-recorded",
      params: { inactivityDays: 90, excludedUserUpns: ["kiosk@contoso.example"] },
      read: (p) =>
        bare(p) === "/users"
          ? [
              { id: g(161), userPrincipalName: "never@contoso.example", createdDateTime: daysAgo(365), signInActivity: null },
              { id: g(162), userPrincipalName: "never-sentinel@contoso.example", createdDateTime: daysAgo(365), signInActivity: { lastSignInDateTime: "0001-01-01T00:00:00Z", lastNonInteractiveSignInDateTime: null } },
              { id: g(163), userPrincipalName: "no-created@contoso.example" },
              { id: g(164), userPrincipalName: "new-hire@contoso.example", createdDateTime: daysAgo(30) },
              { id: g(165), userPrincipalName: "kiosk@contoso.example", createdDateTime: daysAgo(900) },
              { id: g(166), userPrincipalName: "idle@contoso.example", createdDateTime: daysAgo(900), signInActivity: idle(150) },
            ]
          : undefined,
    },
  ],

  "disabled-user-cleanup": [
    {
      name: "default",
      params: { inactivityDays: 180, excludedUserUpns: ["VIP@contoso.example"] },
      read: (p) => (bare(p) === "/users" ? disabledMembers : undefined),
    },
  ],

  "leaver-offboarding": [
    {
      name: "grace-2-days",
      params: { graceDays: 2, excludedUserUpns: ["vip@contoso.example"] },
      read: (p) =>
        bare(p) === "/users"
          ? [
              { id: g(21), userPrincipalName: "left@contoso.example", employeeLeaveDateTime: daysAgo(5) },
              { id: g(22), userPrincipalName: "leaving@contoso.example", employeeLeaveDateTime: daysAgo(1) },
              { id: g(23), userPrincipalName: "future@contoso.example", employeeLeaveDateTime: daysAgo(-30) },
              { id: g(24), userPrincipalName: "noleave@contoso.example", employeeLeaveDateTime: null },
              { id: g(25), userPrincipalName: "synced-left@contoso.example", onPremisesSyncEnabled: true, employeeLeaveDateTime: daysAgo(50) },
              { id: g(26), userPrincipalName: "vip@contoso.example", employeeLeaveDateTime: daysAgo(50) },
            ]
          : undefined,
    },
  ],

  "stale-b2b-guest-cleanup": (["disable", "delete"] as const).map((mode) => ({
    name: mode,
    params: {
      unredeemedInviteDays: 30,
      inactiveSignInDays: 90,
      remediationAction: mode,
      excludedDomains: ["partner.example"],
      excludedGuestUpns: ["keep@vendor.example"],
    },
    read: (p) =>
      bare(p) === "/users"
        ? [
            { id: g(31), userPrincipalName: "old-invite#EXT#@contoso.example", mail: "old-invite@vendor.example", externalUserState: "PendingAcceptance", externalUserStateChangeDateTime: daysAgo(45), createdDateTime: daysAgo(45), accountEnabled: true },
            { id: g(32), userPrincipalName: "new-invite#EXT#@contoso.example", mail: "new@vendor.example", externalUserState: "PendingAcceptance", createdDateTime: daysAgo(10) },
            { id: g(33), userPrincipalName: "quiet#EXT#@contoso.example", mail: "quiet@vendor.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(200) },
            { id: g(34), userPrincipalName: "busy#EXT#@contoso.example", mail: "busy@vendor.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: recent },
            { id: g(35), userPrincipalName: "off#EXT#@contoso.example", mail: "off@vendor.example", accountEnabled: false, externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            { id: g(36), userPrincipalName: "partner#EXT#@contoso.example", mail: "bob@Partner.example", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            { id: g(37), userPrincipalName: "keep#EXT#@contoso.example", mail: "Keep@vendor.example", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            { id: g(38), displayName: "No Mail Guest", createdDateTime: daysAgo(400) },
            // Allowlist on the home domain from the UPN, even when mail is elsewhere or empty.
            { id: g(39), userPrincipalName: "carol_Partner.example#EXT#@contoso.example", mail: "carol@personal.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            { id: g(40), userPrincipalName: "dave_partner.example#EXT#@contoso.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            // Mail at a partner domain but invited from elsewhere: still skipped, as before.
            { id: g(171), userPrincipalName: "erin_other.example#EXT#@contoso.example", mail: "erin@partner.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(300) },
            // Underscore in the alias: the home domain is after the last one.
            { id: g(172), userPrincipalName: "frank_smith_vendor.example#EXT#@contoso.example", mail: "frank_smith@vendor.example", externalUserState: "Accepted", createdDateTime: daysAgo(400), signInActivity: idle(150) },
            // Accepted, no sign-in recorded (Graph's "never" date): unknown, listed only.
            { id: g(173), userPrincipalName: "silent_vendor.example#EXT#@contoso.example", mail: "silent@vendor.example", externalUserState: "Accepted", externalUserStateChangeDateTime: daysAgo(200), createdDateTime: daysAgo(210), signInActivity: { lastSignInDateTime: "0001-01-01T00:00:00Z" } },
            // Accepted recently with no sign-in yet: too new to list.
            { id: g(174), userPrincipalName: "fresh_vendor.example#EXT#@contoso.example", mail: "fresh@vendor.example", externalUserState: "Accepted", externalUserStateChangeDateTime: daysAgo(20), createdDateTime: daysAgo(25) },
            // Old sign-in but the invitation state is not set: not Accepted, so listed only.
            { id: g(175), userPrincipalName: "legacy_vendor.example#EXT#@contoso.example", mail: "legacy@vendor.example", createdDateTime: daysAgo(900), signInActivity: idle(400) },
            { id: g(176), userPrincipalName: "legacy-off_vendor.example#EXT#@contoso.example", mail: "legacy-off@vendor.example", accountEnabled: false, createdDateTime: daysAgo(900), signInActivity: idle(400) },
          ]
        : undefined,
  })),

  "high-risk-user-containment": [
    { name: "high-confirm", params: { minRiskLevel: "high", confirmCompromised: true, protectedUsers: ["BG@contoso.example", g(44)] } },
    { name: "medium-no-confirm", params: { minRiskLevel: "medium", confirmCompromised: false, protectedUsers: [] } },
  ].map((s) => ({
    ...s,
    read: (p: string) => {
      if (bare(p) === "/identityProtection/riskyUsers")
        return [
          { id: g(41), userPrincipalName: "high@contoso.example", riskLevel: "high", riskState: "atRisk", riskDetail: "adminGeneratedTemporaryPassword" },
          { id: g(42), userPrincipalName: "medium@contoso.example", userDisplayName: "Medium", riskLevel: "Medium", riskState: "atRisk" },
          { id: g(43), userPrincipalName: "bg@contoso.example", riskLevel: "high", riskState: "atRisk" },
          { id: g(44), userPrincipalName: "protected-by-id@contoso.example", riskLevel: "high", riskState: "atRisk" },
          { id: g(45), userPrincipalName: "low@contoso.example", riskLevel: "low", riskState: "atRisk" },
          { id: g(46), riskState: "atRisk" },
        ];
      if (bare(p) === `/users/${g(41)}`) return { id: g(41), accountEnabled: true, signInSessionsValidFromDateTime: daysAgo(30) };
      if (bare(p) === `/users/${g(42)}`) return { id: g(42), accountEnabled: false };
      return undefined;
    },
  })),

  "external-mailbox-forwarding-remediation": (["disable", "delete"] as const).map((mode) => ({
    name: mode,
    params: { allowedExternalDomains: ["Partner.example"], remediationMode: mode, excludedMailboxes: ["ceo@contoso.example"] },
    read: (p) => {
      const b = bare(p);
      if (b === "/organization") return [{ verifiedDomains: [{ name: "contoso.example" }, { name: "Contoso.onmicrosoft.com" }] }];
      if (b === "/users")
        return [
          { id: g(51), userPrincipalName: "alice@contoso.example", mail: "alice@contoso.example", assignedLicenses: [{ skuId: "e3" }] },
          { id: g(52), userPrincipalName: "bob@contoso.example", assignedLicenses: [{ skuId: "e3" }] },
          { id: g(53), userPrincipalName: "unlicensed@contoso.example", assignedLicenses: [] },
          { id: g(54), userPrincipalName: "ceo@contoso.example", assignedLicenses: [{ skuId: "e5" }] },
          { id: g(55), userPrincipalName: "nomailbox@contoso.example", assignedLicenses: [{ skuId: "e3" }] },
        ];
      if (b === `/users/${g(51)}/mailFolders/inbox/messageRules`)
        return [
          { id: "r-ext", displayName: "Fwd to gmail", isEnabled: true, sequence: 2, conditions: { subjectContains: ["invoice"] }, exceptions: { fromAddresses: [] }, actions: { forwardTo: [{ emailAddress: { address: "Thief@Evil.example" } }, { emailAddress: { address: "ok@contoso.example" } }] } },
          { id: "r-int", displayName: "Internal", isEnabled: true, actions: { redirectTo: [{ emailAddress: { address: "team@contoso.onmicrosoft.com" } }] } },
          { id: "r-partner", displayName: "Partner", isEnabled: true, actions: { forwardAsAttachmentTo: [{ emailAddress: { address: "x@partner.example" } }] } },
          { id: "r-off", displayName: "Disabled", isEnabled: false, actions: { forwardTo: [{ emailAddress: { address: "x@evil.example" } }] } },
          { id: "r-noaddr", actions: { forwardTo: [{ emailAddress: { address: "not-an-address" } }, {}] } },
        ];
      if (b === `/users/${g(52)}/mailFolders/inbox/messageRules`)
        return [{ id: "r-redirect", isEnabled: true, actions: { redirectTo: [{ emailAddress: { address: " drop@box.example " } }] } }];
      if (b === `/users/${g(55)}/mailFolders/inbox/messageRules`) return fail("MailboxNotEnabledForRESTAPI");
      return undefined;
    },
  })),

  "risky-workload-identity-containment": [
    { name: "high-confirm", params: { minRiskLevel: "high", confirmCompromised: true, protectedAppIds: ["APP-PROTECTED"] } },
    { name: "medium-no-confirm", params: { minRiskLevel: "medium", confirmCompromised: false, protectedAppIds: [] } },
    { name: "tenant-unreadable", params: {}, noTenant: true },
  ].map(({ noTenant, ...s }) => ({
    ...s,
    read: (p: string) => {
      const b = bare(p);
      if (b === "/organization") return noTenant ? [] : [{ id: TENANT }];
      if (b === "/identityProtection/riskyServicePrincipals")
        return [
          { id: g(61), appId: "app-leaky", displayName: "Leaky", riskLevel: "high", riskState: "atRisk", riskDetail: "adminConfirmedServicePrincipalCompromised" },
          { id: g(62), appId: "app-ms", displayName: "Microsoft Thing", riskLevel: "high", riskState: "atRisk" },
          { id: g(63), appId: "app-protected", riskLevel: "high", riskState: "atRisk" },
          { id: g(64), appId: "app-medium", riskLevel: "medium", riskState: "atRisk" },
          { id: g(65), appId: "app-off", riskLevel: "high", riskState: "atRisk" },
          { id: g(66), appId: "app-low", riskLevel: "low", riskState: "atRisk" },
          { id: g(67), appId: g(1067), displayName: "Payroll sync", riskLevel: "high", riskState: "atRisk", riskDetail: "leakedCredentials" },
          { id: g(68), appId: g(1068), displayName: "Build agent", riskLevel: "high", riskState: "atRisk" },
        ];
      // Third party, with a secret someone added to its service principal in this tenant (and an expired one).
      if (b === `/servicePrincipals/${g(61)}`)
        return {
          id: g(61), appId: "app-leaky", displayName: "Leaky SP", accountEnabled: true, appOwnerOrganizationId: g(7777), servicePrincipalType: "Application",
          passwordCredentials: [{ keyId: "sp-secret-live", displayName: "backdoor", endDateTime: daysAgo(-300) }, { keyId: "sp-secret-old", displayName: "old", endDateTime: daysAgo(30) }],
          keyCredentials: [],
        };
      if (b === `/servicePrincipals/${g(62)}`) return { id: g(62), appOwnerOrganizationId: MS_OWNER, accountEnabled: true, servicePrincipalType: "Application" };
      if (b === `/servicePrincipals/${g(63)}`) return { id: g(63), accountEnabled: true };
      if (b === `/servicePrincipals/${g(64)}`) return { id: g(64), accountEnabled: true, appOwnerOrganizationId: g(7777), servicePrincipalType: "Application" };
      if (b === `/servicePrincipals/${g(65)}`) return { id: g(65), displayName: "Already off", accountEnabled: false, appOwnerOrganizationId: g(7777), servicePrincipalType: "Application" };
      // Our own app: its credentials are read from the app registration.
      if (b === `/servicePrincipals/${g(67)}`) return { id: g(67), appId: g(1067), displayName: "Payroll sync", accountEnabled: true, appOwnerOrganizationId: TENANT.toUpperCase(), servicePrincipalType: "Application", passwordCredentials: [], keyCredentials: [] };
      if (b === `/applications(appId='${g(1067)}')`)
        return {
          id: "app-obj-67",
          displayName: "Payroll sync",
          passwordCredentials: [
            { keyId: "secret-live", displayName: "prod", endDateTime: daysAgo(-90) },
            { keyId: "secret-expired", displayName: "2024", endDateTime: daysAgo(200) },
            { keyId: "secret-no-end", displayName: "" },
          ],
          keyCredentials: [
            { keyId: "cert-verify", displayName: "CN=payroll", usage: "Verify", type: "AsymmetricX509Cert", endDateTime: daysAgo(-400) },
            { keyId: "cert-sign", displayName: "CN=saml", usage: "Sign", type: "AsymmetricX509Cert", endDateTime: daysAgo(-400) },
          ],
        };
      // Our own app whose registration can't be read: reported, never silently empty.
      if (b === `/servicePrincipals/${g(68)}`) return { id: g(68), appId: g(1068), displayName: "Build agent", accountEnabled: true, appOwnerOrganizationId: TENANT, servicePrincipalType: "Application" };
      if (b === `/applications(appId='${g(1068)}')`) return fail("Request_ResourceNotFound");
      return undefined;
    },
  })),

  "risky-oauth-consent-revocation": [
    { name: "user-consent-only", params: { onlyUserConsented: true, approvedClientAppIds: ["APP-APPROVED"] } },
    { name: "all-consents", params: { onlyUserConsented: false, approvedClientAppIds: [], highRiskScopes: ["Mail.Send"] } },
  ].map((s) => ({
    ...s,
    read: (p: string) => {
      const b = bare(p);
      if (b === "/organization") return [{ id: TENANT }];
      if (b === "/oauth2PermissionGrants")
        return [
          { id: "gr-1", clientId: "sp-phish", consentType: "Principal", principalId: g(1), resourceId: "sp-graph", scope: " Mail.ReadWrite  mail.send offline_access " },
          { id: "gr-2", clientId: "sp-phish", consentType: "AllPrincipals", principalId: null, resourceId: "sp-graph", scope: "Mail.Send" },
          { id: "gr-3", clientId: "sp-verified", consentType: "Principal", principalId: g(2), resourceId: "sp-graph", scope: "Files.ReadWrite.All" },
          { id: "gr-4", clientId: "sp-ms", consentType: "Principal", principalId: g(2), resourceId: "sp-graph", scope: "Mail.Send" },
          { id: "gr-5", clientId: "sp-own", consentType: "Principal", principalId: g(2), resourceId: "sp-graph", scope: "Mail.Send" },
          { id: "gr-6", clientId: "sp-approved", consentType: "Principal", principalId: g(2), resourceId: "sp-graph", scope: "Mail.Send" },
          { id: "gr-7", clientId: "sp-gone", consentType: "Principal", principalId: g(3), resourceId: "sp-graph", scope: "Sites.ReadWrite.All Mail.Send" },
          { id: "gr-8", clientId: "sp-phish", consentType: "Principal", principalId: g(4), resourceId: "sp-graph", scope: "User.Read" },
          { id: "", clientId: "sp-phish", scope: "Mail.Send" },
          // The API can't be read: reported (both grants, the second from the read cache), never revoked.
          { id: "gr-9", clientId: "sp-phish", consentType: "Principal", principalId: g(5), resourceId: "sp-broken", scope: "Mail.Send" },
          { id: "gr-10", clientId: "sp-phish", consentType: "Principal", principalId: g(6), resourceId: "sp-broken", scope: "Mail.Send" },
          // Same unreadable API, but a Microsoft client: nothing to report.
          { id: "gr-11", clientId: "sp-ms", consentType: "Principal", principalId: g(6), resourceId: "sp-broken", scope: "Mail.Send" },
        ];
      // App-only permissions: the APIs, then who holds their app roles.
      if (b === "/servicePrincipals")
        return [
          {
            id: "sp-graph",
            appId: "00000003-0000-0000-c000-000000000000",
            displayName: "Microsoft Graph",
            appRoles: [
              { id: "r-mail-read", value: "Mail.Read" },
              { id: "r-files-read", value: "Files.Read.All" },
              { id: "r-mail-send", value: "Mail.Send" },
              { id: "r-user-read", value: "User.Read.All" },
              { id: "r-sites-read", value: "Sites.Read.All" },
            ],
          },
          { id: "sp-exo", appId: "00000002-0000-0ff1-ce00-000000000000", displayName: "Office 365 Exchange Online", appRoles: [{ id: "r-full", value: "full_access_as_app" }] },
        ];
      if (b === "/servicePrincipals/sp-graph/appRoleAssignedTo")
        return [
          { id: "ara-1", appRoleId: "r-mail-read", principalId: "sp-phish", principalType: "ServicePrincipal", principalDisplayName: "Free PDF Tool", createdDateTime: daysAgo(12) },
          { id: "ara-2", appRoleId: "r-files-read", principalId: "sp-verified", principalType: "ServicePrincipal" },
          { id: "ara-3", appRoleId: "r-mail-send", principalId: "sp-own", principalType: "ServicePrincipal" },
          { id: "ara-4", appRoleId: "r-user-read", principalId: "sp-phish", principalType: "ServicePrincipal" },
          { id: "ara-5", appRoleId: "r-mail-read", principalId: g(1), principalType: "User" },
          { id: "ara-6", appRoleId: "r-sites-read", principalId: "sp-gone", principalType: "ServicePrincipal", principalDisplayName: "Gone App" },
          { id: "ara-7", appRoleId: "R-MAIL-READ", principalId: "sp-approved", principalType: "ServicePrincipal" },
          { id: "ara-8", appRoleId: "r-mail-read", principalId: "sp-ms", principalType: "ServicePrincipal" },
          { id: "ara-9", appRoleId: "r-unknown", principalId: "sp-phish", principalType: "ServicePrincipal" },
        ];
      if (b === "/servicePrincipals/sp-exo/appRoleAssignedTo") return fail("Graph 503: service unavailable");
      if (b === "/servicePrincipals/sp-broken") return fail("Graph 500: transient");
      if (b === "/servicePrincipals/sp-graph") return { id: "sp-graph", appId: "00000003-0000-0000-c000-000000000000", displayName: "Microsoft Graph" };
      if (b === "/servicePrincipals/sp-phish") return { appId: "app-phish", displayName: "Free PDF Tool", appOwnerOrganizationId: g(8888), verifiedPublisher: { verifiedPublisherId: null } };
      if (b === "/servicePrincipals/sp-verified") return { appId: "app-v", displayName: "Verified", appOwnerOrganizationId: g(8889), verifiedPublisher: { verifiedPublisherId: "123" } };
      if (b === "/servicePrincipals/sp-ms") return { appId: "app-ms", appOwnerOrganizationId: MS_OWNER };
      if (b === "/servicePrincipals/sp-own") return { appId: "app-own", appOwnerOrganizationId: TENANT };
      if (b === "/servicePrincipals/sp-approved") return { appId: "app-approved", appOwnerOrganizationId: g(8890) };
      if (b === "/servicePrincipals/sp-gone") return fail("Request_ResourceNotFound");
      return undefined;
    },
  })),

  "tenant-authorization-policy-guardrail": [
    {
      name: "drifted",
      params: { allowedToCreateApps: false, allowedToCreateTenants: false, allowInvitesFrom: "adminsAndGuestInviters", blockMsolPowerShell: true },
      read: (p) =>
        bare(p) === "/policies/authorizationPolicy"
          ? { id: "authorizationPolicy", allowInvitesFrom: "everyone", defaultUserRolePermissions: { allowedToCreateApps: true, allowedToCreateTenants: false, allowedToCreateSecurityGroups: true, allowedToReadOtherUsers: true, permissionGrantPoliciesAssigned: ["ManagePermissionGrantsForSelf.microsoft-user-default-legacy"] } }
          : undefined,
    },
    {
      name: "compliant",
      params: { allowedToCreateApps: false, allowedToCreateTenants: false, allowInvitesFrom: "none", blockMsolPowerShell: false },
      read: (p) =>
        bare(p) === "/policies/authorizationPolicy"
          ? { id: "authorizationPolicy", allowInvitesFrom: "none", blockMsolPowerShell: false, defaultUserRolePermissions: { allowedToCreateApps: false, allowedToCreateTenants: false } }
          : undefined,
    },
  ],

  "disabled-user-license-group-reclaim": [true, false].map((removeGroups) => ({
    name: removeGroups ? "licenses-and-groups" : "licenses-only",
    params: { protectedSkuPartNumbers: ["exchangearchive_addon"], removeGroupMemberships: removeGroups, excludedUserUpns: ["Keep@contoso.example"] },
    read: (p) => {
      const b = bare(p);
      if (b === "/subscribedSkus")
        return [
          { skuId: "SKU-E5", skuPartNumber: "SPE_E5" },
          { skuId: "sku-arch", skuPartNumber: "EXCHANGEARCHIVE_ADDON" },
          { skuId: "sku-grp", skuPartNumber: "VISIOCLIENT" },
          { skuId: "sku-nopart" },
        ];
      if (b === "/users")
        return [
          { id: g(71), userPrincipalName: "leaver@contoso.example", assignedLicenses: [{ skuId: "sku-e5", disabledPlans: ["plan-x"] }, { skuId: "sku-arch" }, { skuId: "sku-grp" }, { skuId: "sku-nopart" }], licenseAssignmentStates: [{ skuId: "sku-grp", assignedByGroup: "grp-lic" }, { skuId: "sku-e5", assignedByGroup: null }] },
          { id: g(72), displayName: "Groups Only", assignedLicenses: [] },
          { id: g(73), userPrincipalName: "keep@contoso.example", assignedLicenses: [{ skuId: "sku-e5" }] },
          { id: g(74), userPrincipalName: "clean@contoso.example", assignedLicenses: [{ skuId: "sku-arch" }] },
        ];
      if (b === `/users/${g(71)}/memberOf/microsoft.graph.group`)
        return [
          { id: "grp-a", displayName: "Project A", groupTypes: [] },
          { id: "grp-dyn", displayName: "All Sales", groupTypes: ["DynamicMembership"] },
          { id: "grp-sync", displayName: "AD Group", onPremisesSyncEnabled: true },
          { id: "grp-role", displayName: "Admins", isAssignableToRole: true },
          { id: "grp-b", groupTypes: ["Unified"] },
        ];
      if (b === `/users/${g(72)}/memberOf/microsoft.graph.group`) return [{ id: "grp-c", displayName: "Old Team" }];
      if (b.endsWith("/memberOf/microsoft.graph.group")) return [];
      return undefined;
    },
  })),

  "dormant-user-license-reclaim": [
    {
      name: "default",
      params: { inactivityDays: 60, targetSkuPartNumbers: ["microsoft_365_copilot", "VISIOCLIENT"], excludedUserUpns: ["vip@contoso.example"] },
      read: (p) => {
        const b = bare(p);
        if (b === "/subscribedSkus")
          return [
            { skuId: "SKU-COP", skuPartNumber: "Microsoft_365_Copilot" },
            { skuId: "sku-visio", skuPartNumber: "VISIOCLIENT" },
            { skuId: "sku-e5", skuPartNumber: "SPE_E5" },
          ];
        if (b === "/users")
          return [
            { id: g(81), userPrincipalName: "dormant@contoso.example", createdDateTime: daysAgo(900), signInActivity: idle(100), assignedLicenses: [{ skuId: "sku-cop", disabledPlans: ["p1"] }, { skuId: "sku-e5" }, { skuId: "sku-visio" }], licenseAssignmentStates: [{ skuId: "sku-visio", assignedByGroup: "grp" }] },
            { id: g(82), userPrincipalName: "active@contoso.example", createdDateTime: daysAgo(900), signInActivity: recent, assignedLicenses: [{ skuId: "sku-cop" }] },
            { id: g(83), userPrincipalName: "vip@contoso.example", signInActivity: idle(300), assignedLicenses: [{ skuId: "sku-cop" }] },
            { id: g(84), userPrincipalName: "e5only@contoso.example", signInActivity: idle(300), assignedLicenses: [{ skuId: "sku-e5" }] },
            { id: g(85), userPrincipalName: "nodates@contoso.example", assignedLicenses: [{ skuId: "sku-visio" }] },
          ];
        return undefined;
      },
    },
    {
      name: "no-target-skus-in-tenant",
      params: { inactivityDays: 60, targetSkuPartNumbers: ["PROJECTPROFESSIONAL"] },
      read: (p) => (bare(p) === "/subscribedSkus" ? [{ skuId: "sku-e5", skuPartNumber: "SPE_E5" }] : undefined),
    },
  ],

  "privileged-role-drift-guard": (() => {
    const assignments = [
      { id: "ra-1", principalId: g(91), roleDefinitionId: GA, directoryScopeId: "/", principal: { userPrincipalName: "approved-ga@contoso.example" } },
      { id: "ra-2", principalId: g(92), roleDefinitionId: GA, principal: { displayName: "Rogue GA" } },
      { id: "ra-3", principalId: g(93), roleDefinitionId: PRA.toUpperCase(), directoryScopeId: "/administrativeUnits/au1" },
      { id: "ra-4", principalId: g(94), roleDefinitionId: "88d8e3e3-8f55-4a1e-953a-9b9898b8876b" },
      { id: "ra-5", principalId: g(91), roleDefinitionId: PRA },
    ];
    const read = (p: string) => (bare(p) === "/roleManagement/directory/roleAssignments" ? assignments : undefined);
    return [
      { name: "approved-ga-present", params: { approvedPrincipalIds: [g(91).toUpperCase()] }, read },
      { name: "no-approved-list", params: { approvedPrincipalIds: [] }, read },
      { name: "no-approved-ga-left", params: { approvedPrincipalIds: [g(93)], monitoredRoleTemplateIds: [GA, PRA] }, read },
      {
        // New default privileged roles removed by name, a custom monitored role shown by its template ID,
        // and PIM-eligible assignments reported (never removed): unapproved, approved, through a
        // group, and on a role that is not monitored.
        name: "tier0-and-pim-eligible",
        params: { approvedPrincipalIds: [g(91), g(92), g(95)], monitoredRoleTemplateIds: [...TIER0_DEFAULTS, CUSTOM_ROLE] },
        read: (p: string) => {
          const b = bare(p);
          if (b === "/roleManagement/directory/roleAssignments")
            return [
              { id: "ra-1", principalId: g(91), roleDefinitionId: GA, directoryScopeId: "/" },
              { id: "ra-2", principalId: g(92), roleDefinitionId: GA, directoryScopeId: "/" },
              { id: "ra-6", principalId: g(96), roleDefinitionId: PAA, directoryScopeId: "/", principal: { userPrincipalName: "helpdesk-lead@contoso.example" } },
              { id: "ra-7", principalId: g(97), roleDefinitionId: HYBRID, directoryScopeId: "/", principal: { displayName: "Sync Service" } },
              { id: "ra-8", principalId: g(98), roleDefinitionId: CUSTOM_ROLE, directoryScopeId: "/" },
            ];
          if (b === "/roleManagement/directory/roleEligibilityScheduleInstances")
            return [
              { id: "el-1", principalId: g(99), roleDefinitionId: CLOUD_APP, directoryScopeId: "/", memberType: "Direct", endDateTime: null, principal: { userPrincipalName: "contractor@contoso.example" } },
              { id: "el-2", principalId: g(95), roleDefinitionId: GA, directoryScopeId: "/", memberType: "Direct", endDateTime: "2027-03-01T00:00:00Z" },
              { id: "el-3", principalId: g(100), roleDefinitionId: PRA, directoryScopeId: "/", memberType: "Group", endDateTime: null },
              { id: "el-4", principalId: g(101), roleDefinitionId: "88d8e3e3-8f55-4a1e-953a-9b9898b8876b", directoryScopeId: "/", memberType: "Direct" },
              { id: "el-5", principalId: g(102), roleDefinitionId: GA.toUpperCase(), directoryScopeId: "/administrativeUnits/au1", memberType: "Direct", endDateTime: "2027-01-15T00:00:00Z", principal: { displayName: "Eligible Group" } },
            ];
          return undefined;
        },
      },
      {
        name: "all-approved",
        params: { approvedPrincipalIds: [g(91), g(92), g(93)] },
        read: (p: string) =>
          bare(p) === "/roleManagement/directory/roleAssignments"
            ? [
                { id: "ra-1", principalId: g(91), roleDefinitionId: GA, directoryScopeId: "/", principal: { userPrincipalName: "approved-ga@contoso.example" } },
                { id: "ra-2", principalId: g(92), roleDefinitionId: GA, principal: { displayName: "Second GA" } },
                { id: "ra-5", principalId: g(91), roleDefinitionId: PRA },
              ]
            : undefined,
      },
    ];
  })(),

  "expired-app-secret-hygiene": [
    { name: "with-fallback-owner", params: { expiredGraceDays: 14, fallbackOwnerUserId: g(100), excludedAppIds: ["APP-EXCLUDED"] } },
    { name: "no-fallback-owner", params: { expiredGraceDays: 14, fallbackOwnerUserId: "not-a-guid" } },
  ].map((s) => ({
    ...s,
    read: (p: string) =>
      bare(p) === "/applications"
        ? [
            { id: "obj-1", appId: "app-1", displayName: "Payroll", passwordCredentials: [{ keyId: "key-old-0000", displayName: "old", endDateTime: daysAgo(30) }, { keyId: "key-grace", endDateTime: daysAgo(3) }, { keyId: "key-live", endDateTime: daysAgo(-60) }, { keyId: "key-nodate" }, { endDateTime: daysAgo(100) }], owners: [{ id: g(1) }] },
            { id: "obj-2", appId: "app-2", displayName: "Orphan", passwordCredentials: [{ keyId: "abcdef1234567890", endDateTime: daysAgo(14) }], owners: [] },
            { id: "obj-3", appId: "app-excluded", displayName: "Excluded", passwordCredentials: [{ keyId: "k", endDateTime: daysAgo(400) }] },
            { id: "obj-4", appId: "app-4" },
            { id: "", appId: "app-noid" },
          ]
        : bare(p) === `/users/${g(100)}`
          ? { id: g(100), userPrincipalName: "custodian@contoso.example", accountEnabled: true, userType: "Member" }
          : undefined,
  })),

  "ownerless-m365-group-remediation": (() => {
    const baseRead = (p: string) => {
      const b = bare(p);
      if (b === "/groups")
        return [
          { id: "grp-orphan", displayName: "Orphan Team", owners: [] },
          { id: "grp-disabled-owner", mail: "dis@contoso.example", owners: [{ id: g(111), accountEnabled: false }] },
          { id: "grp-owned", displayName: "Owned", owners: [{ id: g(112), accountEnabled: true }] },
          { id: "grp-unknown-owner-state", displayName: "Owner state unknown", owners: [{ id: g(113) }] },
          { id: "grp-excluded", displayName: "Excluded", owners: [] },
          { id: "grp-no-members", displayName: "Nobody", owners: [] },
        ];
      if (b === `/users/${g(110)}`) return { id: g(110), userPrincipalName: "custodian@contoso.example", accountEnabled: true, userType: "Member" };
      if (b === "/groups/grp-orphan/members")
        return [
          { id: g(114), userPrincipalName: "guest#EXT#@contoso.example", accountEnabled: true, userType: "Guest" },
          { id: g(115), userPrincipalName: "off@contoso.example", accountEnabled: false, userType: "Member" },
          { id: g(116), userPrincipalName: "steward@contoso.example", accountEnabled: true, userType: "Member" },
        ];
      if (b.endsWith("/members")) return [];
      return undefined;
    };
    const withGroups = (groups: unknown[], members: Record<string, unknown[]> = {}) => (p: string) => {
      const b = bare(p);
      if (b === "/groups") return groups;
      if (b === `/users/${g(110)}`) return { id: g(110), userPrincipalName: "custodian@contoso.example", accountEnabled: true, userType: "Member" };
      for (const [groupId, rows] of Object.entries(members)) if (b === `/groups/${groupId}/members`) return rows;
      if (b.endsWith("/members")) return [];
      return undefined;
    };
    return [
      { name: "fallback-only", params: { fallbackOwnerUserId: g(110), promoteActiveMemberFirst: false, excludedGroupIds: ["GRP-EXCLUDED"] }, read: baseRead },
      { name: "promote-member", params: { fallbackOwnerUserId: g(110), promoteActiveMemberFirst: true }, read: baseRead },
      { name: "unconfigured", params: { fallbackOwnerUserId: "", promoteActiveMemberFirst: false }, read: baseRead },
      {
        // Verified ownerless, promotion on, but the only member is a guest: no candidate exists.
        name: "promote-no-candidate",
        params: { fallbackOwnerUserId: "", promoteActiveMemberFirst: true },
        read: withGroups(
          [
            { id: "grp-orphan", displayName: "Orphan Team", owners: [] },
            { id: "grp-owned", displayName: "Owned", owners: [{ id: g(112), accountEnabled: true }] },
          ],
          { "grp-orphan": [{ id: g(114), userPrincipalName: "guest#EXT#@contoso.example", accountEnabled: true, userType: "Guest" }] },
        ),
      },
      {
        name: "all-owned",
        params: { fallbackOwnerUserId: g(110), promoteActiveMemberFirst: true },
        read: withGroups([
          { id: "grp-owned", displayName: "Owned", owners: [{ id: g(112), accountEnabled: true }] },
          { id: "grp-also-owned", displayName: "Also Owned", owners: [{ id: g(113), accountEnabled: true }] },
        ]),
      },
    ];
  })(),

  "stale-device-hygiene": (() => {
    const managed = [
      { id: "md-stale", deviceName: "OLD-PC", operatingSystem: "Windows", lastSyncDateTime: daysAgo(120), userPrincipalName: "a@contoso.example" },
      { id: "md-fresh", deviceName: "NEW-PC", lastSyncDateTime: daysAgo(3) },
      { id: "md-excluded", deviceName: "Kiosk-01", lastSyncDateTime: daysAgo(400) },
      { id: "md-nosync", deviceName: "NOSYNC" },
    ];
    const entra = [
      { id: "dev-stale", deviceId: "d1", displayName: "OLD-PC", operatingSystem: "Windows", approximateLastSignInDateTime: daysAgo(400), physicalIds: [] },
      { id: "dev-autopilot", displayName: "AP-1", approximateLastSignInDateTime: daysAgo(400), physicalIds: ["[ZTDID]:abc"] },
      { id: "dev-synced", displayName: "AD-PC", approximateLastSignInDateTime: daysAgo(400), onPremisesSyncEnabled: true },
      { id: "dev-fresh", displayName: "NEW-PC", approximateLastSignInDateTime: daysAgo(10) },
      { id: "dev-excluded", displayName: "KIOSK-01", approximateLastSignInDateTime: daysAgo(400) },
    ];
    return [
      { name: "default", params: { retireIntuneAfterDays: 90, deleteEntraAfterDays: 180, excludedDeviceNames: ["kiosk-01"] }, read: (p: string) => (bare(p) === "/deviceManagement/managedDevices" ? managed : bare(p) === "/devices" ? entra : undefined) },
      { name: "no-intune-license", params: { retireIntuneAfterDays: 90, deleteEntraAfterDays: 180 }, read: (p: string) => (bare(p) === "/deviceManagement/managedDevices" ? fail("Forbidden") : bare(p) === "/devices" ? entra : undefined) },
      { name: "thresholds-too-low", params: { retireIntuneAfterDays: 10, deleteEntraAfterDays: 30 }, read: (p: string) => (bare(p) === "/deviceManagement/managedDevices" ? managed : bare(p) === "/devices" ? entra : undefined) },
    ];
  })(),

  "joiner-mover-group-sync": (() => {
    const SALES = g(121);
    const FIN = g(122);
    const read = (p: string) => {
      const b = bare(p);
      if (b === "/users") return enabledMembers.filter((u) => u.id);
      if (b === `/groups/${SALES}`) return { id: SALES, displayName: "Sales Team", groupTypes: [] };
      if (b === `/groups/${FIN}`) return { id: FIN, displayName: "Finance", groupTypes: ["Unified"], onPremisesSyncEnabled: null };
      if (b === `/groups/${SALES}/members`) return [{ id: g(1) }, { id: g(5) }, { id: g(999) }];
      if (b === `/groups/${FIN}/members`) return [];
      return undefined;
    };
    return [
      { name: "add-and-remove", params: { rules: [`department=Sales => ${SALES.toUpperCase()}`, `jobTitle = Lead => ${SALES}`, `Department=finance => ${FIN}`], removeNonMatching: true, excludedUserUpns: ["vip@contoso.example"] }, read },
      { name: "add-only", params: { rules: [`department=Sales => ${SALES}`], removeNonMatching: false }, read },
      { name: "bad-rule", params: { rules: ["manager=Bob => not-a-guid"] }, read },
      { name: "dynamic-group-refused", params: { rules: [`department=Sales => ${g(123)}`] }, read: (p: string) => (bare(p) === `/groups/${g(123)}` ? { id: g(123), groupTypes: ["DynamicMembership"] } : read(p)) },
    ];
  })(),

  "unsupported-os-lifecycle": (() => {
    const GROUP = g(131);
    const read = (p: string) => {
      const b = bare(p);
      if (b === `/groups/${GROUP}`) return { id: GROUP, displayName: "Unsupported OS", groupTypes: [] };
      if (b === "/deviceManagement/managedDevices")
        return [
          { id: "md-w10", deviceName: "W10", operatingSystem: "Windows", osVersion: "10.0.19045.4529", azureADDeviceId: "AAD-1" },
          { id: "md-w11", deviceName: "W11", operatingSystem: "Windows", osVersion: "10.0.22631.1", azureADDeviceId: "aad-2" },
          { id: "md-ios", deviceName: "IPAD", operatingSystem: "iPadOS", osVersion: "16.7", azureADDeviceId: "aad-3" },
          { id: "md-mac", deviceName: "MAC", operatingSystem: "macOS", osVersion: "14.0", azureADDeviceId: "aad-4" },
          { id: "md-and", deviceName: "PIXEL", operatingSystem: "Android", osVersion: "12", azureADDeviceId: "aad-5" },
          { id: "md-linux", deviceName: "LNX", operatingSystem: "Linux", osVersion: "6.1", azureADDeviceId: "aad-6" },
          { id: "md-noaad", deviceName: "NOAAD", operatingSystem: "Windows", osVersion: "10.0.10240" },
          { id: "md-nover", deviceName: "NOVER", operatingSystem: "Windows", azureADDeviceId: "aad-7" },
          { id: "md-24h2", deviceName: "W11-24H2", operatingSystem: "Windows", osVersion: "10.0.26100.2033", azureADDeviceId: "aad-8" },
          // Intune's all-zero id: the device is not registered in Entra ID.
          { id: "md-byod", deviceName: "BYOD", operatingSystem: "Android", osVersion: "14", azureADDeviceId: "00000000-0000-0000-0000-000000000000" },
        ];
      if (b === "/devices")
        return [
          { id: "obj-1", deviceId: "aad-1" },
          { id: "obj-2", deviceId: "aad-2" },
          { id: "obj-3", deviceId: "aad-3" },
          { id: "obj-4", deviceId: "aad-4" },
          { id: "obj-5", deviceId: "aad-5" },
          { id: "obj-6", deviceId: "aad-6" },
          { id: "obj-8", deviceId: "aad-8" },
          { id: "obj-orphan" },
        ];
      if (b === `/groups/${GROUP}/members`) return [{ id: "obj-2" }, { id: "obj-5" }, { id: "obj-unknown" }];
      return undefined;
    };
    return [
      { name: "default", params: { targetGroupId: GROUP.toUpperCase(), minWindowsVersion: "10.0.22000", minIosVersion: "17.0", minMacosVersion: "14.0", minAndroidVersion: "" }, read },
      { name: "no-group", params: { targetGroupId: " " }, read },
      // The catalog defaults: Windows 11 23H2 (10.0.22631) is now below the floor.
      { name: "catalog-defaults", params: { targetGroupId: GROUP }, read },
    ];
  })(),

  "break-glass-ca-exclusion-guardrail": (() => {
    const BG_ID = g(141);
    const BG_GROUP = g(142);
    const read = (p: string) => {
      const b = bare(p);
      if (b === "/users/bg01%40contoso.example") return { id: g(143), userPrincipalName: "bg01@contoso.example" };
      if (b === "/users/missing%40contoso.example") return {};
      if (b === `/users/${BG_ID}`) return { id: BG_ID, userPrincipalName: "bg00@contoso.example" };
      if (b === `/groups/${BG_GROUP}/members`) return [{ id: BG_ID }, { id: g(143) }];
      if (b === "/identity/conditionalAccess/policies")
        return [
          { id: "pol-all", displayName: "Require MFA for all", state: "enabled", conditions: { users: { includeUsers: ["All"], excludeUsers: [g(143)], includeGroups: [], excludeGroups: [], includeRoles: [], excludeRoles: [] } } },
          { id: "pol-report", displayName: "Report-only block legacy", state: "enabledForReportingButNotEnforced", conditions: { users: { includeUsers: ["All"], excludeRoles: ["role-x"], includeGuestsOrExternalUsers: { guestOrExternalUserTypes: "b2bCollaborationGuest" } } } },
          { id: "pol-off", displayName: "Disabled", state: "disabled", conditions: { users: { includeUsers: ["All"] } } },
          { id: "POL-IGNORED", displayName: "Ignored", state: "enabled", conditions: { users: { includeUsers: ["All"] } } },
          { id: "pol-workload", displayName: "Workload only", state: "enabled", conditions: { users: { includeUsers: [], includeGroups: [], includeRoles: [] } } },
          { id: "pol-only-bg", displayName: "Only targets BG", state: "enabled", conditions: { users: { includeUsers: [BG_ID.toUpperCase(), g(143)] } } },
          { id: "pol-done", displayName: "Already excluded", state: "enabled", conditions: { users: { includeGroups: ["grp-staff"], excludeUsers: [BG_ID, g(143)], excludeGroups: [BG_GROUP.toUpperCase()] } } },
          { id: "pol-nocond", displayName: "No user conditions", state: "enabled", conditions: {} },
        ];
      return undefined;
    };
    return [
      { name: "with-report-only", params: { breakGlassUsers: [BG_ID, "bg01@contoso.example"], breakGlassGroups: [BG_GROUP, "not-a-guid"], includeReportOnlyPolicies: true, ignoredPolicyIds: ["pol-ignored"] }, read },
      { name: "enabled-only", params: { breakGlassUsers: [BG_ID, "bg01@contoso.example"], breakGlassGroups: [], includeReportOnlyPolicies: false, ignoredPolicyIds: [] }, read },
      { name: "one-user", params: { breakGlassUsers: [BG_ID], breakGlassGroups: [] }, read },
      { name: "unknown-user", params: { breakGlassUsers: [BG_ID, "missing@contoso.example"], breakGlassGroups: [] }, read },
      { name: "unconfigured", params: { breakGlassUsers: [], breakGlassGroups: ["not-a-guid"] }, read },
    ];
  })(),

  "ca-baseline-and-named-location-guardrail": (() => {
    const P1 = g(151);
    const P2 = g(152);
    const LOC = g(153);
    const read = (p: string) => {
      const b = bare(p);
      if (b === `/identity/conditionalAccess/policies/${P1}`) return { id: P1, displayName: "Block legacy auth", state: "enabled" };
      if (b === `/identity/conditionalAccess/policies/${P2}`) return { id: P2, displayName: "Require MFA admins", state: "enabledForReportingButNotEnforced" };
      if (b === `/identity/conditionalAccess/namedLocations/${LOC}`)
        return { id: LOC, displayName: "HQ", isTrusted: false, ipRanges: [{ "@odata.type": "#microsoft.graph.iPv4CidrRange", cidrAddress: "198.51.100.0/24" }, { cidrAddress: " " }] };
      return undefined;
    };
    return [
      { name: "drifted", params: { enforcedEnabledPolicyIds: [P1, P2, "not-a-guid"], namedLocationId: ` ${LOC} `, approvedCidrs: ["203.0.113.0/24", "2001:db8::/32", "203.0.113.0/24"] }, read },
      { name: "location-matches", params: { enforcedEnabledPolicyIds: [P1], namedLocationId: LOC, approvedCidrs: ["198.51.100.0/24"] }, read: (p: string) => (bare(p) === `/identity/conditionalAccess/namedLocations/${LOC}` ? { id: LOC, isTrusted: true, ipRanges: [{ cidrAddress: "198.51.100.0/24" }] } : read(p)) },
      { name: "unconfigured", params: { enforcedEnabledPolicyIds: [], namedLocationId: "", approvedCidrs: [] }, read },
    ];
  })(),
};
