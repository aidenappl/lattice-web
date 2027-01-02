import type { ServerOperation, ServerOpKind, ServerOpPlanFlags, ServerOpPlans } from "@/types";
import { fetchApi } from "./api.service";

// Server patch / rearm (APL-931). Plans and runs are session-admin only
// (the API answers 4031 to API tokens); reads are open to any signed-in role.
// A run's 409 keeps data.refusals in ApiError.data.

/**
 * Planning asks the host and sizes every stack (APL-1389), which can take far
 * longer than the client's default 10 s: on Sterling with lattice-api v1.22.0
 * it took 17-21 s. A plan request waits this long instead.
 */
export const PLAN_TIMEOUT_MS = 90_000;

/** The flags that are set, as body fields (the API reads a missing one as false). */
export function planFlagsBody(flags: ServerOpPlanFlags): ServerOpPlanFlags {
    return { ...(flags.move_stateless ? { move_stateless: true } : {}), ...(flags.accept_stateful_downtime ? { accept_stateful_downtime: true } : {}) };
}

/**
 * move_stateless plans a run that moves the stateless stacks off first (will_move / move_target per
 * stack); accept_stateful_downtime (APL-1388) lets what can't move go down with the host instead of
 * blocking (downtime[]). No body when neither is set.
 */
export const reqPlanServerOp = (serverID: number, kind: ServerOpKind, flags: ServerOpPlanFlags = {}) => {
    const data = planFlagsBody(flags);
    return fetchApi<ServerOpPlans>({ method: "POST", url: `/admin/servers/${serverID}/${kind}/plan`, data: Object.keys(data).length > 0 ? data : undefined, timeout: PLAN_TIMEOUT_MS });
};

export const reqPlanRollingPatch = (serverIDs: number[], flags: ServerOpPlanFlags = {}) =>
    fetchApi<ServerOpPlans>({ method: "POST", url: "/admin/servers/patch/plan", data: { server_ids: serverIDs, ...planFlagsBody(flags) }, timeout: PLAN_TIMEOUT_MS });

/** accept_stateful_downtime must match the plan's (409 4116 server_plan_mismatch otherwise). */
export const reqRunServerOp = (serverID: number, kind: ServerOpKind, body: { plan_id: string; confirm_name: string; ack_unmanaged_vms?: boolean } & ServerOpPlanFlags) =>
    fetchApi<{ operation: ServerOperation; rolling_id?: string }>({ method: "POST", url: `/admin/servers/${serverID}/${kind}`, data: body });

/** confirm_names in plan order. */
export const reqRunRollingPatch = (body: { rolling_id: string; confirm_names: string[]; ack_unmanaged_vms?: boolean } & ServerOpPlanFlags) =>
    fetchApi<{ operation: ServerOperation; rolling_id?: string }>({ method: "POST", url: "/admin/servers/patch", data: body });

/** Newest first, at most 50. */
export const reqGetServerOperations = (params?: { server_id?: number; status?: string }) =>
    fetchApi<ServerOperation[]>({ method: "GET", url: "/admin/servers/operations", params });

/**
 * Agent self-update and golden-image builds (APL-1024): one host command each,
 * recorded as an operation. Session admin only. A 409's data.reason is
 * module_not_writable, disconnected or busy; a 400 downgrade_refused.
 */
export const reqUpdateServerAgent = (serverID: number, body: { version?: string; allow_downgrade?: boolean } = {}) =>
    fetchApi<ServerOperation>({ method: "POST", url: `/admin/servers/${serverID}/agent/update`, data: body });

/** runner_ref: "latest" (default) or vX.Y.Z. */
export const reqBuildServerImage = (serverID: number, body: { image: string; runner_ref?: string }) =>
    fetchApi<ServerOperation>({ method: "POST", url: `/admin/servers/${serverID}/images/build`, data: body });

export const reqGetServerOperation = (id: number) => fetchApi<ServerOperation>({ method: "GET", url: `/admin/servers/operations/${id}` });
