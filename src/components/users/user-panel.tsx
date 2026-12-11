"use client";

import { useState } from "react";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { Button, Input, Label, LinkButton, Select } from "@/components/ui/primitives";
import { ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { NoticeBanner } from "./notice-banner";
import { OneTimePassword } from "./one-time-password";
import { UserAvatar } from "./user-avatar";
import { UserGroups } from "./user-groups";
import { STATUS_META, call, statusOf, type CallResult, type Notice, type UserRow } from "./types";

interface PanelProps {
  user: UserRow;
  self: boolean;
  notice: Notice;
  setNotice: (n: Notice) => void;
  /** Run a change, show its result and reload the list. */
  act: (fn: () => Promise<CallResult>, success: string) => Promise<CallResult>;
  onClose: () => void;
}

/** Everything about one user, in a side panel. A native modal dialog: Esc and focus come free. */
export function UserPanel({ user: u, self, notice, setNotice, act, onClose }: PanelProps) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const name = u.displayName ?? u.username;
  const status = statusOf(u);
  const patch = (body: object, success: string) =>
    act(() => call(`/api/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }), success);

  async function resetPassword() {
    setConfirmReset(false);
    const r = await act(() => call(`/api/users/${u.id}/password`, { method: "POST" }), `New one-time password for ${name}. They were signed out everywhere.`);
    if (r.ok) setNewPassword((r.data as { password: string }).password);
  }

  return (
    <SidePanel
      testId="user-panel"
      onClose={onClose}
      icon={<UserAvatar user={u} />}
      title={
        <>
          {name}
          {self && <span className="ml-2 text-[12px] font-normal text-fg-muted">(you)</span>}
        </>
      }
      subtitle={`${ROLE_LABEL[u.role]} · ${STATUS_META[status].label}`}
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form="user-edit-form" variant="solid" data-testid="user-details-save">
            Save
          </Button>
        </PanelActions>
      }
    >
          <NoticeBanner notice={notice} />

          <EditForm
            key={`${u.displayName}|${u.email}|${u.role}`}
            user={u}
            self={self}
            onSave={(body) => patch(body, `${name} saved.`)}
          />

          {u.email && (
            <PanelSection title="Gets reports">
              <UserGroups user={u} setNotice={setNotice} />
            </PanelSection>
          )}

          <PanelSection title="Actions">
            {self ? (
              <LinkButton href="/change-password" variant="outline" size="sm" className="w-full" data-testid="user-change-password">
                Change password
              </LinkButton>
            ) : newPassword ? (
              <OneTimePassword username={u.username} password={newPassword} />
            ) : confirmReset ? (
              <div className="flex gap-2">
                <Button size="sm" variant="danger" className="flex-1" data-testid={`user-reset-confirm-${u.username}`} onClick={() => void resetPassword()}>
                  Reset and sign out
                </Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setConfirmReset(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                data-testid={`user-reset-${u.username}`}
                title="Replace their password with a one-time password and sign them out everywhere"
                onClick={() => setConfirmReset(true)}
              >
                Reset password
              </Button>
            )}
            {!self && !u.disabledAt && (
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                data-testid={`user-signout-${u.username}`}
                title="End this user's sessions on every browser and device"
                onClick={() =>
                  void act(() => call(`/api/users/${u.id}/sessions/revoke`, { method: "POST" }), `${name} was signed out everywhere.`)
                }
              >
                Sign out everywhere
              </Button>
            )}
          </PanelSection>

          {!self && (
            <PanelSection title="Danger zone" className="border-t border-danger/20 pt-5">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  data-testid={`user-toggle-${u.username}`}
                  onClick={() =>
                    void patch({ disabled: !u.disabledAt }, `${name} ${u.disabledAt ? "enabled" : "disabled"}.`)
                  }
                >
                  {u.disabledAt ? "Enable" : "Disable"}
                </Button>
                {confirmRemove ? (
                  <Button
                    size="sm"
                    variant="danger"
                    className="flex-1"
                    data-testid={`user-remove-confirm-${u.username}`}
                    onClick={async () => {
                      const r = await act(() => call(`/api/users/${u.id}`, { method: "DELETE" }), `${name} removed.`);
                      if (r.ok) onClose();
                    }}
                  >
                    Confirm remove
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 text-danger"
                    data-testid={`user-remove-${u.username}`}
                    onClick={() => setConfirmRemove(true)}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </PanelSection>
          )}
    </SidePanel>
  );
}


/** Name, email (where reports go) and role, saved together by the panel's Save. Only changed fields are sent. */
function EditForm({ user: u, self, onSave }: { user: UserRow; self: boolean; onSave: (body: object) => Promise<CallResult> }) {
  const [displayName, setDisplayName] = useState(u.displayName ?? "");
  const [email, setEmail] = useState(u.email ?? "");
  const [role, setRole] = useState<Role>(u.role);
  const changes = {
    ...(displayName !== (u.displayName ?? "") ? { displayName } : {}),
    ...(email !== (u.email ?? "") ? { email } : {}),
    ...(role !== u.role ? { role } : {}),
  };

  return (
    <form
      id="user-edit-form"
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (Object.keys(changes).length > 0) void onSave(changes);
      }}
    >
      <div>
        <Label htmlFor="panel-name">Name</Label>
        <Input id="panel-name" placeholder="Not set" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="panel-email">Email</Label>
        <Input id="panel-email" type="email" placeholder="Not set" value={email} onChange={(e) => setEmail(e.target.value)} />
        <p className="mt-1.5 text-[12px] text-fg-muted">For reports only.</p>
      </div>
      {/* Your own role stays as it is (the header shows it), so nobody demotes themselves by accident. */}
      {!self && (
        <div>
          <Label htmlFor="panel-role">Role</Label>
          <Select id="panel-role" data-testid={`user-role-${u.username}`} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <p className="mt-1.5 text-[12px] text-fg-muted">{ROLE_DESCRIPTION[role]}</p>
        </div>
      )}
    </form>
  );
}
