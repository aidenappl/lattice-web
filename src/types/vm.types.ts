// Worker VMs Lattice creates on servers (APL-930) and the agent controls
// around them (APL-929). Shapes follow lattice-api's structs/VM.struct.go,
// routers/vm_service.go, routers/vm_fit.go and HandleVMAgentControls.

export type VMTokenRotation = "pending" | "rotated" | "unsupported" | "failed";

export type VMStatus = "pending" | "provisioning" | "online" | "failed" | "stopped" | "destroying" | "destroyed";

export type VMSpec = { vcpu: number; ram_mb: number; disk_gb: number };

export type VMPreset = VMSpec & { name: string };

/** One host_job_status the API recorded, in order. */
export type VMStepRecord = { job_id: string; op: string; step?: string; status: string; error?: string; at: string };

export type VM = {
    id: number;
    server_id: number;
    worker_id: number | null;
    name: string;
    image: string;
    vcpu: number;
    ram_mb: number;
    disk_gb: number;
    mac: string;
    ip: string | null;
    unifi_reservation: string | null;
    hv_id: string | null;
    status: VMStatus | string;
    step: string | null;
    steps: VMStepRecord[] | null;
    job_id: string | null;
    attempt: number;
    error: string | null;
    drift: string | null;
    console_tail: string | null;
    pending_spec: Partial<VMSpec> | null;
    created_by_user_id: number | null;
    created_by_token_id: number | null;
    agent_session: string | null;
    reason: string | null;
    ref: string | null;
    plan_id: string;
    provisioning_at: string | null;
    online_at: string | null;
    destroyed_at: string | null;
    failed_at: string | null;
    /**
     * Seed-token rotation after the runner joined (APL-930): null before the
     * join; pending, rotated (seed token revoked), unsupported (the runner
     * lacks token_rotate) or failed (seed token still valid).
     */
    token_rotation?: VMTokenRotation | null;
    token_rotated_at?: string | null;
    /**
     * created (Lattice built it) or adopted (an existing Hyper-V VM brought
     * under management, APL-1369): adopted VMs are never resized, retried or
     * destroyed (4115 vm_adopted), only started, stopped and released.
     * Missing from APIs before v1.20.0: treat as created.
     */
    origin?: VMOrigin | string;
    /** Why a destroyed VM is gone: "released" or "adopt failed" for adopted ones. */
    destroy_reason?: string | null;
    updated_at: string;
    created_at: string;
};

export type VMOrigin = "created" | "adopted";

/** POST /admin/servers/{id}/vms/{hv_id}/adopt (session admin). */
export type VMAdoptRequest = { worker_id?: number; reason: string };

/**
 * How adopt chose the worker: explicit (worker_id sent), ip (a guest IP is
 * exactly one free worker's ip_address), name (the normalised VM name is
 * one free worker's name or hostname label), none or ambiguous.
 */
export type AdoptMatchBy = "explicit" | "ip" | "name" | "none" | "ambiguous";

export type AdoptWorkerMatch = { worker_id: number | null; by: AdoptMatchBy | string; candidates?: number[] };

/** Adopt's answer: 201 with done true once the host answered, 202 with done false while it hasn't. */
export type VMAdoptResult = { vm: VM; worker_match: AdoptWorkerMatch; done: boolean; revived: boolean };

export type VMFit = "fits" | "fits_overcommit" | "no_fit";

export type VMFitStoppedVM = { name: string; hv_id: string; memory_mb: number; vcpus: number; managed: boolean };

export type VMFitDetail = {
    fit: VMFit;
    vcpu_budget: number;
    vcpu_allocated: number;
    vcpu_free: number;
    memory_free_mb: number;
    disk_free_gb: number | null;
    reasons?: string[];
    shrink_to?: VMSpec;
    stopped_vms?: VMFitStoppedVM[];
};

export type VMPlacementOption = { server_id: number; server_name: string; fit: VMFit };

export type VMPlanRequest = {
    server_id: number | "auto";
    image: string;
    preset?: string;
    name?: string;
} & Partial<VMSpec>;

export type VMPlan = {
    /** null when it doesn't fit: nothing is reserved. */
    plan_id: string | null;
    fit: VMFit;
    placement: VMPlacementOption | null;
    detail: VMFitDetail;
    alternatives: { shrink_to?: VMSpec; servers?: VMPlacementOption[]; stopped_vms?: VMFitStoppedVM[] };
    spec: VMSpec & { server_id: number; image: string; name?: string };
    expires_at: string | null;
};

export type VMCreateRequest = { plan_id: string; reason: string; ref?: string };

export type AgentProvisioning = {
    enabled: boolean;
    host_share: number;
    circuit_open: boolean;
    circuit_until?: string;
    limits: { creates_per_hour: number; circuit_failures: number; circuit_window_s: number };
};

export type VMQuota = {
    token_id: number;
    max_vms: number;
    max_vcpu: number;
    max_ram_mb: number;
    max_disk_gb: number;
    /** null: any image. */
    allowed_images: string[] | null;
    allow_overcommit: boolean;
    /** true while the token has no saved quota (the defaults apply). */
    default: boolean;
    updated_by: number | null;
    updated_at: string;
    used: { vms: number; vcpu: number; ram_mb: number; disk_gb: number };
};

export type VMQuotaInput = Pick<VMQuota, "max_vms" | "max_vcpu" | "max_ram_mb" | "max_disk_gb" | "allowed_images" | "allow_overcommit">;
