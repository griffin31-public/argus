import { and, desc, eq } from "drizzle-orm";
import { getDb, getRawDb } from "../client";
import {
  driftBaselines,
  driftItems,
  driftPacks,
  type DriftBaseline,
  type DriftBaselineResource,
  type DriftItem,
  type DriftPackRow,
  type DriftPropertyDiff,
} from "../schema";

const nowIso = () => new Date().toISOString();

const LABEL_RANK: Record<DriftItem["label"], number> = {
  suspicious: 0,
  review: 1,
  expected: 2,
};

export const driftPacksDao = {
  list(): DriftPackRow[] {
    return getDb().select().from(driftPacks).all();
  },

  findById(id: string): DriftPackRow | undefined {
    return getDb().select().from(driftPacks).where(eq(driftPacks.id, id)).get();
  },

  enabled(): DriftPackRow[] {
    return getDb().select().from(driftPacks).where(eq(driftPacks.enabled, true)).all();
  },

  upsert(id: string, patch: { enabled?: boolean; monitorId?: string | null }): DriftPackRow {
    const db = getDb();
    const existing = this.findById(id);
    const ts = nowIso();
    if (existing) {
      return db
        .update(driftPacks)
        .set({
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
          ...(patch.monitorId !== undefined ? { monitorId: patch.monitorId } : {}),
          updatedAt: ts,
        })
        .where(eq(driftPacks.id, id))
        .returning()
        .get();
    }
    return db
      .insert(driftPacks)
      .values({
        id,
        enabled: patch.enabled ?? false,
        monitorId: patch.monitorId ?? null,
        createdAt: ts,
        updatedAt: ts,
      })
      .returning()
      .get();
  },
};

export const driftBaselinesDao = {
  latest(packId: string): DriftBaseline | undefined {
    return getDb()
      .select()
      .from(driftBaselines)
      .where(eq(driftBaselines.packId, packId))
      .orderBy(desc(driftBaselines.version))
      .limit(1)
      .get();
  },

  listByPack(packId: string): DriftBaseline[] {
    return getDb()
      .select()
      .from(driftBaselines)
      .where(eq(driftBaselines.packId, packId))
      .orderBy(desc(driftBaselines.version))
      .all();
  },

  createNext(input: {
    packId: string;
    resources: DriftBaselineResource[];
    snapshotJobId?: string | null;
    approvedBy: string;
    approvedAt?: string;
  }): DriftBaseline {
    return getRawDb().transaction(() => {
      const db = getDb();
      if (!driftPacksDao.findById(input.packId)) {
        driftPacksDao.upsert(input.packId, { enabled: false });
      }
      const prev = this.latest(input.packId);
      const version = (prev?.version ?? 0) + 1;
      const ts = input.approvedAt ?? nowIso();
      return db
        .insert(driftBaselines)
        .values({
          id: crypto.randomUUID(),
          packId: input.packId,
          version,
          resources: input.resources,
          snapshotJobId: input.snapshotJobId ?? null,
          approvedBy: input.approvedBy,
          approvedAt: ts,
          createdAt: ts,
        })
        .returning()
        .get();
    })();
  },
};

