"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import toast from "react-hot-toast";
import type {
  ServerAlerts, ServerCapacity, ServerDetail, ServerForecast, ServerHealthCheck, ServerInventoryData,
  ServerRefreshTarget, ServerUpdates, ServerVM, VM,
} from "@/types";
import {
  reqGetServer, reqGetServerAlerts, reqGetServerCapacity, reqGetServerForecast, reqGetServerHealth, reqGetServerInventory,
  reqGetServerUpdates, reqGetServerVMs, reqRefreshServer,
} from "@/services/servers.service";
import { reqGetVMs } from "@/services/vms.service";
import { PageLoader } from "@/components/ui/loading";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { useAdminSocket, type AdminSocketEvent } from "@/hooks/useAdminSocket";
import { useUser } from "@/store/hooks";
import { canEdit, timeAgo } from "@/lib/utils";
import { asHostMetrics, canManageServers, osHeadline, worstHealth, healthTone } from "@/lib/servers";
import { Dot } from "@/components/servers/ServerUI";
import { ServerOverviewTab } from "@/components/servers/ServerOverviewTab";
import { ServerMetricsTab } from "@/components/servers/ServerMetricsTab";
import { ServerHardwareTab } from "@/components/servers/ServerHardwareTab";
import { ServerVMsTab } from "@/components/servers/ServerVMsTab";
import { ServerStorageTab } from "@/components/servers/ServerStorageTab";
import { ServerNetworkTab } from "@/components/servers/ServerNetworkTab";
import { ServerUpdatesTab } from "@/components/servers/ServerUpdatesTab";
import { ServerServicesTab } from "@/components/servers/ServerServicesTab";
import { ServerSettingsTab } from "@/components/servers/ServerSettingsTab";
import { ServerAlertsPanel } from "@/components/servers/ServerAlertsPanel";
import { AgentOutdatedBadge } from "@/components/servers/ServerHostOps";
import { agentUpdateTarget, hostOpBlocked } from "@/lib/hostops";

type Tab = "overview" | "metrics" | "hardware" | "vms" | "storage" | "network" | "updates" | "services" | "settings";

const TABS: { key: Tab; label: string; admin?: boolean }[] = [
  { key: "overview", label: "Overview" },
  { key: "metrics", label: "Metrics" },
  { key: "hardware", label: "Hardware" },
  { key: "vms", label: "VMs" },
  { key: "storage", label: "Storage" },
  { key: "network", label: "Network" },
  { key: "updates", label: "Updates" },
  { key: "services", label: "Services / Events" },
  { key: "settings", label: "Settings", admin: true },
];

