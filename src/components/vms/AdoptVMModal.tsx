"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ServerVM, VM, VMAdoptResult, Worker } from "@/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reqAdoptVM, reqGetVM, reqGetVMs } from "@/services/vms.service";
import { reqGetWorkers } from "@/services/workers.service";
import { useAdminSocket, type AdminSocketEvent } from "@/hooks/useAdminSocket";
import { adoptErrorText } from "@/lib/hostops";
import { formatMB } from "@/lib/servers";
import { adoptMatchText, adoptOutcome, matchAdoptWorker, takenWorkers } from "@/lib/vms";
import { ToneText } from "@/components/servers/ServerUI";

const AUTO = "auto";
const REASON_MAX = 512;

/**
 * Adopt an existing Hyper-V VM (APL-1369). Shows the worker lattice-api
 * would match (by guest IP, then name; lib/vms.ts matchAdoptWorker mirrors
 * MatchAdoptWorker) preselected in a picker of free active workers, and a
 * reason. A picked worker is sent as worker_id; "Let Lattice match" sends
 * none. The outcome stays on screen: adopted (201), or sent and waiting
 * (202) until vm_updated says the host answered.
 */
export function AdoptVMModal({ open, onClose, serverID, vm, onAdopted }: {
  open: boolean;
  onClose: () => void;
  serverID: number;
  vm: ServerVM | null;
  onAdopted?: () => void;
}) {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [liveVMs, setLiveVMs] = useState<VM[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pick, setPick] = useState<string>(AUTO);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VMAdoptResult | null>(null);
  const [current, setCurrent] = useState<VM | null>(null);

  const taken = useMemo(() => takenWorkers(liveVMs), [liveVMs]);
  const match = useMemo(() => (vm ? matchAdoptWorker(vm, workers, taken) : null), [vm, workers, taken]);
  const free = useMemo(() => workers.filter((w) => w.active && !taken.has(w.id)).sort((a, b) => a.name.localeCompare(b.name)), [workers, taken]);
  const workerName = useCallback((id: number) => workers.find((w) => w.id === id)?.name ?? `worker #${id}`, [workers]);

  useEffect(() => {
    if (!open) return;
    setLoaded(false);
    setPick(AUTO);
    setReason("");
    setError(null);
    setResult(null);
    setCurrent(null);
    let live = true;
    void Promise.all([reqGetWorkers(), reqGetVMs()]).then(([w, v]) => {
      if (!live) return;
      const ws = w.success ? (w.data ?? []) : [];
      const vs = v.success ? (v.data ?? []) : [];
      setWorkers(ws);
      setLiveVMs(vs);
      // Preselect the worker the API would match.
      const m = vm ? matchAdoptWorker(vm, ws, takenWorkers(vs)) : null;
      if (m?.worker_id != null) setPick(String(m.worker_id));
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [open, vm]);

  const vmID = current?.id;
  useAdminSocket(
    useCallback((e: AdminSocketEvent) => {
      if (e.type !== "vm_updated" || vmID == null || e.vm_id !== vmID) return;
      void reqGetVM(vmID).then((r) => {
        if (r.success) setCurrent(r.data);
      });
    }, [vmID]),
  );

  const submit = async () => {
    if (!vm) return;
    setSubmitting(true);
    setError(null);
    const res = await reqAdoptVM(serverID, vm.hv_id, { reason: reason.trim(), ...(pick !== AUTO ? { worker_id: Number(pick) } : {}) });
    setSubmitting(false);
    if (!res.success) {
      setError(adoptErrorText(res));
      return;
    }
    setResult(res.data);
    setCurrent(res.data.vm);
    onAdopted?.();
  };

  const reasonOK = reason.trim() !== "" && reason.length <= REASON_MAX;
  const ips = vm?.ips;
  const outcome = current ? adoptOutcome(current) : null;

  return (
    <Modal open={open && vm != null} onClose={onClose} title={vm ? `Adopt ${vm.name}` : "Adopt"} widthClass="max-w-lg"
      description="Lattice starts managing this VM by adding lattice-vm:<id> to its Notes. Nothing else on the VM changes: it keeps running, and Lattice never resizes or destroys it."
      footer={result ? (
        <>
          {current && <Link href={`/vms/${current.id}`} className="text-sm text-info hover:underline mr-auto">Open VM #{current.id}</Link>}
          <Button onClick={onClose}>Close</Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={submitting} disabled={!loaded || !reasonOK} onClick={submit}>Adopt</Button>
        </>
      )}>
      {vm && (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted">State</dt><dd className="text-secondary">{vm.state ?? "—"} · {vm.vcpus} vCPU · {formatMB(vm.startup_mb)}</dd>
            <dt className="text-muted">IPs</dt>
            <dd className="mono text-secondary">
              {ips == null ? <span className="font-sans text-muted">not reported (lattice-host before v0.0.18)</span>
                : ips.length === 0 ? <span className="font-sans text-muted">none (off, or no integration services)</span> : ips.join(", ")}
            </dd>
            <dt className="text-muted">MACs</dt><dd className="mono text-secondary">{(vm.macs ?? []).join(", ") || "—"}</dd>
            <dt className="text-muted">Hyper-V id</dt><dd className="mono text-[11px] text-muted">{vm.hv_id}</dd>
          </dl>

          {result && current && outcome ? (
            <div className="rounded-md border border-border p-3 space-y-1" role="status" aria-live="polite">
              <ToneText tone={outcome.tone} className="font-medium">{outcome.title}</ToneText>
              <p className="text-xs text-secondary">{outcome.detail}</p>
              <p className="text-xs text-secondary">Worker: {adoptMatchText(result.worker_match, workerName)}{result.revived && " · reused its earlier record"}</p>
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="adopt-worker" className="form-label">Worker</label>
                <select id="adopt-worker" className="form-select" value={pick} onChange={(e) => setPick(e.target.value)} disabled={!loaded}>
                  <option value={AUTO}>Let Lattice match (by IP, then name)</option>
                  {free.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.ip_address ?? "no IP"}{w.status !== "online" ? ` (${w.status})` : ""}{match?.worker_id === w.id ? " · matched" : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-secondary" aria-live="polite">
                  {!loaded ? "Loading workers…" : match && <>Match: {adoptMatchText(match, workerName)}.</>}
                  {loaded && taken.size > 0 && <span className="text-muted"> Workers already on a Lattice VM are not offered.</span>}
                </p>
              </div>
              <Input id="adopt-reason" label="Reason" placeholder="Why Lattice should manage this VM (audit log)" value={reason} maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)} required />
              {error && <p className="text-xs text-failed" role="alert">{error}</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