export const driftItemsDao = {
  findById(id: string): DriftItem | undefined {
    return getDb().select().from(driftItems).where(eq(driftItems.id, id)).get();
  },

  list(filter: { status?: DriftItem["status"] | "all"; packId?: string; limit?: number } = {}): DriftItem[] {
    const db = getDb();
    const conds = [];
    if (filter.status && filter.status !== "all") conds.push(eq(driftItems.status, filter.status));
    if (filter.packId) conds.push(eq(driftItems.packId, filter.packId));
    const q = conds.length > 0 ? db.select().from(driftItems).where(and(...conds)) : db.select().from(driftItems);
    const rows = q.orderBy(desc(driftItems.lastSeenAt)).all();
    rows.sort((a, b) => {
      if (a.status === "open" && b.status === "open" && a.label !== b.label) {
        return LABEL_RANK[a.label] - LABEL_RANK[b.label];
      }
      return b.lastSeenAt.localeCompare(a.lastSeenAt);
    });
    return filter.limit ? rows.slice(0, filter.limit) : rows;
  },

  // Stream only the fields needed for replay detection. Accepted history is
  // not capped, and a list limit would miss older events still active in TCM.
  *acceptedTcmObservations(packId: string, monitorId: string) {
    const query = getRawDb().query<{
      eventId: string; reportedAt: string | null; resourceKey: string; kind: string; diffs: string;
    }, [string, string]>(`
      SELECT json_extract(context, '$.tcmDriftId') AS eventId,
             CASE WHEN json_type(context, '$.reportedAt') IS NULL THEN last_seen_at
                  ELSE json_extract(context, '$.reportedAt') END AS reportedAt,
             resource_key AS resourceKey, kind, diffs
      FROM drift_items
      WHERE pack_id = ? AND status = 'accepted' AND json_extract(context, '$.monitorId') = ?
    `);
    yield* query.iterate(packId, monitorId);
  },

  listOpen(limit = 50): DriftItem[] {
    return this.list({ status: "open", limit });
  },

  openCount(): number {
    const row = getRawDb()
      .query("SELECT COUNT(*) AS n FROM drift_items WHERE status = 'open'")
      .get() as { n?: number } | null;
    return row?.n ?? 0;
  },

  upsertOpen(input: {
    packId: string;
    kind: DriftItem["kind"];
    resourceType: string;
    resourceName: string;
    resourceKey: string;
    diffs: DriftPropertyDiff[];
    label: DriftItem["label"];
    context?: Record<string, unknown>;
    seenAt?: string;
  }): { item: DriftItem; created: boolean } {
    const db = getDb();
    const ts = input.seenAt ?? nowIso();
    const existing = db
      .select()
      .from(driftItems)
      .where(
        and(
          eq(driftItems.packId, input.packId),
          eq(driftItems.resourceKey, input.resourceKey),
          eq(driftItems.kind, input.kind),
          eq(driftItems.status, "open"),
        ),
      )
      .get();

    if (existing) {
      const updated = db
        .update(driftItems)
        .set({
          resourceType: input.resourceType,
          resourceName: input.resourceName,
          diffs: input.diffs,
          label: input.label,
          context: input.context ?? existing.context,
          lastSeenAt: ts,
        })
        .where(eq(driftItems.id, existing.id))
        .returning()
        .get();
      return { item: updated, created: false };
    }

    const inserted = db
      .insert(driftItems)
      .values({
        id: crypto.randomUUID(),
        packId: input.packId,
        kind: input.kind,
        resourceType: input.resourceType,
        resourceName: input.resourceName,
        resourceKey: input.resourceKey,
        diffs: input.diffs,
        status: "open",
        label: input.label,
        context: input.context ?? {},
        firstSeenAt: ts,
        lastSeenAt: ts,
      })
      .returning()
      .get();
    return { item: inserted, created: true };
  },

  /** Mark open items matching `predicate` whose `(resourceKey, kind)` is no longer active as reverted. */
  resolveAbsentOpen(
    packId: string,
    predicate: (row: DriftItem) => boolean,
    activeKeys: Set<string>,
    resolvedAt?: string,
  ): number {
    const db = getDb();
    const ts = resolvedAt ?? nowIso();
    const open = this.list({ status: "open", packId });
    let count = 0;
    for (const row of open) {
      if (!predicate(row)) continue;
      if (activeKeys.has(`${row.resourceKey}|${row.kind}`)) continue;
      db.update(driftItems)
        .set({ status: "reverted", resolvedBy: "Argus", resolvedAt: ts })
        .where(eq(driftItems.id, row.id))
        .run();
      count++;
    }
    return count;
  },

  triage(id: string, status: "accepted" | "ignored" | "reverted", actor: string): DriftItem | undefined {
    const existing = this.findById(id);
    if (!existing) return undefined;
    return getDb()
      .update(driftItems)
      .set({
        status,
        resolvedBy: actor,
        resolvedAt: nowIso(),
      })
      .where(eq(driftItems.id, id))
      .returning()
      .get();
  },
};
