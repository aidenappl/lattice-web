// Server patch / licence rearm operations (APL-931). Shapes follow
// lattice-api's routers/server_patch_plan.go, routers/HandleServerOps.router.go
// and query/server_operations.query.go.

export type ServerOpKind = "patch" | "rearm";

export type ServerOpStatus =
    | "planned" | "queued" | "running" | "succeeded" | "failed" | "failed_blocked"
    | "failed_host_unreachable" | "failed_vms_not_back" | "failed_verification" | "cancelled" | "interrupted";

export type PlanUpdate = { id: string; title: string; classification: string; severity: string | null; size_bytes: number; reboot_required: boolean };

export type PlanTarget = { worker_id: number; worker_name: string; server_id: number | null; in_rolling_set?: boolean };

export type PlanStack = {
    stack_id: number;
    name: string;
    worker_id: number;
    movable: boolean;
    reasons?: string[];
    targets: PlanTarget[] | null;
    only_targets_in_rolling_set?: boolean;
};

export type PlanWorker = { worker_id: number; name: string; connected: boolean; vm_id?: number; stacks: PlanStack[] | null; databases: string[] | null };

export type PlanVM = { vm_id: number; name: string; status: string; state: string; running: boolean; worker_id: number | null };

export type PlanUnmanagedVM = { hv_id: string; name: string; state: string; running: boolean };

export type PlanEstimate = { vm_shutdown_s: number; install_s: number; reboot_s: number; vm_start_s: number; total_s: number };

export type PlanLicence = { name: string; status: string; eval: boolean; expires_at: string | null; rearms_remaining: number | null };

export type ServerOpPlan = {
    kind: ServerOpKind;
    server_id: number;
    server_name: string;
    updates: PlanUpdate[] | null;
    reboot_required: boolean;
    licence?: PlanLicence | null;
    managed_vms: PlanVM[] | null;
    workers: PlanWorker[] | null;
    unmanaged_vms: PlanUnmanagedVM[] | null;
    requires_unmanaged_ack: boolean;
    blockers: string[] | null;
    ready: boolean;
    estimated_downtime: PlanEstimate;
};

export type ServerOpPlanEntry = { plan_id: string; operation_id: number; server_id: number; expires_at: string; plan: ServerOpPlan };

/** POST …/patch/plan, …/rearm/plan, /servers/patch/plan (rolling: rolling_id set, plans in run order). */
export type ServerOpPlans = { kind: ServerOpKind; plans: ServerOpPlanEntry[]; rolling_id?: string };

export type ServerOpStep = { step: string; status: "started" | "ok" | "failed" | "skipped" | string; detail?: Record<string, unknown>; at: string };

export type ServerOperation = {
    id: number;
    plan_id: string;
    kind: ServerOpKind;
    server_id: number;
    rolling_id: string | null;
    rolling_index: number | null;
    status: ServerOpStatus | string;
    step: string | null;
    steps: ServerOpStep[] | null;
    plan: ServerOpPlan | null;
    report: Record<string, unknown> | null;
    error: string | null;
    job_id: string | null;
    ack_unmanaged_vms: boolean;
    created_by_user_id: number | null;
    expires_at: string;
    started_at: string | null;
    finished_at: string | null;
    updated_at: string;
    created_at: string;
};

/** A run's 409: data.refusals keyed by server name. */
export type ServerOpRefusal = {
    server_id: number;
    reason: string;
    blockers: string[] | null;
    requires_unmanaged_ack: boolean;
    unmanaged_vms: PlanUnmanagedVM[] | null;
    workers: PlanWorker[] | null;
};
