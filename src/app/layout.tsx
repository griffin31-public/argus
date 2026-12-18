import type { Metadata } from "next";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import Script from "next/script";
import { headers } from "next/headers";
import { NONCE_HEADER } from "@/lib/csp";
import "./globals.css";
import { ToastProvider } from "@/components/ui/toast";

// IBM Plex Sans and Mono are bundled from @fontsource, so builds stay offline-safe
// and deterministic across Docker and multi-arch CI runners.

export const metadata: Metadata = {
  title: "Argus — M365 Notifications",
  description: "Self-hosted Microsoft 365 admin notification system",
};

// Set the dark class and the color theme (public/themes/<id>.css) before paint to avoid a flash.
const themeScript = `(function(){try{var e=document.documentElement;var s=localStorage.getItem('argus-theme');var d=s?s==='dark':matchMedia('(prefers-color-scheme: dark)').matches;e.classList.toggle('dark',d);var p=localStorage.getItem('argus-palette');if(p&&p!=='default'&&/^[a-z0-9-]+$/.test(p)){var l=document.createElement('link');l.id='argus-theme-css';l.rel='stylesheet';l.href='/themes/'+p+'.css';document.head.appendChild(l);e.setAttribute('data-theme',p);}}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The proxy's per-request nonce (Content Security Policy). Reading headers also makes every
  // page render per request, which the nonce needs.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <body className="min-h-screen font-sans selection:bg-primary/25">
        <Script id="theme-init" strategy="beforeInteractive" nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
