import { STABLE_TAG_RE } from "./releases";

export type UpdateRequest = {
  id: string;
  protocol: 2;
  requestedAt: string;
  by: string;
  from: string;
  target: string;
  version: string;
  notesHash: string;
};

export function requestState(value: unknown, now = Date.now()): "pending" | "expired" | "invalid" {
  const r = value as UpdateRequest;
  if (
    !r ||
    r.protocol !== 2 ||
    Object.keys(r).sort().join(",") !== "by,from,id,notesHash,protocol,requestedAt,target,version" ||
    ![r.id, r.by, r.requestedAt, r.from, r.target, r.version, r.notesHash].every((s) => typeof s === "string") ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(r.id) ||
    !/^[0-9a-f]{40}$/u.test(r.from) ||
    !/^[0-9a-f]{40}$/u.test(r.target) ||
    r.from === r.target ||
    !STABLE_TAG_RE.test(r.version) ||
    !/^[0-9a-f]{64}$/u.test(r.notesHash) ||
    !r.by.trim() ||
    r.by.length > 100
  )
    return "invalid";
  const at = Date.parse(r.requestedAt);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== r.requestedAt || at > now) return "invalid";
  return now - at > 600_000 ? "expired" : "pending";
}
