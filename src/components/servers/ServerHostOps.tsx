"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import type { ServerDetail } from "@/types";
import { reqBuildServerImage, reqUpdateServerAgent } from "@/services/serverops.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { formatGB } from "@/lib/servers";
import {
  BUILDABLE_IMAGES, MODULE_AGENT_UPDATE, MODULE_IMAGES_BUILD, IMAGE_STALE_DAYS, agentUpdateTarget, formatAgeDays, hostOpBlocked, hostOpErrorText,
  imageRows, shortSha, validRunnerRef,
} from "@/lib/hostops";
import { Empty, Panel } from "./ServerUI";

/** "update available → v1.4.0" next to an agent version (server detail and list). */
export function AgentOutdatedBadge({ latest }: { latest: string | null }) {
  if (!latest) return null;
  return <span className="badge badge-pending text-[10px] whitespace-nowrap" title={`lattice-host ${latest} is out`}>update available → {latest}</span>;
}

/** A disabled action with the reason next to it (screen readers get it as the description). */
function Action({ id, label, blocked, onClick, loading }: { id: string; label: string; blocked: string | null; onClick: () => void; loading?: boolean }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Button size="sm" variant="secondary" disabled={!!blocked} loading={loading} onClick={onClick} aria-describedby={blocked ? `${id}-why` : undefined}>
        {label}
      </Button>
      {blocked && <p id={`${id}-why`} className="text-[11px] text-muted max-w-sm">{blocked}</p>}
    </div>
  );
}

/**
 * The agent's version and the host's golden images, with the two host
 * commands (APL-1024) for a session admin: both open the operation's live
 * step log.
 */
export function ServerHostOps({ detail, canOperate, now }: { detail: ServerDetail; canOperate: boolean; now?: number }) {
  const router = useRouter();
  const [mountedAt] = useState(() => Date.now());
  const s = detail.server;
  const rows = imageRows(detail.images, now ?? mountedAt);
  const latest = agentUpdateTarget(s);
  const updateBlocked = hostOpBlocked(s, detail.connected, MODULE_AGENT_UPDATE);
  const buildBlocked = hostOpBlocked(s, detail.connected, MODULE_IMAGES_BUILD);
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const [buildOpen, setBuildOpen] = useState(false);
  const [image, setImage] = useState<string>(BUILDABLE_IMAGES[0]);
  const [ref, setRef] = useState("latest");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const started = (id: number, what: string) => {
    toast.success(`${what} started`);
    router.push(`/servers/operations/${id}`);
  };

  const update = async () => {
    setBusy(true);
    setError(null);
    const res = await reqUpdateServerAgent(s.id, latest ? { version: latest } : {});
    setBusy(false);
    if (res.success) {
      setConfirmUpdate(false);
      started(res.data.id, "Agent update");
    } else setError(hostOpErrorText(res));
  };

  const build = async () => {
    setBusy(true);
    setError(null);
    const r = ref.trim();
    const res = await reqBuildServerImage(s.id, { image, ...(r && r !== "latest" ? { runner_ref: r } : {}) });
    setBusy(false);
    if (res.success) {
      setBuildOpen(false);
      started(res.data.id, "Image build");
    } else setError(hostOpErrorText(res));
  };

  const closeModals = () => {
    setConfirmUpdate(false);
    setBuildOpen(false);
    setError(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Panel title="Agent">
        <div className="px-4 py-3 text-sm space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="mono text-primary">{s.agent_version ?? "—"}</span>
            <AgentOutdatedBadge latest={latest} />
            {!latest && s.agent_latest_version && <span className="text-[11px] text-muted">latest {s.agent_latest_version}</span>}
          </div>
          {canOperate && (
            <Action id="agent-update" label={latest ? `Update agent to ${latest}` : "Update agent"} blocked={updateBlocked} onClick={() => setConfirmUpdate(true)} />
          )}
        </div>
      </Panel>

      <Panel title="Images" className="lg:col-span-2" right={<span className="text-[11px] text-muted">stale after {IMAGE_STALE_DAYS} days</span>}>
        {canOperate && (
          <div className="px-4 pt-3">
            <Action id="image-build" label="Build image" blocked={buildBlocked} onClick={() => setBuildOpen(true)} />
          </div>
        )}
        {rows.length === 0 ? <Empty>The host has reported no golden images.</Empty> : (
          <table className="data-table" aria-label="Golden images">
            <thead><tr><th>Name</th><th>Version</th><th>Built</th><th className="hidden md:table-cell">Size</th><th className="hidden lg:table-cell">SHA-256</th></tr></thead>
            <tbody>
              {rows.map((im) => (
                <tr key={`${im.name}-${im.version}`} className="!cursor-default">
                  <td className="text-xs">{im.newest ? <span className="text-primary">{im.name}</span> : <span className="text-muted">{im.name}</span>}{im.os && <span className="text-muted"> · {im.os}</span>}</td>
                  <td className="text-xs mono">{im.version}{!im.newest && <span className="text-muted font-sans"> · superseded</span>}</td>
                  <td className="text-xs" title={im.built_at ? new Date(im.built_at).toLocaleString() : undefined}>
                    {formatAgeDays(im.ageDays)}{im.ageDays != null && im.ageDays > 0 && " ago"}
                    {im.stale && <span className="badge badge-pending text-[10px] ml-1" title={`Older than ${IMAGE_STALE_DAYS} days: rebuild it`}>stale</span>}
                  </td>
                  <td className="text-xs hidden md:table-cell whitespace-nowrap">{im.size_bytes > 0 ? formatGB(im.size_bytes) : "—"}</td>
                  <td className="text-xs mono hidden lg:table-cell text-secondary" title={im.sha256 ?? undefined}>{shortSha(im.sha256)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Modal open={confirmUpdate} onClose={closeModals} title={`Update the agent on ${s.name}?`}
        description="The host downloads the release, checks it, swaps the binary and restarts the agent. VMs keep running; the server shows offline for a few seconds."
        footer={<><Button variant="ghost" onClick={closeModals}>Cancel</Button><Button variant="warning" loading={busy} onClick={update}>Update agent</Button></>}>
        <div className="text-sm text-secondary space-y-2">
          <div><span className="mono">{s.agent_version ?? "unknown"}</span> → <span className="mono">{latest ?? s.agent_latest_version ?? "latest release"}</span></div>
          {error && <div role="alert" className="text-failed text-xs">{error}</div>}
        </div>
      </Modal>

      <Modal open={buildOpen} onClose={closeModals} title={`Build an image on ${s.name}`}
        description="The host builds a fresh golden image with the runner baked in. It takes 20–60 minutes; new VMs use it once it is done."
        footer={<><Button variant="ghost" onClick={closeModals}>Cancel</Button><Button loading={busy} disabled={!validRunnerRef(ref)} onClick={build}>Build image</Button></>}>
        <div className="space-y-3 text-sm">
          <div>
            <label htmlFor="build-image" className="block text-xs text-secondary mb-1">Image</label>
            <select id="build-image" className="form-select w-full" value={image} onChange={(e) => setImage(e.target.value)}>
              {BUILDABLE_IMAGES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <Input id="build-runner-ref" label="Runner ref" value={ref} onChange={(e) => setRef(e.target.value)} autoComplete="off"
            error={validRunnerRef(ref) ? undefined : "latest or vX.Y.Z"} />
          {error && <div role="alert" className="text-failed text-xs">{error}</div>}
        </div>
      </Modal>
    </div>
  );
}
