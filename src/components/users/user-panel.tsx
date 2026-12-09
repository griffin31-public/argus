"use client";

import { useState } from "react";
import { PanelSection, SidePanel } from "@/components/ui/side-panel";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import { EntraPersonPicker, type EntraPerson } from "./entra-person-picker";
import { NoticeBanner } from "./notice-banner";
import { UserAvatar } from "./user-avatar";
import { UserGroups } from "./user-groups";
import { STATUS_META, call, mailNotice, statusOf, type CallResult, type MailResult, type Notice, type UserRow } from "./types";

interface PanelProps {
  user: UserRow;
  self: boolean;
  canMail: boolean;
  notice: Notice;
  setNotice: (n: Notice) => void;
  /** Run a change, show its result and reload the list. */
  act: (fn: () => Promise<CallResult>, success: string) => Promise<CallResult>;
  onClose: () => void;
}

/** Everything about one user, in a side panel. A native modal dialog: Esc and focus come free. */
export function UserPanel({ user: u, self, canMail, notice, setNotice, act, onClose }: PanelProps) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const name = u.displayName ?? u.username;
  const status = statusOf(u);
  const local = u.authSource === "local";
  const resetBlocked = !u.email ? "Add an email first." : !canMail ? "Set up a sender mailbox first." : null;
  const patch = (body: object, success: string) =>
    act(() => call(`/api/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }), success);

  async function send(path: "password" | "invite", sent: string, what: string) {
    const r = await call(`/api/users/${u.id}/${path}`, { method: "POST" });
    setNotice(r.ok ? mailNotice(r.data as MailResult, sent, what) : { tone: "error", text: r.message ?? "Failed" });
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
      subtitle={`${ROLE_LABEL[u.role]} · ${STATUS_META[status].label} · ${local ? "Password" : "Microsoft"}`}
    >
          <NoticeBanner notice={notice} />

          <PanelSection title="Sign-in & recovery">
            {local ? (
              <>
                <EmailsForm key={`${u.email}|${u.recoveryEmail}`} user={u} onSave={(body) => patch(body, `Emails of ${name} saved.`)} />
                <label className="flex items-start gap-3 rounded-lg border border-border-subtle bg-surface-2/30 p-3">
                  <span className="order-2">
                    <span className="block text-sm font-medium">Allow self-service password reset</span>
                    <span className="mt-0.5 block text-xs text-fg-muted">
                      {u.selfResetEnabled && !u.email && !u.recoveryEmail
                        ? "On, but there is no address to send a code to."
                        : "Lets this user reset a forgotten password with an emailed code."}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    className="order-1 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    data-testid={`user-self-reset-${u.username}`}
                    checked={u.selfResetEnabled}
                    onChange={(e) => {
                      const on = e.target.checked;
                      void patch({ selfResetEnabled: on }, `Self-service password reset turned ${on ? "on" : "off"} for ${name}.`);
                    }}
                  />
                </label>
              </>
            ) : (
              <p className="text-xs text-fg-muted">
                Signs in with Microsoft as <span className="text-fg">{u.email ?? u.username}</span>. Email and password are
                managed in Entra ID.
              </p>
            )}
          </PanelSection>

          <PanelSection title="Role">
            <Select
              aria-label={`Role for ${u.username}`}
              data-testid={`user-role-${u.username}`}
              value={u.role}
              onChange={(e) => void patch({ role: e.target.value }, `${name} is now ${ROLE_LABEL[e.target.value as Role]}.`)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
            <p className="text-xs text-fg-muted">{ROLE_DESCRIPTION[u.role]}</p>
          </PanelSection>

          <PanelSection title="Gets reports">
            <UserGroups user={u} setNotice={setNotice} />
          </PanelSection>

          <PanelSection title="Access">
            {local && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  data-testid={`user-reset-${u.username}`}
                  disabled={Boolean(resetBlocked)}
                  onClick={() =>
                    void send("password", `Emailed a new one-time password to ${u.email}.`, "Password reset")
                  }
                >
                  Send one-time password
                </Button>
                {resetBlocked && <p className="text-xs text-fg-muted">{resetBlocked}</p>}
              </>
            )}
            {status === "invited" && (
              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                data-testid={`user-resend-${u.username}`}
                onClick={() => void send("invite", `Invitation sent again to ${u.email ?? u.username}.`, "Invitation not resent")}
              >
                Resend invite
              </Button>
            )}
            {!self && !u.disabledAt && (
              <Button
                size="sm"
                variant="secondary"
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


/** Email and recovery email, saved together. Only changed fields are sent. */
function EmailsForm({ user: u, onSave }: { user: UserRow; onSave: (body: object) => Promise<CallResult> }) {
  const [email, setEmail] = useState(u.email ?? "");
  const [recovery, setRecovery] = useState(u.recoveryEmail ?? "");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<EntraPerson | null>(null);
  const changes = {
    ...(email !== (u.email ?? "") ? { email } : {}),
    ...(recovery !== (u.recoveryEmail ?? "") ? { recoveryEmail: recovery } : {}),
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(changes);
      }}
    >
      <div>
        <Label htmlFor="panel-email">Email</Label>
        <Input id="panel-email" type="email" placeholder="Not set" value={email} onChange={(e) => setEmail(e.target.value)} />
        {picking ? (
          <div className="mt-2">
            <EntraPersonPicker
              value={picked}
              onChange={(p) => {
                setPicked(p);
                if (p) setEmail(p.email);
              }}
            />
          </div>
        ) : (
          <button type="button" className="mt-1.5 text-[12px] font-medium text-primary hover:underline" onClick={() => setPicking(true)}>
            Pick from Entra ID
          </button>
        )}
      </div>
      <div>
        <Label htmlFor="panel-recovery">Recovery email</Label>
        <Input
          id="panel-recovery"
          type="email"
          placeholder="Optional, e.g. a personal address"
          value={recovery}
          onChange={(e) => setRecovery(e.target.value)}
        />
        <p className="mt-1.5 text-[12px] text-fg-muted">If set, password reset codes go here instead.</p>
      </div>
      {Object.keys(changes).length > 0 && (
        <Button size="sm" type="submit" variant="solid" data-testid="user-email-save">
          Save emails
        </Button>
      )}
    </form>
  );
}
