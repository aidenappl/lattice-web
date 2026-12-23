import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ServerDetail } from "@/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const update = vi.fn();
const build = vi.fn();
vi.mock("@/services/serverops.service", () => ({
  reqUpdateServerAgent: (...a: unknown[]) => update(...a),
  reqBuildServerImage: (...a: unknown[]) => build(...a),
}));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ServerHostOps } from "./ServerHostOps";

const NOW = Date.parse("2026-12-23T12:00:00Z");

function detail(o: Partial<ServerDetail["server"]> = {}, connected = true): ServerDetail {
  return {
    connected, live: null, capacity: null,
    images: [
      { name: "ubuntu-2404", version: "2026.11.01", os: "ubuntu", path: "D:\\img", sha256: "0123456789abcdef0123", size_bytes: 4 * 1024 ** 3, built_at: new Date(NOW - 40 * 86_400_000).toISOString(), observed_at: "" },
    ],
    server: {
      id: 7, name: "sterling", hostname: "sterling", os_family: null, os_version: null, build: null, ubr: null, edition: null, hypervisor: null,
      agent_version: "v1.3.0", capabilities: null, writable_modules: ["agent.update"], status: "online", last_seen_at: null, cpu_overcommit_ratio: 4,
      ram_reserve_mb: 0, vm_storage_path: null, vm_vswitch: null, maintenance_until: null, updated_at: "", created_at: "", connected,
      agent_latest_version: "v1.4.0", agent_outdated: true, ...o,
    },
  };
}

beforeEach(() => {
  push.mockReset();
  update.mockReset();
  build.mockReset();
});

describe("ServerHostOps", () => {
  it("shows the images with age, stale tag, size and short sha", () => {
    render(<ServerHostOps detail={detail()} canOperate={false} now={NOW} />);
    const table = screen.getByRole("table", { name: "Golden images" });
    expect(table).toHaveTextContent("ubuntu-2404");
    expect(table).toHaveTextContent("40 days ago");
    expect(table).toHaveTextContent("stale");
    expect(table).toHaveTextContent("4.0 GB");
    expect(table).toHaveTextContent("0123456789ab");
    expect(screen.getByText("update available → v1.4.0")).toBeInTheDocument();
  });

  it("hides both buttons from non-admins", () => {
    render(<ServerHostOps detail={detail()} canOperate={false} now={NOW} />);
    expect(screen.queryByRole("button", { name: /update agent/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /build image/i })).toBeNull();
  });

  it("disables a button whose module is not writable, with the reason", () => {
    render(<ServerHostOps detail={detail()} canOperate now={NOW} />);
    const b = screen.getByRole("button", { name: "Build image" });
    expect(b).toBeDisabled();
    expect(b).toHaveAccessibleDescription(/does not allow images\.build/);
    expect(screen.getByRole("button", { name: "Update agent to v1.4.0" })).toBeEnabled();
  });

  it("disables both when the host is disconnected", () => {
    render(<ServerHostOps detail={detail({ writable_modules: ["agent.update", "images.build"] }, false)} canOperate now={NOW} />);
    expect(screen.getByRole("button", { name: /update agent/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Build image" })).toHaveAccessibleDescription(/not connected/);
  });

  it("confirms, then updates and opens the operation", async () => {
    update.mockResolvedValue({ success: true, data: { id: 42 } });
    render(<ServerHostOps detail={detail()} canOperate now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "Update agent to v1.4.0" }));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update agent" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/servers/operations/42"));
    expect(update).toHaveBeenCalledWith(7, { version: "v1.4.0" });
  });

  it("shows a refusal in the dialog", async () => {
    update.mockResolvedValue({ success: false, status: 409, error_code: 1000, error_message: "x", data: { reason: "busy" } });
    render(<ServerHostOps detail={detail()} canOperate now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "Update agent to v1.4.0" }));
    fireEvent.click(screen.getByRole("button", { name: "Update agent" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Another operation/);
    expect(push).not.toHaveBeenCalled();
  });

  it("builds ubuntu-2404 from the latest runner by default", async () => {
    build.mockResolvedValue({ success: true, data: { id: 43 } });
    render(<ServerHostOps detail={detail({ writable_modules: ["images.build"] })} canOperate now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "Build image" }));
    expect(screen.getByLabelText("Runner ref")).toHaveValue("latest");
    const buttons = screen.getAllByRole("button", { name: "Build image" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/servers/operations/43"));
    expect(build).toHaveBeenCalledWith(7, { image: "ubuntu-2404" });
  });

  it("refuses a bad runner ref", () => {
    render(<ServerHostOps detail={detail({ writable_modules: ["images.build"] })} canOperate now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "Build image" }));
    fireEvent.change(screen.getByLabelText("Runner ref"), { target: { value: "main" } });
    const buttons = screen.getAllByRole("button", { name: "Build image" });
    expect(buttons[buttons.length - 1]).toBeDisabled();
  });
});
