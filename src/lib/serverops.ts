// Pure helpers for the patch / rearm UI (APL-931).

import type { ApiError, ServerOperation, ServerOpKind, ServerOpPlan, ServerOpRefusal, ServerOpStep } from "@/types";
import type { Tone } from "./servers";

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
};

/** lattice-api's OpSteps(kind). */
export function opSteps(kind: ServerOpKind | string): string[] {
    return ["maintenance_on", "drain_check", "vm_shutdown", kind === "rearm" ? "licence_rearm" : "updates_install", "host_reboot", "host_return", "vm_start", "verify", "maintenance_off"];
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
export function maintenanceLeftOn(op: Pick<ServerOperation, "status" | "report">): boolean {
    const r = op.report?.maintenance_left_on;
    if (typeof r === "boolean") return r;
    return P1.has(op.status) || op.status === "failed";
}

export type StepState = "done" | "active" | "failed" | "skipped" | "todo";

/** One row per step of the kind, with its latest logged status. */
export function opTimeline(op: Pick<ServerOperation, "kind" | "steps" | "status">): { step: string; label: string; state: StepState; at?: string; detail?: Record<string, unknown> }[] {
    const last = new Map<string, ServerOpStep>();
    for (const s of op.steps ?? []) last.set(s.step, s);
    return opSteps(op.kind).map((step) => {
        const s = last.get(step);
        let state: StepState = "todo";
        if (s) state = s.status === "ok" ? "done" : s.status === "failed" ? "failed" : s.status === "skipped" ? "skipped" : opActive(op.status) ? "active" : "failed";
        return { step, label: STEP_LABELS[step] ?? step, state, at: s?.at, detail: s?.detail };
    });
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
