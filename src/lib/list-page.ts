import { decodeKeyCursor, encodeKeyCursor } from "./cursor";
import { ValidationError } from "./errors";
import { listPageQuerySchema, type ListPageQuery } from "./validation";

/** Default page size when a caller sends a cursor without a limit. */
export const LIST_PAGE_DEFAULT = 100;

/** Read `limit` / `cursor` from a list request. `null` means "no paging asked: return everything". */
export function readListPage(req: Request): Required<Pick<ListPageQuery, "limit">> & { cursor: string | null } | null {
  const params = new URL(req.url).searchParams;
  const raw = Object.fromEntries([...params.entries()].filter(([k, v]) => (k === "limit" || k === "cursor") && v !== ""));
  if (Object.keys(raw).length === 0) return null;
  const parsed = listPageQuerySchema.safeParse(raw);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
    throw new ValidationError("Invalid query", fields);
  }
  return { limit: parsed.data.limit ?? LIST_PAGE_DEFAULT, cursor: parsed.data.cursor ?? null };
}

/**
 * Fetch `limit + 1` rows to know whether another page follows, and build the page meta.
 * `keyOf` gives the sort key of a row; the last shown row's key becomes `nextCursor`.
 */
export function pageOf<T>(
  rows: T[],
  limit: number,
  keyOf: (row: T) => string[],
): { items: T[]; meta: { limit: number; hasMore: boolean; nextCursor: string | null } } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, meta: { limit, hasMore, nextCursor: hasMore && last ? encodeKeyCursor(keyOf(last)) : null } };
}

export { decodeKeyCursor };
