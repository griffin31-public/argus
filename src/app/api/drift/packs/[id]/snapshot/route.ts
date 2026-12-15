import { ok, fail } from "@/lib/api";
import { getPackSnapshotStatus, startPackSnapshot } from "@/services/drift/baseline";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/drift/packs/:id/snapshot — poll snapshot progress & grouped resource preview. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    return ok(await getPackSnapshotStatus(id));
  } catch (err) {
    return fail(err);
  }
}

/** POST /api/drift/packs/:id/snapshot — start an async UTCM snapshot job for the pack. Admin only (proxy). */
export async function POST(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    return ok(await startPackSnapshot(id));
  } catch (err) {
    return fail(err);
  }
}
