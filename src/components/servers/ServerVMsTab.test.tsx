import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ServerVM, VM } from "@/types";

vi.mock("@/components/vms/NewWorkerModal", () => ({ NewWorkerModal: () => null }));
vi.mock("@/components/vms/AdoptVMModal", () => ({
  AdoptVMModal: ({ open, vm }: { open: boolean; vm: ServerVM | null }) => (open ? <div role="dialog">adopting {vm?.name}</div> : null),
}));

import { ServerVMsTab } from "./ServerVMsTab";

const sv = (hv_id: string, name: string, lattice_vm_id: number | null): ServerVM => ({
  hv_id, name, state: "Running", vcpus: 2, startup_mb: 4096, assigned_mb: 4096, lattice_vm_id, managed: lattice_vm_id != null, observed_at: new Date().toISOString(),
});
const row = (id: number, origin: string, status = "online", destroy_reason: string | null = null) => ({ id, origin, status, destroy_reason }) as VM;

const vms = [sv("a", "lattice-vm-10", 10), sv("b", "APLB Worker 1", 11), sv("c", "Authority", null), sv("d", "Geo", 12)];
const lattice = [row(10, "created"), row(11, "adopted"), row(12, "adopted", "destroyed", "adopt failed")];

function cells(name: string) {
  return within(screen.getByRole("cell", { name }).closest("tr")!);
}

describe("ServerVMsTab kinds and adopt (APL-1369)", () => {
  it("labels created and adopted VMs and offers Adopt only where it applies", () => {
    render(<ServerVMsTab vms={vms} live={null} serverID={7} canCreate latticeVMs={lattice} />);
    expect(cells("lattice-vm-10").getByRole("link", { name: "Lattice #10" })).toHaveAttribute("href", "/vms/10");
    expect(cells("APLB Worker 1").getByRole("link", { name: "Adopted #11" })).toHaveAttribute("href", "/vms/11");
    expect(cells("lattice-vm-10").queryByRole("button")).toBeNull();
    expect(cells("APLB Worker 1").queryByRole("button")).toBeNull();
    expect(cells("Authority").getByText("unmanaged · no agent")).toBeInTheDocument();
    expect(cells("Geo").getByRole("link", { name: "Adopted #12 · adopt failed" })).toBeInTheDocument();
    expect(cells("Geo").getByRole("button", { name: "Adopt again Geo" })).toBeEnabled();

    fireEvent.click(cells("Authority").getByRole("button", { name: "Adopt Authority" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("adopting Authority");
  });

  it("disables Adopt with the reason when the host can't adopt", () => {
    render(<ServerVMsTab vms={vms} live={null} serverID={7} canCreate latticeVMs={lattice} adoptBlocked="The host is not connected." />);
    const b = cells("Authority").getByRole("button", { name: "Adopt Authority" });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("title", "The host is not connected.");
    expect(screen.getByText("Adopt is unavailable: The host is not connected.")).toBeInTheDocument();
  });

  it("shows no actions to non-admins", () => {
    render(<ServerVMsTab vms={vms} live={null} serverID={7} canCreate={false} latticeVMs={lattice} />);
    expect(screen.queryByRole("button", { name: /adopt/i })).toBeNull();
  });
});
