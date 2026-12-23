import { describe, expect, it } from "vitest";
import type { ServerImage } from "@/types";
import {
    agentUpdateTarget, buildProgress, formatAgeDays, hostOpBlocked, hostOpErrorText, imageRows, shortSha, tokenRotationView, validRunnerRef,
} from "./hostops";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const img = (name: string, version: string, built: string | null, extra: Partial<ServerImage> = {}): ServerImage => ({
    name, version, os: "ubuntu", path: null, sha256: "abcdef0123456789abcdef", size_bytes: 3 * 1024 ** 3, built_at: built, observed_at: daysAgo(0), ...extra,
});

describe("imageRows", () => {
    it("groups by name, newest build first, and only the newest can be stale", () => {
        const rows = imageRows([img("ubuntu-2404", "2026.10.01", daysAgo(80)), img("ubuntu-2404", "2026.11.01", daysAgo(40)), img("alpine", "1", daysAgo(3))], NOW);
        expect(rows.map((r) => [r.name, r.version, r.newest, r.stale])).toEqual([
            ["alpine", "1", true, false],
            ["ubuntu-2404", "2026.11.01", true, true],
            ["ubuntu-2404", "2026.10.01", false, false],
        ]);
        expect(rows[1].ageDays).toBe(40);
    });
    it("is stale only past 35 days", () => {
        expect(imageRows([img("a", "1", daysAgo(35))], NOW)[0].stale).toBe(false);
        expect(imageRows([img("a", "1", daysAgo(36))], NOW)[0].stale).toBe(true);
    });
    it("an unknown build time has no age and is never stale", () => {
        const [r] = imageRows([img("a", "1", null)], NOW);
        expect(r.ageDays).toBeNull();
        expect(r.stale).toBe(false);
        expect(imageRows(null, NOW)).toEqual([]);
    });
    it("formats", () => {
        expect(formatAgeDays(null)).toBe("—");
        expect(formatAgeDays(0)).toBe("today");
        expect(formatAgeDays(1)).toBe("1 day");
        expect(formatAgeDays(40)).toBe("40 days");
        expect(shortSha("abcdef0123456789abcdef")).toBe("abcdef012345");
        expect(shortSha(null)).toBe("—");
    });
});

describe("agent update", () => {
    it("offers the latest release only when the API says the agent is outdated", () => {
        expect(agentUpdateTarget({ agent_outdated: true, agent_latest_version: "v1.4.0" })).toBe("v1.4.0");
        expect(agentUpdateTarget({ agent_outdated: false, agent_latest_version: "v1.4.0" })).toBeNull();
        expect(agentUpdateTarget({ agent_outdated: true, agent_latest_version: null })).toBeNull();
        expect(agentUpdateTarget({})).toBeNull();
    });
    it("blocks a module the host does not allow, then a disconnected host", () => {
        expect(hostOpBlocked({ writable_modules: ["vm.create"] }, true, "agent.update")).toMatch(/does not allow agent\.update.*writable_modules/);
        expect(hostOpBlocked({ writable_modules: null }, true, "images.build")).toMatch(/images\.build/);
        expect(hostOpBlocked({ writable_modules: ["agent.update"] }, false, "agent.update")).toMatch(/not connected/);
        expect(hostOpBlocked({ writable_modules: ["agent.update"] }, true, "agent.update")).toBeNull();
    });
    it("explains refusals", () => {
        const e = (status: number, data: unknown) => ({ status, error_code: 1000, error_message: "raw", data });
        expect(hostOpErrorText(e(409, { reason: "busy" }))).toMatch(/Another operation/);
        expect(hostOpErrorText(e(409, { reason: "disconnected" }))).toMatch(/not connected/);
        expect(hostOpErrorText(e(409, { reason: "module_not_writable", module: "images.build" }))).toMatch(/images\.build/);
        expect(hostOpErrorText(e(400, { reason: "downgrade_refused", agent_version: "v1.4.0", version: "v1.3.0" }))).toBe("Refused: v1.3.0 is older than the running v1.4.0.");
        expect(hostOpErrorText({ status: 403, error_code: 4031, error_message: "x", data: undefined })).toMatch(/browser/);
        expect(hostOpErrorText(e(500, undefined))).toBe("raw");
    });
    it("validates the runner ref like the API", () => {
        expect(validRunnerRef("latest")).toBe(true);
        expect(validRunnerRef("")).toBe(true);
        expect(validRunnerRef("v1.2.3")).toBe(true);
        expect(validRunnerRef("1.2.3")).toBe(false);
        expect(validRunnerRef("main")).toBe(false);
    });
    it("reads a build's progress", () => {
        expect(buildProgress({ progress: { line: "apt-get install", minutes: 12.4, state: "running" } })).toEqual({ line: "apt-get install", minutes: 12.4, state: "running" });
        expect(buildProgress({ status: "failed" })).toBeNull();
        expect(buildProgress(null)).toBeNull();
    });
});

describe("tokenRotationView", () => {
    it("labels each state", () => {
        expect(tokenRotationView({ token_rotation: "rotated", token_rotated_at: daysAgo(1) })).toMatchObject({ label: "rotated", tone: "ok" });
        expect(tokenRotationView({ token_rotation: "pending" })).toMatchObject({ label: "rotating", tone: "warn" });
        expect(tokenRotationView({ token_rotation: "unsupported" })).toMatchObject({ label: "unsupported", tone: "warn" });
        expect(tokenRotationView({ token_rotation: "failed" })?.tone).toBe("crit");
        expect(tokenRotationView({ token_rotation: "failed" })?.detail).toMatch(/still valid/);
    });
    it("is nothing before the runner joined", () => {
        expect(tokenRotationView({ token_rotation: null })).toBeNull();
        expect(tokenRotationView({})).toBeNull();
    });
});
