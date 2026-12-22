"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import type { Server, UpdateServerRequest, VSwitchInfo } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-modal";
import { reqDeleteServer, reqUpdateServer } from "@/services/servers.service";
import { reqSetServerAgentProvisioning } from "@/services/vms.service";
import { vmErrorMessage } from "@/lib/vms";
import { Panel } from "./ServerUI";

/** Admin only, and only from a browser session: the API refuses API tokens for PATCH and DELETE. */
export function ServerSettingsTab({ server, vswitches, onSaved }: { server: Server; vswitches: VSwitchInfo[]; onSaved: () => void }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [name, setName] = useState(server.name);
  const [ratio, setRatio] = useState(String(server.cpu_overcommit_ratio));
  const [reserve, setReserve] = useState(String(server.ram_reserve_mb));
  const [path, setPath] = useState(server.vm_storage_path ?? "");
  const [vswitch, setVswitch] = useState(server.vm_vswitch ?? "");
  const [saving, setSaving] = useState(false);
  const [agentOn, setAgentOn] = useState(server.agent_provisioning_enabled ?? false);
  const [agentBusy, setAgentBusy] = useState(false);

  const toggleAgent = async () => {
    setAgentBusy(true);
    const res = await reqSetServerAgentProvisioning(server.id, !agentOn);
    setAgentBusy(false);
    if (res.success) {
      setAgentOn(res.data.agent_provisioning_enabled);
      toast.success(res.data.agent_provisioning_enabled ? "Agents may create VMs here" : "Agents may no longer create VMs here");
    } else toast.error(vmErrorMessage(res));
  };

  // Only fields that changed are sent: the API treats a present field as a change.
  const changes: UpdateServerRequest = {};
  if (name.trim() !== server.name) changes.name = name.trim();
  if (Number(ratio) !== server.cpu_overcommit_ratio) changes.cpu_overcommit_ratio = Number(ratio);
  if (Number(reserve) !== server.ram_reserve_mb) changes.ram_reserve_mb = Number(reserve);
  if (path !== (server.vm_storage_path ?? "")) changes.vm_storage_path = path;
  if (vswitch !== (server.vm_vswitch ?? "")) changes.vm_vswitch = vswitch;
  const invalid = !name.trim() || !(Number(ratio) >= 1 && Number(ratio) <= 16) || !(Number.isInteger(Number(reserve)) && Number(reserve) >= 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await reqUpdateServer(server.id, changes);
    setSaving(false);
    if (res.success) {
      toast.success("Server updated");
      onSaved();
    } else toast.error(res.error_code === 4031 ? "Server settings need an admin signed in through the browser" : res.error_message || "Update failed");
  };

  const remove = async () => {
    const yes = await confirm({
      title: `Remove ${server.name}?`,
      message: "The server leaves Lattice and its host token stops working. Nothing on the host changes: VMs keep running and the agent stays installed until you uninstall it.",
      confirmLabel: "Remove server",
      variant: "danger",
    });
    if (!yes) return;
    const res = await reqDeleteServer(server.id);
    if (res.success) {
      toast.success("Server removed");
      router.push("/servers");
    } else toast.error(res.error_message || "Remove failed");
  };

  return (
    <div className="p-4 space-y-4 max-w-2xl">
      <Panel title="Settings">
        <form onSubmit={save} className="p-4 space-y-4">
          <Input id="server-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input id="server-ratio" label="CPU overcommit ratio (1–16)" type="number" step="0.25" min={1} max={16} value={ratio} onChange={(e) => setRatio(e.target.value)} />
            <Input id="server-reserve" label="RAM reserved for the host (MB)" type="number" min={0} step={256} value={reserve} onChange={(e) => setReserve(e.target.value)} />
          </div>
          <Input id="server-path" label="VM storage path" placeholder="D:\\Hyper-V" value={path} onChange={(e) => setPath(e.target.value)} />
          <div>
            <label htmlFor="server-vswitch" className="form-label">Worker vSwitch</label>
            <select id="server-vswitch" className="form-select" value={vswitch} onChange={(e) => setVswitch(e.target.value)}>
              <option value="">— not set —</option>
              {vswitches.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.type})</option>)}
              {vswitch && !vswitches.some((v) => v.name === vswitch) && <option value={vswitch}>{vswitch}</option>}
            </select>
          </div>
          <p className="text-xs text-muted">Overcommit and reserve change the capacity budget for new worker VMs; nothing running is touched.</p>
          <Button type="submit" loading={saving} disabled={invalid || Object.keys(changes).length === 0}>Save changes</Button>
        </form>
      </Panel>
      {server.agent_provisioning_enabled !== undefined && (
        <Panel title="Agent provisioning">
          <div className="p-4 flex items-center justify-between gap-4">
            <p className="text-xs text-secondary">
              Whether API tokens (agents) may create VMs on this server. The global switch on the VMs page applies too; people are not affected.
            </p>
            <Button variant={agentOn ? "secondary" : "primary"} loading={agentBusy} onClick={toggleAgent} aria-pressed={agentOn}>
              {agentOn ? "On · turn off" : "Off · turn on"}
            </Button>
          </div>
        </Panel>
      )}
      <Panel title="Danger zone">
        <div className="p-4 flex items-center justify-between gap-4">
          <p className="text-xs text-secondary">Remove the server from Lattice and revoke its agent&apos;s token.</p>
          <Button variant="destructive" onClick={remove}>Remove server</Button>
        </div>
      </Panel>
    </div>
  );
}
