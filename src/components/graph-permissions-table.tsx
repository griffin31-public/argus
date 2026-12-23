import { graphPermissionDescription } from "@/lib/graph-permission-info";
import { tier0Permissions } from "@/lib/tier0-permissions";
import { HighRiskBadge } from "@/components/high-risk";

export type PermissionStatus = "granted" | "missing" | "unknown";

const STATUS_LABEL: Record<PermissionStatus, string> = {
  granted: "Granted",
  missing: "Not granted",
  unknown: "Not checked",
};

/**
 * Microsoft Graph permissions as a plain list, like the Entra portal's "API permissions":
 * each permission with the portal's description under it and its status on the right.
 * Not-granted ones come first. Quiet on purpose: one text color, except a red "High risk" badge on high-risk permissions.
 */
export function GraphPermissionsTable({
  permissions,
  tenantName,
  testId,
}: {
  permissions: Array<{ name: string; status: PermissionStatus }>;
  /** Shown in the header as "Microsoft Graph · <tenant>". */
  tenantName?: string;
  testId?: string;
}) {
  const tier0 = new Set(tier0Permissions(permissions.map((p) => p.name)));
  const rows = [...permissions].sort(
    (a, b) => Number(b.status === "missing") - Number(a.status === "missing") || a.name.localeCompare(b.name),
  );
  const granted = rows.filter((p) => p.status === "granted").length;

  return (
    <div className="rounded-lg border border-border-subtle" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <p className="text-sm font-semibold text-fg">
          Microsoft Graph{tenantName ? <span className="font-normal text-fg-muted"> · {tenantName}</span> : null}
        </p>
        <p className="text-xs text-fg-muted">
          {granted} of {rows.length} granted
        </p>
      </div>
      <ul className="divide-y divide-border-subtle">
        {rows.map((p) => (
          <li key={p.name} data-permission={p.name} className="flex items-start justify-between gap-4 px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-sm text-fg [overflow-wrap:anywhere]">
                {p.name}
                {tier0.has(p.name) && <HighRiskBadge className="ml-2" />}
              </p>
              <p className="text-xs text-fg-muted">{graphPermissionDescription(p.name) ?? "Microsoft Graph application permission"}</p>
            </div>
            <span className={p.status === "missing" ? "shrink-0 text-xs font-medium text-warning" : "shrink-0 text-xs text-fg-muted"}>
              {STATUS_LABEL[p.status]}
            </span>
          </li>
        ))}
      </ul>
      {tier0.size > 0 && (
        <p className="border-t border-border-subtle px-4 py-2.5 text-xs text-fg-muted">
          <span className="font-semibold text-danger">High risk</span>: lets the app give itself or anyone more access. Protect it like a Global Admin.
        </p>
      )}
    </div>
  );
}
