"use client";

import { AppShell } from "@/components/app-shell";
import { Button, LinkButton } from "@/components/ui/primitives";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <AppShell
      title="Something went wrong"
      description={
        <>
          Argus could not show this page. Try again, and if it keeps failing, check the Argus log
          {error.digest ? (
            <>
              {" "}for <code className="font-mono">{error.digest}</code>
            </>
          ) : null}
          .
        </>
      }
    >
      <div className="flex gap-2">
        <Button variant="solid" onClick={reset} data-testid="error-retry">
          Try again
        </Button>
        <LinkButton href="/dashboard">Go to the Dashboard</LinkButton>
      </div>
    </AppShell>
  );
}