export default function ServerDetailPage() {
  const params = useParams();
  const id = Number(params.id);
  const user = useUser();
  const admin = canManageServers(user);
  const editor = canEdit(user);
  const [tab, setTab] = useState<Tab>("overview");
  const [detail, setDetail] = useState<ServerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<{ data: ServerInventoryData; collected_at: string } | null>(null);
  const [health, setHealth] = useState<ServerHealthCheck[]>([]);
  const [updates, setUpdates] = useState<ServerUpdates | null>(null);
  const [vms, setVMs] = useState<ServerVM[]>([]);
  const [latticeVMs, setLatticeVMs] = useState<VM[]>([]);
  const [capacity, setCapacity] = useState<ServerCapacity | null>(null);
  const [forecast, setForecast] = useState<ServerForecast | null>(null);
  const [alerts, setAlerts] = useState<ServerAlerts | null>(null);
  const [refreshing, setRefreshing] = useState<ServerRefreshTarget | null>(null);

  const loadAlerts = useCallback(async () => {
    const a = await reqGetServerAlerts(id);
    if (a.success) setAlerts(a.data);
  }, [id]);

  const load = useCallback(async () => {
    const d = await reqGetServer(id);
    if (!d.success) {
      setError(loadErrorReason(d));
      return;
    }
    setError(null);
    setDetail(d.data);
    document.title = `Lattice - ${d.data.server.name}`;
    const [inv, h, u, v, c, f, lv] = await Promise.all([
      reqGetServerInventory(id), reqGetServerHealth(id), reqGetServerUpdates(id), reqGetServerVMs(id), reqGetServerCapacity(id), reqGetServerForecast(id),
      reqGetVMs({ server_id: id, include_destroyed: true }),
    ]);
    if (inv.success) setInventory(inv.data ? { data: inv.data.data, collected_at: inv.data.collected_at } : null);
    if (h.success) setHealth(h.data ?? []);
    if (u.success) setUpdates(u.data);
    if (v.success) setVMs(v.data ?? []);
    if (c.success) setCapacity(c.data);
    if (f.success) setForecast(f.data);
    if (lv.success) setLatticeVMs(lv.data ?? []);
    await loadAlerts();
  }, [id, loadAlerts]);

  const loadVMs = useCallback(async () => {
    const [v, lv] = await Promise.all([reqGetServerVMs(id), reqGetVMs({ server_id: id, include_destroyed: true })]);
    if (v.success) setVMs(v.data ?? []);
    if (lv.success) setLatticeVMs(lv.data ?? []);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useAdminSocket(
    useCallback((e: AdminSocketEvent) => {
      // vm_updated carries only the vm id: refetch this server's VM lists (Kind column, adopt outcomes).
      if (e.type === "vm_updated") {
        void loadVMs();
        return;
      }
      if (e.server_id !== id) return;
      if (e.type === "server_metrics" && e.payload) {
        const metrics = asHostMetrics(e.payload);
        setDetail((prev) => (prev ? { ...prev, live: { received_at: new Date().toISOString(), metrics } } : prev));
      } else if (e.type === "server_updated" || e.type === "server_connected" || e.type === "server_disconnected") {
        void load();
      }
    }, [id, load, loadVMs]),
  );

  const refresh = async (what: ServerRefreshTarget) => {
    setRefreshing(what);
    const res = await reqRefreshServer(id, what);
    setRefreshing(null);
    if (res.success) toast.success(`Asked the agent for fresh ${what}`);
    else toast.error(res.status === 409 ? "The server is not connected" : res.error_message || "Refresh failed");
  };

  if (error && !detail) return <div className="py-6"><LoadError title="Server unavailable" message="This server could not be loaded." reason={error} onRetry={load} /></div>;
  if (!detail) return <PageLoader />;
  const s = detail.server;
  const worst = worstHealth(health);

  return (
    <div>
      <div className="page-header">
        <div className="flex-1 min-w-0">
          <div className="text-xs text-muted mb-1"><Link href="/servers" className="hover:text-primary">Servers</Link> /</div>
          <div className="page-title flex items-center gap-3">
            {s.name}
            <StatusBadge status={detail.connected ? "online" : "offline"} />
            <span className="inline-flex items-center gap-1.5 text-xs font-normal text-secondary"><Dot tone={healthTone(worst)} />health {worst}</span>
          </div>
          <div className="page-subtitle">
            <span className="mono">{s.hostname}</span> · {osHeadline(s)} · agent {s.agent_version ?? "—"} <AgentOutdatedBadge latest={agentUpdateTarget(s)} /> · seen {s.last_seen_at ? timeAgo(s.last_seen_at) : "never"}
          </div>
        </div>
        {editor && (
          <div className="flex gap-1 flex-wrap" role="group" aria-label="Refresh from agent">
            {(["inventory", "health", "updates", "capacity"] as ServerRefreshTarget[]).map((w) => (
              <Button key={w} size="sm" variant="secondary" disabled={!detail.connected} loading={refreshing === w} onClick={() => refresh(w)}>
                Refresh {w}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="py-6 space-y-4">
        <ServerAlertsPanel serverID={id} alerts={alerts} canAct={editor} onChanged={() => { void loadAlerts(); void load(); }} />

        <div className="panel">
          <div className="tabs-bar !px-4 !gap-0 overflow-x-auto" role="tablist">
            {TABS.filter((t) => !t.admin || admin).map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1}
                onClick={() => setTab(t.key)} className={`tab-item whitespace-nowrap ${tab === t.key ? "active" : ""}`}>
                {t.label}
                {t.key === "vms" && <span className="count">{vms.length}</span>}
                {t.key === "updates" && updates && updates.pending.length > 0 && <span className="count">{updates.pending.length}</span>}
              </button>
            ))}
          </div>
          {tab === "overview" && <ServerOverviewTab detail={detail} inventory={inventory?.data ?? null} health={health} vms={vms} canOperate={admin} />}
          {tab === "metrics" && <ServerMetricsTab serverID={id} history={updates?.history ?? []} />}
          {tab === "hardware" && <ServerHardwareTab inventory={inventory?.data ?? null} collectedAt={inventory?.collected_at ?? null} health={health} />}
          {tab === "vms" && (
            <ServerVMsTab vms={vms} live={detail.live?.metrics.vms ?? null} serverID={id} canCreate={admin} latticeVMs={latticeVMs}
              adoptBlocked={hostOpBlocked(s, detail.connected, "hyperv")} onChanged={load} />
          )}
          {tab === "storage" && <ServerStorageTab inventory={inventory?.data ?? null} report={capacity?.report?.data ?? null} forecast={forecast} storagePath={s.vm_storage_path} />}
          {tab === "network" && <ServerNetworkTab inventory={inventory?.data ?? null} live={detail.live?.metrics ?? null} />}
          {tab === "updates" && <ServerUpdatesTab server={s} updates={updates} canOperate={admin} />}
          {tab === "services" && <ServerServicesTab health={health} />}
          {tab === "settings" && admin && (
            <ServerSettingsTab
              server={s}
              vswitches={inventory?.data.vswitches ?? capacity?.report?.data.vswitches ?? []}
              onSaved={load}
            />
          )}
        </div>
      </div>
    </div>
  );
}
