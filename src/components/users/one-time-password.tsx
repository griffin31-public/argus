"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

/**
 * A one-time password, shown once. Argus keeps only its hash, so the admin copies the
 * sign-in details now and passes them on; the user chooses their own password at first
 * sign-in.
 */
export function OneTimePassword({ username, password }: { username: string; password: string }) {
  const [copied, setCopied] = useState(false);
  const details = `Argus: ${window.location.origin}\nUsername: ${username}\nOne-time password: ${password}`;
  return (
    <div className="space-y-3 rounded-lg border border-border-subtle bg-surface px-3 py-3" data-testid="one-time-password">
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="text-xs text-fg-muted">Username</dt>
          <dd className="font-mono text-fg">{username}</dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">One-time password</dt>
          <dd className="break-all font-mono text-[15px] font-semibold text-fg" data-testid="one-time-password-value">
            {password}
          </dd>
        </div>
      </dl>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(details)
            .then(() => setCopied(true))
            .catch(() => undefined);
        }}
        data-testid="one-time-password-copy"
      >
        {copied ? "Copied" : "Copy sign-in details"}
      </Button>
      <p className="text-[12px] text-fg-muted">Shown only once. They choose their own password when they first sign in.</p>
    </div>
  );
}
