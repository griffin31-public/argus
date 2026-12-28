import { and, eq, isNotNull, not, like } from "drizzle-orm";
import { getDb } from "../client";
import { integrations, webhooks, type Webhook, type NewWebhook } from "../schema";
import type { WebhookTarget } from "@/services/dispatch/webhook";
import { encrypt, decrypt } from "@/services/vault/crypto";

const nowIso = () => new Date().toISOString();

/** Secrets are stored AES-256-GCM encrypted with the master key, like the vault. */
const SEALED = "enc:v1:";

function seal(secret: string | null | undefined): string | null | undefined {
  if (secret === undefined || secret === null) return secret;
  if (secret === "") return null;
  const { iv, tag, value } = encrypt(secret);
  return `${SEALED}${iv}:${tag}:${value}`;
}

/** Plain-text secret for sending. Values saved before encryption are read as they are. */
function open(stored: string | null): string | null {
  if (!stored?.startsWith(SEALED)) return stored;
  const [iv, tag, value] = stored.slice(SEALED.length).split(":");
  return decrypt({ iv: iv ?? "", tag: tag ?? "", value: value ?? "" });
}

/** A webhook as the API returns it: never the secret, only whether one is set, and not the unused template column. */
type PublicWebhook = Omit<Webhook, "secret" | "payloadTemplate"> & { hasSecret: boolean };

export function publicWebhook({ secret, payloadTemplate: _unused, ...rest }: Webhook): PublicWebhook {
  return { ...rest, hasSecret: Boolean(secret) };
}

export const webhooksDao = {
  forIntegration(integrationId: string): Webhook[] {
    return getDb().select().from(webhooks).where(eq(webhooks.integrationId, integrationId)).all();
  },

  findById(id: string): Webhook | undefined {
    return getDb().select().from(webhooks).where(eq(webhooks.id, id)).get();
  },

  /** A webhook by id, only when it belongs to this provider's integration. */
  findForProvider(provider: string, id: string): Webhook | undefined {
    return getDb()
      .select({ webhook: webhooks })
      .from(webhooks)
      .innerJoin(integrations, eq(webhooks.integrationId, integrations.id))
      .where(and(eq(webhooks.id, id), eq(integrations.provider, provider)))
      .get()?.webhook;
  },

  create(input: Omit<NewWebhook, "id" | "createdAt" | "updatedAt"> & { id?: string }): Webhook {
    return getDb()
      .insert(webhooks)
      .values({ ...input, secret: seal(input.secret), id: input.id ?? crypto.randomUUID(), createdAt: nowIso(), updatedAt: nowIso() })
      .returning()
      .get();
  },

  update(id: string, patch: Partial<NewWebhook>): Webhook | undefined {
    const sealed = "secret" in patch ? { secret: seal(patch.secret) } : {};
    return getDb()
      .update(webhooks)
      .set({ ...patch, ...sealed, updatedAt: nowIso() })
      .where(eq(webhooks.id, id))
      .returning()
      .get();
  },

  delete(id: string): void {
    getDb().delete(webhooks).where(eq(webhooks.id, id)).run();
  },

  recordDelivery(id: string, status: "success" | "failed"): void {
    getDb()
      .update(webhooks)
      .set({ lastDeliveryStatus: status, lastDeliveryAt: nowIso() })
      .where(eq(webhooks.id, id))
      .run();
  },

  /** One webhook as a dispatcher target, with its secret decrypted. */
  target(w: Webhook): WebhookTarget {
    return {
      id: w.id,
      name: w.name,
      url: w.url,
      secret: open(w.secret),
      enabled: w.enabled,
      includeFullHtml: w.includeFullHtml,
    };
  },

  /** All enabled webhooks across integrations, as dispatcher targets. */
  enabledTargets(): WebhookTarget[] {
    return getDb()
      .select()
      .from(webhooks)
      .where(eq(webhooks.enabled, true))
      .all()
      .map((w): WebhookTarget => {
        try {
          return this.target(w);
        } catch (err) {
          return {
            id: w.id,
            name: w.name,
            url: w.url,
            secret: null,
            secretError: err instanceof Error ? err.message : String(err),
            enabled: w.enabled,
            includeFullHtml: w.includeFullHtml,
          };
        }
      });
  },

  /** Encrypt secrets saved in plain text by older versions. */
  sealPlainSecrets(): void {
    const plain = getDb()
      .select()
      .from(webhooks)
      .where(and(isNotNull(webhooks.secret), not(like(webhooks.secret, `${SEALED}%`))))
      .all();
    for (const w of plain) {
      getDb().update(webhooks).set({ secret: seal(w.secret) }).where(eq(webhooks.id, w.id)).run();
    }
  },
};
