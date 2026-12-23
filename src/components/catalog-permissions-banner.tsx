"use client";

import { useEffect, useState } from "react";
import { GraphConsent } from "@/components/graph-consent";
import { LinkButton } from "@/components/ui/primitives";
import { useCurrentUser } from "@/lib/use-current-user";

/**
 * Catalog banner: prompts an admin to connect Microsoft 365 (if it isn't set up)
 * or authorize missing Graph scopes before picking a report. A viewer sees the same
 * state without the buttons, which only an admin can use.
 */
export function CatalogPermissionsBanner() {
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";
  const [state, setState] = useState<"loading" | "ok" | "unconfigured" | "missing">("loading");

  useEffect(() => {
    void Promise.all([
      fetch("/api/integrations").then((r) => r.json()).catch(() => null),
      fetch("/api/settings/permissions").then((r) => r.json()).catch(() => null),
    ]).then(([intRes, permRes]) => {
      const reporting = intRes?.success
        ? (intRes.data as { provider: string; configured: boolean }[]).find((i) => i.provider === "microsoft365")
        : null;
      if (reporting && !reporting.configured) {
        setState("unconfigured");
      } else if (permRes?.success && permRes.data?.status === "ok") {
        setState("ok");
      } else {
        setState("missing");
      }
    });
  }, []);

  if (!me || state === "loading" || state === "ok") return null;

  if (state === "unconfigured") {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4" data-testid="catalog-perms-banner">
        <div>
          <p className="text-sm font-semibold text-fg">Microsoft 365 not connected</p>
          <p className="mt-0.5 text-xs text-fg-muted leading-relaxed">
            {isAdmin
              ? "Deploy or connect an Entra ID app registration in Integrations before running reports."
              : "Reports can't run until an admin connects it."}
          </p>
        </div>
        {isAdmin && (
          <LinkButton href="/settings/integrations/reporting" variant="solid" size="sm">
            Connect Microsoft 365 →
          </LinkButton>
        )}
      </div>
    );
  }

  return (
    <div className="mb-4 rounded-lg border border-warning/40 bg-warning/5 p-4" data-testid="catalog-perms-banner">
      <p className="text-sm font-semibold text-fg">Permissions required</p>
      <p className="mt-0.5 text-xs text-fg-muted/80 leading-relaxed">
        Argus doesn&apos;t have all the Microsoft Graph permissions its reports need yet.{" "}
        {isAdmin ? "Authorize once and every report will work." : "An admin needs to authorize them."}
      </p>
      {isAdmin && <GraphConsent variant="compact" />}
    </div>
  );
}
