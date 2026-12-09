"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/auth/access";
import { AuthSplit } from "@/components/auth-split";
import { Button, Input, Label } from "@/components/ui/primitives";
import { ForgotPassword } from "./forgot-password";

type Mode = "loading" | "login" | "setup";

interface ApiBody {
  success: boolean;
  data?: { needsSetup?: boolean; minPasswordLength?: number };
  error?: { message?: string; fields?: Record<string, string> };
}

export function LoginForm() {
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>("loading");
  const [minLen, setMinLen] = useState(10);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // install.sh prints /login#setup=<code> (a fragment never reaches server logs); ?setup= still works.
  const [setupCode, setSetupCode] = useState(params.get("setup") ?? "");
  // Errors from the Microsoft sign-in callback arrive as ?error=…
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [microsoft, setMicrosoft] = useState(false);
  const [canReset, setCanReset] = useState(false);
  const [resetChannel, setResetChannel] = useState<"email" | "log">("email");
  const [containerName, setContainerName] = useState("argus");
  const [forgot, setForgot] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");

  useEffect(() => {
    // Keep the code out of the address bar once it is in the form.
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get("setup");
    if (fromHash) setSetupCode(fromHash);
    if (fromHash || params.has("setup")) {
      const url = new URL(window.location.href);
      url.searchParams.delete("setup");
      url.hash = "";
      window.history.replaceState(null, "", url);
    }
  }, [params]);

  useEffect(() => {
    void fetch("/api/auth/setup")
      .then((r) => r.json() as Promise<ApiBody>)
      .then((b) => {
        if (b.data?.minPasswordLength) setMinLen(b.data.minPasswordLength);
        setMode(b.data?.needsSetup ? "setup" : "login");
      })
      .catch(() => setMode("login"));
    void fetch("/api/auth/providers")
      .then((r) => r.json())
      .then((b) => {
        setMicrosoft(Boolean(b.data?.microsoft));
        setCanReset(Boolean(b.data?.passwordReset));
        if (b.data?.resetChannel === "log") setResetChannel("log");
        if (typeof b.data?.containerName === "string") setContainerName(b.data.containerName);
      })
      .catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === "setup" && password !== confirm) {
      setError("Passwords don't match");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(mode === "setup" ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(mode === "setup" ? { username, password, setupCode, email } : { username, password }),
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

  const isSetup = mode === "setup";
  const title = forgot ? "Reset your password" : isSetup ? "Set up Argus" : "Welcome back";
  const subtitle = forgot
    ? resetChannel === "log"
      ? "Argus writes a code to its log, then you choose a new password."
      : "We email you a code, then you choose a new password."
    : isSetup
      ? "Create the first admin account."
      : microsoft
        ? "Sign in with Microsoft or with your Argus username and password."
        : "Sign in with your Argus username and password.";

  return (
    <AuthSplit title={title} subtitle={subtitle}>
        {forgot ? (
          <ForgotPassword
            initialUsername={username}
            minLength={minLen}
            channel={resetChannel}
            containerName={containerName}
            onClose={(done) => {
              setForgot(false);
              setNotice(done?.message ?? null);
              if (done) {
                setUsername(done.username);
                setPassword("");
              }
              setError(null);
            }}
          />
        ) : (
        <>
          {microsoft && !isSetup && (
            <div className="mb-5 space-y-4">
              <a
                href={`/api/auth/microsoft/start?next=${encodeURIComponent(safeNextPath(params.get("next")))}`}
                data-testid="sign-in-microsoft"
                className="flex h-10 w-full items-center justify-center gap-2.5 rounded-md border border-border-strong bg-surface text-[15px] font-medium text-fg shadow-sm transition-colors hover:bg-bg-subtle"
              >
                <svg aria-hidden viewBox="0 0 21 21" className="h-4 w-4">
                  <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                  <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                  <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                  <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                </svg>
                Sign in with Microsoft
              </a>
              <div className="flex items-center gap-3 text-[12px] uppercase tracking-wider text-fg-muted">
                <span className="h-px flex-1 bg-border" />
                or with an Argus account
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}
          {notice && (
            <p role="status" className="mb-4 rounded-lg border border-success/30 bg-success/5 px-3 py-2 text-xs text-success">
              {notice}
            </p>
          )}
          <form onSubmit={submit} className="flex flex-col gap-4" data-testid="login-form">
            {isSetup && (
              <div>
                <Label htmlFor="setup-code">Setup code</Label>
                <Input
                  id="setup-code"
                  name="setup-code"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  required
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  className="font-mono"
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  aria-describedby="setup-code-hint"
                />
                <p id="setup-code-hint" className="mt-1.5 text-xs text-fg-muted">
                  Printed by <code className="font-mono text-fg">./install.sh</code> and in the Argus log.
                </p>
              </div>
            )}
            <div>
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                name="username"
                autoComplete="username"
                autoFocus={!isSetup}
                required
                disabled={mode === "loading"}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
            <div>
              <div className="flex items-baseline justify-between">
                <Label htmlFor="password">Password</Label>
                {!isSetup && mode === "login" && canReset && (
                  <button
                    type="button"
                    className="text-sm text-primary-press hover:underline"
                    data-testid="forgot-password-link"
                    onClick={() => {
                      setForgot(true);
                      setNotice(null);
                    }}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={isSetup ? "new-password" : "current-password"}
                required
                minLength={isSetup ? minLen : undefined}
                disabled={mode === "loading"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-describedby={isSetup ? "password-hint" : undefined}
              />
              {isSetup && (
                <p id="password-hint" className="mt-1.5 text-xs text-fg-muted">
                  At least {minLen} characters.
                </p>
              )}
            </div>
            {isSetup && (
              <div>
                <Label htmlFor="confirm">Confirm password</Label>
                <Input
                  id="confirm"
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            )}
            {isSetup && (
              <div>
                <Label htmlFor="setup-email">Email</Label>
                <Input
                  id="setup-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby="setup-email-hint"
                />
                <p id="setup-email-hint" className="mt-1.5 text-xs text-fg-muted">
                  Your first reports are sent here, and so are password reset codes.
                </p>
              </div>
            )}
            {error && (
              <p id="login-error" role="alert" className="text-xs text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="solid" size="lg" className="mt-1 text-[15px] font-medium" disabled={busy || mode === "loading" || !username || !password || (isSetup && (!setupCode || !email.trim()))}>
              {busy ? (isSetup ? "Creating…" : "Signing in…") : isSetup ? "Create account" : "Sign in"}
            </Button>
            {!isSetup && mode === "login" && !canReset && (
              <p className="text-[12px] text-fg-muted">
                Forgot your password? On the host run{" "}
                <code className="font-mono" data-testid="reset-cli-hint">
                  docker exec {containerName} bun run auth:reset-password &lt;username&gt;
                </code>
                .
              </p>
            )}
          </form>
        </>
        )}
    </AuthSplit>
  );
}
