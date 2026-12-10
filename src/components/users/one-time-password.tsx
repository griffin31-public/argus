"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

/**
 * A one-time password, shown once. Argus keeps only its hash, so the admin copies it
 * now and passes it on; the user chooses their own at first sign-in.
 */
export function OneTimePassword({ username, password }: { username: string; password: string }) {
  const [copied, setCopied] = useState(false);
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
            ?.writeText(password)
            .then(() => setCopied(true))
            .catch(() => undefined);
        }}
        data-testid="one-time-password-copy"
      >
        {copied ? "Copied" : "Copy password"}
      </Button>
      <p className="text-[12px] text-fg-muted">
        Shown only now. Give it to them yourself; at first sign-in Argus asks them to choose their own password.
      </p>
    </div>
  );
}
