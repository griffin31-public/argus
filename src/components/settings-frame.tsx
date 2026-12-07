"use client";

import { usePathname } from "next/navigation";
import { AppShell } from "@/components/app-shell";

/** Pages the sidebar shows on their own: no Settings title there. */
const OWN_PAGES: Record<string, string> = {
  "/settings/integrations": "Integrations",
  "/settings/users": "Users & roles",
  "/settings/recipients": "Groups",
};

/** Settings pages share one full-width frame (no tabs); Integrations, Users & roles and Groups have their own sidebar entry and title. */
export function SettingsFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const own = Object.keys(OWN_PAGES).find((p) => pathname === p || pathname.startsWith(`${p}/`));
  return (
    <AppShell title={own ? OWN_PAGES[own] : "Settings"}>
      <div className="w-full">
        {children}
      </div>
    </AppShell>
  );
}
