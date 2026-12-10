import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { ArgusEmptyArt } from "@/components/icons";

/* ── Button ─────────────────────────────────────────────────────────────── */
const BTN_BASE =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-normal transition-colors duration-150 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4";

// DESIGN.md: `primary` is tonal (the everyday action); `solid` is filled and is
// kept for the one main action on a page or panel (Save, Create, Add).
const BTN_VARIANT = {
  primary:
    "border border-primary/35 bg-primary/14 text-primary-press shadow-sm hover:bg-primary/22",
  solid:
    "border border-transparent bg-primary-solid text-primary-fg shadow-sm hover:bg-primary-solid/90",
  secondary:
    "border border-border bg-surface text-fg shadow-sm hover:bg-bg-subtle",
  outline:
    "border border-border bg-surface text-fg shadow-sm hover:border-border-strong hover:bg-bg-subtle",
  ghost:
    "text-fg hover:bg-bg-subtle",
  link:
    "text-primary-press underline-offset-4 hover:underline",
  danger:
    "border border-danger/45 bg-surface text-danger shadow-sm hover:bg-danger/10",
} as const;

const BTN_SIZE = {
  sm: "h-7 px-2.5 text-xs",
  md: "h-8 px-3.5 text-sm",
  lg: "h-10 px-4 text-sm",
  icon: "h-8 w-8",
} as const;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BTN_VARIANT;
  size?: keyof typeof BTN_SIZE;
}

export function Button({ className, variant = "primary", size = "md", ...props }: ButtonProps) {
  return <button className={cn(BTN_BASE, BTN_VARIANT[variant], BTN_SIZE[size], className)} {...props} />;
}

export function LinkButton({
  href,
  className,
  variant = "secondary",
  size = "md",
  children,
  ...props
}: {
  href: string;
  className?: string;
  variant?: keyof typeof BTN_VARIANT;
  size?: keyof typeof BTN_SIZE;
  children: React.ReactNode;
} & Omit<React.ComponentProps<typeof Link>, "href" | "className">) {
  return (
    <Link href={href} className={cn(BTN_BASE, BTN_VARIANT[variant], BTN_SIZE[size], className)} {...props}>
      {children}
    </Link>
  );
}

/* ── Card ──────────────────────────────────────────────────────────────────── */
export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border-subtle bg-surface shadow-sm transition-colors duration-200",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-4",
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base font-semibold tracking-tight text-fg", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}

/* ── Badge ────────────────────────────────────────────────────────────────── */
export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-info/12 px-2 py-0.5 text-xs text-info",
        className,
      )}
      {...props}
    />
  );
}

/* ── Inputs ───────────────────────────────────────────────────────────────── */
const FIELD =
  "w-full rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-fg shadow-sm placeholder:text-fg-muted transition-colors duration-150 hover:border-border-strong focus-visible:outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/30 selection:bg-primary/22";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(FIELD, className)} {...props} />;
  },
);

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(FIELD, "min-h-[120px] font-mono text-xs leading-relaxed", className)} {...props} />;
  },
);

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...props }, ref) {
    // pr-8 keeps text clear of the chevron: FIELD's px-3 utility beats .argus-select's padding-right.
    return <select ref={ref} className={cn(FIELD, "argus-select cursor-pointer pr-8", className)} {...props} />;
  },
);

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1.5 block text-xs font-medium text-fg", className)} {...props} />;
}


/* ── Skeleton / Empty ───────────────────────────────────────────────────── */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-lg bg-bg-subtle",
        className,
      )}
    />
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface/40 px-6 py-16 text-center">
      <ArgusEmptyArt className="mb-5 h-28 w-28 opacity-80" />
      <p className="text-sm font-semibold text-fg">{title}</p>
      {hint && <p className="mt-1.5 max-w-sm text-xs text-fg-muted leading-relaxed">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
