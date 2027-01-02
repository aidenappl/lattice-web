import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ServerOpPlan, ServerOpPlans } from "@/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const planOne = vi.fn();
const runOne = vi.fn();
vi.mock("@/services/serverops.service", () => ({
  reqPlanServerOp: (...a: unknown[]) => planOne(...a),
  reqPlanRollingPatch: vi.fn(),
  reqRunServerOp: (...a: unknown[]) => runOne(...a),
  reqRunRollingPatch: vi.fn(),
}));

import { PatchPlanModal } from "./PatchPlanModal";

function plans(move: boolean): ServerOpPlans {
  const plan: ServerOpPlan = {
    kind: "patch", move_stateless: move, server_id: 1, server_name: "sterling", updates: [], reboot_required: false, managed_vms: [], unmanaged_vms: [],
    requires_unmanaged_ack: false, ready: move, blockers: move ? [] : ["stack web is on w1"], estimated_downtime: { total_s: 600 } as never,
    workers: [{
      worker_id: 1, name: "w1", connected: true, databases: [],
      stacks: [{
        stack_id: 3, name: "web", movable: true, will_move: move,
        targets: [{ worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192 }],
        move_target: move ? { worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192 } : null,
      } as never],
    }],
  } as ServerOpPlan;
  return { kind: "patch", move_stateless: move, plans: [{ plan_id: move ? "p2" : "p1", operation_id: 1, server_id: 1, expires_at: new Date(Date.now() + 900_000).toISOString(), plan }] };
}

beforeEach(() => {
  planOne.mockReset();
  runOne.mockReset();
  push.mockReset();
  planOne.mockImplementation((_id: number, _kind: string, flags?: { move_stateless?: boolean }) => Promise.resolve({ success: true, data: plans(!!flags?.move_stateless) }));
});

describe("PatchPlanModal move stateless", () => {
  it("re-plans with move_stateless and shows where each stack moves", async () => {
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    expect(planOne).toHaveBeenLastCalledWith(1, "patch", {});
    expect(screen.queryByText("moves first")).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /move stateless stacks automatically/i }));
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", { move_stateless: true }));
    expect(await screen.findByText("moves first")).toBeInTheDocument();
    expect(screen.getByLabelText("Moves for sterling")).toHaveTextContent("web: w1 → w9");
    expect(screen.getByText("(8.0 GB free)")).toBeInTheDocument();
  });

  it("runs with move_stateless", async () => {
    runOne.mockResolvedValue({ success: true, data: { operation: { id: 5 } } });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /move stateless stacks automatically/i }));
    await screen.findByText("moves first");
    fireEvent.change(screen.getByLabelText("Type sterling to confirm"), { target: { value: "sterling" } });
    fireEvent.click(screen.getByRole("button", { name: "Patch" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/servers/operations/5"));
    expect(runOne).toHaveBeenCalledWith(1, "patch", { plan_id: "p2", confirm_name: "sterling", ack_unmanaged_vms: false, move_stateless: true });
  });
});

describe("PatchPlanModal adopted VMs (APL-1369)", () => {
  it("lists adopted VMs going down: the worker's VM tagged adopted, one without a worker named on its own", async () => {
    planOne.mockImplementation(() => {
      const p = plans(false);
      const plan = p.plans[0].plan;
      plan.workers = [{ ...plan.workers![0], vm_id: 21 }];
      plan.managed_vms = [
        { vm_id: 21, name: "APLB Worker 1", status: "online", state: "Running", running: true, worker_id: 1, origin: "adopted" },
        { vm_id: 22, name: "Authority", status: "online", state: "Running", running: true, worker_id: null, origin: "adopted" },
        { vm_id: 23, name: "lattice-vm-23", status: "stopped", state: "Off", running: false, worker_id: null, origin: "created" },
      ];
      plan.going_down_vms = ["Authority"];
      return Promise.resolve({ success: true, data: p });
    });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    const section = await screen.findByLabelText("Plan for sterling");
    expect(screen.getByRole("link", { name: "· adopted VM #21" })).toHaveAttribute("href", "/vms/21");
    const authority = screen.getByRole("link", { name: "Authority" }).closest("li")!;
    expect(authority).toHaveTextContent("· adopted");
    expect(authority).toHaveTextContent("no worker: what it runs goes down unmanaged");
    const created = screen.getByRole("link", { name: "lattice-vm-23" }).closest("li")!;
    expect(created).not.toHaveTextContent("adopted");
    expect(section).toHaveTextContent("web");
  });
});

describe("PatchPlanModal ephemeral volumes (APL-1376)", () => {
  it("shows the move note with the volumes recreated empty, and the API's specific blockers verbatim", async () => {
    planOne.mockImplementation(() => {
      const p = plans(true);
      const w = p.plans[0].plan.workers![0];
      w.stacks = [
        { ...(w.stacks![0] as object), name: "monitor", stack_id: 3, ephemeral_volumes: ["spool", "cache"], move_note: "moves (ephemeral volumes recreated empty)" } as never,
        { stack_id: 4, name: "files", movable: false, will_move: false, targets: [], ephemeral_volumes: ["tmp"],
          reasons: ["named volumes: data", "service app bind-mounts /srv/files (bind mounts never move)"] } as never,
      ];
      return Promise.resolve({ success: true, data: p });
    });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    expect(screen.getAllByText("· moves (ephemeral volumes recreated empty): spool, cache")).toHaveLength(2);
    expect(screen.getByLabelText("Moves for sterling")).toHaveTextContent("monitor: w1 → w9 · moves (ephemeral volumes recreated empty): spool, cache");
    const files = screen.getByRole("link", { name: "files" }).closest("li")!;
    expect(files).toHaveTextContent("named volumes: data; service app bind-mounts /srv/files (bind mounts never move)");
    expect(files).toHaveTextContent("ephemeral (recreated empty on a move): tmp");
  });
});
