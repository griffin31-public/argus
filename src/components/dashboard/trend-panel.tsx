"use client";

import { useState } from "react";
import Link from "next/link";
import { Select } from "@/components/ui/primitives";
import { DashboardCard } from "@/components/dashboard/panels";
import { cn } from "@/lib/utils";
import type { KpiTrend } from "@/services/dashboard";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
] as const;
type Range = (typeof RANGES)[number]["value"];

const W = 600;
const H = 160;
const PAD = 4;

/** Change over the range: positive = rose. `good` decides whether that's green. */
export function trendDelta(values: number[], good: "up" | "down"): { diff: number; tone: "good" | "bad" | "flat" } {
  const diff = values.length > 1 ? values[values.length - 1] - values[0] : 0;
  if (diff === 0) return { diff, tone: "flat" };
  return { diff, tone: (diff > 0) === (good === "up") ? "good" : "bad" };
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * The y range the chart shows: the values plus a little room, so a move of a few points
 * is visible (a 0-based axis flattens 83% → 87% into a straight line). Percentages stay
 * within 0–100.
 */
export function trendDomain(values: number[], unit: string): { lo: number; hi: number } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.25, Math.abs(max) * 0.02, 1);
  let lo = Math.floor(min - pad);
  let hi = Math.ceil(max + pad);
  if (min >= 0) lo = Math.max(0, lo);
  if (unit === "%") hi = Math.min(100, hi);
  if (hi === lo) hi = lo + 1;
  return { lo, hi };
}

/** Rounded for an axis label, without a long tail of decimals. */
function axisValue(v: number, unit: string): string {
  return `${Number.isInteger(v) ? v : Math.round(v * 10) / 10}${unit}`;
}

export function TrendPanel({ trends, now }: { trends: KpiTrend[]; now: string }) {
  const [active, setActive] = useState(trends[0]?.jobId ?? "");
  const [range, setRange] = useState<Range>("30");

  if (trends.length === 0) {
    return (
      <DashboardCard title="Tenant trend" testId="trend-panel">
        <p className="text-sm text-fg-muted">
          Shows after a report such as MFA Registration Coverage runs.{" "}
          <Link href="/catalog" className="font-medium text-primary-press hover:underline">
            Open the catalog
          </Link>
        </p>
      </DashboardCard>
    );
  }

  const trend = trends.find((t) => t.jobId === active) ?? trends[0];
  const since = Date.parse(now) - Number(range) * 86_400_000;
  const points = trend.points.filter((p) => Date.parse(p.at) >= since);
  const values = points.map((p) => p.value);
  const unit = trend.unit ?? "";
  const latest = values.length ? `${values[values.length - 1]}${unit}` : "—";
  const { diff, tone } = trendDelta(values, trend.good);
  const { lo: bottom, hi: top } = values.length ? trendDomain(values, unit) : { lo: 0, hi: 1 };
  const coords = values.map((v, i) => ({
    x: values.length === 1 ? W / 2 : (i / (values.length - 1)) * W,
    y: PAD + (1 - (v - bottom) / (top - bottom)) * (H - PAD * 2),
  }));
  const line = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const area = coords.length > 1 ? `${coords[0].x},${H} ${line} ${coords[coords.length - 1].x},${H}` : "";
  const ticks = points.length > 1 ? [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]] : [];

  return (
    <DashboardCard
      title="Tenant trend"
      testId="trend-panel"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {trends.length > 1 && (
            <Select value={trend.jobId} onChange={(e) => setActive(e.target.value)} aria-label="Trend metric" data-testid="trend-metric" className="w-auto">
              {trends.map((t) => (
                <option key={t.jobId} value={t.jobId}>
                  {t.label} ({t.jobName})
                </option>
              ))}
            </Select>
          )}
          <Select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Time range" data-testid="trend-range" className="w-auto">
            {RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[34px] font-semibold leading-none tracking-tight text-fg" data-testid="trend-value">
          {latest}
        </span>
        <span className="text-[15px] text-fg-muted">
          {trend.label}
          {" · "}
          <span
            className={cn(
              "font-mono",
              tone === "good" && "text-success",
              tone === "bad" && "text-warning",
            )}
          >
            {tone === "flat" ? "no change" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)}${unit === "%" ? " pts" : ""}`}
          </span>
          {tone !== "flat" && ` in ${range} days`}
        </span>
      </div>

      {coords.length > 1 ? (
        <div className="flex gap-3">
          <div className="flex h-44 w-10 shrink-0 flex-col justify-between text-right font-mono text-xs text-fg-muted" aria-hidden="true">
            <span>{axisValue(top, unit)}</span>
            <span>{axisValue((top + bottom) / 2, unit)}</span>
            <span>{axisValue(bottom, unit)}</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="h-44 w-full"
              role="img"
              aria-label={`${trend.label}: ${values.length} runs in the last ${range} days, latest ${latest}`}
            >
              {[0.5, H / 2, H - 0.5].map((y) => (
                <line key={y} x1={0} x2={W} y1={y} y2={y} className="stroke-border-subtle" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              <polygon points={area} className="fill-primary/8" />
              <polyline points={line} fill="none" className="stroke-primary" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="flex justify-between font-mono text-xs text-fg-muted" aria-hidden="true">
              {ticks.map((p, i) => (
                <span key={`${p.at}-${i}`}>{shortDate(p.at)}</span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-fg-muted">
          {values.length === 1 ? "One run so far. The line appears after the next run." : "No runs in this range."}
        </p>
      )}

      <p className="text-xs text-fg-muted">
        From{" "}
        <Link href={`?edit=job:${encodeURIComponent(trend.jobId)}`} scroll={false} className="font-medium text-fg-2 hover:text-fg hover:underline">
          {trend.jobName}
        </Link>
        {" · "}
        <Link href={trend.href} className="font-medium text-primary-press hover:underline">
          Open last run
        </Link>
      </p>
    </DashboardCard>
  );
}
