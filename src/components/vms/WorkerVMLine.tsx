"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { VM } from "@/types";
import { reqGetVMs } from "@/services/vms.service";
import { reqGetServer } from "@/services/servers.service";
import { formatMB } from "@/lib/servers";

/** "VM on <server> · vCPU / RAM" for a worker Lattice created as a VM; nothing otherwise. */
export function WorkerVMLine({ workerID }: { workerID: number }) {
  const [vm, setVM] = useState<VM | null>(null);
  const [serverName, setServerName] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const res = await reqGetVMs();
      if (!live || !res.success) return;
      const mine = (res.data ?? []).find((v) => v.worker_id === workerID) ?? null;
      setVM(mine);
      if (!mine) return;
      const s = await reqGetServer(mine.server_id);
      if (live && s.success) setServerName(s.data.server.name);
    })();
    return () => {
      live = false;
    };
  }, [workerID]);

  if (!vm) return null;
  return (
    <div className="mt-1 text-xs text-secondary">
      <Link href={`/vms/${vm.id}`} className="text-info hover:underline">VM</Link> on{" "}
      <Link href={`/servers/${vm.server_id}`} className="text-info hover:underline">{serverName ?? `server #${vm.server_id}`}</Link>
      {" · "}{vm.vcpu} vCPU / {formatMB(vm.ram_mb)}
    </div>
  );
}
