// Pure helpers for the patch / rearm UI (APL-931), and the agent update and
// image build operations that share its pages (APL-1024).

import type { ApiError, PlanDowntimeItem, PlanMoveTarget, PlanStack, PlanTarget, ServerOperation, ServerOpKind, ServerOpPlan, ServerOpPlans, ServerOpRefusal, ServerOpStep, TrackedOpKind } from "@/types";
import type { Tone } from "./servers";
import { formatMB } from "./servers";

export const STEP_LABELS: Record<string, string> = {
    maintenance_on: "Maintenance on",
    drain_check: "Drain check",
    vm_shutdown: "Shut down VMs",
    updates_install: "Install updates",
    licence_rearm: "Rearm licence",
    host_reboot: "Reboot host",
    host_return: "Host back online",
    vm_start: "Start VMs",
    verify: "Verify",
    maintenance_off: "Maintenance off",
    move_stacks: "Move stateless stacks",
    move_stack: "Move stack",
    // host_update (agent.update)
    downloading: "Download release",
    verifying: "Verify checksum",
    swapping: "Swap agent binary",
    restarting: "Restart agent",
    // image_build (images.build)
    build: "Build image",
    // a terminal report without a step is logged under the kind
    agent_update: "Agent update",
    image_build: "Image build",
};

/** Agent updates and image builds: one host command, no plan, no maintenance. */
export function isTrackedKind(kind: string): kind is TrackedOpKind {
    return kind === "agent_update" || kind === "image_build";
}

export const OP_KIND_LABEL: Record<string, string> = {
    patch: "Patch",
    rearm: "Licence rearm",
    agent_update: "Agent update",
    image_build: "Image build",
};

export const opKindLabel = (kind: string) => OP_KIND_LABEL[kind] ?? kind;

/** lattice-api's OpSteps(kind). */
export function opSteps(kind: ServerOpKind | string, moveStateless = false): string[] {
    if (kind === "agent_update") return ["downloading", "verifying", "swapping", "restarting"];
    if (kind === "image_build") return ["build"];
    return [...(moveStateless ? ["move_stacks"] : []), "maintenance_on", "drain_check", "vm_shutdown", kind === "rearm" ? "licence_rearm" : "updates_install", "host_reboot", "host_return", "vm_start", "verify", "maintenance_off"];
}

export const OP_STATUS_LABEL: Record<string, string> = {
    planned: "planned",
    queued: "queued",
    running: "running",
    succeeded: "succeeded",
    failed: "failed",
    failed_blocked: "blocked",
    failed_host_unreachable: "host unreachable",
    failed_vms_not_back: "VMs not back",
    failed_verification: "verification failed",
    cancelled: "cancelled",
    interrupted: "interrupted",
};

/** P1 outcomes: maintenance is left on and someone must look now. */
const P1 = new Set(["failed_host_unreachable", "failed_vms_not_back", "interrupted"]);

export function opPriority(status: string): "P1" | "P2" | null {
    if (P1.has(status)) return "P1";
    if (status === "failed" || status === "failed_blocked" || status === "failed_verification") return "P2";
    return null;
}

export function opStatusTone(status: string): Tone {
    if (status === "succeeded") return "ok";
    if (status === "running" || status === "queued") return "warn";
    if (status.startsWith("failed") || status === "interrupted") return "crit";
    return "muted";
}

export function opActive(status: string): boolean {
    return status === "queued" || status === "running";
}

/**
 * Whether maintenance is still on after the run ended: the report says so
 * (maintenance_left_on), else the P1 states and a plain failure leave it on.
 */
export function maintenanceLeftOn(op: Pick<ServerOperation, "status" | "report"> & { kind?: string }): boolean {
    if (op.kind && isTrackedKind(op.kind)) return false;
    const r = op.report?.maintenance_left_on;
    if (typeof r === "boolean") return r;
    return P1.has(op.status) || op.status === "failed";
}

export type StepState = "done" | "active" | "failed" | "skipped" | "todo";

