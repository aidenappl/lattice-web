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

type Flags = { move_stateless?: boolean; accept_stateful_downtime?: boolean };

/** A plan with a stateful stack and a database on w1 (APL-1388): they block unless accepted. */
function downtimePlans(flags: Flags = {}): ServerOpPlans {
  const accept = !!flags.accept_stateful_downtime;
  const p = plans(!!flags.move_stateless);
  const plan = p.plans[0].plan;
  plan.workers![0].stacks!.push({ stack_id: 5, name: "files", worker_id: 1, movable: false, reasons: ["named volumes: data"], targets: [] });
  plan.workers![0].databases = ["SNSDB"];
  plan.downtime = [
    { kind: "stack", name: "files", stack_id: 5, worker_id: 1, worker: "w1", why: "named volumes: data" },
    { kind: "database", name: "SNSDB", worker_id: 1, worker: "w1", why: "managed database" },
  ];
  plan.requires_downtime_ack = true;
  plan.accept_stateful_downtime = accept;
  plan.blockers = accept ? [] : ["stack files is on worker w1 and can't be moved automatically (named volumes: data): move it by hand first", "database SNSDB is still on w1"];
  plan.ready = accept;
  p.plans[0].plan_id = accept ? "pa" : "pn";
  return { ...p, ...(accept ? { accept_stateful_downtime: true } : {}) };
}

const acceptBox = () => screen.queryByRole("checkbox", { name: /accept downtime for stateful stacks and databases/i }) as HTMLInputElement | null;

