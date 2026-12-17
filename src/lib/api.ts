import { NextResponse } from "next/server";
import { ArgusError, ConflictError, GraphApiError, statusOf, ValidationError } from "./errors";
import { logger } from "./logger";

export interface ApiMeta {
  total?: number;
  page?: number;
  limit?: number;
  /** Keyset pagination: opaque cursor for the next page, or null on the last page. */
  nextCursor?: string | null;
  hasMore?: boolean;
}

/** Success envelope: { success: true, data, meta? }. */
export function ok<T>(data: T, meta?: ApiMeta): NextResponse {
  return NextResponse.json({ success: true, data, ...(meta ? { meta } : {}) });
}

/**
 * Error envelope: { success: false, error: { code, message, fields?, requestId? } }.
 * Never leaks stack traces or secrets — only the typed code + safe message.
 */
export function fail(raw: unknown): NextResponse {
  // Two requests racing to create the same thing: the database refuses the
  // second one. That is a conflict, not a server fault.
  const err = isUniqueViolation(raw) ? new ConflictError("This already exists. Refresh the page and try again.") : raw;
  const status = statusOf(err);
  // Log unexpected (non-typed) errors server-side; the client only sees a safe
  // generic message. Typed ArgusErrors are expected and not noise-logged.
  if (!(err instanceof ArgusError)) {
    logger.error("unhandled error", { error: err instanceof Error ? err.stack : String(err) });
  }
  const code = err instanceof ArgusError ? err.code : "InternalError";
  const message =
    err instanceof ArgusError ? err.message : "An unexpected error occurred";
  const fields = err instanceof ValidationError ? err.fields : undefined;
  const requestId = err instanceof GraphApiError ? err.requestId : undefined;
  return NextResponse.json(
    {
      success: false,
      error: {
        code,
        message,
        ...(fields ? { fields } : {}),
        ...(requestId ? { requestId } : {}),
      },
    },
    { status },
  );
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY";
}
