import { describe, expect, it } from "vitest";
import { confirmMatches, formatDuration, maintenanceLeftOn, opPriority, opSteps, opTimeline, runRefusals, stuckItems } from "./serverops";

describe("opTimeline", () => {
    it("swaps the work step by kind", () => {
        expect(opSteps("patch")).toContain("updates_install");
        expect(opSteps("rearm")).toContain("licence_rearm");
        expect(opSteps("rearm")).not.toContain("updates_install");
    });
    it("uses each step's latest status", () => {
        const t = opTimeline({
            kind: "patch", status: "running",
            steps: [
                { step: "maintenance_on", status: "started", at: "a" }, { step: "maintenance_on", status: "ok", at: "b" },
                { step: "drain_check", status: "ok", at: "c" }, { step: "vm_shutdown", status: "skipped", at: "d" },
                { step: "updates_install", status: "started", at: "e" },
            ],
        });
        expect(t.slice(0, 5).map((s) => s.state)).toEqual(["done", "done", "skipped", "active", "todo"]);
    });
    it("a started step of a finished run is the one that failed", () => {
        const t = opTimeline({ kind: "patch", status: "failed_host_unreachable", steps: [{ step: "host_return", status: "started", at: "x" }] });
        expect(t.find((s) => s.step === "host_return")?.state).toBe("failed");
    });
});

describe("failure states", () => {
    it("marks P1 and maintenance left on", () => {
        expect(opPriority("failed_host_unreachable")).toBe("P1");
        expect(opPriority("interrupted")).toBe("P1");
        expect(opPriority("failed_blocked")).toBe("P2");
        expect(opPriority("succeeded")).toBeNull();
        expect(maintenanceLeftOn({ status: "failed_vms_not_back", report: null })).toBe(true);
        expect(maintenanceLeftOn({ status: "failed_blocked", report: null })).toBe(false);
        expect(maintenanceLeftOn({ status: "failed", report: { maintenance_left_on: false } })).toBe(false);
    });
});

describe("misc", () => {
    it("formats durations", () => {
        expect(formatDuration(45)).toBe("45s");
        expect(formatDuration(1500)).toBe("25 min");
        expect(formatDuration(5400)).toBe("1 h 30 min");
    });
    it("matches typed names in order", () => {
        expect(confirmMatches(["a", "b"], [" a", "b "])).toBe(true);
        expect(confirmMatches(["a", "b"], ["b", "a"])).toBe(false);
        expect(confirmMatches(["a"], [])).toBe(false);
    });
    it("reads refusals and stuck items", () => {
        const refusal = { server_id: 1, reason: "r", blockers: [], requires_unmanaged_ack: false, unmanaged_vms: null, workers: [{ worker_id: 4, name: "w", connected: true, stacks: [{ stack_id: 9, name: "web", worker_id: 4, movable: false, targets: null }], databases: ["pg"] }] };
        expect(runRefusals({ status: 409, data: { refusals: { sterling: refusal } } }).sterling.server_id).toBe(1);
        expect(runRefusals({ status: 400, data: { refusals: {} } })).toEqual({});
        expect(stuckItems(refusal).map((i) => `${i.kind}:${i.name}`)).toEqual(["stack:web", "database:pg"]);
    });
});
