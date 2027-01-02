import { describe, expect, it } from "vitest";
import type { VM, Worker } from "@/types";
import {
    adoptMatchText, adoptOutcome, destroyBlockers, destroyConfirmed, ghostPct, matchAdoptWorker, normalizeAdoptName, presetFor, serverVMKind,
    takenWorkers, vmAdopted, vmCreatedBy, vmErrorMessage, vmKindLabel, vmPhase, vmTimeline,
} from "./vms";

describe("vmTimeline", () => {
    it("starts at Reserving IP before the host job reports a step", () => {
        expect(vmPhase({ status: "pending", step: null })).toBe("reserve");
        expect(vmTimeline({ status: "provisioning", step: "" })[0].state).toBe("active");
    });
    it("maps lattice-host steps to phases", () => {
        expect(vmPhase({ status: "provisioning", step: "resize_disk" })).toBe("clone");
        expect(vmPhase({ status: "provisioning", step: "configure" })).toBe("boot");
        expect(vmPhase({ status: "provisioning", step: "awaiting_join" })).toBe("cloudinit");
    });
    it("marks the failing phase failed and earlier ones done", () => {
        const t = vmTimeline({ status: "failed", step: "new_vm" });
        expect(t.map((p) => p.state)).toEqual(["done", "done", "failed", "todo", "todo", "todo"]);
    });
    it("is all done when online", () => {
        expect(vmTimeline({ status: "online", step: "joined" }).every((p) => p.state === "done")).toBe(true);
    });
});

describe("vmCreatedBy", () => {
    it("names the agent session and ref for token creates", () => {
        expect(vmCreatedBy({ created_by_token_id: 4, created_by_user_id: 1, agent_session: "umber-walrus", ref: "APL-9" })).toBe(
            "created by agent umber-walrus (token #4) for APL-9",
        );
    });
    it("falls back to the token, then the user", () => {
        expect(vmCreatedBy({ created_by_token_id: 4, created_by_user_id: null, agent_session: null, ref: null })).toBe("created by API token #4");
        expect(vmCreatedBy({ created_by_token_id: null, created_by_user_id: 2, agent_session: null, ref: null }, () => "Ada")).toBe("created by Ada");
    });
});

describe("destroy", () => {
    it("reads the stacks from a 409", () => {
        expect(destroyBlockers({ status: 409, data: { stacks: ["web", "db"] } })).toEqual(["web", "db"]);
        expect(destroyBlockers({ status: 500, data: { stacks: ["web"] } })).toEqual([]);
        expect(destroyBlockers({ status: 409 })).toEqual([]);
    });
    it("needs the exact name", () => {
        expect(destroyConfirmed({ name: "lattice-vm-3" }, " lattice-vm-3 ")).toBe(true);
        expect(destroyConfirmed({ name: "lattice-vm-3" }, "lattice-vm")).toBe(false);
    });
});

describe("misc", () => {
    it("caps the ghost at the free share", () => {
        expect(ghostPct({ managed: 50, unmanaged: 20, reserve: 10, free: 20, overcommitted: false }, 64, 128)).toBe(20);
        expect(ghostPct({ managed: 0, unmanaged: 0, reserve: 0, free: 100, overcommitted: false }, 32, 128)).toBe(25);
    });
    it("matches presets", () => {
        expect(presetFor({ vcpu: 2, ram_mb: 4096, disk_gb: 40 }, [{ name: "S", vcpu: 2, ram_mb: 4096, disk_gb: 40 }])).toBe("S");
        expect(presetFor({ vcpu: 3, ram_mb: 4096, disk_gb: 40 }, [{ name: "S", vcpu: 2, ram_mb: 4096, disk_gb: 40 }])).toBeNull();
    });
    it("explains refusals", () => {
        expect(vmErrorMessage({ error_code: 4108, error_message: "x" })).toMatch(/expired/);
        expect(vmErrorMessage({ error_code: 4103, error_message: "x", data: { scope: "server" } })).toMatch(/this server/);
        expect(vmErrorMessage({ error_code: 1, error_message: "boom" })).toBe("boom");
    });
});

