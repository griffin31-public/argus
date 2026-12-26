"use client";

import { Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconDashboard,
  IconJobs,
  IconCatalog,
  IconBell,
  IconSpark,
  IconLogs,
  IconSettings,
  IconPlug,
  IconShield,
  IconCloud,
  IconMoon,
  IconSun,
  IconMenu,
  IconPower,
  ArgusMark,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { CommandPalette } from "@/components/command-palette";
import { EditPanelHost } from "@/components/edit-panel-host";
import { SetupCard } from "@/components/setup-card/setup-card";
import { useCurrentUser, type CurrentUser } from "@/lib/use-current-user";
import { ROLE_LABEL } from "@/lib/auth/roles";
import { Griffin31Credit } from "@/components/griffin31";
import { UpdatePanel, updateLineLabel } from "@/components/update-panel";
import type { UpdateView } from "@/services/update/view";

type IconCmp = (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;

type NavItem = {
  href: string;
  label: string;
  icon: IconCmp;
  /** Other path prefixes that belong to this entry (e.g. detail pages reached from it). */
  also?: string[];
  /** Only shown to admins. */
  adminOnly?: boolean;
  /** Only shown once AI is turned on in Settings → AI. */
  needsAi?: boolean;
  /** Test id suffix when the href would make a long one (`nav-<testId>`). */
  testId?: string;
};

type NavGroup = { label?: string; items: NavItem[] };

/**
 * MENU: the work itself. TENANT: what it is connected to and who uses it,
 * then settings, then what happened (Activity last).
 */
const NAV_GROUPS: NavGroup[] = [
  {
    label: "Menu",
    items: [
      // Morning tenant pulse: exceptions, KPI trends and upcoming runs.
      { href: "/dashboard", label: "Dashboard", icon: IconDashboard },
      // Every configured report, automation and future scheduled check.
      { href: "/jobs", label: "Jobs", icon: IconJobs, also: ["/automations"] },
      // Security configuration drift: plain-English review queue and baseline watch.
      { href: "/drift", label: "Drift", icon: IconShield, testId: "drift" },
      // Who gets email, and when.
      { href: "/alerts", label: "Alerts", icon: IconBell, testId: "alerts" },
      // One catalog for read-only reports and tenant-changing automations.
      { href: "/catalog", label: "Catalog", icon: IconCatalog },
      // AI investigations: agents that read the tenant and report findings.
      { href: "/agents", label: "Investigations", icon: IconSpark, needsAi: true },
    ],
  },
  {
    label: "Tenant",
    items: [
      { href: "/settings/integrations", label: "Integrations", icon: IconPlug, testId: "integrations" },
      { href: "/settings/users", label: "Users", icon: IconShield, testId: "users", also: ["/users"], adminOnly: true },
      { href: "/backups", label: "Backups", icon: IconCloud, testId: "backups", adminOnly: true },
      { href: "/settings", label: "Settings", icon: IconSettings },
      // Every report run, automation run, log line and platform event.
      { href: "/activity", label: "Activity", icon: IconLogs, also: ["/runs", "/executions", "/automations/runs"] },
    ],
  },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

/** Most specific nav entry for a path (longest matching prefix across hrefs and aliases). */
function activeNavHref(pathname: string): string | undefined {
  const matches = NAV_ITEMS.flatMap((i) =>
    [i.href, ...(i.also ?? [])]
      .filter((p) => pathname === p || pathname.startsWith(`${p}/`))
      .map((p) => ({ href: i.href, len: p.length })),
  );
  return matches.sort((a, b) => b.len - a.len)[0]?.href;
}

/** The `dark` class on <html> is the theme; the command palette changes it too. */
function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function ThemeToggle() {
  // The server can't know the theme, so the button stays invisible until the browser answers.
  const theme = useSyncExternalStore(
    subscribeTheme,
    () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
    () => null,
  );
  const dark = theme !== "light";
  function toggle() {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("argus-theme", next ? "dark" : "light");
  }
  return (
    <button
      onClick={toggle}
      aria-label="Toggle theme"
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-fg-2 shadow-sm transition-colors",
        "hover:border-border-strong hover:text-fg",
        theme ? "opacity-100" : "opacity-0",
      )}
    >
      {dark ? <IconSun className="h-4 w-4" /> : <IconMoon className="h-4 w-4" />}
    </button>
  );
}

interface ShellHealth {
  label: string;
  dotClass: string;
  version: string;
  env?: string;
  authEnabled?: boolean;
  aiEnabled?: boolean;
}

/** Last health answer, kept across page changes so the sidebar footer does not flash "Checking…". */
let lastHealth: ShellHealth = { label: "Checking…", dotClass: "bg-sidebar-fg-muted/40", version: "" };

/** Last update view, kept across page changes like `lastHealth`. */
let lastUpdate: UpdateView | null = null;

/**
 * "Updated 12 Dec 2026": what this install runs. Admins see when an update waits and
 * open the update panel from here; everyone else sees the date only.
 */
function UpdateLine({ view, onOpen }: { view: UpdateView | null; onOpen: () => void }) {
  if (!view) return null;
  const { text, badge, urgent } = updateLineLabel(view);
  const isSemver = text.startsWith("v");
  if (!view.admin) {
    return (
      <p className={cn("text-[12px] text-sidebar-fg-muted/70", isSemver && "font-mono")} data-testid="update-line">
        {text}
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="update-line"
      aria-haspopup="dialog"
      className="-mx-2 flex h-7 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-md px-2 text-[12px] text-sidebar-fg-muted transition-colors hover:bg-white/[0.06] hover:text-sidebar-fg"
    >
      <span className={cn("truncate", isSemver && "font-mono")}>{text}</span>
      {badge ? (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 font-medium",
            urgent ? "text-danger" : "text-sidebar-accent",
          )}
          data-testid="update-badge"
        >
          {badge}
          <span aria-hidden className="opacity-70">›</span>
        </span>
      ) : (
        <span aria-hidden className="text-sidebar-fg-muted/50">›</span>
      )}
    </button>
  );
}

