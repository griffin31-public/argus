import { expect, test, describe } from "bun:test";
import {
  parseAdminConsentReturn,
  authorizeOutcome,
  consentReturnOutcome,
  hasBootstrapScopes,
  BOOTSTRAP_SCOPES,
  buildConsentSetupSnippet,
  buildAdminAuthorizeUrl,
  isAlreadyAssignedError,
  DELEGATED_ADMIN_SCOPES,
  GRAPH_RESOURCE_APP_ID,
} from "../src/lib/graph-consent";

describe("parseAdminConsentReturn (Phase 2 redirect handling)", () => {
  test("success: admin_consent=True yields status success + tenant", () => {
    const r = parseAdminConsentReturn(new URLSearchParams("admin_consent=True&tenant=t-123"));
    expect(r).toEqual({ status: "success", tenant: "t-123" });
  });

  test("success is case-insensitive on the consent flag", () => {
    expect(parseAdminConsentReturn(new URLSearchParams("admin_consent=true")).status).toBe("success");
  });

  test("error: surfaces error + description", () => {
    const r = parseAdminConsentReturn(new URLSearchParams("error=access_denied&error_description=User+declined"));
    expect(r.status).toBe("error");
    expect(r.error).toBe("access_denied");
    expect(r.errorDescription).toBe("User declined");
  });

  test("error wins even if admin_consent is also present", () => {
    const r = parseAdminConsentReturn(new URLSearchParams("admin_consent=True&error=bad"));
    expect(r.status).toBe("error");
  });

  test("plain visit (no params) is none", () => {
    expect(parseAdminConsentReturn(new URLSearchParams("")).status).toBe("none");
  });

  test("admin_consent=False is not a success", () => {
    expect(parseAdminConsentReturn(new URLSearchParams("admin_consent=False")).status).toBe("none");
  });
});

describe("consentReturnOutcome (what the banner says, and whether to test again)", () => {
  const outcome = (query: string) => consentReturnOutcome(new URLSearchParams(query));

  test("a normal visit has no outcome", () => {
    expect(outcome("open=reporting")).toBeNull();
  });

  test("authorized: good banner and a new test", () => {
    expect(outcome("authorized=ok&open=reporting")).toMatchObject({ ok: true, recheck: true, adminConsent: false });
  });

  test("authorized in part: names what is missing and still tests again", () => {
    const r = outcome("authorized=ok&partial=Mail.Send");
    expect(r).toMatchObject({ ok: false, recheck: true });
    expect(r?.text).toContain("still missing: Mail.Send");
  });

  test("a failed authorization gives the reason and tests nothing", () => {
    expect(outcome("authorized=err&reason=Consent+declined")).toEqual({
      ok: false, text: "Authorize failed: Consent declined", recheck: false, adminConsent: false,
    });
    expect(authorizeOutcome({ authorized: "err" }).text).toBe("Authorize failed: unknown error");
  });

  test("admin consent: success unlocks the one-click grant, an error shows its description", () => {
    expect(outcome("admin_consent=True&tenant=t-123")).toEqual({
      ok: true, text: "Admin consent authorized for tenant t-123. Re-testing…", recheck: true, adminConsent: true,
    });
    expect(outcome("error=access_denied&error_description=User+declined")).toMatchObject({
      ok: false, text: "Admin consent failed: User declined", recheck: false,
    });
  });
});

