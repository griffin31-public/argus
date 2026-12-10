import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { LinkButton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Page not found — Argus" };

export default function NotFound() {
  return (
    <AppShell title="Page not found" description="This page doesn't exist, or it was moved or deleted.">
      <LinkButton href="/dashboard" variant="solid" data-testid="not-found-home">
        Go to the Dashboard
      </LinkButton>
    </AppShell>
  );
}
