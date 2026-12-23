"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { Server, ServerOperation, ServerOpPlan, TrackedOpPlan } from "@/types";
import { reqGetServerOperation } from "@/services/serverops.service";
import { reqGetServer } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { cn, timeAgo } from "@/lib/utils";
import { OP_STATUS_LABEL, formatDuration, isTrackedKind, maintenanceLeftOn, opActive, opKindLabel, opPriority, opStatusTone, opTimeline, type StepState } from "@/lib/serverops";
import { buildProgress } from "@/lib/hostops";
import { Panel, ToneText } from "@/components/servers/ServerUI";

const POLL_MS = 3000;

const DOT: Record<StepState, string> = {
  done: "bg-healthy border-healthy",
  active: "bg-pending border-pending animate-pulse",
  failed: "bg-failed border-failed",
  skipped: "bg-transparent border-border-strong border-dashed",
  todo: "bg-transparent border-border-strong",
};

/** One patch / rearm / agent update / image build: the step log, live while it runs (polled). */
export default function ServerOperationPage() {
  const params = useParams();
  const id = Number(params.id);
  const [op, setOp] = useState<ServerOperation | null>(null);
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await reqGetServerOperation(id);
    if (!res.success) {
      setError(loadErrorReason(res));
      return;
    }
    setError(null);
    setOp(res.data);
    document.title = `Lattice - ${res.data.kind} #${res.data.id}`;
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const active = op ? opActive(op.status) : false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [active, load]);

  const serverID = op?.server_id;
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

  if (error && !op) return <div className="py-6"><LoadError title="Operation unavailable" message="This operation could not be loaded." reason={error} onRetry={load} /></div>;
  if (!op) return <PageLoader />;

  const pri = opPriority(op.status);
  const finished = !active && op.status !== "planned";
  const leftOn = finished && op.status !== "succeeded" && maintenanceLeftOn(op);
  const steps = opTimeline(op);
  const report = op.report ?? {};
  const tracked = isTrackedKind(op.kind);
  const plan = !tracked && op.plan ? (op.plan as ServerOpPlan) : null;
  const asked = tracked && op.plan ? (op.plan as TrackedOpPlan) : null;
  const progress = op.kind === "image_build" && active ? buildProgress(op.report) : null;
  const serverName = server?.name ?? plan?.server_name ?? `server #${op.server_id}`;

  return (
    <div>
      <div className="page-header">
        <div className="flex-1 min-w-0">
          <div className="text-xs text-muted mb-1"><Link href="/servers/operations" className="hover:text-primary">Operations</Link> /</div>
          <div className="page-title flex items-center gap-3">
            {opKindLabel(op.kind)} #{op.id}
            <ToneText tone={opStatusTone(op.status)} className="text-sm font-normal">{OP_STATUS_LABEL[op.status] ?? op.status}</ToneText>
            {pri && <span className="badge badge-failed text-[10px]">{pri}</span>}
          </div>
          <div className="page-subtitle">
            <Link href={`/servers/${op.server_id}`} className="text-info hover:underline">{serverName}</Link>
            {op.rolling_id && <> · rolling run, server {(op.rolling_index ?? 0) + 1}</>}
            {asked?.version && <> · {asked.from_version ?? "?"} → {asked.version}{asked.allow_downgrade && " (downgrade allowed)"}</>}
            {asked?.image && <> · {asked.image} · runner {asked.runner_ref ?? "latest"}</>}
            {op.move_stateless && <> · moves stateless stacks first</>}
            {op.started_at && <> · started {timeAgo(op.started_at)}</>}
            {op.finished_at && <> · finished {timeAgo(op.finished_at)}</>}
          </div>
        </div>
      </div>

      <div className="py-6 space-y-4">
        {leftOn && (
          <div role="alert" className="rounded-md border border-failed/50 bg-failed/10 px-4 py-3 text-sm">
            <div className="text-failed font-medium">Maintenance left on for {serverName}</div>
            <div className="text-secondary text-xs mt-1">
              {pri === "P1" ? "This needs attention now: " : ""}alerts for the server stay silenced until someone checks it and ends maintenance on the server page.
              {op.status === "failed_host_unreachable" && " The host did not come back after its reboot."}
              {op.status === "failed_vms_not_back" && " The host came back but its workers did not."}
              {op.status === "interrupted" && " lattice-api restarted during the run."}
            </div>
          </div>
        )}
        {op.error && <div className="text-sm text-failed">{op.error}</div>}

        {progress && (
          <Panel title="Build progress" right={<span className="text-[11px] text-muted">updated every ~15s</span>}>
            <div className="px-4 py-3 text-xs space-y-1" role="status" aria-label="Build progress">
              <div className="text-secondary">{progress.state ?? "building"}{progress.minutes != null && ` · ${progress.minutes.toFixed(0)} min`}</div>
              {progress.line && <div className="mono text-muted break-words">{progress.line}</div>}
            </div>
          </Panel>
        )}

        <Panel title="Steps" right={active && <span className="text-[11px] text-muted">live · every {POLL_MS / 1000}s</span>}>
          <ol className="divide-y divide-border-subtle" aria-label="Operation steps">
            {steps.map((s) => (
              <li key={s.step} className="px-4 py-2.5 flex items-start gap-3 text-sm" aria-current={s.state === "active" ? "step" : undefined}>
                <span className={cn("mt-1.5 h-2.5 w-2.5 rounded-full border-2 shrink-0", DOT[s.state])} aria-hidden />
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between gap-3">
                    <span className={s.state === "todo" ? "text-muted" : s.state === "failed" ? "text-failed" : "text-primary"}>
                      {s.label} <span className="sr-only">({s.state})</span>
                    </span>
                    <span className="text-[11px] text-muted">{s.state === "skipped" ? "skipped" : s.at ? new Date(s.at).toLocaleTimeString() : ""}</span>
                  </div>
                  {s.detail && Object.keys(s.detail).length > 0 && (
                    <div className="text-[11px] text-muted mono break-words">{Object.entries(s.detail).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ")}</div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Panel>

        {finished && Object.keys(report).length > 0 && (
          <Panel title="Report">
            <dl className="px-4 py-3 text-xs mono space-y-1">
              {Object.entries(report).map(([k, v]) => (
                <div key={k} className="flex gap-3"><dt className="text-muted w-40 shrink-0">{k}</dt><dd className="text-secondary break-all">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd></div>
              ))}
            </dl>
          </Panel>
        )}

        {plan && (
          <Panel title="Plan">
            <div className="px-4 py-3 text-xs text-secondary space-y-1">
              <div>{op.kind === "patch" ? `${(plan.updates ?? []).length} updates` : `rearms left ${plan.licence?.rearms_remaining ?? "—"}`} · est. downtime {formatDuration(plan.estimated_downtime.total_s)}</div>
              <div>VMs: {(plan.managed_vms ?? []).map((v) => v.name).join(", ") || "none"}{op.ack_unmanaged_vms && " · unmanaged VMs acknowledged"}</div>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
