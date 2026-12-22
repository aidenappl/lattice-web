import { describe, expect, it } from "vitest";
import { destroyBlockers, destroyConfirmed, ghostPct, presetFor, vmCreatedBy, vmErrorMessage, vmPhase, vmTimeline } from "./vms";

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
