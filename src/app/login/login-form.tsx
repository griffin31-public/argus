"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/auth/access";
import { AuthSplit } from "@/components/auth-split";
import { Button, Input, Label } from "@/components/ui/primitives";

interface ApiBody {
  success: boolean;
  data?: { firstRun?: boolean; containerName?: string };
  error?: { message?: string; fields?: Record<string, string> };
}

export function LoginForm() {
  const params = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  const [containerName, setContainerName] = useState("argus");

  useEffect(() => {
    // Also creates the first admin on a fresh install (from the host's settings).
    void fetch("/api/auth/setup")
      .then((r) => r.json() as Promise<ApiBody>)
      .then((b) => {
        setFirstRun(Boolean(b.data?.firstRun));
        if (typeof b.data?.containerName === "string") setContainerName(b.data.containerName);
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
    <AuthSplit title={firstRun ? "Sign in to Argus" : "Welcome back"} subtitle="Sign in with your Argus username and password.">
      {firstRun && (
        <div className="mb-5 rounded-lg border border-border-subtle bg-surface px-3 py-2.5 text-xs text-fg-muted" data-testid="first-run-hint">
          <p className="font-medium text-fg">First time here?</p>
          <p className="mt-1">
            Sign in as the admin: the username is <code className="font-mono text-fg">ARGUS_ADMIN_USERNAME</code> (default{" "}
            <code className="font-mono text-fg">admin</code>) and the password is <code className="font-mono text-fg">ARGUS_ADMIN_PASSWORD</code>. If you
            didn&apos;t set one, Argus printed it in its log:
          </p>
          <code className="mt-1.5 block break-all font-mono text-fg">docker logs {containerName} | grep &quot;Admin password&quot;</code>
        </div>
      )}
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
        </div>
        {error && (
          <p id="login-error" role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="solid" size="lg" className="mt-1 text-[15px] font-medium" disabled={busy || !username || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <p className="text-[12px] text-fg-muted">
          Forgot your password? Ask an Argus admin to reset it, or on the host run{" "}
          <code className="font-mono" data-testid="reset-cli-hint">
            docker exec {containerName} bun run auth:reset-password &lt;username&gt;
          </code>
          .
        </p>
      </form>
    </AuthSplit>
  );
}