export type TimelineStep = { step: string; label: string; state: StepState; at?: string; detail?: Record<string, unknown> };

/**
 * One row per step of the kind, with its latest logged status.
 *
 * Patch and rearm log each step's start and end. An agent update or image
 * build logs only when the host moves to a step, plus one terminal entry, so
 * a started step followed by a later one is done, the last one is active
 * while the run is, and a succeeded run's steps are all done. Steps the host
 * reported that the list does not know are appended in order.
 */
export function opTimeline(op: Pick<ServerOperation, "kind" | "steps" | "status"> & { move_stateless?: boolean }): TimelineStep[] {
    const last = new Map<string, ServerOpStep>();
    for (const s of op.steps ?? []) last.set(s.step, s);
    const tracked = isTrackedKind(op.kind);
    const known = opSteps(op.kind, op.move_stateless || last.has("move_stacks"));
    const extra = [...last.keys()].filter((k) => !known.includes(k) && (tracked || k !== "move_stack"));
    const steps = [...known, ...extra];
    const lastLogged = Math.max(-1, ...steps.map((k, i) => (last.has(k) ? i : -1)));
    return steps.map((step, i) => {
        const s = last.get(step);
        let state: StepState = "todo";
        if (s) {
            if (s.status === "ok") state = "done";
            else if (s.status === "failed") state = "failed";
            else if (s.status === "skipped") state = "skipped";
            else if (tracked && (i < lastLogged || op.status === "succeeded")) state = "done";
            else state = opActive(op.status) ? "active" : "failed";
        } else if (tracked && op.status === "succeeded" && i < lastLogged) state = "done";
        return { step, label: STEP_LABELS[step] ?? step, state, at: s?.at, detail: s?.detail };
    });
}

/**
 * A moving stack's note with its ephemeral volumes (APL-1376): "moves
 * (ephemeral volumes recreated empty): spool, cache", or null when it moves
 * with its data intact (or the API predates the note).
 */
export function stackMoveNote(s: Pick<PlanStack, "move_note" | "ephemeral_volumes">): string | null {
    if (!s.move_note) return null;
    const vols = s.ephemeral_volumes ?? [];
    return vols.length > 0 ? `${s.move_note}: ${vols.join(", ")}` : s.move_note;
}

/** "database SNSDB" or the stack's name (APL-1388). */
export function downtimeName(d: Pick<PlanDowntimeItem, "kind" | "name">): string {
    return d.kind === "database" ? `database ${d.name}` : d.name;
}

/** "database SNSDB on worker-1: managed database" */
export function downtimeText(d: PlanDowntimeItem): string {
    return `${downtimeName(d)} on ${d.worker}${d.why ? `: ${d.why}` : ""}`;
}

/** What goes down with each host across a plan set (APL-1388), servers with nothing left out. */
export function planDowntime(plans: Pick<ServerOpPlans, "plans">): { server: string; items: PlanDowntimeItem[] }[] {
    return plans.plans.map((e) => ({ server: e.plan.server_name, items: e.plan.downtime ?? [] })).filter((x) => x.items.length > 0);
}

/**
 * The plan's downtime item for a stack or database on a worker, when it has one: with
 * accept_stateful_downtime those go down with the host rather than block.
 */
export function downtimeFor(plan: Pick<ServerOpPlan, "downtime">, kind: "stack" | "database", key: { stackID?: number; name?: string; workerID: number }): PlanDowntimeItem | null {
    return (plan.downtime ?? []).find((d) => d.kind === kind && d.worker_id === key.workerID && (kind === "stack" ? d.stack_id === key.stackID : d.name === key.name)) ?? null;
}

const MEMORY_SOURCE: Record<string, string> = { limits: "compose limits", stats: "recent usage", default: "default" };

