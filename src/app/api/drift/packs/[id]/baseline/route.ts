import { ok, fail } from "@/lib/api";
import { USER_HEADER } from "@/lib/auth/access";
import { approvePackBaseline } from "@/services/drift/baseline";
import { capturePrivilegedRoleBaselineResources } from "@/services/drift/checks";
import { activeDriftApp } from "@/services/graph/drift-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/drift/packs/:id/baseline — approve ready snapshot as normal baseline v+1 & sync TCM monitor. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const actor = req.headers.get(USER_HEADER) ?? "unknown";
    const result = await approvePackBaseline(id, actor, {
      deps: {
        captureCheckResources: (pack) => capturePrivilegedRoleBaselineResources(pack, activeDriftApp().transport),
      },
    });
    return ok({
      pack: result.pack,
      baseline: {
        version: result.baseline.version,
        resourceCount: result.baseline.resources.length,
        approvedBy: result.baseline.approvedBy,
        approvedAt: result.baseline.approvedAt,
      },
      monitorId: result.monitorId,
    });
  } catch (err) {
    return fail(err);
  }
}
