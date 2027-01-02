import { describe, expect, it } from "vitest";
import type { ServerOpPlan } from "@/types";
import { confirmMatches, diffPlans, formatCountdown, formatDuration, isTrackedKind, maintenanceLeftOn, msUntilExpiry, opKindLabel, opPriority, opSteps, opTimeline, planExpired, planMoves, runRefusals, stackMoveNote, stuckItems, adoptedPlanVMs, downtimeFor, downtimeName, downtimeText, moveTargetText, planDowntime, stackMemoryText, targetMemoryText } from "./serverops";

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

describe("plan expiry", () => {
    const set = (iso: string[]) => ({ plans: iso.map((expires_at, i) => ({ plan_id: `p${i}`, operation_id: i, server_id: i, expires_at, plan: {} as never })) });
    it("recognises the run handlers' expired refusal", () => {
        expect(planExpired({ status: 409, error_code: 1000, error_message: "the plan expired: plan again" })).toBe(true);
        expect(planExpired({ status: 410, error_code: 4108, error_message: "" })).toBe(true);
        expect(planExpired({ status: 409, error_code: 4113, error_message: "plan expired" })).toBe(true);
        expect(planExpired({ status: 409, error_code: 1000, error_message: "", data: { code: "plan_expired" } })).toBe(true);
        expect(planExpired({ status: 409, error_code: 1000, error_message: "the plan was already used (queued)" })).toBe(false);
        expect(planExpired({ status: 400, error_code: 1000, error_message: "plan expired" })).toBe(false);
    });
    it("counts down to the earliest plan of a rolling set", () => {
        const now = Date.parse("2026-12-22T10:00:00Z");
        expect(msUntilExpiry(set(["2026-12-22T10:15:00Z", "2026-12-22T10:14:00Z"]), now)).toBe(14 * 60_000);
        expect(msUntilExpiry(set(["2026-12-22T09:59:00Z"]), now)).toBeLessThan(0);
        expect(msUntilExpiry(set([]), now)).toBe(Infinity);
    });
    it("formats the countdown", () => {
        expect(formatCountdown(14 * 60_000 + 5_000)).toBe("14:05");
        expect(formatCountdown(999)).toBe("0:01");
        expect(formatCountdown(-5)).toBe("0:00");
    });
});

describe("diffPlans", () => {
    const plan = (o: Partial<ServerOpPlan>): ServerOpPlan => ({
        kind: "patch", server_id: 1, server_name: "sterling", updates: [], reboot_required: false, managed_vms: [], workers: [],
        unmanaged_vms: [], requires_unmanaged_ack: false, blockers: [], ready: true, estimated_downtime: { total_s: 60 } as never, ...o,
    });
    const entry = (p: ServerOpPlan) => ({ plan_id: "x", operation_id: 1, server_id: p.server_id, expires_at: "", plan: p });
    const upd = (title: string) => ({ id: title, title, classification: "", severity: null, size_bytes: 0, reboot_required: true });
    it("lists added and gone updates, VMs, stacks and blockers", () => {
        const before = plan({ updates: [upd("KB1")], managed_vms: [{ vm_id: 1, name: "w1", status: "", state: "", running: true, worker_id: 1 }], blockers: [] });
        const after = plan({
            updates: [upd("KB1"), upd("KB2")], managed_vms: [], unmanaged_vms: [{ hv_id: "h", name: "dc", state: "Running", running: true }],
            workers: [{ worker_id: 1, name: "w1", connected: true, stacks: [{ stack_id: 3, name: "web", movable: false } as never], databases: [] }],
            blockers: ["stack web can't move"], ready: false,
        });
        expect(diffPlans({ plans: [entry(before)] }, { plans: [entry(after)] })).toEqual([{
            server: "sterling",
            changes: ["Updates added: KB2", "VMs added: dc (unmanaged)", "VMs gone: w1", "Stacks added: web on w1 (can't move)", "Blockers added: stack web can't move", "Now blocked"],
        }]);
    });
    it("is empty when nothing changed, and notes servers in only one plan", () => {
        const a = plan({ updates: [upd("KB1")] });
        expect(diffPlans({ plans: [entry(a)] }, { plans: [entry(plan({ updates: [upd("KB1")] }))] })).toEqual([]);
        const b = plan({ server_id: 2, server_name: "waterfall" });
        expect(diffPlans({ plans: [entry(a)] }, { plans: [entry(b)] })).toEqual([
            { server: "waterfall", changes: ["New in this plan"] }, { server: "sterling", changes: ["No longer in the plan"] },
        ]);
    });
});

