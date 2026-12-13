"use client";

import { useEffect, useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { REPORTING } from "./connect-step";

const MAILBOXES = "/api/integrations/microsoft365/mailboxes";

type Msg = { ok: boolean; text: string } | null;

/** POST JSON to an Argus API route and return the parsed `{ success, data, error }` body. */
export async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

/** Step 2 inside the card: pick the sender mailbox from the tenant, then send one test email. */
export function MailboxStep({
  senderMailbox,
  hasMailSend,
  ready,
  sendTo,
  setSendTo,
  onTestSent,
  onChanged,
}: {
  senderMailbox?: string;
  hasMailSend: boolean;
  /** Connection test passed. Just after a deploy it fails for a few minutes while Microsoft applies the permissions. */
  ready: boolean;
  sendTo: string;
  setSendTo: (v: string) => void;
  onTestSent: () => void;
  /** Something setup depends on changed: re-read progress. */
  onChanged: () => void;
}) {
  const [options, setOptions] = useState<string[]>(senderMailbox ? [senderMailbox] : []);
  const [from, setFrom] = useState(senderMailbox ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  useEffect(() => {
    void fetch(MAILBOXES)
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        const list = (b.data.mailboxes as Array<{ address: string }>).map((m) => m.address);
        const configured: string | null = b.data.configuredMailbox;
        setOptions([...new Set([...(configured ? [configured] : []), ...list])]);
        if (configured) setFrom(configured);
      })
      .catch(() => undefined);
  }, []);

  // Re-test the connection until Microsoft has applied the new app's permissions (usually 1–5 minutes).
  const [waitedS, setWaitedS] = useState(0);
  useEffect(() => {
    if (ready || waitedS > 15 * 60) return;
    const t = window.setTimeout(async () => {
      const b = await fetch("/api/integrations/microsoft365/test", { method: "POST" })
        .then((r) => r.json())
        .catch(() => null);
      if (b?.data?.ok || (b?.data?.steps?.permissions?.readable && b?.data?.steps?.mailbox?.ok)) onChanged();
      setWaitedS((s) => s + 15);
    }, waitedS === 0 ? 1000 : 15_000);
    return () => window.clearTimeout(t);
  }, [ready, waitedS, onChanged]);

  async function choose(address: string) {
    setFrom(address);
    setMsg(null);
    const b = await postJson(MAILBOXES, { action: "select", address });
    if (!b.success) setMsg({ ok: false, text: b.error?.message ?? "Could not save the mailbox." });
    else onChanged();
  }

  async function sendTest() {
    setBusy(true);
    setMsg(null);
    try {
      const b = await postJson(MAILBOXES, { action: "test-send", from: from || undefined, to: sendTo.trim() });
      if (b.success) {
        const req = b.data.accepted?.graphRequestId as string | undefined;
        setMsg({
          ok: true,
          text: `Accepted by Microsoft 365${req ? ` · request ${req.slice(0, 8)}` : ""}. Sent from ${b.data.from} to ${b.data.to}: check your inbox.`,
        });
        onTestSent();
      } else {
        setMsg({ ok: false, text: b.error?.message ?? "Test email failed." });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {!ready && (
        <p className="rounded-lg border border-border bg-surface-2/60 px-4 py-3 text-sm text-fg-muted" role="status" data-testid="setup-propagating">
          {waitedS > 15 * 60
            ? "Microsoft still hasn't applied the permissions. Check them on the Microsoft 365 page."
            : "Microsoft is applying the new app's permissions. This usually takes 1–5 minutes; the test email unlocks on its own."}
        </p>
      )}
      <div className="flex flex-col gap-4">
        <div>
          <Label htmlFor="setup-send-from">Send from</Label>
          {options.length > 0 ? (
            <Select id="setup-send-from" value={from} onChange={(e) => void choose(e.target.value)} data-testid="setup-send-from">
              {!from && <option value="">Choose a mailbox…</option>}
              {options.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </Select>
          ) : (
            <p className="text-sm text-fg-muted">
              No mailbox found yet. <a href={REPORTING} className="font-medium text-primary hover:underline">Create a shared mailbox</a>
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="setup-send-to">Send to</Label>
          <Input id="setup-send-to" type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-fg-muted">Filled in from your admin account. The Everything alert sends your reports here too.</p>
      {ready && from && !hasMailSend && (
        <p className="text-xs text-warning">Argus can&apos;t send mail yet: grant Mail.Send on the <a href={REPORTING} className="underline">Microsoft 365 page</a>.</p>
      )}
      <Button variant="outline" disabled={busy || !ready || !from || !hasMailSend || !sendTo.includes("@")} onClick={() => void sendTest()} data-testid="setup-test-email">
        {busy ? "Sending…" : "Send test email"}
      </Button>
      {msg && <p className={msg.ok ? "text-sm text-success" : "text-sm text-danger"} role="status">{msg.text}</p>}
    </div>
  );
}
