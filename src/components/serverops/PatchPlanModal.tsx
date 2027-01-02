"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import type { ServerOpKind, ServerOpPlanEntry, ServerOpPlanFlags, ServerOpPlans, ServerOpRefusal } from "@/types";
import type { PlanChange } from "@/lib/serverops";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reqPlanRollingPatch, reqPlanServerOp, reqRunRollingPatch, reqRunServerOp } from "@/services/serverops.service";
import { kbLink } from "@/lib/servers";
import { adoptedPlanVMs, confirmMatches, diffPlans, downtimeFor, downtimeText, formatCountdown, formatDuration, moveTargetText, msUntilExpiry, planDowntime, planExpired, planMoves, runRefusals, stackMemoryText, stackMoveNote, stuckItems, targetMemoryText } from "@/lib/serverops";
import { ToneText } from "@/components/servers/ServerUI";

function PlanSection({ entry, rolling }: { entry: ServerOpPlanEntry; rolling: boolean }) {
  const p = entry.plan;
  const updates = p.updates ?? [];
  const workers = p.workers ?? [];
  const unmanaged = p.unmanaged_vms ?? [];
  const adopted = adoptedPlanVMs(p);
  const noWorker = new Set(p.going_down_vms ?? []);
  // APL-1388: with accept_stateful_downtime, what can't move goes down with the host instead of blocking.
  const goesDown = (kind: "stack" | "database", key: { stackID?: number; name?: string; workerID: number }) => !!p.accept_stateful_downtime && downtimeFor(p, kind, key) != null;
  return (
    <section className="rounded-md border border-border p-3 space-y-3 text-sm" aria-label={`Plan for ${p.server_name}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-primary font-medium">{p.server_name}</span>
        <span className="text-xs">
          {p.ready ? <ToneText tone="ok">ready</ToneText> : <ToneText tone="crit">blocked</ToneText>}
          <span className="text-muted"> · est. downtime {formatDuration(p.estimated_downtime.total_s)}</span>
        </span>
      </div>

      {p.kind === "patch" ? (
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">Updates ({updates.length}){p.reboot_required && " · reboot"}</div>
          {updates.length === 0 ? <div className="text-xs text-secondary">Nothing to install: the run skips the reboot.</div> : (
            <ul className="text-xs text-secondary space-y-0.5 max-h-32 overflow-auto">
              {updates.map((u) => {
                const kb = kbLink(u.title);
                return (
                  <li key={u.id}>
                    {u.title}
                    {kb && <a href={kb.url} target="_blank" rel="noopener noreferrer" className="ml-1 text-info hover:underline">{kb.kb} ↗</a>}
                    {u.severity && <ToneText tone={u.severity.toLowerCase() === "critical" ? "crit" : "warn"} className="ml-1">{u.severity}</ToneText>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="text-xs text-secondary">
          Licence: {p.licence?.name ?? "unknown"} · expires {p.licence?.expires_at ? new Date(p.licence.expires_at).toLocaleDateString() : "—"} · rearms left {p.licence?.rearms_remaining ?? "—"}
        </div>
      )}

      {p.move_stateless && <MoveSummary entry={entry} />}

      <div>
        <div className="text-[11px] uppercase tracking-wider text-muted">Going down</div>
        {(p.managed_vms ?? []).length === 0 && workers.length === 0 ? <div className="text-xs text-secondary">No Lattice VMs or workers on this server.</div> : (
          <ul className="text-xs space-y-1.5">
            {workers.map((w) => (
              <li key={w.worker_id}>
                <Link href={`/workers/${w.worker_id}`} className="text-primary hover:text-info">{w.name}</Link>
                {w.vm_id && <Link href={`/vms/${w.vm_id}`} className="text-muted hover:text-info"> · {adopted.has(w.vm_id) ? "adopted " : ""}VM #{w.vm_id}</Link>}
                {!w.connected && <span className="text-muted"> · offline</span>}
                {(w.stacks ?? []).length === 0 && (w.databases ?? []).length === 0 && <span className="text-muted"> · nothing running</span>}
                <ul className="pl-3 mt-0.5 space-y-0.5">
                  {(w.stacks ?? []).map((s) => (
                    <li key={s.stack_id}>
                      <Link href={`/stacks/${s.stack_id}`} className="text-info hover:underline">{s.name}</Link>{" "}
                      {s.will_move ? <ToneText tone="ok">moves first</ToneText> : goesDown("stack", { stackID: s.stack_id, workerID: w.worker_id }) ? <ToneText tone="warn">goes down with the host</ToneText> : s.movable ? <ToneText tone="warn">movable</ToneText> : <ToneText tone="crit">can&apos;t move</ToneText>}
                      {(s.reasons ?? []).length > 0 && <span className="text-muted"> · {s.reasons!.join("; ")}</span>}
                      {s.will_move && stackMemoryText(s) && <span className="text-muted"> · {stackMemoryText(s)}</span>}
                      {s.will_move && s.move_target ? (
                        <span className="text-secondary"> → <Link href={`/workers/${s.move_target.worker_id}`} className="text-primary hover:text-info">{s.move_target.worker_name}</Link>
                          {targetMemoryText(s.move_target) && <span className="text-muted"> ({targetMemoryText(s.move_target)})</span>}
                        </span>
                      ) : (s.targets ?? []).length > 0 && (
                        <span className="text-secondary"> · to {s.targets!.map((t) => `${t.worker_name}${t.in_rolling_set && rolling ? " (in this run)" : ""}`).join(", ")}</span>
                      )}
                      {s.will_move && stackMoveNote(s) && <ToneText tone="warn"> · {stackMoveNote(s)}</ToneText>}
                      {!s.will_move && (s.ephemeral_volumes ?? []).length > 0 && <span className="text-muted"> · ephemeral (recreated empty on a move): {s.ephemeral_volumes!.join(", ")}</span>}
                      {s.only_targets_in_rolling_set && <ToneText tone="warn"> · only targets are in this run</ToneText>}
                    </li>
                  ))}
                  {(w.databases ?? []).map((d) => <li key={d} className="text-secondary">database {d} {goesDown("database", { name: d, workerID: w.worker_id }) ? <ToneText tone="warn">goes down with the host</ToneText> : <ToneText tone="crit">blocks</ToneText>}</li>)}
                </ul>
              </li>
            ))}
            {(p.managed_vms ?? []).filter((v) => v.worker_id == null).map((v) => (
              <li key={v.vm_id}>
                <Link href={`/vms/${v.vm_id}`} className="text-primary hover:text-info">{v.name}</Link> <span className="text-muted">({v.state})</span>
                {adopted.has(v.vm_id) && <span className="text-info"> · adopted</span>}
                {noWorker.has(v.name) && <span className="text-secondary"> · no worker: what it runs goes down unmanaged</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {unmanaged.length > 0 && (
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">Unmanaged VMs (go down with the host)</div>
          <ul className="text-xs text-secondary">
            {unmanaged.map((v) => <li key={v.hv_id}>{v.name} <span className={v.running ? "text-pending" : "text-muted"}>({v.state})</span></li>)}
          </ul>
        </div>
      )}

      {(p.blockers ?? []).length > 0 && (
        <ul className="text-xs text-failed list-disc pl-4" role="list" aria-label="Blockers">
          {p.blockers!.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
    </section>
  );
}

/** What a move_stateless run moves before maintenance on this server. */
function MoveSummary({ entry }: { entry: ServerOpPlanEntry }) {
  const moves = planMoves(entry.plan);
  const targets = entry.plan.move_targets ?? [];
  return (
    <div className="text-xs space-y-1.5" aria-label={`Moves for ${entry.plan.server_name}`}>
      <div>
        <div className="text-[11px] uppercase tracking-wider text-muted">Moved first ({moves.length})</div>
        {moves.length === 0 ? <div className="text-secondary">No stateless stack needs moving.</div> : (
          <ul className="text-secondary space-y-0.5">
            {moves.map((m) => <li key={m.stackID}>{m.name}{m.memory && <span className="text-muted"> ({m.memory})</span>}: {m.from} → {m.target?.worker_name ?? "no target"}{m.note && <ToneText tone="warn"> · {m.note}</ToneText>}</li>)}
          </ul>
        )}
      </div>
      {targets.length > 0 && (
        <div aria-label={`Move targets for ${entry.plan.server_name}`}>
          <div className="text-[11px] uppercase tracking-wider text-muted">Targets&apos; memory</div>
          <ul className="text-secondary space-y-0.5">
            {targets.map((t) => (
              <li key={t.worker_id}>
                <Link href={`/workers/${t.worker_id}`} className="text-primary hover:text-info">{t.worker_name}</Link>: {moveTargetText(t)}
                {(t.stacks ?? []).length > 0 && <span className="text-muted"> · {t.stacks!.join(", ")}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** APL-1388: the opt-in that lets stateful stacks and databases go down with the host, and what that covers. */
function AcceptDowntime({ plans, checked, disabled, onChange }: { plans: ServerOpPlans | null; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const servers = plans ? planDowntime(plans) : [];
  return (
    <div className="mb-3 text-sm">
      <label className="flex items-start gap-2 text-secondary">
        <input type="checkbox" className="mt-1" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>
          Accept downtime for stateful stacks and databases
          <span className="block text-[11px] text-muted">They stay where they are and go down with the host: the run shuts their VMs down and starts them again after. Lattice plans again with this set.</span>
        </span>
      </label>
      {servers.length > 0 && (
        <ul className="mt-1 pl-6 text-xs text-secondary space-y-1 max-h-56 overflow-auto" aria-label="Goes down with the host">
          {servers.map((s) => (
            <li key={s.server}>
              <span className="text-primary">{s.server}</span>
              <ul className="pl-3 list-disc">{s.items.map((d) => <li key={`${d.kind}-${d.worker_id}-${d.name}`}>{downtimeText(d)}</li>)}</ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Refusals({ refusals }: { refusals: Record<string, ServerOpRefusal> }) {
  return (
    <div role="alert" className="rounded-md border border-failed/40 bg-failed/10 p-3 text-xs space-y-2">
      <div className="text-failed font-medium">The run was refused</div>
      {Object.entries(refusals).map(([name, r]) => (
        <div key={name}>
          <div className="text-primary">{name}: <span className="text-secondary">{r.reason}</span></div>
          <ul className="pl-4 list-disc text-secondary">
            {(r.blockers ?? []).map((b) => <li key={b}>{b}</li>)}
            {(r.downtime ?? []).map((d) => <li key={`dt-${d.kind}-${d.worker_id}-${d.name}`}>goes down with the host: {downtimeText(d)}</li>)}
            {stuckItems(r).map((i) => (
              <li key={`${i.kind}-${i.name}`}>
                {i.kind === "stack" && i.stackID ? <Link href={`/stacks/${i.stackID}`} className="text-info hover:underline">{i.name}</Link> : `database ${i.name}`}
                {" on "}<Link href={`/workers/${i.workerID}`} className="hover:text-info">{i.worker}</Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The set flags only: a plan or run sends just the ones that are on. */
function planFlags(move: boolean, acceptDowntime: boolean): ServerOpPlanFlags {
  return { ...(move ? { move_stateless: true } : {}), ...(acceptDowntime ? { accept_stateful_downtime: true } : {}) };
}

function fetchPlans(ids: number[], kind: ServerOpKind, flags: ServerOpPlanFlags) {
  return ids.length > 1 ? reqPlanRollingPatch(ids, flags) : reqPlanServerOp(ids[0], kind, flags);
}

function planErrorText(res: { error_code: number; error_message: string }): string {
  return res.error_code === 4031 ? "Patching needs an admin signed in through the browser" : res.error_message || "Planning failed";
}

/** Shown after an automatic re-plan: what differs from the plan the user was reviewing. */
function Refreshed({ changes }: { changes: PlanChange[] }) {
  return (
    <div role="status" className="rounded-md border border-pending/40 bg-pending/10 p-3 text-xs space-y-1.5">
      <div className="text-pending font-medium">Plan refreshed: review the changes</div>
      <p className="text-secondary">The previous plan expired, so Lattice planned again. Confirm the new plan below.</p>
      {changes.length === 0 ? <p className="text-secondary">Nothing changed.</p> : changes.map((c) => (
        <div key={c.server}>
          <div className="text-primary">{c.server}</div>
          <ul className="pl-4 list-disc text-secondary">{c.changes.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Time left on the plan, ticking once a second while the modal shows one;
 * onExpire runs from the tick once it reaches zero.
 */
function useCountdown(plans: ServerOpPlans | null, onExpire: (p: ServerOpPlans) => void): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!plans) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (msUntilExpiry(plans, t) <= 0) onExpire(plans);
    };
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [plans, onExpire]);
  return plans ? msUntilExpiry(plans, now) : Infinity;
}

/**
 * Plan → review → typed confirmation → run, for one server (patch or rearm)
 * or a rolling patch over several. Session admin only.
 */
export function PatchPlanModal({ open, onClose, kind, serverIDs }: { open: boolean; onClose: () => void; kind: ServerOpKind; serverIDs: number[] }) {
  const router = useRouter();
  const [plans, setPlans] = useState<ServerOpPlans | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [typed, setTyped] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  const [running, setRunning] = useState(false);
  const [refusals, setRefusals] = useState<Record<string, ServerOpRefusal> | null>(null);
  const [refreshed, setRefreshed] = useState<PlanChange[] | null>(null);
  const [replanning, setReplanning] = useState(false);
  const replanFor = useRef<string | null>(null);
  const [move, setMove] = useState(false);
  const [acceptDowntime, setAcceptDowntime] = useState(false);
  // An expired plan made with accept_stateful_downtime is re-planned without
  // it (the opt-in resets like the other acks): the effect below does that
  // plan, and shows the changes against this one.
  const refreshFrom = useRef<ServerOpPlans | null>(null);
  const key = serverIDs.join(",");

  // Plans again whenever the move or accept-downtime toggle flips: each is a
  // different plan (stacks that will move, and accepted downtime, stop
  // blocking it).
  useEffect(() => {
    if (!open) return;
    let live = true;
    void fetchPlans(key.split(",").map(Number), kind, planFlags(move, acceptDowntime)).then((res) => {
      if (!live) return;
      const from = refreshFrom.current;
      refreshFrom.current = null;
      setReplanning(false);
      if (res.success) {
        setPlans(res.data);
        setTyped(res.data.plans.map(() => ""));
        setPlanError(null);
        if (from) setRefreshed(diffPlans(from, res.data));
      } else setPlanError(planErrorText(res));
    });
    return () => {
      live = false;
    };
  }, [open, key, kind, move, acceptDowntime]);

  // Plan again (once per expired plan set), show what changed, and make the
  // user confirm the new plan from scratch.
  const replan = useCallback(async (old: ServerOpPlans) => {
    const stamp = old.plans.map((e) => e.plan_id).join(",");
    if (replanFor.current === stamp) return;
    replanFor.current = stamp;
    setReplanning(true);
    if (acceptDowntime) {
      refreshFrom.current = old;
      setAck(false);
      setRefusals(null);
      setAcceptDowntime(false);
      return;
    }
    const res = await fetchPlans(key.split(",").map(Number), kind, planFlags(move, false));
    setReplanning(false);
    if (!res.success) {
      setPlanError(planErrorText(res));
      return;
    }
    setPlans(res.data);
    setRefreshed(diffPlans(old, res.data));
    setTyped(res.data.plans.map(() => ""));
    setAck(false);
    setRefusals(null);
  }, [key, kind, move, acceptDowntime]);

  const left = useCountdown(open ? plans : null, useCallback((p: ServerOpPlans) => void replan(p), [replan]));

  // The new plan replaces the old one: confirm it from scratch.
  const toggleMove = (on: boolean) => {
    setPlans(null);
    setRefusals(null);
    setRefreshed(null);
    setAck(false);
    setAcceptDowntime(false);
    setMove(on);
  };

  const toggleAcceptDowntime = (on: boolean) => {
    setPlans(null);
    setRefusals(null);
    setRefreshed(null);
    setAck(false);
    setAcceptDowntime(on);
  };

  const close = () => {
    setPlans(null);
    setRefusals(null);
    setRefreshed(null);
    replanFor.current = null;
    setAck(false);
    setMove(false);
    setAcceptDowntime(false);
    refreshFrom.current = null;
    setPlanError(null);
    onClose();
  };

  const names = plans?.plans.map((e) => e.plan.server_name) ?? [];
  const needsAck = plans?.plans.some((e) => e.plan.requires_unmanaged_ack) ?? false;
  const allReady = plans?.plans.every((e) => e.plan.ready) ?? false;
  const downtimeOffered = acceptDowntime || (plans?.plans.some((e) => e.plan.requires_downtime_ack) ?? false);
  const flags = planFlags(move, acceptDowntime);
  const canRun = !!plans && confirmMatches(names, typed) && (!needsAck || ack) && !running && !replanning && left > 0;
  const rolling = (plans?.plans.length ?? 0) > 1;
  const verb = kind === "rearm" ? "Rearm" : rolling ? "Start rolling patch" : "Patch";

  const run = async () => {
    if (!plans) return;
    setRunning(true);
    setRefusals(null);
    const res = plans.rolling_id
      ? await reqRunRollingPatch({ rolling_id: plans.rolling_id, confirm_names: typed, ack_unmanaged_vms: ack, ...flags })
      : await reqRunServerOp(plans.plans[0].server_id, kind, { plan_id: plans.plans[0].plan_id, confirm_name: typed[0], ack_unmanaged_vms: ack, ...flags });
    setRunning(false);
    if (res.success) {
      toast.success(`${kind === "rearm" ? "Rearm" : "Patch"} started`);
      close();
      router.push(`/servers/operations/${res.data.operation.id}`);
      return;
    }
    if (planExpired(res)) {
      await replan(plans);
      return;
    }
    const r = runRefusals(res);
    if (Object.keys(r).length > 0) setRefusals(r);
    else toast.error(res.error_message || "The run was refused");
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={kind === "rearm" ? "Plan licence rearm" : rolling ? `Plan rolling patch (${serverIDs.length} servers)` : "Plan patch"}
      description={rolling ? "Servers are patched one at a time in this order; a failure cancels the rest." : "Maintenance goes on, Lattice VMs shut down, the host installs and reboots, then everything comes back."}
      widthClass="max-w-2xl"
      footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="destructive" loading={running} disabled={!canRun} onClick={run}>{verb}</Button></>}
    >
      <label className="flex items-start gap-2 text-sm text-secondary mb-3">
        <input type="checkbox" className="mt-1" checked={move} disabled={running || replanning} onChange={(e) => toggleMove(e.target.checked)} />
        <span>
          Move stateless stacks automatically
          <span className="block text-[11px] text-muted">Before maintenance, Lattice redeploys each movable stack to the worker with the most free memory outside this run. Each stack needs its memory estimate free there, counting what the plan already sent. Stateful stacks and databases still block unless you accept their downtime.</span>
        </span>
      </label>
      {downtimeOffered && <AcceptDowntime plans={plans} checked={acceptDowntime} disabled={running || replanning} onChange={toggleAcceptDowntime} />}
      {planError ? <div className="text-sm text-failed" role="alert">{planError}</div> : !plans ? <div className="text-sm text-muted">Planning…</div> : (
        <div className="space-y-3">
          {replanning && <div className="text-xs text-muted" role="status">The plan expired: planning again…</div>}
          {refreshed && <Refreshed changes={refreshed} />}
          {plans.plans.map((e) => <PlanSection key={e.plan_id} entry={e} rolling={rolling} />)}
          {!allReady && <p className="text-xs text-secondary">{move ? "Stacks that can't move and databases still block: move them to another worker (and deploy) first, or accept their downtime above; otherwise the run is refused." : "Move the blocking stacks and databases to another worker (and deploy) first, or turn on moving stateless stacks (and accepting downtime) above; otherwise the run is refused."}</p>}
          {refusals && <Refusals refusals={refusals} />}
          {needsAck && (
            <label className="flex items-start gap-2 text-sm text-secondary">
              <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              I understand the running unmanaged VMs go down with the host and Lattice won&apos;t restart them.
            </label>
          )}
          <div className="space-y-2">
            {names.map((n, i) => (
              <Input key={n} id={`confirm-${i}`} label={`Type ${n} to confirm`} autoComplete="off" value={typed[i] ?? ""}
                onChange={(e) => setTyped((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))} />
            ))}
          </div>
          <p className="text-[11px] text-muted">
            Plan expires in <span className={left < 60_000 ? "text-pending" : "text-secondary"} aria-live="off">{formatCountdown(left)}</span>
            {" "}({new Date(plans.plans[0].expires_at).toLocaleTimeString()}); it runs once. An expired plan is replaced automatically.
          </p>
        </div>
      )}
    </Modal>
  );
}
