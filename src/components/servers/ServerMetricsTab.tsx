"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MetricsRange, ServerMetrics, ServerUpdate } from "@/types";
import { reqGetServerMetrics } from "@/services/servers.service";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { formatRate } from "@/lib/servers";

const RANGES: { value: MetricsRange; label: string }[] = [
  { value: "1h", label: "1 h" },
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "30d", label: "30 d" },
  { value: "180d", label: "180 d" },
  { value: "2y", label: "2 y" },
];

const tooltipStyle = { background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 8, fontSize: 12 };

function tick(range: MetricsRange) {
  return (v: string) => {
    const d = new Date(v);
    return range === "1h" || range === "24h"
      ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString([], { month: "short", day: "numeric" });
  };
}

type Overlay = { at: string; label: string; failed: boolean };

/** Installed and failed updates inside the window, drawn as vertical lines. */
function overlays(history: ServerUpdate[], since: string | undefined): Overlay[] {
  const from = since ? Date.parse(since) : 0;
  return history
    .filter((u) => u.installed_at && Date.parse(u.installed_at) >= from)
    .map((u) => ({ at: u.installed_at!, label: u.title ?? u.update_id, failed: u.state === "failed" }));
}

export function ServerMetricsTab({ serverID, history }: { serverID: number; history: ServerUpdate[] }) {
  const [range, setRange] = useState<MetricsRange>("24h");
  const [data, setData] = useState<ServerMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await reqGetServerMetrics(serverID, range);
    if (res.success) {
      setData(res.data);
      setError(null);
    } else setError(loadErrorReason(res));
    setLoading(false);
  }, [serverID, range]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(
    () => (data?.host ?? []).map((r) => ({
      ...r,
      mem_used_mb: r.mem_total_mb - r.mem_available_mb,
      disk_bps: r.disk_read_bps + r.disk_write_bps,
    })),
    [data],
  );
  // One line per volume: used %.
  const volumes = useMemo(() => {
    const byBucket = new Map<string, Record<string, number | string>>();
    const paths = new Set<string>();
    for (const v of data?.volumes ?? []) {
      paths.add(v.path);
      const row = byBucket.get(v.bucket) ?? { bucket: v.bucket };
      row[v.path] = v.total_bytes > 0 ? ((v.total_bytes - v.free_bytes) * 100) / v.total_bytes : 0;
      byBucket.set(v.bucket, row);
    }
    return { rows: [...byBucket.values()].sort((a, b) => String(a.bucket).localeCompare(String(b.bucket))), paths: [...paths] };
  }, [data]);
  const marks = overlays(history, data?.since);
  const fmt = tick(range);

  const refLines = marks.map((o) => (
    <ReferenceLine key={o.at + o.label} x={o.at} stroke={o.failed ? "var(--failed)" : "var(--pending)"} strokeDasharray="3 3" ifOverflow="extendDomain" />
  ));

  const chart = (title: string, body: React.ReactNode) => (
    <div className="card p-4">
      <h3 className="text-sm font-medium text-primary mb-3">{title}</h3>
      <ResponsiveContainer width="100%" height={200}>{body as React.ReactElement}</ResponsiveContainer>
    </div>
  );

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <Button key={r.value} size="sm" variant={range === r.value ? "primary" : "ghost"} aria-pressed={range === r.value} onClick={() => setRange(r.value)}>
              {r.label}
            </Button>
          ))}
        </div>
        {data && <span className="text-xs text-muted ml-2">resolution {data.resolution}</span>}
        {marks.length > 0 && (
          <span className="ml-auto text-[11px] text-muted">
            <span className="text-pending">┆</span> update installed · <span className="text-failed">┆</span> update failed
          </span>
        )}
      </div>
      {error && !data ? (
        <LoadError title="Metrics unavailable" message="Server metrics could not be loaded." reason={error} onRetry={load} retrying={loading} />
      ) : loading && !data ? (
        <div className="card p-12 flex items-center justify-center gap-3 text-sm text-muted"><LoadingSpinner size="sm" />Loading metrics…</div>
      ) : rows.length === 0 ? (
        <div className="card p-12 text-center text-sm text-muted">No metrics in this range yet.</div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {chart("CPU (%)", (
            <AreaChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis domain={[0, 100]} stroke="var(--muted)" fontSize={11} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => `${Number(v).toFixed(1)}%`} />
              <Area type="monotone" dataKey="cpu_run_pct" name="total" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.15} dot={false} />
              <Line type="monotone" dataKey="cpu_hypervisor_pct" name="hypervisor" stroke="#8b5cf6" dot={false} />
              {refLines}
            </AreaChart>
          ))}
          {chart("Memory used (MB)", (
            <AreaChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis stroke="var(--muted)" fontSize={11} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => `${Math.round(Number(v))} MB`} />
              <Area type="monotone" dataKey="mem_used_mb" name="used" stroke="#8b5cf6" fill="#8b5cf6" fillOpacity={0.15} dot={false} />
              <Line type="monotone" dataKey="mem_committed_mb" name="committed" stroke="#f59e0b" dot={false} strokeDasharray="4 2" />
              {refLines}
            </AreaChart>
          ))}
          {chart("Disk throughput", (
            <LineChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis stroke="var(--muted)" fontSize={11} tickFormatter={(v: number) => formatRate(v)} width={70} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => formatRate(Number(v))} />
              <Line type="monotone" dataKey="disk_read_bps" name="read" stroke="#22c55e" dot={false} />
              <Line type="monotone" dataKey="disk_write_bps" name="write" stroke="#ef4444" dot={false} />
              {refLines}
            </LineChart>
          ))}
          {chart("Disk latency (ms)", (
            <LineChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis stroke="var(--muted)" fontSize={11} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => `${Number(v).toFixed(1)} ms`} />
              <Line type="monotone" dataKey="disk_latency_ms" name="avg" stroke="#f59e0b" dot={false} />
              <Line type="monotone" dataKey="disk_latency_max_ms" name="max" stroke="#f97316" dot={false} strokeDasharray="4 2" />
              {refLines}
            </LineChart>
          ))}
          {chart("Network", (
            <LineChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis stroke="var(--muted)" fontSize={11} tickFormatter={(v: number) => formatRate(v)} width={70} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => formatRate(Number(v))} />
              <Line type="monotone" dataKey="net_rx_bps" name="rx" stroke="#22c55e" dot={false} />
              <Line type="monotone" dataKey="net_tx_bps" name="tx" stroke="#3b82f6" dot={false} />
              {refLines}
            </LineChart>
          ))}
          {volumes.rows.length > 0 && chart("Volumes used (%)", (
            <LineChart data={volumes.rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
              <XAxis dataKey="bucket" tickFormatter={fmt} stroke="var(--muted)" fontSize={11} />
              <YAxis domain={[0, 100]} stroke="var(--muted)" fontSize={11} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => new Date(String(l)).toLocaleString()} formatter={(v) => `${Number(v).toFixed(1)}%`} />
              {volumes.paths.map((p, i) => (
                <Line key={p} type="monotone" dataKey={p} name={p} stroke={["#06b6d4", "#ec4899", "#a3e635", "#f97316"][i % 4]} dot={false} />
              ))}
            </LineChart>
          ))}
        </div>
      )}
    </div>
  );
}