describe("agent update and image build operations", () => {
    it("are tracked kinds with their own steps and labels", () => {
        expect(isTrackedKind("agent_update")).toBe(true);
        expect(isTrackedKind("image_build")).toBe(true);
        expect(isTrackedKind("patch")).toBe(false);
        expect(opSteps("agent_update")).toEqual(["downloading", "verifying", "swapping", "restarting"]);
        expect(opSteps("image_build")).toEqual(["build"]);
        expect(opKindLabel("agent_update")).toBe("Agent update");
        expect(opKindLabel("image_build")).toBe("Image build");
        expect(opKindLabel("rearm")).toBe("Licence rearm");
    });
    it("a step the host moved past is done; the latest is active while running", () => {
        const t = opTimeline({ kind: "agent_update", status: "running", steps: [
            { step: "downloading", status: "started", at: "a" }, { step: "verifying", status: "started", at: "b" },
        ] });
        expect(t.map((s) => s.state)).toEqual(["done", "active", "todo", "todo"]);
        expect(t[0].label).toBe("Download release");
    });
    it("a succeeded update is all done", () => {
        const t = opTimeline({ kind: "agent_update", status: "succeeded", steps: [
            { step: "downloading", status: "started", at: "a" }, { step: "swapping", status: "started", at: "b" }, { step: "restarting", status: "ok", at: "c" },
        ] });
        expect(t.map((s) => s.state)).toEqual(["done", "done", "done", "done"]);
    });
    it("a failure without a step is logged under the kind and shown last", () => {
        const t = opTimeline({ kind: "image_build", status: "failed", steps: [
            { step: "build", status: "started", at: "a" }, { step: "image_build", status: "failed", at: "b", detail: { message: "apt failed" } },
        ] });
        expect(t.map((s) => [s.step, s.state])).toEqual([["build", "done"], ["image_build", "failed"]]);
    });
    it("never leaves maintenance on", () => {
        expect(maintenanceLeftOn({ kind: "agent_update", status: "failed", report: null })).toBe(false);
        expect(maintenanceLeftOn({ kind: "patch", status: "failed", report: null })).toBe(true);
    });
});

describe("move stateless", () => {
    it("adds the move_stacks step first", () => {
        expect(opSteps("patch", true)[0]).toBe("move_stacks");
        expect(opSteps("patch")[0]).toBe("maintenance_on");
        const t = opTimeline({ kind: "patch", status: "running", move_stateless: true, steps: [{ step: "move_stacks", status: "started", at: "a" }, { step: "move_stack", status: "ok", at: "b" }] });
        expect(t[0]).toMatchObject({ step: "move_stacks", label: "Move stateless stacks", state: "active" });
        expect(t.some((s) => s.step === "move_stack")).toBe(false);
    });
    it("lists the stacks a plan moves and where", () => {
        const target = { worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192 };
        const moves = planMoves({ workers: [{ worker_id: 1, name: "w1", connected: true, databases: [], stacks: [
            { stack_id: 3, name: "web", movable: true, will_move: true, move_target: target } as never,
            { stack_id: 4, name: "db-ui", movable: false } as never,
        ] }] });
        expect(moves).toEqual([{ stackID: 3, name: "web", from: "w1", target, note: null, memory: null }]);
    });
    it("notes the ephemeral volumes a moving stack recreates empty (APL-1376)", () => {
        const note = "moves (ephemeral volumes recreated empty)";
        expect(stackMoveNote({ move_note: note, ephemeral_volumes: ["spool", "cache"] })).toBe("moves (ephemeral volumes recreated empty): spool, cache");
        expect(stackMoveNote({ move_note: note, ephemeral_volumes: [] })).toBe(note);
        expect(stackMoveNote({ ephemeral_volumes: ["spool"] })).toBeNull();
        expect(stackMoveNote({})).toBeNull();
        const moves = planMoves({ workers: [{ worker_id: 1, name: "w1", connected: true, databases: [], stacks: [
            { stack_id: 3, name: "monitor", movable: true, will_move: true, move_target: null, move_note: note, ephemeral_volumes: ["spool"] } as never,
        ] }] });
        expect(moves[0].note).toBe("moves (ephemeral volumes recreated empty): spool");
    });
    it("diffPlans shows a stack's move target", () => {
        const base = { kind: "patch" as const, server_id: 1, server_name: "s", updates: [], reboot_required: false, managed_vms: [], unmanaged_vms: [],
            requires_unmanaged_ack: false, blockers: [], ready: true, estimated_downtime: { total_s: 1 } as never };
        const w = (will: boolean) => [{ worker_id: 1, name: "w1", connected: true, databases: [], stacks: [
            { stack_id: 3, name: "web", movable: true, will_move: will, move_target: will ? { worker_id: 9, worker_name: "w9", server_id: 2 } : null } as never] }];
        const e = (p: ServerOpPlan) => ({ plan_id: "x", operation_id: 1, server_id: 1, expires_at: "", plan: p });
        expect(diffPlans({ plans: [e({ ...base, workers: w(false) })] }, { plans: [e({ ...base, workers: w(true) })] })[0].changes)
            .toEqual(["Stacks added: web on w1 (moves to w9)", "Stacks gone: web on w1"]);
        const eph = [{ ...w(true)[0], stacks: [{ ...(w(true)[0].stacks[0] as object), ephemeral_volumes: ["spool"] } as never] }];
        expect(diffPlans({ plans: [e({ ...base, workers: w(true) })] }, { plans: [e({ ...base, workers: eph })] })[0].changes)
            .toEqual(["Stacks added: web on w1 (moves to w9; recreated empty: spool)", "Stacks gone: web on w1 (moves to w9)"]);
    });
});

