// Pure helpers for the Servers pages (APL-924). Everything here is tested in
// servers.test.ts; the pages only render what these return.
import type {
    HostMetrics, Server, ServerCapacitySummary, ServerHealthCheck, ServerLicence, ServerUpdate, HostMetricsVM, ServerVM, User,
} from "@/types";
import { isAdmin } from "./utils";

const DAY = 86_400_000;

/** Days until an ISO time (negative when past), or null. */
export function daysUntil(iso: string | null | undefined, now = Date.now()): number | null {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return null;
    return (t - now) / DAY;
}

export type Tone = "ok" | "warn" | "crit" | "muted";

/** Licence countdown: eval licences under 30 days warn, under 7 are critical. */
export function licenceCountdown(lic: ServerLicence | null | undefined, now = Date.now()): { label: string; tone: Tone } {
    if (!lic) return { label: "—", tone: "muted" };
    const d = daysUntil(lic.expires_at, now);
    if (d === null) return { label: lic.eval ? "Evaluation" : lic.status || "Licensed", tone: lic.status && lic.status !== "licensed" && lic.status !== "Licensed" && !lic.eval ? "warn" : "ok" };
    if (d < 0) return { label: "Expired", tone: "crit" };
    const days = Math.floor(d);
    const label = `${days} day${days === 1 ? "" : "s"}${lic.eval ? " (eval)" : ""}`;
    return { label, tone: d < 7 ? "crit" : d < 30 ? "warn" : "ok" };
}

/** "Reboot pending 3d" style age, or null when no reboot is pending. */
export function rebootAge(pending: boolean, since: string | null | undefined, now = Date.now()): { label: string; tone: Tone } | null {
    if (!pending) return null;
    const d = daysUntil(since, now);
    if (d === null) return { label: "pending", tone: "warn" };
    const age = -d;
    const label = age < 1 ? `${Math.max(1, Math.round(age * 24))}h` : `${Math.floor(age)}d`;
    return { label, tone: age >= 7 ? "crit" : "warn" };
}

/** Security / critical counts as lattice-api's fleet view counts them. */
export function updateCounts(pending: ServerUpdate[]): { total: number; security: number; critical: number; reboot: number } {
    let security = 0, critical = 0, reboot = 0;
    for (const u of pending) {
        if (isSecurityUpdate(u)) security++;
        if ((u.severity ?? "").toLowerCase() === "critical") critical++;
        if (u.reboot_required) reboot++;
    }
    return { total: pending.length, security, critical, reboot };
}

export function isSecurityUpdate(u: Pick<ServerUpdate, "classification" | "severity">): boolean {
    const c = (u.classification ?? "").toLowerCase();
    return c.includes("security") || (u.severity ?? "") !== "";
}

const KB_RE = /\bKB(\d{6,8})\b/i;

/** The KB number in an update title, and its Microsoft support link. */
export function kbLink(title: string | null | undefined): { kb: string; url: string } | null {
    const m = (title ?? "").match(KB_RE);
    if (!m) return null;
    return { kb: `KB${m[1]}`, url: `https://support.microsoft.com/help/${m[1]}` };
}

/** The latest pending cumulative update, which is what the host is behind on. */
export function latestCumulative(pending: ServerUpdate[]): ServerUpdate | null {
    const cu = pending.filter((u) => /cumulative update/i.test(u.title ?? ""));
    cu.sort((a, b) => (b.released_at ?? b.first_seen_at).localeCompare(a.released_at ?? a.first_seen_at));
    return cu[0] ?? null;
}

/** "Windows Server 2022 · 20348.2849" style headline from the server row. */
export function osHeadline(s: Pick<Server, "edition" | "os_version" | "build" | "ubr">): string {
    const name = s.edition || s.os_version || "Unknown OS";
    const build = s.build ? (s.ubr != null ? `${s.build}.${s.ubr}` : s.build) : null;
    return build ? `${name} · ${build}` : name;
}

/** A bar split into managed / unmanaged / reserve / free, each a percentage of the whole. */
export type CapacitySplit = { managed: number; unmanaged: number; reserve: number; free: number; overcommitted: boolean };

function split(total: number, managed: number, unmanaged: number, reserve: number): CapacitySplit {
    if (total <= 0) return { managed: 0, unmanaged: 0, reserve: 0, free: 0, overcommitted: false };
    const used = managed + unmanaged + reserve;
    const scale = used > total ? total / used : 1;
    const pct = (v: number) => (v * scale * 100) / total;
    const m = pct(managed), u = pct(unmanaged), r = pct(reserve);
    return { managed: m, unmanaged: u, reserve: r, free: Math.max(0, 100 - m - u - r), overcommitted: used > total };
}

/** vCPU budget (logical processors × overcommit) split by who holds it. */
export function cpuSplit(c: ServerCapacitySummary): CapacitySplit {
    return split(c.vcpu_budget, c.vcpu_allocated_managed, c.vcpu_allocated_unmanaged, 0);
}

