import type { Metadata } from "next";
import Link from "next/link";
import { ArgusMark } from "@/components/icons";
import { LinkButton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Page not found — Argus" };

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col bg-bg text-fg" data-testid="not-found">
      <header className="px-8 py-6">
        <Link href="/dashboard" className="inline-flex items-center gap-2 text-[17px] font-semibold tracking-tight">
          <ArgusMark className="h-6 w-6 text-fg" />
          argus
        </Link>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-24 text-center">
        <div className="text-[168px] font-light leading-none tracking-[-8px] text-fg-muted/30 max-sm:text-[104px]" aria-hidden="true">
          404
        </div>
        <h1 className="mt-5 text-[30px] font-semibold tracking-tight">Page not found</h1>
        <p className="mt-2 max-w-md text-[15px] text-fg-muted">This page doesn&apos;t exist, or it was moved or deleted.</p>
        <p className="mt-1 text-[13px] italic text-fg-muted/80">Even Argus can&apos;t see this one.</p>
        <LinkButton href="/dashboard" variant="solid" size="lg" className="mt-7" data-testid="not-found-home">
          Go to the Dashboard
        </LinkButton>
      </div>
    </main>
  );
}
