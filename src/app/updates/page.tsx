"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { FleetUpdateRow, Server, ServerVM } from "@/types";
import { reqGetFleetUpdates, reqGetServers, reqGetServerVMs } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { timeAgo } from "@/lib/utils";
import { rebootAge } from "@/lib/servers";
import { ToneText } from "@/components/servers/ServerUI";

type Filter = "all" | "server" | "worker" | "unmanaged";

type Row =
  | { kind: "server" | "worker"; key: string; name: string; href: string; source: string; u: FleetUpdateRow }
  | { kind: "unmanaged"; key: string; name: string; href: string; source: string; vm: ServerVM; host: Server };

/**
 * Fleet updates: every server (Windows Update), every worker VM (apt) and,
 * so nothing is silently missing, every unmanaged VM as "unknown: no agent".
 */
export default function FleetUpdatesPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    const [fleet, servers] = await Promise.all([reqGetFleetUpdates(), reqGetServers()]);
    if (!fleet.success) {
      setLoadError(loadErrorReason(fleet));
      setLoading(false);
      return;
    }
    setLoadError(null);
    const out: Row[] = (fleet.data ?? []).map((u) => ({
      kind: u.kind, key: `${u.kind}-${u.id}`, name: u.name, u,
      href: u.kind === "server" ? `/servers/${u.id}` : `/workers/${u.id}`,
      source: u.kind === "server" ? "Windows Update" : "apt",
    }));
    if (servers.success) {
      const vmLists = await Promise.all(servers.data.map(async (s) => [s, await reqGetServerVMs(s.id)] as const));
      for (const [host, res] of vmLists) {
        if (!res.success) continue;
        for (const vm of res.data ?? []) {
          if (vm.managed) continue;
          out.push({ kind: "unmanaged", key: `vm-${host.id}-${vm.hv_id}`, name: vm.name, href: `/servers/${host.id}`, source: `VM on ${host.name}`, vm, host });
        }
      }
    }
    setRows(out);
    setLoading(false);
  }, []);

  useEffect(() => {
    document.title = "Lattice - Updates";
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => rows.filter((r) => filter === "all" || r.kind === filter), [rows, filter]);
  const totals = useMemo(() => {
    let pending = 0, security = 0, critical = 0, reboots = 0;
    for (const r of rows) {
      if (r.kind === "unmanaged") continue;
      pending += r.u.pending;
      security += r.u.security_pending;
      critical += r.u.critical_pending;
      if (r.u.reboot_pending) reboots++;
    }
    return { pending, security, critical, reboots };
  }, [rows]);

  if (loading) return <PageLoader />;

  return (
    <div>
      <div className="page-header">
        <div className="flex-1">
          <div className="page-title">Updates</div>
          <div className="page-subtitle">Pending OS updates and reboots across servers and worker VMs</div>
        </div>
      </div>
      <div className="filters-bar">
        <div className="flex gap-1" role="group" aria-label="Filter">
          {(["all", "server", "worker", "unmanaged"] as Filter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={`segmented-option px-2.5 py-1 text-xs rounded ${filter === f ? "bg-surface-elevated text-primary" : "text-muted hover:text-primary"}`}>
              {f === "all" ? "All" : f === "server" ? "Servers" : f === "worker" ? "Workers" : "Unmanaged VMs"}
            </button>
          ))}
        </div>
        <span className="ml-auto text-xs text-muted mono">
          {totals.pending} pending · <ToneText tone={totals.security ? "warn" : "muted"}>{totals.security} security</ToneText> ·{" "}
          <ToneText tone={totals.critical ? "crit" : "muted"}>{totals.critical} critical</ToneText> · {totals.reboots} awaiting reboot
        </span>
      </div>
      <div className="py-6">
        {loadError ? (
          <LoadError title="Updates unavailable" message="The fleet update status could not be loaded." reason={loadError} onRetry={load} />
        ) : (
          <div className="panel">
            <table className="data-table">
              <thead>
                <tr><th>Machine</th><th>Source</th><th>Pending</th><th>Security</th><th>Critical</th><th className="hidden md:table-cell">Reboot</th><th className="hidden lg:table-cell">Last check</th></tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr><td colSpan={7} className="text-center text-sm text-muted !py-12">Nothing to show.</td></tr>
                ) : shown.map((r) => {
                  if (r.kind === "unmanaged") {
                    return (
                      <tr key={r.key} className="!cursor-default">
                        <td><Link href={r.href} className="text-primary hover:text-info">{r.name}</Link></td>
                        <td className="text-xs text-secondary">{r.source}</td>
                        <td colSpan={5} className="text-xs text-muted">unknown: no agent</td>
                      </tr>
                    );
                  }
                  const u = r.u;
                  const reboot = rebootAge(u.reboot_pending, u.reboot_pending_since);
                  return (
                    <tr key={r.key} className="!cursor-default">
                      <td><Link href={r.href} className="text-primary hover:text-info">{r.name}</Link> <span className="text-[11px] text-muted">{r.kind}</span></td>
                      <td className="text-xs text-secondary">{r.source}</td>
                      <td className="mono text-xs">{u.check_ok || u.checked_at ? u.pending : "—"}</td>
                      <td className="mono text-xs"><ToneText tone={u.security_pending ? "warn" : "muted"}>{u.security_pending}</ToneText></td>
                      <td className="mono text-xs"><ToneText tone={u.critical_pending ? "crit" : "muted"}>{u.critical_pending}</ToneText></td>
                      <td className="text-xs hidden md:table-cell">{reboot ? <ToneText tone={reboot.tone}>pending {reboot.label}</ToneText> : <span className="text-muted">—</span>}</td>
                      <td className="text-xs hidden lg:table-cell">
                        {u.checked_at ? timeAgo(u.checked_at) : <span className="text-muted">never</span>}
                        {!u.check_ok && u.check_error && <div className="text-failed text-[11px] truncate max-w-[240px]" title={u.check_error}>{u.check_error}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
