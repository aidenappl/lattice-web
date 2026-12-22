"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import type { Server, ServerCapacity, VMPlan, VMPreset, VMSpec } from "@/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reqGetServerCapacity, reqGetServers } from "@/services/servers.service";
import { reqCreateVM, reqGetVMPresets, reqPlanVM } from "@/services/vms.service";
import { cpuSplit, formatMB, ramSplit } from "@/lib/servers";
import { FIT_LABEL, fitTone, formatSpec, ghostPct, presetFor, shrinkSuggestion, vmErrorMessage } from "@/lib/vms";
import { CapacityBar, CapacityLegend, ToneText } from "@/components/servers/ServerUI";

const PLAN_DEBOUNCE_MS = 400;

/**
 * New worker VM: size (preset or custom), golden image, server (Auto or
 * explicit) and a reason. The fit is planned live against POST /admin/vms/plan
 * and drawn as a ghost segment on the host's bars; when it doesn't fit the
 * alternatives (smaller size, another server, stopped VMs holding RAM) are one
 * click away. Create sends the plan_id, so what was shown is what is built.
 */
export function NewWorkerModal({ open, onClose, serverID }: { open: boolean; onClose: () => void; serverID?: number }) {
  const router = useRouter();
  const [presets, setPresets] = useState<VMPreset[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [target, setTarget] = useState<number | "auto">(serverID ?? "auto");
  const [spec, setSpec] = useState<VMSpec>({ vcpu: 4, ram_mb: 8192, disk_gb: 60 });
  const [image, setImage] = useState("");
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState<VMPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [capacity, setCapacity] = useState<ServerCapacity | null>(null);
  const [creating, setCreating] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      const [p, s] = await Promise.all([reqGetVMPresets(), reqGetServers()]);
      if (!live) return;
      if (p.success) {
        setPresets(p.data ?? []);
        const m = p.data?.find((x) => x.name === "M");
        if (m) setSpec({ vcpu: m.vcpu, ram_mb: m.ram_mb, disk_gb: m.disk_gb });
      }
      if (s.success) setServers(s.data ?? []);
    })();
    return () => {
      live = false;
    };
  }, [open]);

  // The server whose bars and images we show: the explicit pick, else where Auto placed it.
  const shownServer = target === "auto" ? (plan?.placement?.server_id ?? servers[0]?.id ?? null) : target;

  useEffect(() => {
    if (!open || shownServer == null) return;
    let live = true;
    void reqGetServerCapacity(shownServer).then((c) => {
      if (live && c.success) setCapacity(c.data);
    });
    return () => {
      live = false;
    };
  }, [open, shownServer]);

  const images = useMemo(() => capacity?.report?.data.images ?? [], [capacity]);
  const effectiveImage = image || images[0]?.name || "";

  // Debounced live plan. A plan reserves nothing until create; a newer
  // answer always replaces an older one (seq).
  useEffect(() => {
    if (!open || !effectiveImage || spec.vcpu <= 0 || spec.ram_mb <= 0 || spec.disk_gb <= 0) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setPlanning(true);
      const res = await reqPlanVM({ server_id: target, image: effectiveImage, name: name.trim() || undefined, ...spec });
      if (mine !== seq.current) return;
      setPlanning(false);
      if (res.success) {
        setPlan(res.data);
        setPlanError(null);
      } else {
        setPlan(null);
        setPlanError(vmErrorMessage(res));
      }
    }, PLAN_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [open, target, effectiveImage, spec, name]);

  const close = () => {
    setPlan(null);
    setPlanError(null);
    setReason("");
    setName("");
    onClose();
  };

  const create = async () => {
    if (!plan?.plan_id) return;
    setCreating(true);
    const res = await reqCreateVM({ plan_id: plan.plan_id, reason: reason.trim() });
    setCreating(false);
    if (res.success) {
      toast.success("Creating the worker VM");
      close();
      router.push(`/vms/${res.data.id}`);
    } else toast.error(vmErrorMessage(res));
  };

  const summary = capacity?.summary ?? null;
  const cpu = summary ? cpuSplit(summary) : null;
  const ram = summary ? ramSplit(summary) : null;
  const shrink = shrinkSuggestion(plan);
  const otherServers = (plan?.alternatives.servers ?? []).filter((o) => o.fit !== "no_fit");
  const stopped = plan?.alternatives.stopped_vms ?? plan?.detail.stopped_vms ?? [];
  const activePreset = presetFor(spec, presets);
  const canCreate = !!plan?.plan_id && plan.fit !== "no_fit" && reason.trim().length > 0 && !planning;

  return (
    <Modal
      open={open}
      onClose={close}
      title="New worker VM"
      description="Lattice clones a golden image on the server, boots it with cloud-init and joins it as a worker."
      widthClass="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button onClick={create} loading={creating} disabled={!canCreate}>Create worker</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <div className="form-label">Size</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Size preset">
            {presets.map((p) => (
              <button key={p.name} type="button" aria-pressed={activePreset === p.name}
                onClick={() => setSpec({ vcpu: p.vcpu, ram_mb: p.ram_mb, disk_gb: p.disk_gb })}
                className={`rounded-md border px-3 py-2 text-left text-xs ${activePreset === p.name ? "border-brand bg-brand/10 text-primary" : "border-border text-secondary hover:border-border-strong"}`}>
                <div className="font-medium text-primary">{p.name}</div>
                <div className="mono">{p.vcpu} vCPU · {formatMB(p.ram_mb)} · {p.disk_gb} GB</div>
              </button>
            ))}
            <span className={`rounded-md border px-3 py-2 text-xs ${activePreset ? "border-border text-muted" : "border-brand bg-brand/10 text-primary"}`}>Custom</span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <Input id="vm-vcpu" label="vCPU" type="number" min={1} max={64} value={spec.vcpu} onChange={(e) => setSpec({ ...spec, vcpu: Number(e.target.value) })} />
            <Input id="vm-ram" label="RAM (MB)" type="number" min={1024} step={1024} value={spec.ram_mb} onChange={(e) => setSpec({ ...spec, ram_mb: Number(e.target.value) })} />
            <Input id="vm-disk" label="Disk (GB)" type="number" min={20} step={10} value={spec.disk_gb} onChange={(e) => setSpec({ ...spec, disk_gb: Number(e.target.value) })} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="vm-server" className="form-label">Server</label>
            <select id="vm-server" className="form-select" value={String(target)} onChange={(e) => setTarget(e.target.value === "auto" ? "auto" : Number(e.target.value))}>
              <option value="auto">Auto (best fit)</option>
              {servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.connected ? "" : " (offline)"}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="vm-image" className="form-label">Image</label>
            <select id="vm-image" className="form-select" value={effectiveImage} onChange={(e) => setImage(e.target.value)} disabled={images.length === 0}>
              {images.length === 0 && <option value="">No images on this server</option>}
              {images.map((im) => <option key={im.name} value={im.name}>{im.name} · {im.version}</option>)}
            </select>
          </div>
        </div>
        <Input id="vm-name" label="Name (optional)" placeholder="generated when empty" value={name} onChange={(e) => setName(e.target.value)} />

        <div className="rounded-md border border-border p-3 space-y-3" aria-live="polite">
          <div className="flex items-center justify-between text-sm">
            <span className="text-secondary">
              {plan?.placement ? <>On <span className="text-primary">{plan.placement.server_name}</span></> : "Placement"}
            </span>
            {planning ? <span className="text-xs text-muted">Checking fit…</span>
              : plan ? <ToneText tone={fitTone(plan.fit)} className="text-sm font-medium">{FIT_LABEL[plan.fit]}</ToneText>
              : planError ? <ToneText tone="crit" className="text-xs">{planError}</ToneText> : null}
          </div>
          {summary && cpu && ram && (
            <div className="space-y-2">
              <CapacityBar split={cpu} ghost={ghostPct(cpu, spec.vcpu, summary.vcpu_budget)}
                label={`vCPU ${summary.vcpu_allocated} + ${spec.vcpu} of ${summary.vcpu_budget}`} />
              <CapacityBar split={ram} ghost={ghostPct(ram, spec.ram_mb, summary.memory_total_mb)}
                label={`RAM ${formatMB(summary.memory_allocated_mb)} + ${formatMB(spec.ram_mb)} of ${formatMB(summary.memory_allocatable_mb)} allocatable`} />
              <CapacityLegend />
            </div>
          )}
          {plan && (plan.detail.reasons ?? []).length > 0 && (
            <ul className="text-xs text-secondary list-disc pl-4">{(plan.detail.reasons ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
          )}
          {plan?.fit === "no_fit" && (shrink || otherServers.length > 0 || stopped.length > 0) && (
            <div className="space-y-1.5 text-xs">
              <div className="text-muted">Instead:</div>
              <div className="flex flex-wrap gap-1">
                {shrink && <Button size="sm" variant="secondary" onClick={() => setSpec(shrink)}>Shrink to {formatSpec(shrink)}</Button>}
                {otherServers.map((o) => (
                  <Button key={o.server_id} size="sm" variant="secondary" onClick={() => setTarget(o.server_id)}>
                    Use {o.server_name} ({FIT_LABEL[o.fit].toLowerCase()})
                  </Button>
                ))}
              </div>
              {stopped.length > 0 && (
                <div className="text-secondary">
                  Stopped VMs still holding RAM: {stopped.map((v) => `${v.name} (${formatMB(v.memory_mb)}${v.managed ? "" : ", unmanaged"})`).join(", ")}. Destroy or shrink them to free it.
                </div>
              )}
            </div>
          )}
          {plan?.expires_at && plan.plan_id && <div className="text-[11px] text-muted">Plan held until {new Date(plan.expires_at).toLocaleTimeString()}</div>}
        </div>

        <Input id="vm-reason" label="Reason" placeholder="What is this worker for? (audit log)" value={reason} onChange={(e) => setReason(e.target.value)} required />
      </div>
    </Modal>
  );
}
