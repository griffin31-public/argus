import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in — Argus" };

function CoffeeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Z" />
      <path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17" />
      <path d="M8 3.5c-.6.8-.6 1.7 0 2.5M11.5 3.5c-.6.8-.6 1.7 0 2.5" />
    </svg>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-12">
      <Suspense>
        <LoginForm />
      </Suspense>
      {/* Sits right under the form, so the page reads as one block on tall screens. */}
      <footer className="mt-12 w-full max-w-[560px] text-sm text-fg-muted" data-testid="login-footer">
        <div className="mx-auto mb-6 max-w-[440px] border-t border-border" />
        <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
          <a
            href="https://www.griffin31.com/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 hover:text-fg"
          >
            Powered by
            {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
            <img src="/brand/griffin31-wordmark-dark.png" alt="Griffin31" width={95} height={26} className="h-[26px] w-auto dark:hidden" />
            {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
            <img src="/brand/griffin31-wordmark-light.png" alt="Griffin31" width={95} height={26} className="hidden h-[26px] w-auto dark:block" />
          </a>
          <span className="-ml-1">,</span>
          <CoffeeIcon />
          caffeine and questionable life choices.
        </p>
      </footer>
    </main>
  );
}