describe("buildConsentSetupSnippet", () => {
  const scopes = ["User.Read.All", "Mail.Send", "Reports.Read.All"];

  test("includes clientId, every scope, the Graph resource id, and the Graph cmdlets", () => {
    const s = buildConsentSetupSnippet("client-abc", scopes);
    expect(s).toContain('$clientId = "client-abc"');
    for (const sc of scopes) expect(s).toContain(`"${sc}"`);
    expect(s).toContain(GRAPH_RESOURCE_APP_ID);
    expect(s).toContain("Connect-MgGraph");
    expect(s).toContain("New-MgServicePrincipalAppRoleAssignment");
  });

  test("both declares (Update-MgApplication) and grants (appRoleAssignment)", () => {
    const s = buildConsentSetupSnippet("client-abc", scopes);
    expect(s).toContain("Update-MgApplication");
    expect(s).toContain("New-MgServicePrincipalAppRoleAssignment");
  });

  test("falls back to placeholders when clientId/scopes are empty", () => {
    const s = buildConsentSetupSnippet("", []);
    expect(s).toContain("<your-app-client-id>");
    expect(s).toContain('"Mail.Send"'); // default scope so the snippet is still runnable
  });

  test("with a companion, creates its service principal if missing and grants its read scopes", () => {
    const companion = { appId: "03b07b79-c5bc-4b5e-9bfa-13acf4a99998", scopes: ["Policy.Read.All", "User.Read.All"] };
    const s = buildConsentSetupSnippet("client-abc", scopes, companion);
    expect(s).toContain(`$companionAppId = "${companion.appId}"`);
    expect(s).toContain('$companionScopes = @("Policy.Read.All", "User.Read.All")');
    expect(s).toContain("New-MgServicePrincipal -AppId $companionAppId");
    expect(s).toContain("-ServicePrincipalId $companion.Id -PrincipalId $companion.Id");
    // The companion block runs before the final "Done" line.
    expect(s.indexOf("$companionAppId")).toBeLessThan(s.indexOf("Write-Host"));
  });

  test("without a companion, has no companion block", () => {
    expect(buildConsentSetupSnippet("client-abc", scopes)).not.toContain("companion");
  });

  test("is multi-line PowerShell (no unresolved template artifacts)", () => {
    const s = buildConsentSetupSnippet("c", scopes);
    expect(s.split("\n").length).toBeGreaterThan(8);
    expect(s).not.toContain("undefined");
  });
});

describe("buildAdminAuthorizeUrl", () => {
  test("builds a v2 authorize URL with the delegated scopes and CSRF state", () => {
    const u = new URL(buildAdminAuthorizeUrl("tenant-1", "client-1", "https://argus.local/cb", "st-123", "chal"));
    expect(u.host).toBe("login.microsoftonline.com");
    expect(u.pathname).toBe("/tenant-1/oauth2/v2.0/authorize");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("client-1");
    expect(u.searchParams.get("redirect_uri")).toBe("https://argus.local/cb");
    expect(u.searchParams.get("state")).toBe("st-123");
    expect(u.searchParams.get("prompt")).toBe("consent");
    const scope = u.searchParams.get("scope") ?? "";
    expect(scope).toContain("Application.ReadWrite.All");
    expect(scope).toContain("AppRoleAssignment.ReadWrite.All");
    for (const s of DELEGATED_ADMIN_SCOPES) expect(scope).toContain(s);
  });
});

describe("isAlreadyAssignedError (idempotent grant)", () => {
  test("409 is already-assigned", () => {
    expect(isAlreadyAssignedError(409)).toBe(true);
  });
  test("400 with 'already exists' message is already-assigned", () => {
    expect(isAlreadyAssignedError(400, "Permission being assigned already exists on the application")).toBe(true);
    expect(isAlreadyAssignedError(400, "role already assigned")).toBe(true);
  });
  test("400 with another message is NOT already-assigned", () => {
    expect(isAlreadyAssignedError(400, "Invalid page size")).toBe(false);
    expect(isAlreadyAssignedError(400)).toBe(false);
  });
  test("403/undefined are not already-assigned", () => {
    expect(isAlreadyAssignedError(403, "Forbidden")).toBe(false);
    expect(isAlreadyAssignedError(undefined)).toBe(false);
  });
});

describe("hasBootstrapScopes (Step 2 gating)", () => {
  test("true only when both bootstrap scopes present", () => {
    expect(hasBootstrapScopes([...BOOTSTRAP_SCOPES])).toBe(true);
  });

  test("false when one is missing", () => {
    expect(hasBootstrapScopes([BOOTSTRAP_SCOPES[0]])).toBe(false);
  });

  test("false on empty set, extra scopes ignored", () => {
    expect(hasBootstrapScopes([])).toBe(false);
    expect(hasBootstrapScopes([...BOOTSTRAP_SCOPES, "Mail.Send"])).toBe(true);
  });
});
