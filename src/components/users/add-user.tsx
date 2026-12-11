"use client";

import { useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { OneTimePassword } from "./one-time-password";
import { call } from "./types";

/**
 * The "Add user" side panel. On save Argus shows the new user's one-time password once;
 * nothing is emailed.
 */
export function AddUser({ onDone, onClose }: { onDone: () => Promise<void>; onClose: () => void }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { username, role, displayName: displayName || undefined, email: email || undefined };
    const r = await call("/api/users", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) {
      setError(r.message ?? "Could not add user");
      return;
    }
    const d = r.data as { user: { username: string }; password: string };
    setCreated({ username: d.user.username, password: d.password });
    await onDone();
  }

  if (created) {
    return (
      <SidePanel
        title={`${created.username} added`}
        onClose={onClose}
        testId="user-add-panel"
        footer={
          <Button variant="solid" onClick={onClose} data-testid="user-add-done">
            Done
          </Button>
        }
      >
        <OneTimePassword username={created.username} password={created.password} />
      </SidePanel>
    );
  }

  return (
    <SidePanel
      title="Add user"
      onClose={onClose}
      testId="user-add-panel"
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form="user-add-form" variant="solid" disabled={busy || !username.trim()} data-testid="user-add-submit">
            {busy ? "Adding…" : "Add user"}
          </Button>
        </PanelActions>
      }
    >
      <form id="user-add-form" onSubmit={submit} data-testid="user-add-form" className="space-y-4">
        <div>
          <Label htmlFor="new-username">Username</Label>
          <Input
            id="new-username"
            required
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="bob"
          />
        </div>
        <div>
          <Label htmlFor="new-name">Name</Label>
          <Input id="new-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Optional" />
        </div>
        <div>
          <Label htmlFor="new-email">Email</Label>
          <Input
            id="new-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Optional"
          />
          <p className="mt-1.5 text-[12px] text-fg-muted">For reports only.</p>
        </div>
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
            {ROLE_DESCRIPTION[role]}
          </p>
        </div>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
      </form>
    </SidePanel>
  );
}