// ---- adopted VMs (APL-1369) ----

type W = Pick<Worker, "id" | "name" | "hostname" | "ip_address" | "active">;
const w = (id: number, name: string, ip: string | null, o: Partial<W> = {}): W => ({ id, name, hostname: `${name}.lan`, ip_address: ip, active: true, ...o });

describe("normalizeAdoptName (lattice-api NormalizeAdoptName)", () => {
    it.each([
        ["APLB Worker 1", "worker-1"],
        ["worker-1", "worker-1"],
        ["Geo", "geo"],
        ["geo-worker", "geo"],
        ["geo_worker", "geo"],
        ["  APLB  Geo   Worker ", "geo"],
        ["worker", "worker"],
        ["aplb-worker", "worker"],
        ["--x--", "x"],
        ["", ""],
    ])("%j → %j", (inp, out) => expect(normalizeAdoptName(inp)).toBe(out));
});

describe("matchAdoptWorker", () => {
    const workers = [w(1, "worker-1", "10.15.10.41"), w(2, "geo-worker", "10.15.10.42"), w(3, "worker-3", "10.15.10.43")];

    it("matches by IP first, even when the name points elsewhere", () => {
        expect(matchAdoptWorker({ name: "Geo", ips: ["fd00::1", "10.15.10.41"] }, workers, new Set())).toEqual({ worker_id: 1, by: "ip" });
    });
    it("falls back to the name only when no IP matches", () => {
        expect(matchAdoptWorker({ name: "Geo", ips: ["10.0.0.9"] }, workers, new Set())).toEqual({ worker_id: 2, by: "name" });
        expect(matchAdoptWorker({ name: "APLB Worker 3", ips: null }, workers, new Set())).toEqual({ worker_id: 3, by: "name" });
    });
    it("matches the hostname's first label too", () => {
        expect(matchAdoptWorker({ name: "Box", ips: [] }, [w(9, "something", null, { hostname: "box.appleby.lan" })], new Set())).toEqual({ worker_id: 9, by: "name" });
    });
    it("skips taken and inactive workers", () => {
        expect(matchAdoptWorker({ name: "x", ips: ["10.15.10.41"] }, workers, new Set([1]))).toEqual({ worker_id: null, by: "none" });
        expect(matchAdoptWorker({ name: "Geo", ips: [] }, [w(2, "geo-worker", null, { active: false })], new Set())).toEqual({ worker_id: null, by: "none" });
    });
    it("binds none when several match", () => {
        const two = [w(1, "a", "10.0.0.5"), w(2, "b", "10.0.0.5")];
        expect(matchAdoptWorker({ name: "c", ips: ["10.0.0.5"] }, two, new Set())).toEqual({ worker_id: null, by: "ambiguous", candidates: [1, 2] });
        expect(matchAdoptWorker({ name: "Geo", ips: [] }, [w(4, "geo", null), w(5, "geo-worker", null)], new Set()).by).toBe("ambiguous");
    });
    it("compares IPs without case or padding", () => {
        expect(matchAdoptWorker({ name: "", ips: ["fd00::a"] }, [w(6, "v6", " FD00::A ")], new Set())).toEqual({ worker_id: 6, by: "ip" });
    });
    it("matches nothing for an empty name and no IPs", () => {
        expect(matchAdoptWorker({ name: "  ", ips: [] }, workers, new Set())).toEqual({ worker_id: null, by: "none" });
    });
});

describe("takenWorkers", () => {
    it("is the workers of live VMs only", () => {
        const vms = [{ worker_id: 1, status: "online" }, { worker_id: 2, status: "destroyed" }, { worker_id: null, status: "online" }, { worker_id: 3, status: "pending" }];
        expect([...takenWorkers(vms)].sort()).toEqual([1, 3]);
    });
});

