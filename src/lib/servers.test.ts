import { describe, expect, it } from "vitest";
import type { ServerCapacitySummary, ServerHealthCheck, ServerUpdate, ServerVM, HostMetricsVM, User } from "@/types";
import {
    licenceCountdown, rebootAge, updateCounts, kbLink, latestCumulative, osHeadline, cpuSplit, ramSplit, sortHealth,
    worstHealth, noisyNeighbours, installCommand, canManageServers, formatRate, formatGB,
} from "./servers";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const days = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

const upd = (o: Partial<ServerUpdate>): ServerUpdate => ({
    id: 1, server_id: 1, worker_id: null, source: "wua", update_id: "u", title: null, classification: null, severity: null,
    size_bytes: null, released_at: null, reboot_required: false, state: "pending", hresult: null, installed_at: null,
    first_seen_at: days(-1), ...o,
});

const cap = (o: Partial<ServerCapacitySummary> = {}): ServerCapacitySummary => ({
    logical_processors: 16, cpu_overcommit_ratio: 2, vcpu_budget: 32, vcpu_allocated: 20, vcpu_allocated_managed: 12,
    vcpu_allocated_unmanaged: 8, vcpu_free: 12, memory_total_mb: 65536, ram_reserve_mb: 4096, memory_allocated_mb: 40960,
    memory_allocated_managed_mb: 32768, memory_allocated_unmanaged_mb: 8192, memory_allocatable_mb: 61440, vm_count: 5,
    managed_vm_count: 3, ...o,
});

describe("licenceCountdown", () => {
    it("grades an eval licence by days left", () => {
        const lic = { name: "ServerDatacenterEval", status: "licensed", eval: true, rearms_remaining: 5 };
        expect(licenceCountdown({ ...lic, expires_at: days(90) }, NOW)).toEqual({ label: "90 days (eval)", tone: "ok" });
        expect(licenceCountdown({ ...lic, expires_at: days(20) }, NOW).tone).toBe("warn");
        expect(licenceCountdown({ ...lic, expires_at: days(3) }, NOW).tone).toBe("crit");
        expect(licenceCountdown({ ...lic, expires_at: days(-1) }, NOW)).toEqual({ label: "Expired", tone: "crit" });
        expect(licenceCountdown(null, NOW).tone).toBe("muted");
    });
});

describe("rebootAge", () => {
    it("is null with nothing pending and grades age", () => {
        expect(rebootAge(false, days(-3), NOW)).toBeNull();
        expect(rebootAge(true, days(-3), NOW)).toEqual({ label: "3d", tone: "warn" });
        expect(rebootAge(true, days(-8), NOW)?.tone).toBe("crit");
        expect(rebootAge(true, new Date(NOW - 2 * 3_600_000).toISOString(), NOW)?.label).toBe("2h");
        expect(rebootAge(true, null, NOW)?.label).toBe("pending");
    });
});

describe("updates", () => {
    const pending = [
        upd({ title: "2026-12 Cumulative Update for Microsoft server operating system version 21H2 (KB5048654)", classification: "Security Updates", severity: "Critical", released_at: days(-10), reboot_required: true }),
        upd({ title: "2026-11 Cumulative Update (KB5046616)", classification: "Security Updates", severity: "Important", released_at: days(-40) }),
        upd({ title: "Defender definitions", classification: "Definition Updates" }),
    ];
    it("counts security, critical and reboot", () => {
        expect(updateCounts(pending)).toEqual({ total: 3, security: 2, critical: 1, reboot: 1 });
    });
    it("finds KB links and the newest cumulative", () => {
        expect(kbLink(pending[0].title)).toEqual({ kb: "KB5048654", url: "https://support.microsoft.com/help/5048654" });
        expect(kbLink("no kb here")).toBeNull();
        expect(latestCumulative(pending)?.title).toContain("2026-12");
        expect(latestCumulative([pending[2]])).toBeNull();
    });
    it("builds the OS headline", () => {
        expect(osHeadline({ edition: "Windows Server 2022 Datacenter", os_version: null, build: "20348", ubr: 2849 })).toBe("Windows Server 2022 Datacenter · 20348.2849");
        expect(osHeadline({ edition: null, os_version: null, build: null, ubr: null })).toBe("Unknown OS");
    });
});

