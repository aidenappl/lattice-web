"use client";

import { useState } from "react";
import type { ServerDetail, ServerHealthCheck, ServerInventoryData, ServerVM } from "@/types";
import {
  cpuSplit, ramSplit, formatMB, formatRate, healthLabel, healthTone, noisyNeighbours, osHeadline, sortHealth, type VMSortKey,
} from "@/lib/servers";
import { CapacityBar, CapacityLegend, Dot, Empty, Evidence, Gauge, KV, Panel } from "./ServerUI";
import { cn } from "@/lib/utils";
import { ServerHostOps } from "./ServerHostOps";

const SORTS: { key: VMSortKey; label: string }[] = [
  { key: "cpu", label: "CPU" },
  { key: "ram", label: "RAM" },
  { key: "disk", label: "Disk I/O" },
  { key: "name", label: "Name" },
];

export function ServerOverviewTab({ detail, inventory, health, vms, canOperate = false }: {
  detail: ServerDetail;
  inventory: ServerInventoryData | null;
  health: ServerHealthCheck[];
  vms: ServerVM[];
  /** Session admin: the Update agent and Build image buttons. */
  canOperate?: boolean;
}) {
  const [sort, setSort] = useState<VMSortKey>("cpu");
  const { server: s, live, capacity: cap } = detail;
  const m = live?.metrics;
  const memUsed = m ? m.memory.total_mb - m.memory.available_mb : null;
  const diskBps = m ? (m.disks ?? []).reduce((a, d) => a + d.read_bps + d.write_bps, 0) : null;
  const diskLat = m ? Math.max(0, ...(m.disks ?? []).map((d) => Math.max(d.read_latency_ms, d.write_latency_ms))) : null;
  const netBps = m ? (m.nics ?? []).reduce((a, n) => a + n.rx_bps + n.tx_bps, 0) : null;
  const noisy = noisyNeighbours(m?.vms, vms, sort);
  const checks = sortHealth(health);

  return (
    <div className="p-4 space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Gauge label="CPU" pct={m ? m.cpu.total_run_pct : null} value={m ? `${m.cpu.total_run_pct.toFixed(0)}%` : "—"}
          sub={m ? `hypervisor ${m.cpu.hypervisor_run_pct.toFixed(0)}% · wait ${(m.cpu.wait_per_dispatch_ns / 1000).toFixed(0)} µs` : "no live sample"} />
        <Gauge label="Memory" pct={m && memUsed != null ? (memUsed * 100) / m.memory.total_mb : null}
          value={m && memUsed != null ? formatMB(memUsed) : "—"} sub={m ? `of ${formatMB(m.memory.total_mb)} · ${formatMB(m.memory.available_mb)} available` : undefined} />
        <Gauge label="Disk I/O" pct={diskLat != null ? Math.min(100, diskLat * 2) : null} value={diskBps != null ? formatRate(diskBps) : "—"}
          sub={diskLat != null ? `worst latency ${diskLat.toFixed(1)} ms` : undefined} />
        <Gauge label="Network" pct={null} value={netBps != null ? formatRate(netBps) : "—"}
          sub={live ? `sample ${new Date(live.received_at).toLocaleTimeString()}` : "agent not connected"} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel title="Server">
          <dl className="px-4 py-3 text-sm">
            <KV label="Hostname" mono>{s.hostname}</KV>
            <KV label="OS">{osHeadline(s)}</KV>
            <KV label="Hypervisor">{s.hypervisor ?? inventory?.hyperv?.version}</KV>
            <KV label="Hardware">{[inventory?.system?.manufacturer, inventory?.system?.model].filter(Boolean).join(" ") || null}</KV>
            <KV label="CPU">{inventory?.cpu?.model ? `${inventory.cpu.model} · ${inventory.cpu.sockets ?? "?"}S/${inventory.cpu.cores ?? "?"}C/${inventory.cpu.threads ?? "?"}T` : null}</KV>
            <KV label="Memory">{inventory?.memory?.total_mb ? `${formatMB(inventory.memory.total_mb)}${inventory.memory.ecc ? " ECC" : ""}` : null}</KV>
            <KV label="Agent" mono>{s.agent_version}{s.agent_outdated && s.agent_latest_version && <span className="text-pending font-sans"> · {s.agent_latest_version} out</span>}</KV>
            <KV label="Writable modules" mono>{(s.writable_modules ?? []).length ? (s.writable_modules ?? []).join(", ") : "none (read-only)"}</KV>
          </dl>
        </Panel>
        <Panel title="Capacity" right={<CapacityLegend />}>
          {cap ? (
            <div className="px-4 py-3 space-y-4 text-sm">
              <div>
                <div className="flex justify-between text-xs mb-1.5"><span className="text-muted">vCPU</span>
                  <span className="mono text-secondary">{cap.vcpu_allocated} of {cap.vcpu_budget} ({cap.logical_processors} LP × {cap.cpu_overcommit_ratio}) · {cap.vcpu_free} free</span></div>
                <CapacityBar split={cpuSplit(cap)} />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1.5"><span className="text-muted">RAM</span>
                  <span className="mono text-secondary">{formatMB(cap.memory_allocated_mb)} of {formatMB(cap.memory_total_mb)} · reserve {formatMB(cap.ram_reserve_mb)}</span></div>
                <CapacityBar split={ramSplit(cap)} />
              </div>
              <div className="text-xs text-muted">{cap.managed_vm_count} Lattice worker VMs, {cap.vm_count - cap.managed_vm_count} other VMs</div>
            </div>
          ) : <Empty>No capacity report yet.</Empty>}
        </Panel>
      </div>

      <ServerHostOps detail={detail} canOperate={canOperate} />

      <Panel title={<>Health <span className="muted">{checks.length} checks</span></>}>
        {checks.length === 0 ? <Empty>No health report yet.</Empty> : (
          <ul className="divide-y divide-border-subtle">
            {checks.map((c) => (
              <li key={c.key} className="px-4 py-2.5 flex gap-3">
                <span className="pt-1.5"><Dot tone={healthTone(c.status)} label={c.status} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-primary">{healthLabel(c.key)}</span>
                    <span className="text-[11px] text-muted mono">{c.status}</span>
                  </div>
                  {c.summary && <div className="text-xs text-secondary">{c.summary}</div>}
                  {c.status !== "ok" && <Evidence value={c.evidence} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title={<>Noisy neighbours <span className="muted">live, per VM</span></>}
        right={
          <div className="flex gap-1" role="group" aria-label="Sort VMs by">
            {SORTS.map((o) => (
              <button key={o.key} type="button" aria-pressed={sort === o.key} onClick={() => setSort(o.key)}
                className={cn("segmented-option px-2 py-0.5 text-[11px] rounded", sort === o.key ? "bg-surface-elevated text-primary" : "text-muted hover:text-primary")}>
                {o.label}
              </button>
            ))}
          </div>
        }
      >
        {noisy.length === 0 ? <Empty>{live ? "No VMs reported." : "Live per-VM load appears while the agent is connected."}</Empty> : (
          <table className="data-table">
            <thead><tr><th>VM</th><th>Kind</th><th>State</th><th>CPU</th><th>RAM</th><th className="hidden md:table-cell">Pressure</th><th>Disk I/O</th></tr></thead>
            <tbody>
              {noisy.map((v) => (
                <tr key={v.hv_id} className="!cursor-default">
                  <td className="text-primary">{v.name}</td>
                  <td className="text-xs">{v.managed ? <span className="text-brand">Lattice{v.lattice_vm_id ? ` #${v.lattice_vm_id}` : ""}</span> : <span className="text-info">unmanaged</span>}</td>
                  <td className="text-xs text-secondary">{v.state}</td>
                  <td className="mono text-xs">{v.cpu.toFixed(0)}%</td>
                  <td className="mono text-xs">{formatMB(v.ram_mb)}</td>
                  <td className="mono text-xs hidden md:table-cell">{v.pressure.toFixed(0)}%</td>
                  <td className="mono text-xs">{formatRate(v.disk_bps)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
