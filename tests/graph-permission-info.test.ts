import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { graphPermissionDescription } from "@/lib/graph-permission-info";
import { DELIVERY_SCOPES, DIRECTORY_WRITE_SCOPES } from "@/services/graph/capabilities";

/** Every Graph permission a built-in or community plugin declares, plus the ones set in code. */
async function permissionsArgusRequests(): Promise<string[]> {
  const found = new Set<string>([...DELIVERY_SCOPES, ...DIRECTORY_WRITE_SCOPES]);
  for (const pattern of ["automations/*.yaml", "reports/*.yaml", "community-reports/*.yaml"]) {
    for await (const file of new Glob(pattern).scan(".")) {
      const doc = Bun.YAML.parse(await Bun.file(file).text()) as { permissions?: unknown };
      for (const p of Array.isArray(doc?.permissions) ? doc.permissions : []) {
        // Skip free-text notes such as "(depends on endpoint)": only real permission names.
        if (typeof p === "string" && /^[A-Za-z-]+(\.[A-Za-z]+)+$/.test(p)) found.add(p);
      }
    }
  }
  return [...found].sort();
}

describe("graphPermissionDescription", () => {
  test("every permission Argus requests has the portal's description", async () => {
    const missing = (await permissionsArgusRequests()).filter((p) => !graphPermissionDescription(p));
    expect(missing).toEqual([]);
  });

  test("matches the Entra portal text and is undefined for unknown names", () => {
    expect(graphPermissionDescription("User.Read.All")).toBe("Read all users' full profiles");
    expect(graphPermissionDescription("Not.A.Permission")).toBeUndefined();
    expect(graphPermissionDescription("toString")).toBeUndefined();
  });
});
