"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { CapacitySplit, Tone } from "@/lib/servers";

export const toneText: Record<Tone, string> = {
  ok: "text-healthy",
  warn: "text-pending",
  crit: "text-failed",
  muted: "text-muted",
};

export const toneDot: Record<Tone, string> = {
  ok: "bg-healthy",
  warn: "bg-pending",
  crit: "bg-failed",
  muted: "bg-border-strong",
};

export function ToneText({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={cn(toneText[tone], className)}>{children}</span>;
}

export function Dot({ tone, label }: { tone: Tone; label?: string }) {
  return (
    <span
      className={cn("inline-block h-2 w-2 rounded-full shrink-0", toneDot[tone])}
      role={label ? "img" : undefined}
      aria-label={label}
    />
  );
}

/** One stacked bar: Lattice-managed, unmanaged, reserve, free. */
export function CapacityBar({ split, label, title, ghost = 0 }: { split: CapacitySplit | null; label?: ReactNode; title?: string; ghost?: number }) {
  if (!split) return <span className="text-muted">—</span>;
  return (
    <div className="min-w-[120px]" title={title}>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-alt" aria-hidden>
        <div className="bg-brand" style={{ width: `${split.managed}%` }} />
        <div className="bg-info" style={{ width: `${split.unmanaged}%` }} />
        <div className="bg-border-strong" style={{ width: `${split.reserve}%` }} />
        {ghost > 0 && (
          <div className="border border-dashed border-brand bg-brand/25 rounded-r-full" style={{ width: `${ghost}%` }} title="This new worker" />
        )}
      </div>
      {label && (
        <div className={cn("mt-1 text-[11px] mono tabular-nums", split.overcommitted ? "text-pending" : "text-muted")}>
          {label}
        </div>
      )}
    </div>
  );
}

export function CapacityLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-muted">
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-brand" />Lattice workers</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-info" />Unmanaged VMs</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-border-strong" />Host reserve</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-surface-alt border border-border" />Free</span>
    </div>
  );
}

export function KV({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 py-1">
      <dt className="text-muted shrink-0">{label}</dt>
      <dd className={cn("text-secondary text-right min-w-0 break-words", mono && "mono")}>{children ?? "—"}</dd>
    </div>
  );
}

export function Panel({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("panel", className)}>
      <div className="panel-header">
        {title}
        {right && <div className="panel-header-right">{right}</div>}
      </div>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-sm text-muted">{children}</div>;
}

/** Evidence objects, rendered as key: value lines (nested values as JSON). */
export function Evidence({ value }: { value: Record<string, unknown> | null }) {
  if (!value || Object.keys(value).length === 0) return null;
  return (
    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
      {Object.entries(value).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted mono">{k}</dt>
          <dd className="text-secondary mono break-all">{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A small gauge: label, big value, bar. */
export function Gauge({ label, pct, value, sub }: { label: string; pct: number | null; value: ReactNode; sub?: ReactNode }) {
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  const tone: Tone = pct == null ? "muted" : p >= 90 ? "crit" : p >= 75 ? "warn" : "ok";
  return (
    <div className="card p-4">
      <div className="kpi-label">{label}</div>
      <div className="mt-1 text-xl font-semibold text-primary tabular-nums">{value}</div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-alt" aria-hidden>
        <div className={cn("h-full", toneDot[tone])} style={{ width: `${p}%` }} />
      </div>
      {sub && <div className="mt-1.5 text-[11px] text-muted">{sub}</div>}
    </div>
  );
}
