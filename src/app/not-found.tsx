import type { Metadata } from "next";
import Link from "next/link";
import { ArgusMark } from "@/components/icons";
import { LinkButton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Page not found — Argus" };

/**
 * The 0 in 404: a closed eye ("Even Argus can't see this one"), or a plain 0.
 * Switch to "plain" for the quiet 404 with no drawing.
 */
const ZERO: "closed-eye" | "plain" = "closed-eye";

function ClosedEye() {
  return (
    <svg
      viewBox="0 0 60 50"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[124px] w-[150px] max-sm:h-[76px] max-sm:w-[92px]"
      aria-hidden="true"
    >
      <path d="M4 22c7 10 15 14 26 14s19-4 26-14" />
      <path d="M14 31l-4 6M23 35l-2 7M37 35l2 7M46 31l4 6" />
    </svg>
  );
}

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
        <div
          className="flex items-center gap-[14px] text-[168px] font-light leading-none tracking-[-6px] text-fg-muted/30 max-sm:text-[104px]"
          role="img"
          aria-label="404"
          data-testid="not-found-code"
        >
          <span aria-hidden="true">4</span>
          {ZERO === "closed-eye" ? <ClosedEye /> : <span aria-hidden="true">0</span>}
          <span aria-hidden="true">4</span>
        </div>
        <h1 className="mt-6 text-[30px] font-semibold tracking-tight">Page not found</h1>
        <p className="mt-2 max-w-md text-[15px] text-fg-muted">This page doesn&apos;t exist, or it was moved or deleted.</p>
        <p className="mt-1 text-[13px] italic text-fg-muted/80">Even Argus can&apos;t see this one.</p>
        <LinkButton href="/dashboard" variant="solid" size="lg" className="mt-7" data-testid="not-found-home">
          Go to the Dashboard
        </LinkButton>
      </div>
    </main>
  );
}
