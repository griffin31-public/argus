import { ResponseType } from "@microsoft/microsoft-graph-client";
import { getSharedGraphClient, retryAfterMsFromError } from "@/services/graph/client";
import { mailSendsDao } from "@/db/dao/mail-sends";
import { vaultService } from "@/services/vault/vault";
import type { MailSend } from "@/db/schema";
import { withRetry } from "@/lib/retry";
import { DispatchError } from "@/lib/errors";

const MAX_RECIPIENTS_PER_CALL = 450;

export interface EmailMessage {
  from: string; // shared mailbox UPN
  to: string[];
  subject: string;
  html: string;
  replyTo?: string; // optional Reply-To address (FR-3)
  /** What the send is for; stored with its delivery proof so a bounce can be traced back. */
  context?: { kind: MailSend["kind"]; executionId?: string };
}

/** What Microsoft 365 answered for one sendMail call (one batch of recipients). */
export interface SendProof {
  /** Also the `x-argus-id` header on the message: a bounce carries it back. */
  argusId: string;
  clientRequestId: string;
  graphRequestId: string | null;
  graphStatus: number;
  sender: string;
  recipients: string[];
}

/** Pluggable email transport — live uses Graph sendMail; tests inject a fake. */
export interface EmailTransport {
  send(message: EmailMessage, options?: { sleep?: (ms: number) => Promise<void> }): Promise<SendProof[] | void>;
}

/** Graph sendMail from the scoped shared mailbox (PRD §4.2, least-privilege). */
export const liveEmailTransport: EmailTransport = {
  async send(message: EmailMessage, options?: { sleep?: (ms: number) => Promise<void> }): Promise<SendProof[]> {
    const from = message.from.trim();
    if (!from) {
      throw new DispatchError("Sender mailbox (from) is required", { retryable: false });
    }
    if (message.to.length === 0) {
      throw new DispatchError("No recipients for email", { retryable: false });
    }

    const safeSubject = message.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 300) || "[Argus] Report";
    const client = getSharedGraphClient();
    const proofs: SendProof[] = [];

    for (let i = 0; i < message.to.length; i += MAX_RECIPIENTS_PER_CALL) {
      const batch = message.to.slice(i, i + MAX_RECIPIENTS_PER_CALL);
      const argusId = crypto.randomUUID();
      const clientRequestId = crypto.randomUUID();
      const res = await withRetry(
        async () => {
          try {
            const raw: unknown = await client
              .api(`/users/${encodeURIComponent(from)}/sendMail`)
              .header("client-request-id", clientRequestId)
              .responseType(ResponseType.RAW)
              .post({
              message: {
                subject: safeSubject,
                body: { contentType: "HTML", content: message.html },
                toRecipients: batch.map((address) => ({ emailAddress: { address } })),
                ...(message.replyTo ? { replyTo: [{ emailAddress: { address: message.replyTo } }] } : {}),
                // Asks Exchange not to auto-reply. Graph accepts only "x-" header names.
                // x-argus-id: comes back inside a bounce (NDR), so it can be matched to this send.
                internetMessageHeaders: [
                  { name: "X-Auto-Response-Suppress", value: "All" },
                  { name: "x-argus-id", value: argusId },
                ],
              },
              saveToSentItems: false,
            });
            // RAW returns the HTTP response instead of throwing on errors.
            const r = raw instanceof Response ? raw : null;
            if (r && !r.ok) throw Object.assign(new Error(`sendMail ${r.status}`), { statusCode: r.status, headers: r.headers });
            return r;
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            const retryable = status === undefined || status === 408 || status === 429 || status >= 500;
            throw new DispatchError(`sendMail failed (${status ?? "?"})`, {
              retryable,
              retryAfterMs: retryAfterMsFromError(err),
              cause: err,
            });
          }
        },
        { sleep: options?.sleep },
      );
      const proof: SendProof = {
        argusId,
        clientRequestId,
        graphRequestId: res?.headers.get("request-id") ?? null,
        graphStatus: res?.status ?? 202,
        sender: from,
        recipients: batch,
      };
      recordProof(proof, safeSubject, message.context);
      proofs.push(proof);
    }
    return proofs;
  },
};

/** Best effort: a failure to record must never fail a send that Microsoft already accepted. */
function recordProof(proof: SendProof, subject: string, context: EmailMessage["context"]): void {
  try {
    mailSendsDao.record({
      id: proof.argusId,
      kind: context?.kind ?? "other",
      executionId: context?.executionId ?? null,
      sender: proof.sender,
      recipients: proof.recipients,
      subject,
      clientRequestId: proof.clientRequestId,
      graphRequestId: proof.graphRequestId,
      graphStatus: proof.graphStatus,
      appId: vaultService.get("clientId") ?? null,
      authMode: vaultService.authMode(),
    });
  } catch {
    // Recording is diagnostics only.
  }
}
