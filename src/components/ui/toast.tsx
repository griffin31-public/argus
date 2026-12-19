"use client";

import * as React from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

type ToastTone = "info" | "success" | "danger";
/** An optional link shown at the end of the toast, such as "Open in Jobs". */
export interface ToastAction {
  label: string;
  href: string;
}
interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
}

interface ToastApi {
  push: (message: string, tone?: ToastTone, action?: ToastAction) => void;
}

const ToastContext = React.createContext<ToastApi | null>(null);

/** Access the toaster. Throws if used outside <ToastProvider>. */
export function useToast(): ToastApi {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within <ToastProvider>");
  return ctx;
}

const TONE: Record<ToastTone, string> = {
  info: "border-border bg-surface-elevated text-fg",
  success: "border-success/30 bg-surface-elevated text-fg",
  danger: "border-danger/40 bg-surface-elevated text-fg",
};
const DOT: Record<ToastTone, string> = {
  info: "bg-info",
  success: "bg-success",
  danger: "bg-danger",
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);

  const dismiss = React.useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = React.useCallback((message: string, tone: ToastTone = "info", action?: ToastAction) => {
    const id = Date.now() + Math.random();
    // A toast with a link stays a little longer, so there is time to click it.
    const durationMs = tone === "danger" || action ? 6000 : 4000;
    setToasts((prev) => [...prev, { id, message, tone, action }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), durationMs);
  }, []);

  // An open side panel is a modal <dialog> in the browser's top layer: anything outside it is
  // drawn underneath and can't be clicked. So while toasts show, put them inside the topmost
  // open dialog, and move them back out when it closes.
  const [host, setHost] = React.useState<Element | null>(null);
  const showing = toasts.length > 0;
  React.useEffect(() => {
    if (!showing) return;
    const pick = () => {
      const open = document.querySelectorAll("dialog[open]");
      const top = open.length > 0 ? open[open.length - 1] : null;
      setHost((prev) => (prev === top ? prev : top));
    };
    const frame = requestAnimationFrame(pick);
    const observer = new MutationObserver(pick);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [showing]);

  const inPanel = Boolean(host && host.isConnected);
  const stack = (
    <div
      // In a side panel, sit above its footer so the panel's buttons stay visible.
      className={cn(
        "pointer-events-none fixed right-5 z-50 flex w-full max-w-sm flex-col items-end gap-2 px-4 sm:px-0",
        inPanel ? "bottom-20" : "bottom-5",
      )}
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          data-testid="toast"
          role={t.tone === "danger" ? "alert" : undefined}
          className={cn(
            "animate-scale-in pointer-events-auto flex w-full items-center gap-2.5 rounded-lg border px-4 py-2.5 text-sm shadow-elevated",
            TONE[t.tone],
          )}
        >
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT[t.tone])} />
          <span className="min-w-0 flex-1">{t.message}</span>
          {t.action && (
            <Link href={t.action.href} onClick={() => dismiss(t.id)} data-testid="toast-action" className="shrink-0 text-sm font-medium text-primary-press hover:underline">
              {t.action.label}
            </Link>
          )}
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded p-0.5 text-xs text-fg-muted hover:text-fg"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      {inPanel && host ? createPortal(stack, host) : stack}
    </ToastContext.Provider>
  );
}