describe("adoptedPlanVMs (APL-1369)", () => {
    it("is the adopted managed VMs' ids; a missing origin is created", () => {
        const vms = [
            { vm_id: 1, name: "a", status: "online", state: "Running", running: true, worker_id: 3, origin: "adopted" },
            { vm_id: 2, name: "b", status: "online", state: "Running", running: true, worker_id: 4, origin: "created" },
            { vm_id: 5, name: "c", status: "stopped", state: "Off", running: false, worker_id: null },
        ];
        expect([...adoptedPlanVMs({ managed_vms: vms })]).toEqual([1]);
        expect(adoptedPlanVMs({ managed_vms: null }).size).toBe(0);
    });
});

describe("accept-downtime helpers (APL-1388)", () => {
    const files = { kind: "stack", name: "files", stack_id: 5, worker_id: 1, worker: "w1", why: "named volumes: data" };
    const db = { kind: "database", name: "SNSDB", worker_id: 1, worker: "worker-1", why: "managed database" };
    it("names and describes downtime items", () => {
        expect(downtimeName(files)).toBe("files");
        expect(downtimeName(db)).toBe("database SNSDB");
        expect(downtimeText(db)).toBe("database SNSDB on worker-1: managed database");
        expect(downtimeText({ ...files, why: "" })).toBe("files on w1");
    });
    it("lists downtime per server, skipping servers with none", () => {
        const e = (id: number, name: string, downtime: unknown) => ({ plan_id: `p${id}`, operation_id: id, server_id: id, expires_at: "", plan: { server_name: name, downtime } as never });
        expect(planDowntime({ plans: [e(1, "sterling", [files, db]), e(2, "waterfall", []), e(3, "old", undefined)] })).toEqual([{ server: "sterling", items: [files, db] }]);
    });
    it("finds a stack's item by stack id and worker, a database's by name and worker", () => {
        const plan = { downtime: [files, db] };
        expect(downtimeFor(plan, "stack", { stackID: 5, workerID: 1 })).toBe(files);
        expect(downtimeFor(plan, "stack", { stackID: 6, workerID: 1 })).toBeNull();
        expect(downtimeFor(plan, "stack", { stackID: 5, workerID: 2 })).toBeNull();
        expect(downtimeFor(plan, "database", { name: "SNSDB", workerID: 1 })).toBe(db);
        expect(downtimeFor(plan, "database", { name: "SNSDB", workerID: 3 })).toBeNull();
        expect(downtimeFor(plan, "database", { name: "files", workerID: 1 })).toBeNull();
        expect(downtimeFor({}, "database", { name: "SNSDB", workerID: 1 })).toBeNull();
    });
    it("re-plans on 4116 server_plan_mismatch like an expired plan", () => {
        expect(planExpired({ status: 409, error_code: 4116, error_message: "x" } as never)).toBe(true);
        expect(planExpired({ status: 409, error_code: 1000, error_message: "x", data: { code: "server_plan_mismatch" } } as never)).toBe(true);
        expect(planExpired({ status: 409, error_code: 4115, error_message: "x" } as never)).toBe(false);
    });
    it("diffPlans shows what newly goes down with the host", () => {
        const base = { kind: "patch" as const, server_id: 1, server_name: "s", updates: [], reboot_required: false, managed_vms: [], unmanaged_vms: [], workers: [],
            requires_unmanaged_ack: false, blockers: [], ready: true, estimated_downtime: { total_s: 1 } as never };
        const e = (p: ServerOpPlan) => ({ plan_id: "x", operation_id: 1, server_id: 1, expires_at: "", plan: p });
        expect(diffPlans({ plans: [e({ ...base, downtime: [files] })] }, { plans: [e({ ...base, downtime: [db] })] })[0].changes)
            .toEqual(["Goes down with the host added: database SNSDB on worker-1", "Goes down with the host gone: files on w1"]);
    });
});

