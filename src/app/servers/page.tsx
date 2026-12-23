"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus, faWrench } from "@fortawesome/free-solid-svg-icons";
import type { Server, ServerDetail, ServerUpdates } from "@/types";
import { reqGetServers, reqGetServer, reqGetServerUpdates } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { useAdminSocket, type AdminSocketEvent } from "@/hooks/useAdminSocket";
import { useUser } from "@/store/hooks";
import { timeAgo } from "@/lib/utils";
import { agentUpdateTarget } from "@/lib/hostops";
import {
  asHostMetrics, canManageServers, cpuSplit, ramSplit, updateCounts, rebootAge, licenceCountdown, osHeadline, formatMB,
} from "@/lib/servers";
import { CapacityBar, CapacityLegend, ToneText } from "@/components/servers/ServerUI";
import { Checkbox } from "@/components/ui/checkbox";
import { PatchPlanModal } from "@/components/serverops/PatchPlanModal";
import { JoinTokenModal } from "@/components/servers/JoinTokenModal";

type Extra = { detail?: ServerDetail; updates?: ServerUpdates };

export default function ServersPage() {
  const router = useRouter();
  const user = useUser();
  const admin = canManageServers(user);
  const [servers, setServers] = useState<Server[]>([]);
  const [extra, setExtra] = useState<Record<number, Extra>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  // Servers picked for a rolling patch, in the order they were ticked.
  const [picked, setPicked] = useState<number[]>([]);
  const [patching, setPatching] = useState(false);

  const load = useCallback(async () => {
    const res = await reqGetServers();
    if (!res.success) {
      setLoadError(loadErrorReason(res));
      setLoading(false);
      return;
    }
    setLoadError(null);
    setServers(res.data);
    setLoading(false);
    // Capacity, live sample and updates per server: a handful of hosts, so one
    // request each rather than a fleet endpoint.
    const rows = await Promise.all(
      res.data.map(async (s) => {
        const [d, u] = await Promise.all([reqGetServer(s.id), reqGetServerUpdates(s.id)]);
        return [s.id, { detail: d.success ? d.data : undefined, updates: u.success ? u.data : undefined }] as const;
      }),
    );
    setExtra(Object.fromEntries(rows));
  }, []);

  useEffect(() => {
    document.title = "Lattice - Servers";
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useAdminSocket(
    useCallback((e: AdminSocketEvent) => {
      if (e.type === "server_metrics" && e.server_id && e.payload) {
        const id = e.server_id;
        const metrics = asHostMetrics(e.payload);
        setExtra((prev) => {
          const d = prev[id]?.detail;
          if (!d) return prev;
          return { ...prev, [id]: { ...prev[id], detail: { ...d, live: { received_at: new Date().toISOString(), metrics } } } };
        });
      } else if (e.type === "server_updated" || e.type === "server_connected" || e.type === "server_disconnected") {
        void load();
      }
    }, [load]),
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? servers.filter((s) => `${s.name} ${s.hostname}`.toLowerCase().includes(q)) : servers;
  }, [servers, search]);

  if (loading) return <PageLoader />;

  return (
    <div>
      <div className="page-header">
        <div className="flex-1">
          <div className="page-title">Servers</div>
          <div className="page-subtitle">Hyper-V hosts running lattice-host, and the worker VMs on them</div>
        </div>
        <Link href="/servers/operations" className="text-xs text-secondary hover:text-primary mr-3">Operations →</Link>
        <Link href="/updates" className="text-xs text-secondary hover:text-primary mr-3">Fleet updates →</Link>
        {admin && picked.length > 0 && (
          <Button variant="secondary" className="mr-2" onClick={() => setPatching(true)}>
            {picked.length === 1 ? "Patch 1 server" : `Rolling patch (${picked.length})`}
          </Button>
        )}
        {admin && (
          <Button onClick={() => setAdding(true)}>
            <FontAwesomeIcon icon={faPlus} className="h-3 w-3 mr-1.5" />
            Add server
          </Button>
        )}
      </div>

      {admin && patching && (
        <PatchPlanModal open kind="patch" serverIDs={picked} onClose={() => setPatching(false)} />
      )}
      <JoinTokenModal open={adding} onClose={() => { setAdding(false); void load(); }} />

      {servers.length > 0 && (
        <div className="filters-bar">
          <input
            type="search"
            aria-label="Search servers"
            placeholder="Search by name or hostname…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="form-input !w-full sm:!w-72 !h-8 !text-sm"
          />
          <div className="ml-auto hidden md:block"><CapacityLegend /></div>
        </div>
      )}

      <div className="py-6">
        {loadError ? (
          <LoadError title="Servers unavailable" message="The server list could not be loaded." reason={loadError} onRetry={load} />
        ) : (
          <div className="panel">
            <table className="data-table">
              <thead>
                <tr>
                  {admin && <th className="select-col"><span className="sr-only">Select for patching</span></th>}
                  <th>Name</th>
                  <th className="hidden lg:table-cell">OS</th>
                  <th>Status</th>
                  <th className="hidden md:table-cell">CPU (vCPU)</th>
                  <th className="hidden md:table-cell">RAM</th>
                  <th className="hidden sm:table-cell">VMs</th>
                  <th className="hidden lg:table-cell">Updates</th>
                  <th className="hidden xl:table-cell">Reboot</th>
                  <th className="hidden xl:table-cell">Licence</th>
                  <th className="hidden md:table-cell">Agent</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={admin ? 11 : 10} className="text-center text-sm text-muted !py-12">
                      {servers.length === 0
                        ? admin
                          ? "No servers yet. Add one to enrol a Hyper-V host."
                          : "No servers yet. An admin can enrol a Hyper-V host."
                        : "No servers match this search"}
                    </td>
                  </tr>
                ) : (
                  filtered.map((s) => {
                    const x = extra[s.id] ?? {};
                    const cap = x.detail?.capacity ?? null;
                    const counts = x.updates ? updateCounts(x.updates.pending) : null;
                    const st = x.updates?.status ?? null;
                    const reboot = st ? rebootAge(st.reboot_pending, st.reboot_pending_since) : null;
                    const lic = licenceCountdown(st?.licence);
                    const inMaint = s.maintenance_until && Date.parse(s.maintenance_until) > Date.now();
                    return (
                      <tr key={s.id} onClick={() => router.push(`/servers/${s.id}`)} className={picked.includes(s.id) ? "is-selected" : undefined}>
                        {admin && (
                          <td className="select-col" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              label={`Select ${s.name} for patching`}
                              checked={picked.includes(s.id)}
                              onChange={(on) => setPicked((prev) => (on ? [...prev, s.id] : prev.filter((x) => x !== s.id)))}
                            />
                          </td>
                        )}
                        <td>
                          <Link href={`/servers/${s.id}`} className="font-medium text-primary hover:text-info" onClick={(e) => e.stopPropagation()}>
                            {s.name}
                          </Link>
                          <div className="mono text-[11px] text-muted">{s.hostname}</div>
                        </td>
                        <td className="hidden lg:table-cell text-secondary text-xs">
                          {osHeadline(s)}
                          <div className="text-[11px] text-muted">{s.hypervisor ?? "—"}</div>
                        </td>
                        <td>
                          <StatusBadge status={s.connected ? "online" : "offline"} />
                          {inMaint && (
                            <div className="text-[11px] text-pending mt-0.5" title={`Until ${new Date(s.maintenance_until!).toLocaleString()}`}>
                              <FontAwesomeIcon icon={faWrench} className="h-2.5 w-2.5 mr-1" />maintenance
                            </div>
                          )}
                        </td>
                        <td className="hidden md:table-cell">
                          <CapacityBar
                            split={cap ? cpuSplit(cap) : null}
                            label={cap ? `${cap.vcpu_allocated} / ${cap.vcpu_budget} (${cap.logical_processors} LP × ${cap.cpu_overcommit_ratio})` : undefined}
                          />
                        </td>
                        <td className="hidden md:table-cell">
                          <CapacityBar
                            split={cap ? ramSplit(cap) : null}
                            label={cap ? `${formatMB(cap.memory_allocated_mb)} / ${formatMB(cap.memory_total_mb)}` : undefined}
                          />
                        </td>
                        <td className="hidden sm:table-cell mono text-xs">
                          {cap ? (
                            <>
                              <span className="text-brand">{cap.managed_vm_count}</span>
                              <span className="text-muted"> Lattice · </span>
                              <span className="text-info">{cap.vm_count - cap.managed_vm_count}</span>
                              <span className="text-muted"> other</span>
                            </>
                          ) : "—"}
                        </td>
                        <td className="hidden lg:table-cell mono text-xs">
                          {counts ? (
                            <span title="pending · security · critical">
                              <span className="text-secondary">{counts.total}</span>
                              <span className="text-muted"> · </span>
                              <ToneText tone={counts.security ? "warn" : "muted"}>{counts.security}</ToneText>
                              <span className="text-muted"> · </span>
                              <ToneText tone={counts.critical ? "crit" : "muted"}>{counts.critical}</ToneText>
                            </span>
                          ) : "—"}
                        </td>
                        <td className="hidden xl:table-cell text-xs">
                          {reboot ? <ToneText tone={reboot.tone}>pending {reboot.label}</ToneText> : <span className="text-muted">—</span>}
                        </td>
                        <td className="hidden xl:table-cell text-xs"><ToneText tone={lic.tone}>{lic.label}</ToneText></td>
                        <td className="hidden md:table-cell text-xs">
                          <span className="mono text-secondary">{s.agent_version ?? "—"}</span>
                          {agentUpdateTarget(s) && <span className="ml-1 badge badge-pending text-[10px]" title={`lattice-host ${s.agent_latest_version} is out`}>outdated</span>}
                          <div className="text-[11px] text-muted">{s.last_seen_at ? timeAgo(s.last_seen_at) : "never"}</div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
