import { requestIdFromError } from "./client";
import { GraphApiError, ValidationError } from "@/lib/errors";

export interface EntraGroupSummary {
  id: string;
  displayName: string;
  description: string;
  mail: string | null;
  securityEnabled: boolean;
  groupTypes: string[];
}

interface RawGraphGroup {
  id?: string;
  displayName?: string;
  description?: string | null;
  mail?: string | null;
  groupTypes?: string[];
}

export interface GroupGraphClientLike {
  api(path: string): { post(body: unknown): Promise<unknown> };
}

/** The Graph client to write with: always the automation app's (the reporting app never writes). */
export interface GroupGraphDeps {
  client: GroupGraphClientLike;
}

function toMailNickname(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = crypto.randomUUID().slice(0, 6);
  return `${base || "argus-group"}-${suffix}`;
}

function mapForbidden(action: string, err: unknown): GraphApiError {
  const e = err as { statusCode?: number; code?: string; message?: string };
  const cid = requestIdFromError(err);
  if (e?.statusCode === 403 || e?.code === "Authorization_RequestDenied") {
    return new GraphApiError(
      `Missing permission to ${action} — grant Group.ReadWrite.All to the automation app via Settings → Integrations → Authorize, then retry.`,
      { graphStatus: 403, requestId: cid, cause: err },
    );
  }
  return new GraphApiError(`Graph error while trying to ${action}: ${e?.message ?? String(err)}`, {
    graphStatus: e?.statusCode,
    requestId: cid,
    cause: err,
  });
}

/** Create a new Entra ID Security Group (`POST /groups`) for an automation. */
export async function createEntraSecurityGroup(
  input: { displayName: string; description?: string },
  deps: GroupGraphDeps,
): Promise<EntraGroupSummary> {
  const displayName = input.displayName.trim();
  if (!displayName) throw new ValidationError("Group name is required");
  try {
    const created = (await deps.client.api("/groups").post({
      displayName,
      description: (input.description ?? "").trim() || "Managed by Argus",
      mailEnabled: false,
      securityEnabled: true,
      mailNickname: toMailNickname(displayName),
    })) as RawGraphGroup;
    if (!created?.id) {
      throw new GraphApiError("Entra ID created group without returning an id");
    }
    return {
      id: created.id,
      displayName: created.displayName ?? displayName,
      description: created.description ?? input.description ?? "",
      mail: created.mail ?? null,
      securityEnabled: true,
      groupTypes: created.groupTypes ?? [],
    };
  } catch (err) {
    if (err instanceof GraphApiError) throw err;
    throw mapForbidden(`create Entra group "${displayName}"`, err);
  }
}
