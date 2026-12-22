"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { NewWorkerModal } from "@/components/vms/NewWorkerModal";
import type { HostMetricsVM, ServerVM } from "@/types";
import { formatMB } from "@/lib/servers";
import { timeAgo } from "@/lib/utils";
import { Empty } from "./ServerUI";

/** Every VM Hyper-V reports, Lattice-managed (Notes carry lattice-vm:<id>) and not. Admins create worker VMs here (APL-930). */
export function ServerVMsTab({ vms, live, serverID, canCreate }: { vms: ServerVM[]; live: HostMetricsVM[] | null; serverID: number; canCreate: boolean }) {
  const [filter, setFilter] = useState<"all" | "managed" | "unmanaged">("all");
  const [creating, setCreating] = useState(false);
  const liveBy = useMemo(() => new Map((live ?? []).map((v) => [v.hv_id, v])), [live]);
  const shown = vms.filter((v) => filter === "all" || (filter === "managed") === v.managed);
  const managed = vms.filter((v) => v.managed).length;

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center gap-2 text-xs">
        <div className="flex gap-1" role="group" aria-label="Filter VMs">
          {(["all", "managed", "unmanaged"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={`segmented-option px-2.5 py-1 rounded ${filter === f ? "bg-surface-elevated text-primary" : "text-muted hover:text-primary"}`}>
              {f === "all" ? `All ${vms.length}` : f === "managed" ? `Lattice ${managed}` : `Unmanaged ${vms.length - managed}`}
            </button>
          ))}
        </div>
        {canCreate && <Button size="sm" className="ml-auto" onClick={() => setCreating(true)}>New worker</Button>}
      </div>
      <div className="panel">
        {shown.length === 0 ? <Empty>No VMs.</Empty> : (
          <table className="data-table">
            <thead><tr><th>Name</th><th>Kind</th><th>State</th><th>vCPU</th><th>RAM</th><th className="hidden md:table-cell">CPU now</th><th className="hidden lg:table-cell">Hyper-V id</th><th className="hidden sm:table-cell">Observed</th></tr></thead>
            <tbody>
              {shown.map((v) => {
                const l = liveBy.get(v.hv_id);
                return (
                  <tr key={v.hv_id} className="!cursor-default">
                    <td className="text-primary">{v.name}</td>
                    <td className="text-xs">{v.managed ? v.lattice_vm_id ? <Link href={`/vms/${v.lattice_vm_id}`} className="text-brand hover:underline">Lattice #{v.lattice_vm_id}</Link> : <span className="text-brand">Lattice</span> : <span className="text-info">unmanaged · no agent</span>}</td>
                    <td className="text-xs text-secondary">{v.state ?? "—"}</td>
                    <td className="mono text-xs">{v.vcpus}</td>
                    <td className="mono text-xs">{formatMB(Math.max(v.assigned_mb, v.startup_mb))}</td>
                    <td className="mono text-xs hidden md:table-cell">{l ? `${l.cpu_guest_pct.toFixed(0)}%` : "—"}</td>
                    <td className="mono text-[11px] text-muted hidden lg:table-cell">{v.hv_id}</td>
                    <td className="text-xs text-muted hidden sm:table-cell">{timeAgo(v.observed_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {canCreate && <NewWorkerModal open={creating} onClose={() => setCreating(false)} serverID={serverID} />}
    </div>
  );
}
