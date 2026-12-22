// Pure helpers for the worker-VM UI (APL-930 / APL-929). Kept out of the
// components so they can be unit-tested.

import type { ApiError, VM, VMFit, VMPlan, VMPreset, VMSpec } from "@/types";
import type { CapacitySplit, Tone } from "./servers";

/** The provisioning timeline, in the order a create happens. */
export const VM_PHASES = [
    { key: "reserve", label: "Reserving IP" },
    { key: "clone", label: "Cloning disk" },
    { key: "boot", label: "Booting" },
    { key: "cloudinit", label: "cloud-init" },
    { key: "joined", label: "Runner joined" },
    { key: "online", label: "Online" },
] as const;

export type VMPhaseKey = (typeof VM_PHASES)[number]["key"];
export type PhaseState = "done" | "active" | "failed" | "todo";

// lattice-host's vm_create steps (protocol.Step*) and lattice-api's own.
const STEP_PHASE: Record<string, VMPhaseKey> = {
    clone_image: "clone",
    resize_disk: "clone",
    seed_iso: "boot",
    new_vm: "boot",
    configure: "boot",
    start: "boot",
    rollback: "boot",
    awaiting_join: "cloudinit",
    joined: "joined",
};

/** Which phase a VM is in: the API reserves the IP before the host job starts. */
export function vmPhase(vm: Pick<VM, "status" | "step">): VMPhaseKey {
    if (vm.status === "online") return "online";
    return (vm.step && STEP_PHASE[vm.step]) || "reserve";
}

/** One state per phase for the progress timeline. */
export function vmTimeline(vm: Pick<VM, "status" | "step">): { key: VMPhaseKey; label: string; state: PhaseState }[] {
    const current = VM_PHASES.findIndex((p) => p.key === vmPhase(vm));
    const failed = vm.status === "failed";
    return VM_PHASES.map((p, i) => ({
        key: p.key,
        label: p.label,
        state:
            vm.status === "online" || i < current ? "done" : i === current ? (failed ? "failed" : "active") : "todo",
    }));
}

/** Provisioning still running (the page polls and listens while true). */
export function vmInFlight(status: string): boolean {
    return status === "pending" || status === "provisioning" || status === "destroying";
}

export function vmStatusTone(status: string): Tone {
    switch (status) {
        case "online":
            return "ok";
        case "failed":
            return "crit";
        case "pending":
        case "provisioning":
        case "destroying":
            return "warn";
        default:
            return "muted";
    }
}

export const FIT_LABEL: Record<VMFit, string> = {
    fits: "Fits",
    fits_overcommit: "Fits with CPU overcommit",
    no_fit: "Doesn't fit",
};

export function fitTone(fit: VMFit): Tone {
    return fit === "fits" ? "ok" : fit === "fits_overcommit" ? "warn" : "crit";
}

export function formatSpec(s: VMSpec): string {
    const ram = s.ram_mb % 1024 === 0 ? `${s.ram_mb / 1024} GB` : `${s.ram_mb} MB`;
    return `${s.vcpu} vCPU · ${ram} RAM · ${s.disk_gb} GB disk`;
}

export function presetFor(spec: VMSpec, presets: VMPreset[]): string | null {
    return presets.find((p) => p.vcpu === spec.vcpu && p.ram_mb === spec.ram_mb && p.disk_gb === spec.disk_gb)?.name ?? null;
}

/** "created by agent <session> for <ref>", or by a person / token. */
export function vmCreatedBy(vm: Pick<VM, "created_by_token_id" | "created_by_user_id" | "agent_session" | "ref">, userName?: (id: number) => string | undefined): string {
    const ref = vm.ref ? ` for ${vm.ref}` : "";
    if (vm.created_by_token_id != null) {
        const who = vm.agent_session ? `agent ${vm.agent_session}` : `API token #${vm.created_by_token_id}`;
        return `created by ${who}${vm.agent_session ? ` (token #${vm.created_by_token_id})` : ""}${ref}`;
    }
    if (vm.created_by_user_id != null) return `created by ${userName?.(vm.created_by_user_id) ?? `user #${vm.created_by_user_id}`}${ref}`;
    return `created${ref}`;
}

/** Ghost segment for a planned VM on a capacity bar, as % of the bar's total. */
export function ghostPct(split: CapacitySplit, add: number, total: number): number {
    if (total <= 0 || add <= 0) return 0;
    return Math.min(split.free, (add * 100) / total);
}

/** The stack names a destroy was refused for (409 data.stacks). */
export function destroyBlockers(err: Pick<ApiError, "status" | "data">): string[] {
    if (err.status !== 409 || !err.data || typeof err.data !== "object") return [];
    const stacks = (err.data as { stacks?: unknown }).stacks;
    return Array.isArray(stacks) ? stacks.filter((s): s is string => typeof s === "string") : [];
}

/** A human sentence for an agent refusal (error_code 4101-4111) or any other error. */
export function vmErrorMessage(err: Pick<ApiError, "error_code" | "error_message" | "data">): string {
    const d = (err.data && typeof err.data === "object" ? err.data : {}) as Record<string, unknown>;
    switch (err.error_code) {
        case 4031:
            return "This needs an admin signed in through the browser";
        case 4107:
            return "The spec changed since it was planned; plan again";
        case 4108:
            return "The plan expired; plan again";
        case 4103:
            return d.scope === "server" ? "Agent provisioning is off on this server" : "Agent provisioning is turned off";
        case 4105:
            return `Agent creates are paused${typeof d.until === "string" ? ` until ${new Date(d.until).toLocaleTimeString()}` : ""}`;
    }
    return err.error_message || "Request failed";
}

/** Typed confirmation for destroy: the VM's exact name. */
export function destroyConfirmed(vm: Pick<VM, "name">, typed: string): boolean {
    return typed.trim() === vm.name;
}

/** The spec a plan answer suggests instead, if any. */
export function shrinkSuggestion(plan: VMPlan | null): VMSpec | null {
    return plan?.alternatives.shrink_to ?? plan?.detail.shrink_to ?? null;
}

// API token scopes offered at creation; the servers and vms ones only to admins.
export const BASE_SCOPES = ["read", "write", "admin"] as const;
export const VM_SCOPES = ["servers:read", "vms:read", "vms:plan", "vms:create", "vms:destroy:own"] as const;
