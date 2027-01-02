import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchApi = vi.fn();
vi.mock("./api.service", () => ({ fetchApi: (...a: unknown[]) => fetchApi(...a) }));

import { PLAN_TIMEOUT_MS, planFlagsBody, reqPlanRollingPatch, reqPlanServerOp, reqRunRollingPatch, reqRunServerOp } from "./serverops.service";

beforeEach(() => fetchApi.mockReset());

describe("serverops.service plan flags (APL-1388)", () => {
    it("keeps only the flags that are on", () => {
        expect(planFlagsBody({})).toEqual({});
        expect(planFlagsBody({ move_stateless: false, accept_stateful_downtime: false })).toEqual({});
        expect(planFlagsBody({ move_stateless: true })).toEqual({ move_stateless: true });
        expect(planFlagsBody({ accept_stateful_downtime: true })).toEqual({ accept_stateful_downtime: true });
    });

    it("plans one server with no body unless a flag is on", () => {
        reqPlanServerOp(1, "patch");
        reqPlanServerOp(1, "rearm", { move_stateless: false });
        reqPlanServerOp(1, "patch", { move_stateless: true, accept_stateful_downtime: true });
        expect(fetchApi.mock.calls.map((c) => c[0])).toEqual([
            { method: "POST", url: "/admin/servers/1/patch/plan", data: undefined, timeout: 90_000 },
            { method: "POST", url: "/admin/servers/1/rearm/plan", data: undefined, timeout: 90_000 },
            { method: "POST", url: "/admin/servers/1/patch/plan", data: { move_stateless: true, accept_stateful_downtime: true }, timeout: 90_000 },
        ]);
    });

    it("plans a rolling patch with the server ids and the flags that are on", () => {
        reqPlanRollingPatch([1, 2]);
        reqPlanRollingPatch([1, 2], { accept_stateful_downtime: true });
        expect(fetchApi.mock.calls.map((c) => c[0].data)).toEqual([{ server_ids: [1, 2] }, { server_ids: [1, 2], accept_stateful_downtime: true }]);
        expect(fetchApi.mock.calls[0][0].url).toBe("/admin/servers/patch/plan");
        expect(fetchApi.mock.calls.map((c) => c[0].timeout)).toEqual([PLAN_TIMEOUT_MS, PLAN_TIMEOUT_MS]);
        expect(PLAN_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
    });

    it("runs with the body as given", () => {
        reqRunServerOp(1, "patch", { plan_id: "p", confirm_name: "sterling", ack_unmanaged_vms: false, accept_stateful_downtime: true });
        reqRunRollingPatch({ rolling_id: "r", confirm_names: ["a", "b"], accept_stateful_downtime: true });
        expect(fetchApi.mock.calls.map((c) => c[0])).toEqual([
            { method: "POST", url: "/admin/servers/1/patch", data: { plan_id: "p", confirm_name: "sterling", ack_unmanaged_vms: false, accept_stateful_downtime: true } },
            { method: "POST", url: "/admin/servers/patch", data: { rolling_id: "r", confirm_names: ["a", "b"], accept_stateful_downtime: true } },
        ]);
    });
});
