"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/auth/access";
import { AuthSplit } from "@/components/auth-split";
import { Button, Input, Label } from "@/components/ui/primitives";
import { IconCheck, IconCopy } from "@/components/icons";

interface ApiBody {
  success: boolean;
  data?: { firstRun?: boolean; containerName?: string; adminUsername?: string };
  error?: { message?: string; fields?: Record<string, string> };
}

export function LoginForm() {
  const params = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<ApiBody["data"]>();
  const firstRun = Boolean(setup?.firstRun);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    // Also creates the first admin on a fresh install (from the host's settings).
    void fetch("/api/auth/setup")
      .then((r) => r.json() as Promise<ApiBody>)
      .then((b) => {
        setSetup(b.data);
        // First run: there is only the admin account, so only the password is left to type.
        if (b.data?.firstRun && typeof b.data.adminUsername === "string") {
          const admin = b.data.adminUsername;
          setUsername((u) => u || admin);
        }
      })
      .catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const body = (await res.json()) as ApiBody;
      if (!res.ok || !body.success) {
        const field = body.error?.fields ? Object.values(body.error.fields)[0] : undefined;
        setError(field ?? body.error?.message ?? "Sign-in failed");
        return;
      }
      window.location.assign(safeNextPath(params.get("next")));
    } catch {
      setError("Could not reach Argus");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthSplit title={firstRun ? "Sign in to Argus" : "Welcome back"}>
      <form onSubmit={submit} className="flex flex-col gap-4" data-testid="login-form">
        <div>
          <Label htmlFor="username">Username</Label>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            autoFocus
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {firstRun && (
            <button
              type="button"
              className="mt-1.5 text-[12px] text-fg-muted underline-offset-2 hover:text-fg hover:underline"
              onClick={() => setShowHint((v) => !v)}
              data-testid="first-run-hint"
            >
              {showHint ? "Hide" : "Where\u2019s the admin password?"}
            </button>
          )}
          {firstRun && showHint && <AdminPasswordHint containerName={setup?.containerName} adminUsername={setup?.adminUsername ?? "admin"} />}
        </div>
        {error && (
          <p id="login-error" role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="solid" size="lg" className="mt-1 text-[15px] font-medium" disabled={busy || !username || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        {!firstRun && <p className="text-[12px] text-fg-muted">Forgot your password? Ask an admin.</p>}
      </form>
    </AuthSplit>
  );
}

/** First run: where the generated admin password is (the container log, or the terminal running Argus). */
function AdminPasswordHint({ containerName, adminUsername }: { containerName?: string; adminUsername: string }) {
  const [copied, setCopied] = useState(false);
  const [intro, command] = containerName
    ? ["Run on the host:", `docker logs ${containerName} 2>&1 | grep Admin | tail -1`]
    : [
        "It\u2019s in the terminal running Argus (\u201cAdmin password\u201d). Or set a new one in the Argus folder:",
        `bun run auth:reset-password ${adminUsername}`,
      ];
  return (
    <div className="mt-2 rounded-lg border border-border-subtle bg-surface px-3 py-2.5 text-xs text-fg-muted" data-testid="admin-password-hint">
      <p>{intro}</p>
      <div className="mt-1.5 flex items-center gap-1.5">
        <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-fg">{command}</code>
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy command"}
          title={copied ? "Copied" : "Copy command"}
          className="shrink-0 rounded p-1 text-fg-muted hover:bg-surface-2 hover:text-fg"
          onClick={() => void navigator.clipboard?.writeText(command).then(() => setCopied(true)).catch(() => undefined)}
          data-testid="admin-password-hint-copy"
        >
          {copied ? <IconCheck className="h-3.5 w-3.5 text-success" /> : <IconCopy className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}