describe("adopted VM labels", () => {
    it("tells adopted from created (created when the API predates origin)", () => {
        expect(vmAdopted({ origin: "adopted" })).toBe(true);
        expect(vmAdopted({ origin: "created" })).toBe(false);
        expect(vmAdopted({})).toBe(false);
        expect(vmKindLabel({ id: 12, origin: "adopted" })).toBe("Adopted #12");
        expect(vmKindLabel({ id: 12 })).toBe("Lattice #12");
    });
    it("says adopted by in the provenance", () => {
        expect(vmCreatedBy({ created_by_user_id: 4, created_by_token_id: null, agent_session: null, ref: null, origin: "adopted" }, () => "Aiden")).toBe("adopted by Aiden");
        expect(vmCreatedBy({ created_by_user_id: 4, created_by_token_id: null, agent_session: null, ref: null }, () => "Aiden")).toBe("created by Aiden");
    });
});

describe("serverVMKind", () => {
    const rows = new Map<number, Pick<VM, "id" | "origin" | "status" | "destroy_reason">>([
        [10, { id: 10, origin: "created", status: "online", destroy_reason: null }],
        [11, { id: 11, origin: "adopted", status: "online", destroy_reason: null }],
        [12, { id: 12, origin: "adopted", status: "destroyed", destroy_reason: "adopt failed" }],
        [13, { id: 13, origin: "created", status: "destroyed", destroy_reason: null }],
    ]);
    it("offers adopt for a VM without a marker", () => {
        expect(serverVMKind({ managed: false, lattice_vm_id: null }, rows)).toMatchObject({ label: "unmanaged · no agent", adoptable: true, vmID: null });
    });
    it("names created and adopted VMs", () => {
        expect(serverVMKind({ managed: true, lattice_vm_id: 10 }, rows)).toMatchObject({ label: "Lattice #10", adopted: false, adoptable: false });
        expect(serverVMKind({ managed: true, lattice_vm_id: 11 }, rows)).toMatchObject({ label: "Adopted #11", adopted: true, adoptable: false });
    });
    it("offers adopt again for a marker of a destroyed adopted row, never for a created one", () => {
        expect(serverVMKind({ managed: true, lattice_vm_id: 12 }, rows)).toMatchObject({ label: "Adopted #12 · adopt failed", adoptable: true, vmID: 12 });
        expect(serverVMKind({ managed: true, lattice_vm_id: 13 }, rows)).toMatchObject({ label: "Lattice #13 · destroyed", adoptable: false });
    });
    it("falls back to Lattice #id when the row is unknown", () => {
        expect(serverVMKind({ managed: true, lattice_vm_id: 99 }, rows)).toMatchObject({ label: "Lattice #99", adoptable: false });
    });
});

describe("adopt outcome and match text", () => {
    const name = (id: number) => `w${id}`;
    it("words each match", () => {
        expect(adoptMatchText({ worker_id: 3, by: "ip" }, name)).toBe("w3 (matched by IP)");
        expect(adoptMatchText({ worker_id: 3, by: "name" }, name)).toBe("w3 (matched by name)");
        expect(adoptMatchText({ worker_id: 3, by: "explicit" }, name)).toBe("w3 (picked)");
        expect(adoptMatchText({ worker_id: null, by: "ambiguous", candidates: [1, 2] }, name)).toBe("no worker: w1, w2 all match, so pick one");
        expect(adoptMatchText({ worker_id: null, by: "none" }, name)).toBe("no worker: nothing matches by IP or name");
    });
    it("follows the VM: pending, adopted, failed", () => {
        expect(adoptOutcome({ id: 5, status: "pending", error: null })).toMatchObject({ tone: "warn", title: "Sent to the host" });
        expect(adoptOutcome({ id: 5, status: "online", error: null })).toMatchObject({ tone: "ok", title: "Adopted as VM #5" });
        expect(adoptOutcome({ id: 5, status: "stopped", error: null }).detail).toContain("It is stopped");
        expect(adoptOutcome({ id: 5, status: "destroyed", error: "the host did not answer" })).toMatchObject({ tone: "crit", detail: "the host did not answer" });
    });
    it("words 4115 through vmErrorMessage", () => {
        expect(vmErrorMessage({ error_code: 4115, error_message: "x", data: { code: "vm_adopted", vm_id: 5, op: "destroy" } }))
            .toBe("Lattice didn't build this VM, so it can't be destroyed: release it to stop managing it.");
    });
});
