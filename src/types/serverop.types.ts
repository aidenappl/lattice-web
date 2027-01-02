// Server patch / licence rearm operations (APL-931). Shapes follow
// lattice-api's routers/server_patch_plan.go, routers/HandleServerOps.router.go
// and query/server_operations.query.go. Agent updates and image builds
// (APL-1024, routers/server_tracked_ops.go) are operations too.

/** Kinds with a plan and a typed confirmation. */
export type ServerOpKind = "patch" | "rearm";

/** One host command the API tracks as an operation (no plan, no maintenance). */
export type TrackedOpKind = "agent_update" | "image_build";

export type AnyServerOpKind = ServerOpKind | TrackedOpKind;

export type ServerOpStatus =
    | "planned" | "queued" | "running" | "succeeded" | "failed" | "failed_blocked"
    | "failed_host_unreachable" | "failed_vms_not_back" | "failed_verification" | "cancelled" | "interrupted";

export type PlanUpdate = { id: string; title: string; classification: string; severity: string | null; size_bytes: number; reboot_required: boolean };

/**
 * free_memory_mb: the worker's latest metrics, omitted when it reported none (move_stateless).
 * remaining_free_mb (move_target only, APL-1389): what it has left after this stack and the ones
 * the plan assigned to it before (largest first).
 */
export type PlanTarget = { worker_id: number; worker_name: string; server_id: number | null; in_rolling_set?: boolean; free_memory_mb?: number; remaining_free_mb?: number };

/** Where a stack's memory estimate comes from (APL-1389): compose limits, recent container usage, or the 512 MB default. */
export type MemoryEstimateSource = "limits" | "stats" | "default";

/**
 * A move_stateless plan's target and what it takes (APL-1389): reserved_mb by earlier servers of
 * the same rolling plan, assigned_mb by this plan; remaining_free_mb is what is left.
 */
export type PlanMoveTarget = {
    worker_id: number;
    worker_name: string;
    server_id: number | null;
    /** null when the worker reports no free memory (then nothing is placed there). */
    free_memory_mb: number | null;
    reserved_mb: number;
    assigned_mb: number;
    remaining_free_mb: number | null;
    stacks: string[] | null;
};

/**
 * Something that stays on the server and goes down with it (APL-1388): a stack that won't move or a
 * managed database. Without accept_stateful_downtime each one also blocks the plan.
 */
export type PlanDowntimeItem = { kind: "stack" | "database" | string; name: string; stack_id?: number; worker_id: number; worker: string; why: string };

export type PlanStack = {
    stack_id: number;
    name: string;
    worker_id: number;
    movable: boolean;
    reasons?: string[];
    targets: PlanTarget[] | null;
    only_targets_in_rolling_set?: boolean;
    /** move_stateless plans: the run moves this stack to move_target before maintenance. */
    will_move?: boolean;
    move_target?: PlanTarget | null;
    /**
     * Named volumes recreated empty when the stack moves (APL-1376, lattice-api v1.21.0: monitor
     * spools, caches); they don't block a move. [] when none; missing from older APIs.
     */
    ephemeral_volumes?: string[] | null;
    /** "moves (ephemeral volumes recreated empty)" when it will move with ephemeral volumes. */
    move_note?: string;
    /** The stack's memory need in MB (APL-1389, move_stateless placement) and where it comes from. */
    memory_estimate_mb?: number;
    memory_estimate_source?: MemoryEstimateSource | string;
};

export type PlanWorker = { worker_id: number; name: string; connected: boolean; vm_id?: number; stacks: PlanStack[] | null; databases: string[] | null };

/** origin (APL-1369): created or adopted; both go down and come back the same way. */
export type PlanVM = { vm_id: number; name: string; status: string; state: string; running: boolean; worker_id: number | null; origin?: string };

export type PlanUnmanagedVM = { hv_id: string; name: string; state: string; running: boolean };

export type PlanEstimate = { vm_shutdown_s: number; install_s: number; reboot_s: number; vm_start_s: number; total_s: number };

export type PlanLicence = { name: string; status: string; eval: boolean; expires_at: string | null; rearms_remaining: number | null };

export type ServerOpPlan = {
    kind: ServerOpKind;
    move_stateless?: boolean;
    server_id: number;
    server_name: string;
    updates: PlanUpdate[] | null;
    reboot_required: boolean;
    licence?: PlanLicence | null;
    managed_vms: PlanVM[] | null;
    workers: PlanWorker[] | null;
    /** Adopted VMs with no worker (APL-1369): what they run goes down unmanaged. Their workers, when bound, are in workers. */
    going_down_vms?: string[] | null;
    unmanaged_vms: PlanUnmanagedVM[] | null;
    requires_unmanaged_ack: boolean;
    /** APL-1389: each move target with what earlier servers and this plan take from it. */
    move_targets?: PlanMoveTarget[] | null;
    /** APL-1388: planned with accept_stateful_downtime, so downtime[] items don't block. */
    accept_stateful_downtime?: boolean;
    /** True when downtime[] isn't empty, whatever the flag. */
    requires_downtime_ack?: boolean;
    downtime?: PlanDowntimeItem[] | null;
    blockers: string[] | null;
    ready: boolean;
    estimated_downtime: PlanEstimate;
};

export type ServerOpPlanEntry = { plan_id: string; operation_id: number; server_id: number; expires_at: string; plan: ServerOpPlan };

/** POST …/patch/plan, …/rearm/plan, /servers/patch/plan (rolling: rolling_id set, plans in run order). */
export type ServerOpPlans = { kind: ServerOpKind; plans: ServerOpPlanEntry[]; rolling_id?: string; move_stateless?: boolean; accept_stateful_downtime?: boolean };

/** Plan options, sent only when true; a run must send the same accept_stateful_downtime (else 4116). */
export type ServerOpPlanFlags = { move_stateless?: boolean; accept_stateful_downtime?: boolean };

/** An agent update's or image build's plan: what was asked. */
export type TrackedOpPlan = { version?: string; from_version?: string | null; allow_downgrade?: boolean; image?: string; runner_ref?: string };

export type ServerOpStep = { step: string; status: "started" | "ok" | "failed" | "skipped" | string; detail?: Record<string, unknown>; at: string };

export type ServerOperation = {
    id: number;
    plan_id: string;
    kind: AnyServerOpKind | string;
    server_id: number;
    rolling_id: string | null;
    rolling_index: number | null;
    status: ServerOpStatus | string;
    step: string | null;
    steps: ServerOpStep[] | null;
    /** A ServerOpPlan for patch and rearm, a TrackedOpPlan for agent updates and image builds. */
    plan: ServerOpPlan | TrackedOpPlan | null;
    report: Record<string, unknown> | null;
    error: string | null;
    job_id: string | null;
    ack_unmanaged_vms: boolean;
    /** The run moves stateless stacks first (move_stacks step). */
    move_stateless?: boolean;
    /** Planned with accept_stateful_downtime (APL-1388): a run must send the same value. */
    accept_stateful_downtime?: boolean;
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
    /** APL-1388: what would go down now; a run refuses anything not in its plan's downtime[]. */
    requires_downtime_ack?: boolean;
    downtime?: PlanDowntimeItem[] | null;
};
