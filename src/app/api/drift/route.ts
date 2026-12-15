import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";
import { getDriftOverview } from "@/services/drift/overview";

export const dynamic = "force-dynamic";

const statusSchema = z.enum(["open", "accepted", "ignored", "reverted", "all"]).default("all");

/** GET /api/drift — packs, baseline summaries, humanized drift items, and counts. */
export async function GET(req: Request) {
  try {
    const rawStatus = new URL(req.url).searchParams.get("status") ?? "all";
    const parsed = statusSchema.safeParse(rawStatus);
    if (!parsed.success) throw new ValidationError("Invalid status filter");
    return ok(await getDriftOverview(parsed.data));
  } catch (err) {
    return fail(err);
  }
}
