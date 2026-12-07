import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in — Argus" };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col bg-bg px-4">
      <div className="flex flex-1 items-center justify-center py-12">
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
      <footer className="pb-6 text-center text-xs text-fg-muted" data-testid="login-footer">
        <a
          href="https://www.griffin31.com/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 hover:text-fg"
        >
          Powered by
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
          <img src="/brand/griffin31-wordmark-dark.png" alt="Griffin31" width={81} height={22} className="h-[22px] w-auto dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
          <img src="/brand/griffin31-wordmark-light.png" alt="Griffin31" width={81} height={22} className="hidden h-[22px] w-auto dark:block" />
        </a>
        <p className="mt-1.5">Caffeine and questionable life choices.</p>
      </footer>
    </main>
  );
}
