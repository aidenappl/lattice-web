"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { reqCreateHostJoinToken } from "@/services/servers.service";
import { installCommand } from "@/lib/servers";
import type { HostJoinToken } from "@/types";

/**
 * Add server: mints a single-use join token (session admin; valid 30 min)
 * and shows the PowerShell to run on the Hyper-V host. The token is shown
 * once and never stored here.
 */
export function JoinTokenModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [token, setToken] = useState<HostJoinToken | null>(null);
  const [busy, setBusy] = useState(false);
  const api = process.env.NEXT_PUBLIC_LATTICE_API ?? "";

  const close = () => {
    setToken(null);
    onClose();
  };

  const create = async () => {
    setBusy(true);
    const res = await reqCreateHostJoinToken();
    setBusy(false);
    if (res.success) setToken(res.data);
    else toast.error(res.error_code === 4031 ? "Join tokens need an admin signed in through the browser" : res.error_message || "Could not create a join token");
  };

  const cmd = token ? installCommand(api, token.token) : "";

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add server"
      description="Enrol a Windows Server Hyper-V host. The agent starts read-only; write modules are enabled on the host itself."
      widthClass="max-w-2xl"
      footer={
        token ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button onClick={create} loading={busy}>Create join token</Button>
          </>
        )
      }
    >
      {!token ? (
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-secondary">
          <li>Create a single-use join token (valid 30 minutes).</li>
          <li>Open PowerShell as Administrator on the host and paste the command.</li>
          <li>The installer downloads lattice-host, enrols it and starts the service. The server appears here within a minute.</li>
        </ol>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="form-label">Run on the host (PowerShell, as Administrator)</p>
            <pre className="text-xs text-primary font-mono whitespace-pre-wrap break-all select-all bg-surface rounded-lg p-3 mt-1 border border-border">
              {cmd}
            </pre>
            <div className="mt-2 flex items-center gap-3">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigator.clipboard.writeText(cmd).then(() => toast.success("Copied"), () => toast.error("Copy failed"))}
              >
                Copy command
              </Button>
              <span className="text-xs text-muted">
                Expires {new Date(token.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Shown once.
              </span>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