describe("capacity splits", () => {
    it("splits CPU and RAM by holder", () => {
        expect(cpuSplit(cap())).toEqual({ managed: 37.5, unmanaged: 25, reserve: 0, free: 37.5, overcommitted: false });
        const r = ramSplit(cap());
        expect(r.managed).toBe(50);
        expect(r.unmanaged).toBe(12.5);
        expect(r.reserve).toBe(6.25);
        expect(r.free).toBeCloseTo(31.25);
    });
    it("scales an overcommitted bar to 100%", () => {
        const r = cpuSplit(cap({ vcpu_allocated_managed: 40, vcpu_allocated_unmanaged: 24 }));
        expect(r.overcommitted).toBe(true);
        expect(r.managed + r.unmanaged).toBeCloseTo(100);
        expect(r.free).toBe(0);
        expect(cpuSplit(cap({ vcpu_budget: 0 })).managed).toBe(0);
    });
});

describe("health", () => {
    const c = (key: string, status: string): ServerHealthCheck => ({ key, status, summary: null, evidence: null, observed_at: days(0) });
    it("sorts worst first", () => {
        const s = sortHealth([c("b", "ok"), c("a", "unknown"), c("z", "crit"), c("y", "warn")]);
        expect(s.map((x) => x.status)).toEqual(["crit", "warn", "unknown", "ok"]);
        expect(worstHealth([c("a", "ok"), c("b", "warn")])).toBe("warn");
        expect(worstHealth([])).toBe("unknown");
    });
});

describe("noisyNeighbours", () => {
    const live: HostMetricsVM[] = [
        { hv_id: "a", name: "lattice-vm-1", state: "Running", vcpus: 4, cpu_guest_pct: 20, mem_assigned_mb: 8192, mem_demand_mb: 6000, mem_pressure: 70, disks: [{ path: "x", read_iops: 0, write_iops: 0, read_bps: 100, write_bps: 900, size_bytes: 0, max_bytes: 0 }], nics: null },
        { hv_id: "b", name: "APLB Authority", state: "Running", vcpus: 2, cpu_guest_pct: 80, mem_assigned_mb: 4096, mem_demand_mb: 4000, mem_pressure: 90, disks: null, nics: null },
    ];
    const vms: ServerVM[] = [{ hv_id: "a", name: "lattice-vm-1", state: "Running", vcpus: 4, startup_mb: 8192, assigned_mb: 8192, lattice_vm_id: 1, managed: true, observed_at: days(0) }];
    it("joins managed flags and sorts", () => {
        expect(noisyNeighbours(live, vms, "cpu").map((v) => v.hv_id)).toEqual(["b", "a"]);
        expect(noisyNeighbours(live, vms, "ram")[0].hv_id).toBe("a");
        const d = noisyNeighbours(live, vms, "disk");
        expect(d[0]).toMatchObject({ hv_id: "a", disk_bps: 1000, managed: true, lattice_vm_id: 1 });
        expect(d[1].managed).toBe(false);
        expect(noisyNeighbours(null, vms, "cpu")).toEqual([]);
    });
});

describe("installCommand", () => {
    it("quotes the token for PowerShell and pins the API", () => {
        expect(installCommand("https://lattice-api.appleby.cloud/", "ab'c")).toBe(
            "$env:LATTICE_JOIN_TOKEN = 'ab''c'; $env:LATTICE_API_URL = 'https://lattice-api.appleby.cloud'; irm https://lattice-api.appleby.cloud/install/host | iex",
        );
    });
});

describe("misc", () => {
    it("gates management on admin and formats", () => {
        expect(canManageServers({ role: "admin" } as User)).toBe(true);
        expect(canManageServers({ role: "editor" } as User)).toBe(false);
        expect(canManageServers(null)).toBe(false);
        expect(formatRate(1536)).toBe("1.5 KB/s");
        expect(formatRate(0)).toBe("0 B/s");
        expect(formatGB(1024 ** 4 * 2)).toBe("2.0 TB");
    });
});
