import { cn } from "@/lib/utils";

const TONE = {
  info: { box: "border-info/25 bg-info/5", title: "text-info" },
  warn: { box: "border-warning/30 bg-warning/5", title: "text-warning" },
  danger: { box: "border-danger/30 bg-danger/5", title: "text-danger" },
} as const;

/** A tinted box with a short title and one or two lines under it. */
export function Notice({
  tone,
  title,
  children,
  testId,
  className,
}: {
  tone: keyof typeof TONE;
  title: string;
  children?: React.ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", TONE[tone].box, className)} data-testid={testId}>
      <strong className={cn("font-semibold", TONE[tone].title)}>{title}</strong>
      {children && <div className="mt-1 text-fg-2">{children}</div>}
    </div>
  );
}