/** "needs ~1.5 GB (compose limits)" for a stack with an estimate (APL-1389), else null. */
export function stackMemoryText(s: Pick<PlanStack, "memory_estimate_mb" | "memory_estimate_source">): string | null {
    if (s.memory_estimate_mb == null) return null;
    const src = s.memory_estimate_source ? ` (${MEMORY_SOURCE[s.memory_estimate_source] ?? s.memory_estimate_source})` : "";
    return `needs ~${formatMB(s.memory_estimate_mb)}${src}`;
}

/** A move target's memory: "6.5 GB free, 5.0 GB left" once the plan has assigned to it, "6.5 GB free" from older APIs. */
export function targetMemoryText(t: Pick<PlanTarget, "free_memory_mb" | "remaining_free_mb">): string | null {
    const parts = [t.free_memory_mb != null ? `${formatMB(t.free_memory_mb)} free` : null, t.remaining_free_mb != null ? `${formatMB(t.remaining_free_mb)} left` : null].filter(Boolean);
    return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * "6.5 GB free − 1.0 GB earlier servers − 2.0 GB this plan = 3.5 GB left";
 * "1.5 GB free, nothing moved here" when no stack goes there; "free memory
 * unknown" when the worker reports none.
 */
export function moveTargetText(t: PlanMoveTarget): string {
    if (t.free_memory_mb == null) return "free memory unknown";
    if (t.reserved_mb <= 0 && t.assigned_mb <= 0) return `${formatMB(t.free_memory_mb)} free, nothing moved here`;
    const earlier = t.reserved_mb > 0 ? ` − ${formatMB(t.reserved_mb)} earlier servers` : "";
    const left = t.remaining_free_mb != null ? ` = ${formatMB(t.remaining_free_mb)} left` : "";
    return `${formatMB(t.free_memory_mb)} free${earlier} − ${formatMB(t.assigned_mb)} this plan${left}`;
}

/** A move_stateless plan's stacks that the run moves first, with where to and what starts empty there. */
export function planMoves(plan: Pick<ServerOpPlan, "workers">): { stackID: number; name: string; from: string; target: PlanStack["move_target"]; note: string | null; memory: string | null }[] {
    return (plan.workers ?? []).flatMap((w) => (w.stacks ?? []).filter((s) => s.will_move).map((s) => ({ stackID: s.stack_id, name: s.name, from: w.name, target: s.move_target ?? null, note: stackMoveNote(s), memory: stackMemoryText(s) })));
}

export function formatDuration(s: number): string {
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Stacks and databases still on workers going down (the blockers behind a refusal). */
export function stuckItems(plan: Pick<ServerOpPlan, "workers">): { worker: string; workerID: number; stackID?: number; name: string; kind: "stack" | "database" }[] {
    const out: { worker: string; workerID: number; stackID?: number; name: string; kind: "stack" | "database" }[] = [];
    for (const w of plan.workers ?? []) {
        for (const s of w.stacks ?? []) out.push({ worker: w.name, workerID: w.worker_id, stackID: s.stack_id, name: s.name, kind: "stack" });
        for (const d of w.databases ?? []) out.push({ worker: w.name, workerID: w.worker_id, name: d, kind: "database" });
    }
    return out;
}

/** data.refusals of a run's 409, keyed by server name. */
export function runRefusals(err: Pick<ApiError, "status" | "data">): Record<string, ServerOpRefusal> {
    if (err.status !== 409 || !err.data || typeof err.data !== "object") return {};
    const r = (err.data as { refusals?: unknown }).refusals;
    return r && typeof r === "object" ? (r as Record<string, ServerOpRefusal>) : {};
}

/** The typed confirmation matches every server name, in order (the API's ConfirmMatches). */
export function confirmMatches(names: string[], typed: string[]): boolean {
    return names.length === typed.length && names.every((n, i) => (typed[i] ?? "").trim() === n);
}

/**
 * A run refused because its plan expired: 4113 (data.code "plan_expired",
 * the server-ops run routes) or the VM plans' 4108. Until 4113 ships, the
 * run handlers' 409 "the plan expired: plan again" (generic code) is matched.
 */
export function planExpired(err: Pick<ApiError, "status" | "error_message" | "error_code" | "data">): boolean {
    if (err.error_code === 4113 || err.error_code === 4108 || err.error_code === 4116) return true;
    const code = (err.data as { code?: unknown } | undefined)?.code;
    if (code === "plan_expired" || code === "server_plan_mismatch") return true;
    return err.status === 409 && /plan expired/i.test(err.error_message ?? "");
}

/** Milliseconds until the earliest plan in the set expires (≤ 0 once it has). */
export function msUntilExpiry(plans: Pick<ServerOpPlans, "plans">, now: number): number {
    const ts = plans.plans.map((e) => Date.parse(e.expires_at)).filter((t) => !Number.isNaN(t));
    return ts.length === 0 ? Infinity : Math.min(...ts) - now;
}

/** "14:05" style countdown; "0:00" once expired. */
export function formatCountdown(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export type PlanChange = { server: string; changes: string[] };

function setDiff(label: string, before: string[], after: string[]): string[] {
    const b = new Set(before);
    const a = new Set(after);
    const added = after.filter((x) => !b.has(x));
    const removed = before.filter((x) => !a.has(x));
    const out: string[] = [];
    if (added.length > 0) out.push(`${label} added: ${added.join(", ")}`);
    if (removed.length > 0) out.push(`${label} gone: ${removed.join(", ")}`);
    return out;
}

/** The plan's adopted VMs by id (APL-1369): they go down like created ones, and their workers drain the same way. */
export function adoptedPlanVMs(plan: Pick<ServerOpPlan, "managed_vms">): Set<number> {
    return new Set((plan.managed_vms ?? []).filter((v) => v.origin === "adopted").map((v) => v.vm_id));
}

function planVMs(p: ServerOpPlan): string[] {
    return [...(p.managed_vms ?? []).map((v) => v.name), ...(p.unmanaged_vms ?? []).map((v) => `${v.name} (unmanaged)`)];
}

function planStacks(p: ServerOpPlan): string[] {
    return (p.workers ?? []).flatMap((w) => (w.stacks ?? []).map((s) =>
        `${s.name} on ${w.name}${s.movable ? "" : " (can't move)"}${s.will_move ? ` (moves to ${s.move_target?.worker_name ?? "?"}${(s.ephemeral_volumes ?? []).length > 0 ? `; recreated empty: ${s.ephemeral_volumes!.join(", ")}` : ""})` : ""}`));
}

function planDowntimeNames(p: ServerOpPlan): string[] {
    return (p.downtime ?? []).map((d) => `${downtimeName(d)} on ${d.worker}`);
}

function onePlanChanges(before: ServerOpPlan, after: ServerOpPlan): string[] {
    const out = [
        ...setDiff("Goes down with the host", planDowntimeNames(before), planDowntimeNames(after)),
        ...setDiff("Updates", (before.updates ?? []).map((u) => u.title), (after.updates ?? []).map((u) => u.title)),
        ...setDiff("VMs", planVMs(before), planVMs(after)),
        ...setDiff("Stacks", planStacks(before), planStacks(after)),
        ...setDiff("Blockers", before.blockers ?? [], after.blockers ?? []),
    ];
    if (before.ready !== after.ready) out.push(after.ready ? "Now ready" : "Now blocked");
    return out;
}

/** What changed between an expired plan set and its re-plan, per server (new servers or dropped ones included). */
export function diffPlans(before: Pick<ServerOpPlans, "plans">, after: Pick<ServerOpPlans, "plans">): PlanChange[] {
    const old = new Map(before.plans.map((e) => [e.server_id, e.plan]));
    const out: PlanChange[] = [];
    for (const e of after.plans) {
        const prev = old.get(e.server_id);
        const changes = prev ? onePlanChanges(prev, e.plan) : ["New in this plan"];
        if (changes.length > 0) out.push({ server: e.plan.server_name, changes });
        old.delete(e.server_id);
    }
    for (const p of old.values()) out.push({ server: p.server_name, changes: ["No longer in the plan"] });
    return out;
}