/** Physical RAM split: Lattice VMs, other VMs, the host reserve, free. */
export function ramSplit(c: ServerCapacitySummary): CapacitySplit {
    return split(c.memory_total_mb, c.memory_allocated_managed_mb, c.memory_allocated_unmanaged_mb, c.ram_reserve_mb);
}

const STATUS_RANK: Record<string, number> = { crit: 0, warn: 1, unknown: 2, ok: 3 };

/** Worst first, then by key. */
export function sortHealth(checks: ServerHealthCheck[]): ServerHealthCheck[] {
    return [...checks].sort((a, b) => (STATUS_RANK[a.status] ?? 2) - (STATUS_RANK[b.status] ?? 2) || a.key.localeCompare(b.key));
}

export function healthTone(status: string): Tone {
    return status === "ok" ? "ok" : status === "warn" ? "warn" : status === "crit" ? "crit" : "muted";
}

/** Worst status among checks ("unknown" when none). */
export function worstHealth(checks: ServerHealthCheck[]): string {
    return sortHealth(checks)[0]?.status ?? "unknown";
}

export type VMSortKey = "cpu" | "ram" | "disk" | "name";

export type NoisyVM = { hv_id: string; name: string; state: string; managed: boolean; lattice_vm_id: number | null; cpu: number; ram_mb: number; disk_bps: number; pressure: number };

/** Live per-VM load joined with the observed VM list, for the noisy-neighbour table. */
export function noisyNeighbours(live: HostMetricsVM[] | null | undefined, vms: ServerVM[], by: VMSortKey): NoisyVM[] {
    const known = new Map(vms.map((v) => [v.hv_id, v]));
    const rows: NoisyVM[] = (live ?? []).map((v) => {
        const k = known.get(v.hv_id);
        const disk = (v.disks ?? []).reduce((s, d) => s + d.read_bps + d.write_bps, 0);
        return {
            hv_id: v.hv_id, name: v.name, state: v.state, managed: k?.managed ?? false, lattice_vm_id: k?.lattice_vm_id ?? null,
            cpu: v.cpu_guest_pct, ram_mb: v.mem_assigned_mb, disk_bps: disk, pressure: v.mem_pressure,
        };
    });
    const cmp: Record<VMSortKey, (a: NoisyVM, b: NoisyVM) => number> = {
        cpu: (a, b) => b.cpu - a.cpu,
        ram: (a, b) => b.ram_mb - a.ram_mb,
        disk: (a, b) => b.disk_bps - a.disk_bps,
        name: (a, b) => a.name.localeCompare(b.name),
    };
    return rows.sort((a, b) => cmp[by](a, b) || a.name.localeCompare(b.name));
}

/**
 * The admin socket's server_metrics payload as HostMetrics.
 * SAFETY: lattice-api sends exactly the host_metrics payload it received
 * (routers/server_ingest.go); the socket hook only types payloads as records.
 * Readers treat every array field as possibly null.
 */
export function asHostMetrics(payload: Record<string, unknown>): HostMetrics {
    return payload as unknown as HostMetrics;
}

/** The PowerShell an admin pastes on the host to enrol it with a fresh join token. */
export function installCommand(apiBase: string, token: string): string {
    const api = apiBase.replace(/\/+$/, "");
    const quoted = token.replace(/'/g, "''");
    return `$env:LATTICE_JOIN_TOKEN = '${quoted}'; $env:LATTICE_API_URL = '${api}'; irm ${api}/install/host | iex`;
}

/** Join tokens, settings and delete need an admin signed in through the browser; the API refuses API tokens. */
export function canManageServers(user: User | null): boolean {
    return isAdmin(user);
}

/** Bytes as GB/TB with one decimal. */
export function formatGB(bytes: number): string {
    if (!Number.isFinite(bytes)) return "—";
    const gb = bytes / 1024 ** 3;
    return gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : `${gb.toFixed(gb >= 100 ? 0 : 1)} GB`;
}

export function formatMB(mb: number): string {
    return mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`;
}

export function formatRate(bps: number): string {
    if (!Number.isFinite(bps) || bps <= 0) return "0 B/s";
    const u = ["B/s", "KB/s", "MB/s", "GB/s"];
    let i = 0, v = bps;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

/** Health check keys as people read them. */
export const HEALTH_LABELS: Record<string, string> = {
    "disk.health": "Disk health",
    "disk.reliability": "Disk wear & temperature",
    "hardware.whea": "Hardware errors (WHEA)",
    "os.unexpected_shutdown": "Unexpected shutdowns",
    "disk.ntfs_events": "NTFS / disk events",
    "vss.writers": "VSS writers",
    "time.drift": "Time drift",
    "hyperv.services": "Hyper-V services",
    "vm.integration": "VM integration services",
    "checkpoints.age": "Old checkpoints",
    "storage.overprovisioning": "Storage overprovisioning",
    "certs.expiring": "Expiring certificates",
};

export const healthLabel = (key: string) => HEALTH_LABELS[key] ?? key;

/** Checks that make up the Services / Events tab. */
export const SERVICE_EVENT_CHECKS = ["hyperv.services", "vm.integration", "vss.writers", "os.unexpected_shutdown", "disk.ntfs_events", "hardware.whea", "time.drift", "certs.expiring"];
