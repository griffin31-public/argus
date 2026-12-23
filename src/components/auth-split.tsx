import { ArgusMark, IconCoffee } from "@/components/icons";
import { GRIFFIN31_URL } from "@/lib/griffin31";

/**
 * Split screen for the signed-out pages (sign in, set up, reset and change password):
 * the form on the left, the dark brand panel on the right. On narrow screens the
 * panel drops below the form.
 */
export function AuthSplit({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-wrap text-fg">
      <div className="flex min-h-screen flex-[1_1_480px] flex-col items-center bg-surface px-6 py-8 sm:px-12 dark:bg-bg">
        <div className="flex w-full max-w-[380px] flex-1 flex-col justify-center gap-7 py-8">
          <div className="flex items-center gap-2.5">
            <ArgusMark className="h-[30px] w-[30px] text-fg" />
            <span className="text-[23px] font-semibold tracking-[-0.02em]">argus</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="text-[30px] font-semibold leading-tight tracking-[-0.015em]">{title}</h1>
            {subtitle && <p className="text-[15px] text-fg-muted">{subtitle}</p>}
          </div>
          <div className="[&_input]:h-10 [&_input]:text-[15px] [&_label]:text-sm">{children}</div>
        </div>
        <AuthFooter />
      </div>
      <aside
        aria-hidden="true"
        className="relative flex flex-[1.4_1_560px] items-center overflow-hidden bg-sidebar-bg px-8 py-16 text-white sm:px-[72px]"
      >
        <ArgusMark mono className="pointer-events-none absolute -bottom-[70px] -right-[90px] h-[560px] w-[560px] text-white opacity-[0.07]" />
        <div className="relative flex max-w-[540px] flex-col gap-5">
          <h2 className="text-[34px] font-semibold leading-[1.2] tracking-[-0.015em]">
            Keep an eye on Microsoft 365. Not on another cloud vendor.
          </h2>
          <p className="text-base text-white/80">
            Get notified only when it counts, and verify every automated fix in Audit before it runs.
          </p>
          <p className="mt-2 flex flex-wrap gap-2.5 text-[13px] text-white/70">
            <span>Open source</span>
            <span>·</span>
            <span>One Docker container</span>
            <span>·</span>
            <span>Less clicking, more coffee</span>
          </p>
        </div>
      </aside>
    </main>
  );
}

function AuthFooter() {
  return (
    <footer className="text-[13px] text-fg-muted" data-testid="login-footer">
      <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
        <a href={GRIFFIN31_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-fg">
          Powered by
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
          <img src="/brand/griffin31-wordmark-dark.png" alt="Griffin31" width={66} height={18} className="h-[18px] w-auto dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static wordmark, no optimizer needed */}
          <img src="/brand/griffin31-wordmark-light.png" alt="Griffin31" width={66} height={18} className="hidden h-[18px] w-auto dark:block" />
        </a>
        <span className="-ml-1">,</span>
        <IconCoffee className="h-4 w-4" />
        caffeine and questionable life choices.
      </p>
    </footer>
  );
}
