// Pure helpers for host operations on the server pages (APL-1017, APL-1024)
// and the VM seed-token rotation (APL-930 / lattice-api migration 038).

import type { ApiError, Server, ServerImage, VM } from "@/types";
import type { Tone } from "./servers";

/** lattice-api's ImageStaleAfter: server.image.stale fires past it. */
export const IMAGE_STALE_DAYS = 35;

/** The only image lattice-api builds (BuildableImages). */
export const BUILDABLE_IMAGES = ["ubuntu-2404"] as const;

/** Writable modules the two buttons need (socket.HostModule*). */
export const MODULE_AGENT_UPDATE = "agent.update";
export const MODULE_IMAGES_BUILD = "images.build";

const DAY_MS = 86_400_000;

export type ImageRow = ServerImage & {
    /** Whole days since built_at; null when the host did not say. */
    ageDays: number | null;
    /** The newest build of its name (the one a VM gets). */
    newest: boolean;
    /** Newest build older than IMAGE_STALE_DAYS. */
    stale: boolean;
};

/**
 * Images as rows, grouped by name with the newest build first (the API
 * orders them so; this re-sorts in case). Only a name's newest build can be
 * stale: older builds are superseded.
 */
export function imageRows(images: ServerImage[] | null | undefined, now: number): ImageRow[] {
    const t = (im: ServerImage) => (im.built_at ? Date.parse(im.built_at) : -Infinity);
    const sorted = [...(images ?? [])].sort((a, b) => a.name.localeCompare(b.name) || t(b) - t(a) || b.version.localeCompare(a.version));
    const seen = new Set<string>();
    return sorted.map((im) => {
        const newest = !seen.has(im.name);
        seen.add(im.name);
        const built = im.built_at ? Date.parse(im.built_at) : NaN;
        const ageDays = Number.isNaN(built) ? null : Math.max(0, Math.floor((now - built) / DAY_MS));
        return { ...im, ageDays, newest, stale: newest && ageDays != null && ageDays > IMAGE_STALE_DAYS };
    });
}

/** "12 days", "today", "—". */
export function formatAgeDays(days: number | null): string {
    if (days == null) return "—";
    if (days === 0) return "today";
    return days === 1 ? "1 day" : `${days} days`;
}

/** First 12 hex characters, enough to tell builds apart. */
export function shortSha(sha: string | null | undefined): string {
    return sha ? sha.slice(0, 12) : "—";
}

/** The newer release when the agent is behind, else null (unknown latest or dev builds never are). */
export function agentUpdateTarget(s: Pick<Server, "agent_outdated" | "agent_latest_version">): string | null {
    return s.agent_outdated && s.agent_latest_version ? s.agent_latest_version : null;
}

/**
 * Why the button for a module is disabled, or null when it can be pressed.
 * Mirrors lattice-api's TrackedRefusal: the module must be writable, then
 * the host connected.
 */
export function hostOpBlocked(s: Pick<Server, "writable_modules">, connected: boolean, module: string): string | null {
    if (!(s.writable_modules ?? []).includes(module)) {
        return `The host does not allow ${module}: add it to writable_modules in the host's host.yaml and restart the agent.`;
    }
    if (!connected) return "The host is not connected.";
    return null;
}

/** A refused agent update or image build as one sentence (409 data.reason, 400 downgrade_refused). */
export function hostOpErrorText(err: Pick<ApiError, "status" | "error_code" | "error_message" | "data">): string {
    const d = (err.data ?? {}) as { reason?: unknown; module?: unknown; agent_version?: unknown; version?: unknown };
    switch (d.reason) {
        case "module_not_writable":
            return `The host does not allow ${typeof d.module === "string" ? d.module : "this"}: add it to writable_modules in host.yaml.`;
        case "disconnected":
            return "The host is not connected.";
        case "busy":
            return "Another operation is running or queued on this server: wait for it to finish.";
        case "downgrade_refused":
            return `Refused: ${String(d.version ?? "that version")} is older than the running ${String(d.agent_version ?? "agent")}.`;
        default:
            break;
    }
    if (err.error_code === 4031) return "This needs an admin signed in through the browser.";
    return err.error_message || "The host refused the command.";
}

/**
 * An adopt or release refusal (APL-1369) as one sentence: 4115 vm_adopted
 * (destroy, resize or retry of an adopted VM), the host's vm_adopt answers
 * (vm_already_adopted with the other marker's id, vm_not_found, vm_busy) and
 * the API's own 409s (a marker already there, the MAC taken). Anything else
 * keeps the API's message.
 */
export function adoptErrorText(err: Pick<ApiError, "error_code" | "error_message" | "data">): string {
    const d = (err.data && typeof err.data === "object" ? err.data : {}) as Record<string, unknown>;
    if (err.error_code === 4115 || d.code === "vm_adopted") {
        const verb = ({ destroy: "destroyed", resize: "resized", retry: "retried" } as Record<string, string>)[String(d.op)] ?? "changed that way";
        return `Lattice didn't build this VM, so it can't be ${verb}: release it to stop managing it.`;
    }
    switch (d.host_error) {
        case "vm_already_adopted":
            return `The host says the VM already carries another Lattice marker${typeof d.other_lattice_vm_id === "number" ? ` (lattice-vm:${d.other_lattice_vm_id})` : ""}: release that VM record first.`;
        case "vm_not_found":
            return "The host no longer has this VM. Refresh capacity and try again.";
        case "vm_busy":
            return "The host is busy with another job for this VM. Try again in a moment.";
    }
    if (typeof d.lattice_vm_id === "number") return `The VM already carries a Lattice marker (lattice-vm:${d.lattice_vm_id}).`;
    if (typeof d.mac === "string") return `Another Lattice VM already has this VM's MAC (${d.mac}).`;
    if (err.error_code === 4031) return "Adopting and releasing need an admin signed in through the browser.";
    return err.error_message || "The request failed.";
}

/** A build's latest progress (report.progress, every ~15 s): {line, minutes, state}. */
export function buildProgress(report: Record<string, unknown> | null | undefined): { line?: string; minutes?: number; state?: string } | null {
    const p = report?.progress;
    if (!p || typeof p !== "object") return null;
    const o = p as Record<string, unknown>;
    return {
        line: typeof o.line === "string" ? o.line : undefined,
        minutes: typeof o.minutes === "number" ? o.minutes : undefined,
        state: typeof o.state === "string" ? o.state : undefined,
    };
}

export type TokenRotationView = { label: string; tone: Tone; detail: string };

/**
 * The VM's seed-token rotation for people: null before the runner joined
 * (or on an API without it).
 */
export function tokenRotationView(vm: Pick<VM, "token_rotation" | "token_rotated_at">): TokenRotationView | null {
    switch (vm.token_rotation) {
        case "rotated":
            return { label: "rotated", tone: "ok", detail: "The seed token is revoked; the runner uses its own token." };
        case "pending":
            return { label: "rotating", tone: "warn", detail: "The runner was sent a fresh token; the seed token is revoked once it reconnects with it." };
        case "unsupported":
            return { label: "unsupported", tone: "warn", detail: "The runner predates token rotation: the seed token stays valid until the runner is upgraded." };
        case "failed":
            return { label: "failed", tone: "crit", detail: "Rotation failed: the seed token is still valid. It completes if the runner reconnects with the new token." };
        default:
            return null;
    }
}

/** lattice-api's runner_ref rule: "latest" or vX.Y.Z (blank means latest). */
export function validRunnerRef(ref: string): boolean {
    const r = ref.trim();
    return r === "" || r === "latest" || /^v\d+\.\d+\.\d+$/.test(r);
}
