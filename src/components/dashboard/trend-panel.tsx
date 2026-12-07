"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, Select } from "@/components/ui/primitives";
import { plotPoints } from "@/components/ui/trend-chart";
import { cn } from "@/lib/utils";
import type { KpiTrend } from "@/services/dashboard";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
] as const;
type Range = (typeof RANGES)[number]["value"];

const W = 600;
const H = 140;

/** Change over the range: positive = rose. `good` decides whether that's green. */
export function trendDelta(values: number[], good: "up" | "down"): { diff: number; tone: "good" | "bad" | "flat" } {
  const diff = values.length > 1 ? values[values.length - 1] - values[0] : 0;
  if (diff === 0) return { diff, tone: "flat" };
  return { diff, tone: (diff > 0) === (good === "up") ? "good" : "bad" };
}

export function TrendPanel({ trends, now }: { trends: KpiTrend[]; now: string }) {
  const [active, setActive] = useState(trends[0]?.jobId ?? "");
  const [range, setRange] = useState<Range>("30");

  if (trends.length === 0) {
    return (
      <section className="space-y-2" data-testid="trend-panel">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-fg-muted">Tenant trend</h2>
        <Card className="p-4">
          <p className="text-sm text-fg-muted">
            Trends appear after a report with a headline number has run, such as MFA Registration Status.{" "}
            <Link href="/catalog" className="text-primary hover:underline">
              Open the catalog
            </Link>
          </p>
        </Card>
      </section>
    );
  }

  const trend = trends.find((t) => t.jobId === active) ?? trends[0];
  const since = Date.parse(now) - Number(range) * 86_400_000;
  const points = trend.points.filter((p) => Date.parse(p.at) >= since);
  const values = points.map((p) => p.value);
  const unit = trend.unit ?? "";
  const latest = values.length ? `${values[values.length - 1]}${unit}` : "—";
  const { diff, tone } = trendDelta(values, trend.good);
  const coords = plotPoints(values, W, H, 10);

  return (
    <section className="space-y-2" data-testid="trend-panel">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-fg-muted">Tenant trend</h2>
      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          {trends.length > 1 ? (
            <Select
              value={trend.jobId}
              onChange={(e) => setActive(e.target.value)}
              aria-label="Trend metric"
              data-testid="trend-metric"
              className="h-8.5 w-auto py-1"
            >
              {trends.map((t) => (
                <option key={t.jobId} value={t.jobId}>
                  {t.label} ({t.jobName})
                </option>
              ))}
            </Select>
          ) : (
            <span className="text-sm font-medium text-fg">{trend.label}</span>
          )}
          <Select
            value={range}
            onChange={(e) => setRange(e.target.value as Range)}
            aria-label="Time range"
            data-testid="trend-range"
            className="h-8.5 w-auto py-1"
          >
            {RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
          <Link href={`?edit=job:${encodeURIComponent(trend.jobId)}`} scroll={false} className="ml-auto text-xs font-medium text-fg-muted hover:text-fg">
            Open job →
          </Link>
        </div>

        <div className="flex flex-wrap items-baseline gap-3">
          <span className="text-3xl font-bold tabular-nums text-fg" data-testid="trend-value">
            {latest}
          </span>
          <span
            className={cn(
              "text-sm font-medium",
              tone === "good" && "text-success",
              tone === "bad" && "text-warning",
              tone === "flat" && "text-fg-muted",
            )}
          >
            {tone === "flat" ? "no change" : `${diff > 0 ? "▲" : "▼"} ${Math.abs(diff)}${unit === "%" ? " pts" : ""} over ${range} days`}
          </span>
        </div>

        <div
          className="relative h-36 w-full"
          role="img"
          aria-label={`${trend.label}: ${values.length} runs in the last ${range} days, latest ${latest}`}
        >
          {coords.length > 1 ? (
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
              {[0.25, 0.5, 0.75].map((f) => (
                <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} className="stroke-border/60" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              <polyline
                points={coords.map((c) => `${c.x},${c.y}`).join(" ")}
                fill="none"
                className={tone === "bad" ? "stroke-warning" : "stroke-success"}
                strokeWidth={2.5}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          ) : (
            <p className="pt-12 text-center text-sm text-fg-muted">
              {values.length === 1 ? "One run so far. The line appears after the next run." : "No runs in this range."}
            </p>
          )}
        </div>

        <p className="text-xs text-fg-muted">
          From {trend.jobName} ·{" "}
          <Link href={trend.href} className="text-primary hover:underline">
            Open last run
          </Link>
        </p>
      </Card>
    </section>
  );
}
