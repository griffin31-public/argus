import { ResponseType } from "@microsoft/microsoft-graph-client";
import { getSharedGraphClient } from "@/services/graph/client";
import { integrationsDao } from "@/db/dao/integrations";
import { settingsDao } from "@/db/dao/settings";
import { mailSendsDao } from "@/db/dao/mail-sends";
import { auditDao } from "@/db/dao/audit";
import { executionsDao, logsDao } from "@/db/dao/executions";
import { vaultService } from "@/services/vault/vault";
import { parseNdr, failedRecipients } from "./ndr-parser";

/**
 * Watches the sender mailbox(es) for bounces (non-delivery reports) of mail Argus sent.
 * Read-only: it never marks, moves or deletes a message, so a mailbox-scoped
 * "Application Mail.Read" (Exchange RBAC for Applications) is all it needs.
 */

/** The slice of the Graph client this uses, so tests can pass a fake. */
interface GraphRequest {
  filter(f: string): GraphRequest;
  select(s: string): GraphRequest;
  expand(e: string): GraphRequest;
  top(n: number): GraphRequest;
  orderby(o: string): GraphRequest;
  responseType(t: ResponseType): GraphRequest;
  get(): Promise<unknown>;
}
export interface BounceGraph {
  api(path: string): GraphRequest;
}

export interface BounceDeps {
  graph?: BounceGraph;
  /** Defaults to every configured sender (Settings "From address" and the vault mailbox). */
  senders?: string[];
  now?: () => Date;
}

export interface BouncePollResult {
  checked: string[];
  /** Senders whose inbox Argus may not read (not scoped yet, or the scope was removed). */
  blocked: string[];
  bounced: number;
  unmatched: number;
}

const PROVIDER = "microsoft365";
/** PR_MESSAGE_CLASS: "REPORT.IPM.Note.NDR" for a bounce. */
const MESSAGE_CLASS = "String 0x001A";
const FIRST_LOOK_BACK_MS = 24 * 3600_000;
const PAGE = 50;

/** Every address Argus may send from, deduplicated. The sender is the customer's choice, never hardcoded. */
export function configuredSenders(): string[] {
  const all = [settingsDao.get().fromAddress, vaultService.has("mailbox") ? vaultService.get("mailbox") : null];
  const seen = new Map<string, string>();
  for (const a of all) {
    const t = a?.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
}

function cursors(): Record<string, string> {
  const cfg = (integrationsDao.findByProvider(PROVIDER)?.config ?? {}) as Record<string, unknown>;
  return (cfg.bounceCursor as Record<string, string> | undefined) ?? {};
}

function saveCursors(next: Record<string, string>): void {
  const row = integrationsDao.findByProvider(PROVIDER);
  integrationsDao.upsert(PROVIDER, { config: { ...((row?.config ?? {}) as Record<string, unknown>), bounceCursor: next } });
}

interface InboxMessage {
  id: string;
  receivedDateTime: string;
  from?: { emailAddress?: { address?: string } };
  singleValueExtendedProperties?: Array<{ id: string; value: string }>;
}

/** Message class first; the system senders as a fallback (some reports lack the class). */
function looksLikeBounce(m: InboxMessage): boolean {
  // Graph echoes the id in short form ("String 0x1a"), so compare the property tag, not the text.
  const cls = m.singleValueExtendedProperties?.find((p) => /^string\s+0x0*1a$/i.test(p.id))?.value ?? "";
  if (cls) return /^REPORT\..*\.NDR/i.test(cls);
  const from = (m.from?.emailAddress?.address ?? "").toLowerCase();
  return from.startsWith("postmaster@") || from.startsWith("microsoftexchange");
}

function status(err: unknown): number | undefined {
  return (err as { statusCode?: number }).statusCode;
}

export async function pollBounces(deps: BounceDeps = {}): Promise<BouncePollResult> {
  const graph = deps.graph ?? (getSharedGraphClient() as unknown as BounceGraph);
  const now = deps.now ?? (() => new Date());
  const senders = deps.senders ?? configuredSenders();
  const cursor = { ...cursors() };
  const result: BouncePollResult = { checked: [], blocked: [], bounced: 0, unmatched: 0 };

  for (const sender of senders) {
    const key = sender.toLowerCase();
    const since = cursor[key] ?? new Date(now().getTime() - FIRST_LOOK_BACK_MS).toISOString();
    const box = `/users/${encodeURIComponent(sender)}`;
    let messages: InboxMessage[];
    try {
      const page = (await graph
        .api(`${box}/mailFolders/inbox/messages`)
        .filter(`receivedDateTime gt ${since}`)
        .select("id,receivedDateTime,subject,from")
        .expand(`singleValueExtendedProperties($filter=id eq '${MESSAGE_CLASS}')`)
        .orderby("receivedDateTime asc")
        .top(PAGE)
        .get()) as { value?: InboxMessage[] };
      messages = page.value ?? [];
    } catch (err) {
      const code = status(err);
      if (code === 401 || code === 403 || code === 404) {
        result.blocked.push(sender);
        continue;
      }
      throw err;
    }
    result.checked.push(sender);

    for (const m of messages) {
      cursor[key] = m.receivedDateTime > (cursor[key] ?? "") ? m.receivedDateTime : cursor[key];
      if (!looksLikeBounce(m)) continue;
      const mime = String(await graph.api(`${box}/messages/${m.id}/$value`).responseType(ResponseType.TEXT).get());
      const ndr = parseNdr(mime);
      const failed = ndr ? failedRecipients(ndr) : [];
      if (!ndr || failed.length === 0) continue;

      const send = ndr.argusId ? mailSendsDao.findById(ndr.argusId) : undefined;
      if (!send) {
        result.unmatched++;
        auditDao.record({ action: "mail_bounce_unmatched", provider: PROVIDER, outcome: "partial", detail: { sender, messageId: m.id, recipient: failed[0].address, code: failed[0].status } });
        continue;
      }
      const first = failed[0];
      if (mailSendsDao.markBounced(send.id, { recipient: first.address, code: first.status, diagnostic: first.diagnostic })) {
        result.bounced++;
        flagRun(send.executionId, `Email bounced: ${first.status} to ${first.address}`);
        auditDao.record({
          action: "mail_bounced",
          provider: PROVIDER,
          outcome: "error",
          detail: { argusId: send.id, kind: send.kind, executionId: send.executionId, sender, recipient: first.address, code: first.status, diagnostic: first.diagnostic },
        });
      }
    }
  }

  saveCursors(cursor);
  return result;
}

/** A bounced report email means nobody got it: the run needs a look, not "Success". */
function flagRun(executionId: string | null, message: string) {
  if (!executionId) return;
  const run = executionsDao.findById(executionId);
  if (!run) return;
  executionsDao.update(run.id, { deliveryStatus: "failed", ...(run.status === "success" ? { status: "warning" } : {}) });
  logsDao.append(run.id, "warning", message);
}
