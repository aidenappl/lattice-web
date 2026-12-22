"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import type { AgentProvisioning } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reqGetAgentProvisioning, reqSetAgentProvisioning } from "@/services/vms.service";
import { vmErrorMessage } from "@/lib/vms";
import { Panel, ToneText } from "@/components/servers/ServerUI";

/**
 * The global kill switch for VMs created by API tokens (agents) and their
 * share of each server. Admin only; saving needs a browser session (the API
 * answers 4031 to tokens). People creating VMs are never affected.
 */
export function AgentProvisioningPanel() {
  const [state, setState] = useState<AgentProvisioning | null>(null);
  const [share, setShare] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await reqGetAgentProvisioning();
    if (res.success) {
      setState(res.data);
      setShare(String(Math.round(res.data.host_share * 100)));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!state) return null;

  const save = async (enabled: boolean) => {
    const pct = Number(share);
    if (!(pct >= 0 && pct <= 100)) {
      toast.error("Host share must be 0–100%");
      return;
    }
    setBusy(true);
    const res = await reqSetAgentProvisioning({ enabled, host_share: pct / 100 });
    setBusy(false);
    if (res.success) {
      setState(res.data);
      toast.success(enabled ? "Agent provisioning on" : "Agent provisioning off");
    } else toast.error(vmErrorMessage(res));
  };

  return (
    <Panel
      title={<>Agent provisioning <span className="muted">VMs created by API tokens</span></>}
      right={<ToneText tone={state.enabled ? "warn" : "muted"} className="text-xs">{state.enabled ? "on" : "off"}</ToneText>}
    >
      <div className="p-4 space-y-3 text-sm">
        <p className="text-xs text-secondary">
          When off, every API token is refused (<span className="mono">provisioning_disabled</span>) before planning or creating a VM.
          Each server has its own switch in its Settings tab. Limits: {state.limits.creates_per_hour} creates per token per hour;
          {" "}{state.limits.circuit_failures} failed joins within {Math.round(state.limits.circuit_window_s / 60)} min pause all agent creates.
        </p>
        {state.circuit_open && (
          <p className="text-xs text-failed" role="status">Paused after failed joins{state.circuit_until ? ` until ${new Date(state.circuit_until).toLocaleTimeString()}` : ""}.</p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <Input id="agent-share" label="Agent share of a server (%)" type="number" min={0} max={100} value={share} onChange={(e) => setShare(e.target.value)} />
          </div>
          <Button variant={state.enabled ? "secondary" : "primary"} loading={busy} onClick={() => save(!state.enabled)}>
            {state.enabled ? "Turn off" : "Turn on"}
          </Button>
          {state.enabled && <Button variant="ghost" disabled={busy} onClick={() => save(true)}>Save share</Button>}
        </div>
      </div>
    </Panel>
  );
}
