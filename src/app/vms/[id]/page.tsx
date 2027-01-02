"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import toast from "react-hot-toast";
import type { Server, VM, VMSpec } from "@/types";
import { reqDestroyVM, reqGetVM, reqReleaseVM, reqResizeVM, reqRetryVM, reqStartVM, reqStopVM } from "@/services/vms.service";
import { reqGetServer } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { useAdminSocket, type AdminSocketEvent } from "@/hooks/useAdminSocket";
import { useUser } from "@/store/hooks";
import { isAdmin, timeAgo } from "@/lib/utils";
import { formatMB } from "@/lib/servers";
import { tokenRotationView } from "@/lib/hostops";
import { destroyBlockers, destroyConfirmed, formatSpec, vmAdopted, vmCreatedBy, vmErrorMessage, vmInFlight, vmStatusTone } from "@/lib/vms";
import { KV, Panel, ToneText } from "@/components/servers/ServerUI";
import { VMProgress } from "@/components/vms/VMProgress";

const POLL_MS = 5000;

export default function VMDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = Number(params.id);
  const user = useUser();
  const admin = isAdmin(user);
  const [vm, setVM] = useState<VM | null>(null);
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [resize, setResize] = useState<VMSpec>({ vcpu: 0, ram_mb: 0, disk_gb: 0 });
  const [destroyOpen, setDestroyOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseReason, setReleaseReason] = useState("");

  const load = useCallback(async () => {
    const res = await reqGetVM(id);
    if (!res.success) {
      setError(loadErrorReason(res));
      return;
    }
    setError(null);
    setVM(res.data);
    document.title = `Lattice - ${res.data.name}`;
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const serverID = vm?.server_id;
  useEffect(() => {
    if (!serverID) return;
    let live = true;
    void reqGetServer(serverID).then((r) => {
      if (live && r.success) setServer(r.data.server);
    });
    return () => {
      live = false;
    };
  }, [serverID]);

  // Live while provisioning: vm_updated over the socket, plus a slow poll in
  // case the socket is down (the console tail only changes through GET).
  const inFlight = vm ? vmInFlight(vm.status) : false;
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [inFlight, load]);

  useAdminSocket(
    useCallback((e: AdminSocketEvent) => {
      if (e.type === "vm_updated" && e.vm_id === id) void load();
    }, [id, load]),
  );

  const act = async (key: string, fn: () => ReturnType<typeof reqStartVM>, ok: string) => {
    setBusy(key);
    const res = await fn();
    setBusy(null);
    if (res.success) {
      toast.success(ok);
      setVM(res.data);
    } else toast.error(vmErrorMessage(res));
    return res;
  };

  const doDestroy = async () => {
    if (!vm) return;
    const res = await act("destroy", () => reqDestroyVM(vm.id), "Destroying the VM");
    if (res.success) {
      setDestroyOpen(false);
      router.push("/vms");
    } else setBlockers(destroyBlockers(res));
  };

  const doRelease = async () => {
    if (!vm) return;
    setBusy("release");
    const res = await reqReleaseVM(vm.id, releaseReason.trim() ? { reason: releaseReason.trim() } : {});
    setBusy(null);
    if (!res.success) {
      toast.error(vmErrorMessage(res));
      return;
    }
    setVM(res.data);
    setReleaseOpen(false);
    toast.success(res.status === 202 ? "Release sent; waiting for the host" : "Released: Lattice no longer manages this VM");
  };

  const doResize = async () => {
    if (!vm) return;
    const change: Partial<VMSpec> = {};
    if (resize.vcpu !== vm.vcpu) change.vcpu = resize.vcpu;
    if (resize.ram_mb !== vm.ram_mb) change.ram_mb = resize.ram_mb;
    if (resize.disk_gb !== vm.disk_gb) change.disk_gb = resize.disk_gb;
    const res = await act("resize", () => reqResizeVM(vm.id, change), "Resize requested");
    if (res.success) setResizeOpen(false);
  };

  if (error && !vm) return <div className="py-6"><LoadError title="VM unavailable" message="This VM could not be loaded." reason={error} onRetry={load} /></div>;
  if (!vm) return <PageLoader />;

  const destroyed = vm.status === "destroyed";
  const adopted = vmAdopted(vm);
  const rotation = tokenRotationView(vm);

  return (
    <div>
      <div className="page-header">
        <div className="flex-1 min-w-0">
          <div className="text-xs text-muted mb-1"><Link href="/vms" className="hover:text-primary">VMs</Link> /</div>
          <div className="page-title flex items-center gap-3">
            {vm.name}
            <ToneText tone={vmStatusTone(vm.status)} className="text-sm font-normal">{vm.status}</ToneText>
          </div>
          <div className="page-subtitle">
            VM on {server ? <Link href={`/servers/${server.id}`} className="text-info hover:underline">{server.name}</Link> : `server #${vm.server_id}`} · {formatSpec(vm)}
            {vm.worker_id && <> · <Link href={`/workers/${vm.worker_id}`} className="text-info hover:underline">worker #{vm.worker_id}</Link></>}
          </div>
        </div>
        {admin && !destroyed && (
          <div className="flex gap-2 flex-wrap">
            {vm.status === "failed" && !adopted && <Button size="sm" loading={busy === "retry"} onClick={() => act("retry", () => reqRetryVM(vm.id), "Retrying")}>Retry</Button>}
            {vm.status === "stopped" && <Button size="sm" variant="secondary" loading={busy === "start"} onClick={() => act("start", () => reqStartVM(vm.id), "Starting")}>Start</Button>}
            {vm.status === "online" && <Button size="sm" variant="secondary" loading={busy === "stop"} onClick={() => act("stop", () => reqStopVM(vm.id), "Stopping")}>Stop</Button>}
            {!adopted && (vm.status === "online" || vm.status === "stopped") && (
              <Button size="sm" variant="secondary" onClick={() => { setResize({ vcpu: vm.vcpu, ram_mb: vm.ram_mb, disk_gb: vm.disk_gb }); setResizeOpen(true); }}>Resize</Button>
            )}
            {adopted ? (
              vm.status !== "pending" && <Button size="sm" variant="secondary" onClick={() => { setReleaseReason(""); setReleaseOpen(true); }}>Release</Button>
            ) : (
              <Button size="sm" variant="destructive" onClick={() => { setTyped(""); setBlockers([]); setDestroyOpen(true); }}>Destroy</Button>
            )}
          </div>
        )}
      </div>

      <div className="py-6 space-y-4">
        {adopted && vm.status === "pending" && (
          <Panel title="Adopting">
            <p className="p-4 text-sm text-secondary" role="status">Waiting for lattice-host to add the lattice-vm:{vm.id} marker to the VM&apos;s Notes. Nothing else on the VM changes.</p>
          </Panel>
        )}
        {!adopted && vm.status !== "online" && !destroyed && (
          <Panel title="Provisioning">
            <div className="p-4"><VMProgress vm={vm} /></div>
          </Panel>
        )}
        {adopted && vm.error && (vm.status === "destroyed" || vm.status === "failed") && (
          <p className="text-sm text-failed" role="alert">{vm.error}</p>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel title="VM">
            <dl className="px-4 py-3 text-sm">
              <KV label="Origin">
                {adopted ? <span title="An existing Hyper-V VM Lattice manages but did not build: it is started, stopped and released, never resized or destroyed">adopted</span> : "created by Lattice"}
              </KV>
              {!adopted && <KV label="Image" mono>{vm.image}</KV>}
              <KV label="vCPU">{vm.vcpu}</KV>
              <KV label="RAM">{formatMB(vm.ram_mb)}</KV>
              <KV label="Disk">{vm.disk_gb} GB</KV>
              <KV label="IP" mono>{vm.ip ?? "—"}</KV>
              <KV label="MAC" mono>{vm.mac || "—"}</KV>
              <KV label="Hyper-V id" mono>{vm.hv_id ?? "—"}</KV>
              {vm.pending_spec && <KV label="Pending resize">{JSON.stringify(vm.pending_spec)}</KV>}
              {vm.drift && <KV label="Drift"><ToneText tone="warn">{vm.drift}</ToneText></KV>}
            </dl>
          </Panel>
          <Panel title="Provenance">
            <dl className="px-4 py-3 text-sm">
              <KV label="Created">{vmCreatedBy(vm, (uid) => (uid === user?.id ? (user?.name ?? undefined) : undefined))}</KV>
              <KV label="Reason">{vm.reason ?? "—"}</KV>
              <KV label="When">{new Date(vm.created_at).toLocaleString()} ({timeAgo(vm.created_at)})</KV>
              {vm.online_at && <KV label="Online since">{new Date(vm.online_at).toLocaleString()}</KV>}
              {vm.destroyed_at && <KV label={vm.destroy_reason === "released" ? "Released" : "Destroyed"}>{new Date(vm.destroyed_at).toLocaleString()}</KV>}
              {vm.destroy_reason && vm.destroy_reason !== "released" && <KV label="Why">{vm.destroy_reason}</KV>}
              <KV label="Plan" mono>{vm.plan_id}</KV>
              {rotation && (
                <KV label="Seed token">
                  <span title={rotation.detail}>
                    <ToneText tone={rotation.tone}>{rotation.label}</ToneText>
                    {vm.token_rotated_at && <span className="text-muted"> · {new Date(vm.token_rotated_at).toLocaleString()}</span>}
                  </span>
                  <span className="block text-[11px] text-muted max-w-xs text-right">{rotation.detail}</span>
                </KV>
              )}
            </dl>
          </Panel>
        </div>
        {vm.status === "online" && vm.console_tail && (
          <Panel title="Console">
            <pre className="mono text-[11px] p-4 max-h-60 overflow-auto whitespace-pre-wrap text-secondary">{vm.console_tail}</pre>
          </Panel>
        )}
      </div>

      <Modal open={resizeOpen} onClose={() => setResizeOpen(false)} title={`Resize ${vm.name}`} widthClass="max-w-md"
        description="A disk can only grow. Lattice checks the new size fits on the server first."
        footer={<><Button variant="ghost" onClick={() => setResizeOpen(false)}>Cancel</Button><Button loading={busy === "resize"} onClick={doResize}>Resize</Button></>}>
        <div className="grid grid-cols-3 gap-2">
          <Input id="rs-vcpu" label="vCPU" type="number" min={1} value={resize.vcpu} onChange={(e) => setResize({ ...resize, vcpu: Number(e.target.value) })} />
          <Input id="rs-ram" label="RAM (MB)" type="number" step={1024} value={resize.ram_mb} onChange={(e) => setResize({ ...resize, ram_mb: Number(e.target.value) })} />
          <Input id="rs-disk" label="Disk (GB)" type="number" min={vm.disk_gb} value={resize.disk_gb} onChange={(e) => setResize({ ...resize, disk_gb: Number(e.target.value) })} />
        </div>
      </Modal>

      <Modal open={releaseOpen} onClose={() => setReleaseOpen(false)} title={`Release ${vm.name}?`} widthClass="max-w-md"
        description="Lattice stops managing this VM. The Hyper-V VM is untouched: it keeps running, and its disks and configuration stay as they are. Only the lattice-vm marker is removed from its Notes."
        footer={<><Button variant="ghost" onClick={() => setReleaseOpen(false)}>Cancel</Button>
          <Button loading={busy === "release"} onClick={doRelease}>Release VM</Button></>}>
        <div className="space-y-3 text-sm text-secondary">
          <p>
            {vm.worker_id ? <>Its worker <Link href={`/workers/${vm.worker_id}`} className="text-info hover:underline">#{vm.worker_id}</Link> stays, with its tokens and stacks, but is no longer tied to this server, so patch runs stop draining it.</>
              : "No worker is bound to it."} You can adopt the VM again later from the server&apos;s VMs tab.
          </p>
          <Input id="release-reason" label="Reason (optional)" value={releaseReason} maxLength={512} onChange={(e) => setReleaseReason(e.target.value)} />
        </div>
      </Modal>

      <Modal open={destroyOpen} onClose={() => setDestroyOpen(false)} title={`Destroy ${vm.name}?`} widthClass="max-w-md"
        description="The VM, its disk, its worker and its IP reservation are deleted. This can't be undone."
        footer={<><Button variant="ghost" onClick={() => setDestroyOpen(false)}>Cancel</Button>
          <Button variant="destructive" loading={busy === "destroy"} disabled={!destroyConfirmed(vm, typed) || blockers.length > 0} onClick={doDestroy}>Destroy VM</Button></>}>
        {blockers.length > 0 ? (
          <div className="text-sm text-failed space-y-2" role="alert">
            <p>Its worker still runs these stacks. Move or delete them first:</p>
            <ul className="list-disc pl-5 text-secondary">{blockers.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
        ) : (
          <Input id="destroy-confirm" label={`Type ${vm.name} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        )}
      </Modal>
    </div>
  );
}
