"use client";

import { useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { EntraPersonPicker, type EntraPerson } from "./entra-person-picker";
import { call, mailNotice, type MailResult, type Notice } from "./types";

type AddMode = "entra" | "local";

/** The "Invite user" side panel: fields in the body, Cancel and the main action in the footer. */
export function AddUser({ onDone, onClose }: { onDone: (n: Notice) => Promise<void>; onClose: () => void }) {
  const [mode, setMode] = useState<AddMode>("entra");
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // From Entra ID
  const [picked, setPicked] = useState<EntraPerson | null>(null);
  const [sendEmail, setSendEmail] = useState(true);
  // With password (one-time password is emailed; never shown here)
  const [email, setEmail] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body =
      mode === "entra" ? { source: "entra", entraId: picked?.id, role, sendEmail } : { source: "local", email, role };
    const r = await call("/api/users", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) {
      setError(r.message ?? "Could not add user");
      return;
    }
    const d = r.data as MailResult;
    if (mode === "local") {
      const to = email.trim().toLowerCase();
      await onDone(mailNotice(d, `Added ${to} and emailed them a one-time password.`, `Added ${to}`));
    } else if (!sendEmail) {
      await onDone({ tone: "ok", text: `Added ${picked?.displayName}. They can sign in with Microsoft.` });
    } else {
      await onDone(mailNotice(d, `Invitation sent to ${picked?.email}.`, `Added ${picked?.displayName}`));
    }
  }

  const canSubmit = mode === "entra" ? Boolean(picked) : /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim());

  return (
    <SidePanel
      title="Invite user"
      subtitle="Who can sign in to Argus"
      onClose={onClose}
      testId="user-add-panel"
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form="user-add-form" variant="solid" disabled={busy || !canSubmit} data-testid="user-add-submit">
            {busy ? "Adding…" : mode === "entra" ? (sendEmail ? "Invite" : "Add") : "Add & email password"}
          </Button>
        </PanelActions>
      }
    >
    <form id="user-add-form" onSubmit={submit} data-testid="user-add-form" className="space-y-4">
      <div>
        <Label htmlFor="user-add-mode">Add someone</Label>
        <Select
          id="user-add-mode"
          value={mode}
          onChange={(e) => {
            setMode(e.target.value as AddMode);
            setError(null);
          }}
          data-testid="user-add-mode"
        >
          <option value="entra">From Entra ID</option>
          <option value="local">With password</option>
        </Select>
      </div>

      {mode === "entra" ? (
        <div>
          <Label>Person</Label>
          <EntraPersonPicker value={picked} onChange={setPicked} />
        </div>
      ) : (
        <div>
          <Label htmlFor="new-email">Email</Label>
          <Input
            id="new-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="dana@contoso.com"
          />
        </div>
      )}

      <div>
        <Label htmlFor="new-role">Role</Label>
        <Select id="new-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
        <p className="mt-1.5 text-[12px] text-fg-muted" data-testid="user-add-role-hint">
          {ROLE_LABEL[role]}: {ROLE_DESCRIPTION[role]}
        </p>
      </div>

      {mode === "entra" ? (
        <label className="flex items-center gap-2 text-xs text-fg">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
            checked={sendEmail}
            onChange={(e) => setSendEmail(e.target.checked)}
            data-testid="user-add-send-email"
          />
          Email them an invitation to sign in with Microsoft
        </label>
      ) : (
        <p className="text-[12px] text-fg-muted">Argus emails a one-time password.</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </form>
    </SidePanel>
  );
}
