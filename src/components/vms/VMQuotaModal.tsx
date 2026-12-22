"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import type { ApiToken, VMQuota, VMQuotaInput } from "@/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reqGetVMQuota, reqSetVMQuota } from "@/services/vms.service";
import { formatMB } from "@/lib/servers";
import { vmErrorMessage } from "@/lib/vms";

/**
 * One API token's VM quota (APL-929): how many VMs, vCPU, RAM and disk its
 * live VMs may hold, which images and whether it may overcommit CPU. Admin
 * only; saving needs a browser session, so no token can raise its own.
 */
export function VMQuotaModal({ token, onClose }: { token: ApiToken | null; onClose: () => void }) {
  const [quota, setQuota] = useState<VMQuota | null>(null);
  const [form, setForm] = useState<VMQuotaInput | null>(null);
  const [images, setImages] = useState("");
  const [saving, setSaving] = useState(false);
  const tokenID = token?.id;

  useEffect(() => {
    if (tokenID == null) return;
    let live = true;
    void reqGetVMQuota(tokenID).then((res) => {
      if (!live) return;
      if (res.success) {
        setQuota(res.data);
        setForm({
          max_vms: res.data.max_vms, max_vcpu: res.data.max_vcpu, max_ram_mb: res.data.max_ram_mb, max_disk_gb: res.data.max_disk_gb,
          allowed_images: res.data.allowed_images, allow_overcommit: res.data.allow_overcommit,
        });
        setImages((res.data.allowed_images ?? []).join(", "));
      } else toast.error(vmErrorMessage(res));
    });
    return () => {
      live = false;
    };
  }, [tokenID]);

  const close = () => {
    setQuota(null);
    setForm(null);
    onClose();
  };

  const save = async () => {
    if (!token || !form) return;
    const list = images.split(",").map((s) => s.trim()).filter(Boolean);
    setSaving(true);
    const res = await reqSetVMQuota(token.id, { ...form, allowed_images: list.length ? list : null });
    setSaving(false);
    if (res.success) {
      toast.success("Quota saved");
      close();
    } else toast.error(vmErrorMessage(res));
  };

  const num = (k: keyof Pick<VMQuotaInput, "max_vms" | "max_vcpu" | "max_ram_mb" | "max_disk_gb">) => ({
    value: form ? form[k] : 0,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => form && setForm({ ...form, [k]: Number(e.target.value) }),
  });

  return (
    <Modal
      open={token !== null}
      onClose={close}
      title={`VM quota · ${token?.name ?? ""}`}
      description="What this token's VMs may hold in total. A yes in chat never raises it; only an admin here can."
      widthClass="max-w-lg"
      footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={saving} disabled={!form} onClick={save}>Save quota</Button></>}
    >
      {!form || !quota ? <div className="text-sm text-muted">Loading…</div> : (
        <div className="space-y-3">
          <div className="text-xs text-secondary">
            In use: {quota.used.vms} VMs · {quota.used.vcpu} vCPU · {formatMB(quota.used.ram_mb)} · {quota.used.disk_gb} GB
            {quota.default && <span className="text-muted"> · defaults apply until saved</span>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input id="q-vms" label="Max VMs (0–100)" type="number" min={0} max={100} {...num("max_vms")} />
            <Input id="q-vcpu" label="Max vCPU" type="number" min={0} max={512} {...num("max_vcpu")} />
            <Input id="q-ram" label="Max RAM (MB)" type="number" min={0} step={1024} {...num("max_ram_mb")} />
            <Input id="q-disk" label="Max disk (GB)" type="number" min={0} {...num("max_disk_gb")} />
          </div>
          <Input id="q-images" label="Allowed images (comma-separated, empty = any)" value={images} onChange={(e) => setImages(e.target.value)} />
          <label className="flex items-center gap-2 text-sm text-secondary">
            <input type="checkbox" checked={form.allow_overcommit} onChange={(e) => setForm({ ...form, allow_overcommit: e.target.checked })} />
            May place VMs that overcommit CPU
          </label>
        </div>
      )}
    </Modal>
  );
}
