"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";

interface CapabilityState {
  ok: boolean;
  missing: string[];
}

interface CapabilityData {
  groups: { read: string[]; deliver: string[] };
  lastVerified: null | {
    readable: boolean;
    read: CapabilityState;
    deliver: CapabilityState & { sender: { address: string | null; source: string } };
  };
}

function State({ ok, unknown }: { ok: boolean; unknown?: boolean }) {
  if (unknown) return <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-fg-muted">Not verified yet</span>;
  return ok ? (
    <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-success">Ready</span>
  ) : (
    <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-warning">Needs attention</span>
  );
}

/**
 * Plan H2: what Argus asks Microsoft for, per capability, explained before
 * consent.
 */
export function CapabilityPanel() {
  const [data, setData] = useState<CapabilityData | null>(null);

  useEffect(() => {
    void fetch("/api/integrations/microsoft365/capabilities")
      .then((r) => r.json())
      .then((b) => b.success && setData(b.data))
      .catch(() => undefined);
  }, []);

  if (!data) return null;
  const v = data.lastVerified;
  const unknown = !v || !v.readable;

  return (
    <Card data-testid="capability-panel">
      <CardHeader>
        <CardTitle className="text-sm">What Argus asks Microsoft for</CardTitle>
        <p className="mt-1 text-xs text-fg-muted">
          Two separate capabilities. Run Test connection to verify each one.
        </p>
      </CardHeader>
      <CardContent className="divide-y divide-border-subtle p-0">
        <div className="flex items-start justify-between gap-4 px-5 py-3">
          <div>
            <p className="text-sm text-fg">Read reports</p>
            <p className="mt-0.5 text-[12px] text-fg-muted">
              {data.groups.read.length} read-only application permissions used by the report catalog.
            </p>
            {v && v.read.missing.length > 0 && v.readable && (
              <p className="mt-1 text-[12px] text-warning">Missing: {v.read.missing.join(", ")}</p>
            )}
          </div>
          <State ok={Boolean(v?.read.ok)} unknown={unknown} />
        </div>

        <div className="flex items-start justify-between gap-4 px-5 py-3">
          <div>
            <p className="text-sm text-fg">Send email</p>
            <p className="mt-0.5 text-[12px] text-fg-muted">
              Mail.Send, from one sender
              {v?.deliver.sender.address ? (
                <>
                  : <span className="font-mono">{v.deliver.sender.address}</span> (
                  {v.deliver.sender.source === "settings" ? "Settings From address" : "integration mailbox"})
                </>
              ) : (
                " — no sender set yet"
              )}
              . Restrict it to that mailbox with an Exchange application access policy.
            </p>
          </div>
          <State ok={Boolean(v?.deliver.ok)} unknown={unknown} />
        </div>
      </CardContent>
    </Card>
  );
}
