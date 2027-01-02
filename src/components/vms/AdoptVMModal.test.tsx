import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ServerVM, VM, Worker } from "@/types";
import type { AdminSocketEvent } from "@/hooks/useAdminSocket";

const adopt = vi.fn();
const getVM = vi.fn();
const getVMs = vi.fn();
const getWorkers = vi.fn();
vi.mock("@/services/vms.service", () => ({
  reqAdoptVM: (...a: unknown[]) => adopt(...a),
  reqGetVM: (...a: unknown[]) => getVM(...a),
  reqGetVMs: (...a: unknown[]) => getVMs(...a),
}));
vi.mock("@/services/workers.service", () => ({ reqGetWorkers: (...a: unknown[]) => getWorkers(...a) }));
let socket: ((e: AdminSocketEvent) => void) | null = null;
vi.mock("@/hooks/useAdminSocket", () => ({ useAdminSocket: (fn: (e: AdminSocketEvent) => void) => { socket = fn; } }));

import { AdoptVMModal } from "./AdoptVMModal";

const serverVM: ServerVM = {
  hv_id: "5f0c1c8e-2b8a-4c7e-9d6e-0a1b2c3d4e5f", name: "APLB Worker 1", state: "Running", vcpus: 4, startup_mb: 8192, assigned_mb: 8192,
  lattice_vm_id: null, managed: false, ips: ["10.15.10.41", "fd00::41"], macs: ["00:15:5d:0a:0b:0c"], observed_at: "",
};

function worker(id: number, name: string, ip: string | null, o: Partial<Worker> = {}): Worker {
  return {
    id, name, hostname: `${name}.lan`, ip_address: ip, status: "online", os: null, arch: null, docker_version: null, runner_version: null,
    last_heartbeat_at: null, labels: null, pending_action: null, active: true, inserted_at: "", updated_at: "", ...o,
  };
}

function vm(o: Partial<VM> = {}): VM {
  return { id: 31, server_id: 7, worker_id: 1, name: "APLB Worker 1", status: "online", error: null, origin: "adopted", ...o } as VM;
}

beforeEach(() => {
  socket = null;
  [adopt, getVM, getVMs, getWorkers].forEach((f) => f.mockReset());
  getWorkers.mockResolvedValue({ success: true, data: [worker(1, "worker-1", "10.15.10.41"), worker(2, "worker-2", "10.15.10.42"), worker(3, "busy", "10.15.10.43")] });
  getVMs.mockResolvedValue({ success: true, data: [{ id: 9, worker_id: 3, status: "online" }] });
});

async function openModal(onAdopted = vi.fn()) {
  render(<AdoptVMModal open onClose={() => {}} serverID={7} vm={serverVM} onAdopted={onAdopted} />);
  await screen.findByText(/Match: worker-1 \(matched by IP\)/);
  return onAdopted;
}

describe("AdoptVMModal", () => {
  it("shows the VM's IPs and MACs and preselects the worker matched by IP; taken workers are not offered", async () => {
    await openModal();
    expect(screen.getByText("10.15.10.41, fd00::41")).toBeInTheDocument();
    expect(screen.getByText("00:15:5d:0a:0b:0c")).toBeInTheDocument();
    const select = screen.getByLabelText("Worker") as HTMLSelectElement;
    expect(select.value).toBe("1");
    const options = Array.from(select.options).map((o) => o.textContent);
    expect(options).toEqual(["Let Lattice match (by IP, then name)", "worker-1 · 10.15.10.41 · matched", "worker-2 · 10.15.10.42"]);
  });

  it("needs a reason, then sends the picked worker and shows the adopted outcome", async () => {
    adopt.mockResolvedValue({ success: true, status: 201, data: { vm: vm(), worker_match: { worker_id: 2, by: "explicit" }, done: true, revived: false } });
    const onAdopted = await openModal();
    const button = screen.getByRole("button", { name: "Adopt" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "  hand-built worker  " } });
    fireEvent.click(button);
    await screen.findByText("Adopted as VM #31");
    expect(adopt).toHaveBeenCalledWith(7, serverVM.hv_id, { reason: "hand-built worker", worker_id: 2 });
    expect(screen.getByText("Worker: worker-2 (picked)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open VM #31" })).toHaveAttribute("href", "/vms/31");
    expect(onAdopted).toHaveBeenCalled();
  });

  it("sends no worker_id for Let Lattice match, and follows a 202 until the host answers", async () => {
    adopt.mockResolvedValue({ success: true, status: 202, data: { vm: vm({ status: "pending" }), worker_match: { worker_id: 1, by: "ip" }, done: false, revived: true } });
    getVM.mockResolvedValue({ success: true, data: vm({ status: "stopped" }) });
    await openModal();
    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "auto" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "adopt" } });
    fireEvent.click(screen.getByRole("button", { name: "Adopt" }));
    await screen.findByText("Sent to the host");
    expect(adopt).toHaveBeenCalledWith(7, serverVM.hv_id, { reason: "adopt" });
    expect(Object.keys(adopt.mock.calls[0][2])).toEqual(["reason"]);
    expect(screen.getByText(/worker-1 \(matched by IP\) · reused its earlier record/)).toBeInTheDocument();

    act(() => socket?.({ type: "vm_updated", vm_id: 99 }));
    expect(getVM).not.toHaveBeenCalled();
    act(() => socket?.({ type: "vm_updated", vm_id: 31 }));
    await screen.findByText("Adopted as VM #31");
    expect(getVM).toHaveBeenCalledWith(31);
    expect(screen.getByText(/It is stopped/)).toBeInTheDocument();
  });

  it("words a host refusal inside the dialog", async () => {
    adopt.mockResolvedValue({ success: false, status: 409, error: "", error_code: 1000, error_message: "the host refused vm_adopt: vm_already_adopted", data: { host_error: "vm_already_adopted", other_lattice_vm_id: 4 } });
    await openModal();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Adopt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("another Lattice marker (lattice-vm:4)");
    expect(screen.getByRole("button", { name: "Adopt" })).toBeInTheDocument();
  });

  it("says when the host reports no IPs", async () => {
    render(<AdoptVMModal open onClose={() => {}} serverID={7} vm={{ ...serverVM, ips: null, name: "Nothing" }} />);
    await waitFor(() => expect(screen.getByText(/Match: no worker/)).toBeInTheDocument());
    expect(screen.getByText("not reported (lattice-host before v0.0.18)")).toBeInTheDocument();
    expect((screen.getByLabelText("Worker") as HTMLSelectElement).value).toBe("auto");
  });
});
