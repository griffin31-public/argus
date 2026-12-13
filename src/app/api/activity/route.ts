import { activityFeedDao } from "@/db/dao/activity-feed";
import { ok, fail } from "@/lib/api";
import { decodeCursor, encodeCursor } from "@/lib/cursor";
import { ValidationError } from "@/lib/errors";
import { activityQuerySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * GET /api/activity?area=&outcome=&q=&from=&to=&limit=&cursor=
 * Unified newest-first timeline merging report runs, automation runs, and platform
 * audit events (1 row per run, 1 row per event; keyset-paginated). `total` comes with
 * the first page only; later pages keep the same filters.
 */
export async function GET(req: Request) {
  try {
    const raw = Object.fromEntries(
      [...new URL(req.url).searchParams.entries()].filter(([, v]) => v !== ""),
    );
    const parsed = activityQuerySchema.safeParse(raw);
    if (!parsed.success) {
      const fields = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
      throw new ValidationError("Invalid query", fields);
    }
    const { cursor, limit, ...rest } = parsed.data;
    const filters = { ...rest, q: rest.q || undefined };
    const page = activityFeedDao.page(filters, { limit, after: cursor ? decodeCursor(cursor) : null });

    return ok(page.rows, {
      ...(cursor ? {} : { total: activityFeedDao.count(filters) }),
      limit,
      hasMore: page.hasMore,
      nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
    });
  } catch (err) {
    return fail(err);
  }
}
