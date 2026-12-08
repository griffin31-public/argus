import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";
import { IconCoffee } from "@/components/icons";

export const metadata: Metadata = { title: "Sign in — Argus" };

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
          <IconCoffee className="h-5 w-5" />
          caffeine and questionable life choices.
        </p>
      </footer>
    </main>
  );
}
