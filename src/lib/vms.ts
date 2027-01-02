// Pure helpers for the worker-VM UI (APL-930 / APL-929). Kept out of the
// components so they can be unit-tested.

import type { AdoptWorkerMatch, ApiError, ServerVM, VM, VMFit, VMPlan, VMPreset, VMSpec, Worker } from "@/types";
import type { CapacitySplit, Tone } from "./servers";
import { adoptErrorText } from "./hostops";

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

/** "created by agent <session> for <ref>", or by a person / token; "adopted by …" for an adopted VM. */
export function vmCreatedBy(vm: Pick<VM, "created_by_token_id" | "created_by_user_id" | "agent_session" | "ref" | "origin">, userName?: (id: number) => string | undefined): string {
    const ref = vm.ref ? ` for ${vm.ref}` : "";
    const verb = vmAdopted(vm) ? "adopted" : "created";
    if (vm.created_by_token_id != null) {
        const who = vm.agent_session ? `agent ${vm.agent_session}` : `API token #${vm.created_by_token_id}`;
        return `${verb} by ${who}${vm.agent_session ? ` (token #${vm.created_by_token_id})` : ""}${ref}`;
    }
    if (vm.created_by_user_id != null) return `${verb} by ${userName?.(vm.created_by_user_id) ?? `user #${vm.created_by_user_id}`}${ref}`;
    return `${verb}${ref}`;
}

// ---- adopted VMs (APL-1369) ----

/** An existing Hyper-V VM brought under Lattice: started, stopped and released, never resized, retried or destroyed. */
export function vmAdopted(vm: Pick<VM, "origin">): boolean {
    return vm.origin === "adopted";
}

/** "Adopted #12" or "Lattice #12" (created, or an API that predates origin). */
export function vmKindLabel(vm: Pick<VM, "id" | "origin">): string {
    return `${vmAdopted(vm) ? "Adopted" : "Lattice"} #${vm.id}`;
}

/** What the server VMs tab's Kind column shows for a Hyper-V VM, and whether it can be adopted. */
export type ServerVMKind = { label: string; vmID: number | null; adopted: boolean; adoptable: boolean; tone: "brand" | "info" | "muted" };

/**
 * A Hyper-V VM's kind from its marker and Lattice's VM rows (vms by id,
 * destroyed ones included). No marker: unmanaged, adoptable. A marker whose
 * row is a destroyed adopted VM (an adopt answered too late, or a failed
 * release) can be adopted again, which revives that row; a marker of a
 * destroyed created VM is an orphan and can't.
 */
export function serverVMKind(v: Pick<ServerVM, "managed" | "lattice_vm_id">, vms: Map<number, Pick<VM, "id" | "origin" | "status" | "destroy_reason">>): ServerVMKind {
    if (!v.managed || v.lattice_vm_id == null) {
        return v.managed
            ? { label: "Lattice", vmID: null, adopted: false, adoptable: false, tone: "brand" }
            : { label: "unmanaged · no agent", vmID: null, adopted: false, adoptable: true, tone: "info" };
    }
    const id = v.lattice_vm_id;
    const row = vms.get(id);
    if (!row) return { label: `Lattice #${id}`, vmID: id, adopted: false, adoptable: false, tone: "brand" };
    const adopted = vmAdopted(row);
    if (row.status === "destroyed") {
        const why = row.destroy_reason || "destroyed";
        return { label: `${vmKindLabel(row)} · ${why}`, vmID: id, adopted, adoptable: adopted, tone: "muted" };
    }
    return { label: vmKindLabel(row), vmID: id, adopted, adoptable: false, tone: "brand" };
}

/**
 * lattice-api's NormalizeAdoptName: lower case, spaces, dashes and
 * underscores collapsed into one dash, "aplb-" dropped from the front and
 * "-worker" from the end, so "APLB Worker 1" meets "worker-1" and "Geo"
 * meets "geo-worker".
 */
export function normalizeAdoptName(s: string): string {
    let n = s.trim().toLowerCase().replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
    if (n.startsWith("aplb-")) n = n.slice("aplb-".length);
    if (n !== "worker" && n.endsWith("-worker")) n = n.slice(0, -"-worker".length);
    return n;
}

/** Workers already on a live Lattice VM: adopt refuses them (409), and the match skips them. */
export function takenWorkers(vms: Pick<VM, "worker_id" | "status">[]): Set<number> {
    return new Set(vms.filter((v) => v.status !== "destroyed" && v.worker_id != null).map((v) => v.worker_id as number));
}

/**
 * The worker adopt would bind when none is picked, as lattice-api's
 * MatchAdoptWorker decides it: only active workers on no live VM count; one
 * whose ip_address is among the VM's reported IPs wins, and only when none
 * matches by IP is the name tried. One candidate binds, several bind none.
 */
export function matchAdoptWorker(vm: Pick<ServerVM, "name" | "ips">, workers: Pick<Worker, "id" | "name" | "hostname" | "ip_address" | "active">[], taken: Set<number>): AdoptWorkerMatch {
    const free = workers.filter((w) => w.active && !taken.has(w.id));
    const pick = (by: string, ids: number[]): AdoptWorkerMatch =>
        ids.length === 0 ? { worker_id: null, by: "none" } : ids.length === 1 ? { worker_id: ids[0], by } : { worker_id: null, by: "ambiguous", candidates: ids };
    const ips = new Set((vm.ips ?? []).map((ip) => ip.trim().toLowerCase()));
    const byIP = free.filter((w) => w.ip_address && ips.has(w.ip_address.trim().toLowerCase())).map((w) => w.id);
    if (byIP.length > 0) return pick("ip", byIP);
    const name = normalizeAdoptName(vm.name);
    if (!name) return { worker_id: null, by: "none" };
    const label = (h: string) => h.split(".")[0];
    return pick("name", free.filter((w) => normalizeAdoptName(w.name) === name || normalizeAdoptName(label(w.hostname ?? "")) === name).map((w) => w.id));
}

/** The match in words, for the adopt dialog and its outcome. */
export function adoptMatchText(m: AdoptWorkerMatch, workerName: (id: number) => string): string {
    switch (m.by) {
        case "explicit":
            return m.worker_id != null ? `${workerName(m.worker_id)} (picked)` : "the picked worker";
        case "ip":
            return m.worker_id != null ? `${workerName(m.worker_id)} (matched by IP)` : "a worker matched by IP";
        case "name":
            return m.worker_id != null ? `${workerName(m.worker_id)} (matched by name)` : "a worker matched by name";
        case "ambiguous":
            return `no worker: ${(m.candidates ?? []).map(workerName).join(", ") || "several"} all match, so pick one`;
        default:
            return "no worker: nothing matches by IP or name";
    }
}

/** Where an adopt stands, from the VM as it is now (the admin socket refreshes it). */
export function adoptOutcome(vm: Pick<VM, "id" | "status" | "error">): { tone: Tone; title: string; detail: string } {
    if (vm.status === "pending") {
        return { tone: "warn", title: "Sent to the host", detail: `VM #${vm.id} stays pending until lattice-host confirms the marker. This updates when it answers (the API gives up after 10 minutes).` };
    }
    if (vm.status === "destroyed") {
        return { tone: "crit", title: "The adopt failed", detail: vm.error || "The host did not take the marker. Nothing changed on the VM; adopting again reuses this record." };
    }
    return { tone: "ok", title: `Adopted as VM #${vm.id}`, detail: `It is ${vm.status}. Lattice can start, stop and release it; it never resizes or destroys it.` };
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
    if (err.error_code === 4115 || d.code === "vm_adopted") return adoptErrorText(err);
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