describe("memory estimates and targets (APL-1389)", () => {
    it("describes a stack's estimate and where it comes from", () => {
        expect(stackMemoryText({ memory_estimate_mb: 1536, memory_estimate_source: "limits" })).toBe("needs ~1.5 GB (compose limits)");
        expect(stackMemoryText({ memory_estimate_mb: 300, memory_estimate_source: "stats" })).toBe("needs ~300 MB (recent usage)");
        expect(stackMemoryText({ memory_estimate_mb: 512, memory_estimate_source: "default" })).toBe("needs ~512 MB (default)");
        expect(stackMemoryText({ memory_estimate_mb: 512, memory_estimate_source: "guess" })).toBe("needs ~512 MB (guess)");
        expect(stackMemoryText({ memory_estimate_mb: 0 })).toBe("needs ~0 MB");
        expect(stackMemoryText({})).toBeNull();
    });
    it("describes a target's free and remaining memory", () => {
        expect(targetMemoryText({ free_memory_mb: 8192, remaining_free_mb: 6656.5 })).toBe("8.0 GB free, 6.5 GB left");
        expect(targetMemoryText({ free_memory_mb: 8192 })).toBe("8.0 GB free");
        expect(targetMemoryText({ remaining_free_mb: 0 })).toBe("0 MB left");
        expect(targetMemoryText({})).toBeNull();
    });
    it("sums a move target: earlier servers only when they reserved some", () => {
        const t = { worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192, reserved_mb: 1024, assigned_mb: 1536, remaining_free_mb: 5632, stacks: ["web"] };
        expect(moveTargetText(t)).toBe("8.0 GB free − 1.0 GB earlier servers − 1.5 GB this plan = 5.5 GB left");
        expect(moveTargetText({ ...t, reserved_mb: 0, remaining_free_mb: 6656 })).toBe("8.0 GB free − 1.5 GB this plan = 6.5 GB left");
        expect(moveTargetText({ ...t, remaining_free_mb: null })).toBe("8.0 GB free − 1.0 GB earlier servers − 1.5 GB this plan");
        expect(moveTargetText({ ...t, free_memory_mb: null, remaining_free_mb: null })).toBe("free memory unknown");
        expect(moveTargetText({ ...t, free_memory_mb: 1536, reserved_mb: 0, assigned_mb: 0, remaining_free_mb: 1536, stacks: [] })).toBe("1.5 GB free, nothing moved here");
        expect(moveTargetText({ ...t, reserved_mb: 512, assigned_mb: 0, remaining_free_mb: 1024 })).toBe("8.0 GB free − 512 MB earlier servers − 0 MB this plan = 1.0 GB left");
    });
    it("planMoves carries each moving stack's estimate", () => {
        const moves = planMoves({ workers: [{ worker_id: 1, name: "w1", connected: true, databases: [], stacks: [
            { stack_id: 3, name: "web", movable: true, will_move: true, move_target: null, memory_estimate_mb: 2048, memory_estimate_source: "limits" } as never,
        ] }] });
        expect(moves[0].memory).toBe("needs ~2.0 GB (compose limits)");
    });
});