describe("PatchPlanModal accept downtime (APL-1388)", () => {
  beforeEach(() => {
    planOne.mockImplementation((_id: number, _kind: string, flags?: Flags) => Promise.resolve({ success: true, data: downtimePlans(flags) }));
  });

  it("isn't offered when nothing would go down with the host", async () => {
    planOne.mockImplementation((_id: number, _kind: string, flags?: Flags) => Promise.resolve({ success: true, data: plans(!!flags?.move_stateless) }));
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    expect(acceptBox()).toBeNull();
  });

  it("lists what goes down, re-plans with the flag, stops blocking and runs with it", async () => {
    runOne.mockResolvedValue({ success: true, data: { operation: { id: 6 } } });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    expect(acceptBox()!.checked).toBe(false);
    const list = screen.getByLabelText("Goes down with the host");
    expect(list).toHaveTextContent("files on w1: named volumes: data");
    expect(list).toHaveTextContent("database SNSDB on w1: managed database");
    expect(screen.getByText("can't move")).toBeInTheDocument();
    expect(screen.getByText("blocks")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Blockers" })).toHaveTextContent("stack files is on worker w1 and can't be moved automatically (named volumes: data): move it by hand first");

    fireEvent.click(acceptBox()!);
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", { accept_stateful_downtime: true }));
    await screen.findByText("ready");
    expect(acceptBox()!.checked).toBe(true);
    expect(screen.getAllByText("goes down with the host")).toHaveLength(2);
    expect(screen.queryByText("blocks")).toBeNull();
    expect(screen.queryByRole("list", { name: "Blockers" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Type sterling to confirm"), { target: { value: "sterling" } });
    fireEvent.click(screen.getByRole("button", { name: "Patch" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/servers/operations/6"));
    expect(runOne).toHaveBeenCalledWith(1, "patch", { plan_id: "pa", confirm_name: "sterling", ack_unmanaged_vms: false, accept_stateful_downtime: true });
  });

  it("doesn't send the flag when it's off", async () => {
    runOne.mockResolvedValue({ success: true, data: { operation: { id: 7 } } });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    fireEvent.change(screen.getByLabelText("Type sterling to confirm"), { target: { value: "sterling" } });
    fireEvent.click(screen.getByRole("button", { name: "Patch" }));
    await waitFor(() => expect(runOne).toHaveBeenCalled());
    expect(runOne.mock.calls[0][2]).not.toHaveProperty("accept_stateful_downtime");
  });

  it("stays on screen and ticked while the plan with the flag loads", async () => {
    let resolve: (v: unknown) => void = () => {};
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    planOne.mockImplementation(() => new Promise((r) => { resolve = r; }));
    fireEvent.click(acceptBox()!);
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", { accept_stateful_downtime: true }));
    expect(screen.getByText("Planning…")).toBeInTheDocument();
    expect(acceptBox()!.checked).toBe(true);
    fireEvent.click(acceptBox()!);
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", {}));
    resolve({ success: true, data: downtimePlans() });
    await screen.findByLabelText("Plan for sterling");
    expect(acceptBox()!.checked).toBe(false);
  });

  it("resets when the move toggle re-plans", async () => {
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    fireEvent.click(acceptBox()!);
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", { accept_stateful_downtime: true }));
    await screen.findByText("ready");
    fireEvent.click(screen.getByRole("checkbox", { name: /move stateless stacks automatically/i }));
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", { move_stateless: true }));
    await screen.findByText("moves first");
    expect(acceptBox()!.checked).toBe(false);
  });

  it("resets on a re-plan after 4116 server_plan_mismatch, and shows what changed", async () => {
    runOne.mockResolvedValue({ success: false, status: 409, error: "conflict", error_message: "the plan no longer matches: re-plan", error_code: 4116, data: { code: "server_plan_mismatch" } });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    fireEvent.click(acceptBox()!);
    await screen.findByText("ready");
    fireEvent.change(screen.getByLabelText("Type sterling to confirm"), { target: { value: "sterling" } });
    fireEvent.click(screen.getByRole("button", { name: "Patch" }));
    await waitFor(() => expect(runOne).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(planOne).toHaveBeenLastCalledWith(1, "patch", {}));
    const status = await screen.findByText("Plan refreshed: review the changes");
    expect(status.closest("[role=status]")).toHaveTextContent("Now blocked");
    expect(acceptBox()!.checked).toBe(false);
    expect(screen.getByLabelText("Type sterling to confirm")).toHaveValue("");
    expect(screen.getByText("blocked")).toBeInTheDocument();
  });
});

describe("PatchPlanModal run refusal with downtime (APL-1388)", () => {
  it("lists what would go down that the plan didn't accept", async () => {
    runOne.mockResolvedValue({ success: false, status: 409, error: "conflict", error_message: "the run is refused", error_code: 1000, data: { refusals: { sterling: {
      server_id: 1, reason: "stacks or databases would go down that the plan didn't list: re-plan", blockers: [], requires_unmanaged_ack: false, unmanaged_vms: [], workers: [],
      requires_downtime_ack: true, downtime: [{ kind: "database", name: "GEODB", worker_id: 3, worker: "geo-worker", why: "managed database" }] } } } });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    fireEvent.change(screen.getByLabelText("Type sterling to confirm"), { target: { value: "sterling" } });
    fireEvent.click(screen.getByRole("button", { name: "Patch" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("goes down with the host: database GEODB on geo-worker: managed database");
  });
});

describe("PatchPlanModal memory estimates and targets (APL-1389)", () => {
  it("shows each moving stack's estimate, its target's memory left, the targets' totals and no-fit reasons verbatim", async () => {
    planOne.mockImplementation(() => {
      const p = plans(true);
      const plan = p.plans[0].plan;
      const target = { worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192, remaining_free_mb: 6656 };
      plan.workers![0].stacks = [
        { stack_id: 3, name: "web", worker_id: 1, movable: true, will_move: true, targets: [target], move_target: target, memory_estimate_mb: 1536, memory_estimate_source: "limits" },
        { stack_id: 4, name: "renderer", worker_id: 1, movable: false, will_move: false, targets: [], memory_estimate_mb: 2048, memory_estimate_source: "stats",
          reasons: ["no worker on another server has 2048 MB free (the most is 1536 MB on w9)"] },
      ];
      plan.move_targets = [{ worker_id: 9, worker_name: "w9", server_id: 2, free_memory_mb: 8192, reserved_mb: 1024, assigned_mb: 1536, remaining_free_mb: 5632, stacks: ["web"] }];
      plan.blockers = ["stack renderer is on worker w1 and can't be moved automatically (no worker on another server has 2048 MB free (the most is 1536 MB on w9)): move it by hand first"];
      plan.ready = false;
      return Promise.resolve({ success: true, data: p });
    });
    render(<PatchPlanModal open onClose={() => {}} kind="patch" serverIDs={[1]} />);
    await screen.findByLabelText("Plan for sterling");
    const web = screen.getAllByRole("link", { name: "web" })[0].closest("li")!;
    expect(web).toHaveTextContent("needs ~1.5 GB (compose limits)");
    expect(web).toHaveTextContent("→ w9 (8.0 GB free, 6.5 GB left)");
    expect(screen.getByLabelText("Moves for sterling")).toHaveTextContent("web (needs ~1.5 GB (compose limits)): w1 → w9");
    expect(screen.getByLabelText("Move targets for sterling")).toHaveTextContent("w9: 8.0 GB free − 1.0 GB earlier servers − 1.5 GB this plan = 5.5 GB left · web");
    const renderer = screen.getByRole("link", { name: "renderer" }).closest("li")!;
    expect(renderer).toHaveTextContent("can't move · no worker on another server has 2048 MB free (the most is 1536 MB on w9)");
    expect(renderer).not.toHaveTextContent("needs ~");
    expect(screen.getByRole("list", { name: "Blockers" })).toHaveTextContent("(no worker on another server has 2048 MB free (the most is 1536 MB on w9)): move it by hand first");
  });
});
