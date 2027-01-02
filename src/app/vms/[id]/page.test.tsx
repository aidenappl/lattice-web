import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { VM } from "@/types";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "31" }), useRouter: () => ({ push: vi.fn() }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("@/store/hooks", () => ({ useUser: () => ({ id: 1, name: "Aiden", role: "admin" }) }));
vi.mock("@/hooks/useAdminSocket", () => ({ useAdminSocket: () => {} }));
vi.mock("@/services/servers.service", () => ({ reqGetServer: () => Promise.resolve({ success: true, data: { server: { id: 7, name: "sterling" } } }) }));
const getVM = vi.fn();
const release = vi.fn();
vi.mock("@/services/vms.service", () => ({
  reqGetVM: (...a: unknown[]) => getVM(...a),
  reqReleaseVM: (...a: unknown[]) => release(...a),
  reqDestroyVM: vi.fn(), reqResizeVM: vi.fn(), reqRetryVM: vi.fn(), reqStartVM: vi.fn(), reqStopVM: vi.fn(),
}));

import VMDetailPage from "./page";

function vm(o: Partial<VM> = {}): VM {
  return {
    id: 31, server_id: 7, worker_id: 4, name: "APLB Worker 1", image: "adopted", vcpu: 4, ram_mb: 8192, disk_gb: 100, mac: "00:15:5d:0a:0b:0c", ip: "10.15.10.41",
    unifi_reservation: null, hv_id: "5f0c1c8e-2b8a-4c7e-9d6e-0a1b2c3d4e5f", status: "online", step: "adopted", steps: null, job_id: null, attempt: 0, error: null,
    drift: null, console_tail: null, pending_spec: null, created_by_user_id: 1, created_by_token_id: null, agent_session: null, reason: "hand-built", ref: null,
    plan_id: "p", provisioning_at: null, online_at: null, destroyed_at: null, failed_at: null, origin: "adopted", destroy_reason: null,
    updated_at: "2027-01-01T00:00:00Z", created_at: "2027-01-01T00:00:00Z", ...o,
  };
}

beforeEach(() => {
  getVM.mockReset();
  release.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe("VM detail, adopted VM (APL-1369)", () => {
  it("shows the origin, hides Resize and Destroy and offers Release", async () => {
    getVM.mockResolvedValue({ success: true, data: vm() });
    render(<VMDetailPage />);
    await screen.findByText("adopted by Aiden");
    expect(screen.getByText("Origin").nextSibling).toHaveTextContent("adopted");
    expect(screen.queryByText("Image")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resize" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Destroy" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByText("Provisioning")).toBeNull();
  });

  it("confirms Release, saying the Hyper-V VM is untouched, and sends the reason", async () => {
    getVM.mockResolvedValue({ success: true, data: vm() });
    release.mockResolvedValue({ success: true, status: 200, data: vm({ status: "destroyed", destroy_reason: "released", destroyed_at: "2027-01-01T01:00:00Z" }) });
    render(<VMDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Release" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("The Hyper-V VM is untouched");
    expect(dialog).toHaveTextContent("Its worker #4 stays");
    fireEvent.change(screen.getByLabelText("Reason (optional)"), { target: { value: " done " } });
    fireEvent.click(screen.getByRole("button", { name: "Release VM" }));
    await waitFor(() => expect(release).toHaveBeenCalledWith(31, { reason: "done" }));
    expect(toast.success).toHaveBeenCalledWith("Released: Lattice no longer manages this VM");
    expect(await screen.findByText("Released")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
  });

  it("says a 202 release is waiting for the host, and words a refusal", async () => {
    getVM.mockResolvedValue({ success: true, data: vm() });
    release.mockResolvedValueOnce({ success: true, status: 202, data: vm() });
    render(<VMDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Release VM" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Release sent; waiting for the host"));
    expect(release).toHaveBeenCalledWith(31, {});
  });

  it("shows no Release while the adopt is pending, and keeps Destroy for created VMs", async () => {
    getVM.mockResolvedValue({ success: true, data: vm({ status: "pending", step: "adopting" }) });
    const { unmount } = render(<VMDetailPage />);
    expect(await screen.findByText(/Waiting for lattice-host to add the lattice-vm:31 marker/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByText("Provisioning")).toBeNull();
    unmount();

    getVM.mockResolvedValue({ success: true, data: vm({ origin: "created", image: "ubuntu-2404" }) });
    render(<VMDetailPage />);
    expect(await screen.findByRole("button", { name: "Destroy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resize" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
  });
});
