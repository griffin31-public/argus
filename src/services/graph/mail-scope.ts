import { getSharedGraphClient } from "@/services/graph/client";
import { integrationsDao } from "@/db/dao/integrations";
import { configuredSenders } from "@/services/bounce/watcher";

/**
 * Is Argus limited to its own sender mailbox(es)? Proven by behaviour, not by reading
 * policy: the app reads each sender's inbox (should work) and one other mailbox
 * (should be refused). Exchange RBAC for Applications takes 30 min – 2 h to apply.
 */

export type ScopeState = "scoped" | "pending" | "too-broad" | "unknown";

export interface MailScopeReport {
  state: ScopeState;
  senders: Array<{ address: string; readable: boolean }>;
  /** The mailbox used to prove the limit, or null when none could be found. */
  probe: { address: string; readable: boolean } | null;
  /** Entra Mail.Send for the whole tenant: the app could send as anyone. */
  sendTenantWide: boolean;
}

interface Req {
  top(n: number): Req;
  select(s: string): Req;
  filter(f: string): Req;
  get(): Promise<unknown>;
}
export interface MailScopeGraph {
  api(path: string): Req;
}

async function canRead(graph: MailScopeGraph, address: string): Promise<boolean> {
  try {
    await graph.api(`/users/${encodeURIComponent(address)}/mailFolders/inbox/messages`).top(1).select("id").get();
    return true;
  } catch (err) {
    const code = (err as { statusCode?: number }).statusCode;
    if (code === 401 || code === 403 || code === 404) return false;
    throw err;
  }
}

/** Some licensed user who is not a sender, to prove the app can't read other mailboxes. */
async function otherMailbox(graph: MailScopeGraph, senders: string[]): Promise<string | null> {
  const lower = new Set(senders.map((s) => s.toLowerCase()));
  const page = (await graph.api("/users").filter("accountEnabled eq true").select("mail,assignedLicenses").top(25).get()) as {
    value?: Array<{ mail?: string | null; assignedLicenses?: unknown[] }>;
  };
  const hit = (page.value ?? []).find((u) => u.mail && !lower.has(u.mail.toLowerCase()) && (u.assignedLicenses?.length ?? 0) > 0);
  return hit?.mail ?? null;
}

export function sendIsTenantWide(): boolean {
  const cfg = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as { grantedScopes?: string[] };
  return (cfg.grantedScopes ?? []).includes("Mail.Send");
}

export async function checkMailScope(
  deps: { graph?: MailScopeGraph; senders?: string[]; sendTenantWide?: boolean } = {},
): Promise<MailScopeReport> {
  const graph = deps.graph ?? (getSharedGraphClient() as unknown as MailScopeGraph);
  const senderList = deps.senders ?? configuredSenders();
  const sendTenantWide = deps.sendTenantWide ?? sendIsTenantWide();
  const senders = await Promise.all(senderList.map(async (address) => ({ address, readable: await canRead(graph, address) })));
  const other = senderList.length ? await otherMailbox(graph, senderList) : null;
  const probe = other ? { address: other, readable: await canRead(graph, other) } : null;

  let state: ScopeState = "unknown";
  if (probe?.readable) state = "too-broad";
  else if (senders.length && senders.every((s) => s.readable)) state = probe ? "scoped" : "unknown";
  else if (senders.length) state = "pending";
  return { state, senders, probe, sendTenantWide };
}