async function signOut() {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } finally {
    // Reload the document so the previous session's client state is discarded.
    window.location.assign(new URL("/login", window.location.origin));
  }
}

/** Sidebar account button: who is signed in + role, opening a small menu (account, users, sign out). */
function AccountMenu({ me, onNavigate }: { me: CurrentUser | null; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const name = me?.displayName ?? me?.username ?? "…";
  const item =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-sidebar-fg-muted transition-colors hover:bg-white/[0.05] hover:text-sidebar-fg";
  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      {open && (
        <div
          role="menu"
          data-testid="account-menu"
          className="absolute bottom-full left-0 right-0 mb-2 rounded-lg border border-sidebar-border/70 bg-sidebar-bg p-1 shadow-xl"
        >
          <Link href="/account" role="menuitem" className={item} onClick={onNavigate} data-testid="account-menu-account">
            My account
          </Link>
          <div className="my-1 h-px bg-sidebar-border/60" />
          <button type="button" role="menuitem" className={item} onClick={() => void signOut()} data-testid="sign-out">
            <IconPower className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="account-button"
        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold uppercase text-sidebar-fg">
          {name.slice(0, 1)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-sidebar-fg">{name}</span>
          <span className="block text-[12px] text-sidebar-fg-muted" data-testid="account-role-label">
            {me ? ROLE_LABEL[me.role] : ""}
          </span>
        </span>
        <span aria-hidden className="text-[11px] text-sidebar-fg-muted">
          {open ? "▾" : "▴"}
        </span>
      </button>
    </div>
  );
}

/** Sidebar contents — shared by the desktop aside and the mobile drawer. */
function SidebarBody({
  pathname,
  health,
  me,
  update,
  onOpenUpdate,
  onNavigate,
}: {
  pathname: string;
  health: ShellHealth;
  me: CurrentUser | null;
  update: UpdateView | null;
  onOpenUpdate: () => void;
  onNavigate?: () => void;
}) {
  return (
    <>
      {/* Logo area */}
      <div className="relative z-10 mx-4 mt-5 mb-6 flex items-center gap-3">
        <ArgusMark className="h-7 w-7 shrink-0 text-sidebar-fg [--argus-mark-accent:hsl(var(--sidebar-accent))]" />
        <p className="text-[21px] font-semibold leading-none tracking-[-0.02em] text-sidebar-fg">argus</p>
        {health.env && health.env !== "production" && (
          <span
            data-testid="env-badge"
            className="ml-auto shrink-0 rounded-sm border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-warning"
          >
            {health.env}
          </span>
        )}
      </div>

      {/* Navigation */}
      <nav className="relative z-10 flex flex-1 flex-col px-3">
        {NAV_GROUPS.map((group, i) => (
          <div key={group.label} className={cn("flex flex-col gap-0.5", i > 0 && "mt-5")}>
            {group.label && (
              <p className="px-2.5 pb-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-sidebar-fg-muted">{group.label}</p>
            )}
            {group.items.filter((n) => (!n.adminOnly || me?.role === "admin") && (!n.needsAi || health.aiEnabled || pathname.startsWith(n.href))).map(({ href, label, icon: Icon, testId }) => {
              const active = activeNavHref(pathname) === href;
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={onNavigate}
                  data-testid={`nav-${testId ?? href.slice(1).replace(/\//g, "-")}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors duration-150",
                    active
                      ? "bg-sidebar-accent/18 font-medium text-sidebar-fg shadow-[inset_2px_0_0_0_hsl(var(--sidebar-accent))]"
                      : "text-sidebar-fg-muted hover:bg-white/[0.06] hover:text-sidebar-fg",
                  )}
                >
                  <span className={cn(
                    "flex h-4 w-4 items-center justify-center",
                    active ? "text-sidebar-accent" : "text-sidebar-fg-muted group-hover:text-sidebar-fg",
                  )}>
                    <Icon className="h-4 w-4" />
                  </span>
                  {label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Footer area — flat 1px divider, account on top, quiet status & version below */}
      <div className="relative z-10 border-t border-sidebar-border/60 px-4 py-3">
        {health.authEnabled && (
          <div className="-mx-2 mb-2.5">
            <AccountMenu me={me} onNavigate={onNavigate} />
          </div>
        )}
        <div className={cn("space-y-1", health.authEnabled && "border-t border-sidebar-border/50 pt-2.5")}>
          <div className="flex items-center gap-2">
            <span className={cn("status-dot", health.dotClass)} />
            <span className="truncate text-[12px] font-medium text-sidebar-fg-muted">{health.label}</span>
            <Griffin31Credit />
          </div>
          {update ? (
            <UpdateLine view={update} onOpen={onOpenUpdate} />
          ) : (
            health.version && <p className="font-mono text-[12px] text-sidebar-fg-muted/60">v{health.version}</p>
          )}
        </div>
      </div>
    </>
  );
}

export function AppShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  /** One plain line under the title: what this page is for. */
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const me = useCurrentUser();
  const [navOpen, setNavOpen] = useState(false);
  const [health, setHealthState] = useState<ShellHealth>(lastHealth);
  const setHealth = (next: ShellHealth | ((h: ShellHealth) => ShellHealth)) =>
    setHealthState((h) => (lastHealth = typeof next === "function" ? next(h) : next));
  const [update, setUpdateState] = useState<UpdateView | null>(lastUpdate);
  const [updateOpen, setUpdateOpen] = useState(false);
  const setUpdate = useCallback((v: UpdateView) => {
    lastUpdate = v;
    setUpdateState(v);
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/system/update", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => {
        if (active && b.success) setUpdate(b.data as UpdateView);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname, setUpdate]);

  useEffect(() => {
    let active = true;
    void fetch("/api/health")
      .then((r) => r.json())
      .then((b) => {
        if (!active || !b.success) return;
        const d = b.data;
        // Anonymous health omits detail: the session expired, so sign in again.
        if (d.env === undefined) {
          const login = new URL("/login", window.location.origin);
          login.searchParams.set("next", window.location.pathname + window.location.search);
          window.location.assign(login);
          return;
        }
        const ver = typeof d.version === "string" ? d.version : "";
        const env = typeof d.env === "string" ? d.env : "production";
        const authEnabled = d.auth?.mode !== undefined && d.auth.mode !== "off";
        const aiEnabled = d.ai?.enabled === true;
        if (d.status !== "healthy") {
          setHealth({ label: "Degraded", dotClass: "bg-danger", version: ver, env, authEnabled, aiEnabled });
        } else if (!d.vault?.masterKeyPresent || !d.vault?.configured) {
          setHealth({ label: "Setup required", dotClass: "bg-warning", version: ver, env, authEnabled, aiEnabled });
        } else if (d.integrationStatus === "error") {
          setHealth({ label: "M365 needs attention", dotClass: "bg-danger", version: ver, env, authEnabled, aiEnabled });
        } else if (d.integrationStatus !== "connected") {
          setHealth({ label: "Setup required", dotClass: "bg-warning", version: ver, env, authEnabled, aiEnabled });
        } else {
          setHealth({ label: "M365 connected", dotClass: "bg-success", version: ver, env, authEnabled, aiEnabled });
        }
      })
      .catch(() => {
        if (active) setHealth((h) => ({ ...h, label: "Status unknown", dotClass: "bg-sidebar-fg-muted/50" }));
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  // Close the mobile drawer on route change.
  const [navPathname, setNavPathname] = useState(pathname);
  if (navPathname !== pathname) {
    setNavPathname(pathname);
    setNavOpen(false);
  }

  // Close on Escape + lock body scroll while the drawer is open.
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [navOpen]);

  return (
    <div className="flex min-h-screen bg-bg">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar-bg md:flex">
        <SidebarBody pathname={pathname} health={health} me={me} update={update} onOpenUpdate={() => setUpdateOpen(true)} />
      </aside>

      {/* Mobile drawer + backdrop */}
      {navOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true">
          <button
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
            className="absolute inset-0 bg-black/50"
          />
          <div className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-sidebar-border bg-sidebar-bg shadow-elevated animate-slide-in-right">
            <SidebarBody pathname={pathname} health={health} me={me} update={update} onOpenUpdate={() => { setNavOpen(false); setUpdateOpen(true); }} onNavigate={() => setNavOpen(false)} />
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-border-subtle bg-bg px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={navOpen}
              data-testid="nav-toggle"
              onClick={() => setNavOpen(true)}
              className="-ml-1 inline-flex h-9 w-9 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg md:hidden"
            >
              <IconMenu className="h-5 w-5" />
            </button>
            <h1 className="truncate text-xl font-semibold tracking-[-0.01em] text-fg sm:text-2xl">{title}</h1>
            {me?.role === "viewer" && (
              <span
                data-testid="view-only-badge"
                title="Your role can look but not change anything. Ask an admin for access."
                className="shrink-0 rounded-full border border-border-subtle px-2 py-0.5 text-[12px] font-medium text-fg-muted"
              >
                View only
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label="Open command palette"
              data-testid="command-trigger"
              onClick={() =>
                window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }))
              }
              className="hidden h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs text-fg-muted shadow-sm transition-colors hover:border-border-strong hover:text-fg sm:inline-flex"
            >
              <span>Search</span>
              <kbd className="rounded-sm border border-border-subtle bg-surface-2 px-1 font-mono text-[11px]">⌘K</kbd>
            </button>
            <ThemeToggle />
            {actions}
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 px-4 py-6 sm:px-8">
          {description && (
            <p className="mb-6 max-w-3xl text-[15px] text-fg-muted" data-testid="page-description">
              {description}
            </p>
          )}
          {children}
        </main>
      </div>

      <CommandPalette />

      <SetupCard autoOpen={pathname === "/dashboard"} />
      <Suspense fallback={null}>
        <EditPanelHost />
      </Suspense>
      {updateOpen && update?.admin && (
        <UpdatePanel initial={update} onClose={() => setUpdateOpen(false)} onChange={setUpdate} />
      )}
    </div>
  );
}
