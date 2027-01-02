"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Server, VM } from "@/types";
import { reqGetVMs } from "@/services/vms.service";
import { reqGetServers } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { Button } from "@/components/ui/button";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { useAdminSocket } from "@/hooks/useAdminSocket";
import { useUser } from "@/store/hooks";
import { isAdmin, timeAgo } from "@/lib/utils";
import { formatMB } from "@/lib/servers";
import { vmAdopted, vmCreatedBy, vmStatusTone } from "@/lib/vms";
import { ToneText } from "@/components/servers/ServerUI";
import { NewWorkerModal } from "@/components/vms/NewWorkerModal";
import { AgentProvisioningPanel } from "@/components/vms/AgentProvisioningPanel";

/** Worker VMs Lattice created on its servers (APL-930) or adopted there (APL-1369). */
export default function VMsPage() {
  const user = useUser();
  const admin = isAdmin(user);
  const [vms, setVMs] = useState<VM[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showDestroyed, setShowDestroyed] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const [v, s] = await Promise.all([reqGetVMs({ include_destroyed: showDestroyed }), reqGetServers()]);
    if (v.success) {
      setVMs(v.data ?? []);
      setLoadError(null);
    } else setLoadError(loadErrorReason(v));
    if (s.success) setServers(s.data ?? []);
    setLoading(false);
  }, [showDestroyed]);

  useEffect(() => {
    document.title = "Lattice - VMs";
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useAdminSocket(
    useCallback((e) => {
      if (e.type === "vm_updated") void load();
    }, [load]),
  );

  const userName = (uid: number) => (uid === user?.id ? (user?.name ?? undefined) : undefined);
  const serverName = useMemo(() => new Map(servers.map((s) => [s.id, s.name])), [servers]);

  if (loading) return <PageLoader />;

  return (
    <div>
      <div className="page-header">
        <div className="flex-1">
          <div className="page-title">VMs</div>
          <div className="page-subtitle">Worker VMs Lattice creates on its servers, and existing VMs it adopted</div>
        </div>
        {admin && <Button onClick={() => setCreating(true)}>New worker</Button>}
      </div>
      <div className="filters-bar">
        <label className="flex items-center gap-2 text-xs text-secondary">
          <input type="checkbox" checked={showDestroyed} onChange={(e) => setShowDestroyed(e.target.checked)} />
          Show destroyed
        </label>
      </div>
      <div className="py-6 space-y-4">
        {loadError ? (
          <LoadError title="VMs unavailable" message="The VM list could not be loaded." reason={loadError} onRetry={load} />
        ) : (
          <div className="panel">
            <table className="data-table">
              <thead>
                <tr><th>Name</th><th>Origin</th><th>Server</th><th>Status</th><th>Size</th><th className="hidden md:table-cell">IP</th><th className="hidden lg:table-cell">Created</th></tr>
              </thead>
              <tbody>
                {vms.length === 0 ? (
                  <tr><td colSpan={7} className="text-center text-sm text-muted !py-12">No VMs yet.{admin && " Use New worker to create one."}</td></tr>
                ) : vms.map((vm) => (
                  <tr key={vm.id} className="!cursor-default">
                    <td><Link href={`/vms/${vm.id}`} className="text-primary hover:text-info">{vm.name}</Link></td>
                    <td className="text-xs">
                      {vmAdopted(vm) ? <span className="text-info" title="An existing Hyper-V VM Lattice manages but did not build">adopted</span> : <span className="text-muted">created</span>}
                      {vm.status === "destroyed" && vm.destroy_reason && <span className="text-muted"> · {vm.destroy_reason}</span>}
                    </td>
                    <td className="text-xs"><Link href={`/servers/${vm.server_id}`} className="hover:text-info">{serverName.get(vm.server_id) ?? `#${vm.server_id}`}</Link></td>
                    <td className="text-xs">
                      <ToneText tone={vmStatusTone(vm.status)}>{vm.status}</ToneText>
                      {vm.step && vm.status === "provisioning" && <span className="text-muted mono"> · {vm.step}</span>}
                    </td>
                    <td className="mono text-xs">{vm.vcpu} vCPU · {formatMB(vm.ram_mb)} · {vm.disk_gb} GB</td>
                    <td className="mono text-xs hidden md:table-cell">{vm.ip ?? "—"}</td>
                    <td className="text-xs hidden lg:table-cell">
                      {timeAgo(vm.created_at)}
                      <div className="text-[11px] text-muted truncate max-w-[280px]" title={vmCreatedBy(vm, userName)}>{vmCreatedBy(vm, userName)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {admin && <AgentProvisioningPanel />}
      </div>
      {admin && <NewWorkerModal open={creating} onClose={() => setCreating(false)} />}
    </div>
  );
}
