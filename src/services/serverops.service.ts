import type { ServerOperation, ServerOpKind, ServerOpPlans } from "@/types";
import { fetchApi } from "./api.service";

// Server patch / rearm (APL-931). Plans and runs are session-admin only
// (the API answers 4031 to API tokens); reads are open to any signed-in role.
// A run's 409 keeps data.refusals in ApiError.data.

/** moveStateless plans a run that moves the stateless stacks off first (will_move / move_target per stack). */
export const reqPlanServerOp = (serverID: number, kind: ServerOpKind, moveStateless = false) =>
    fetchApi<ServerOpPlans>({ method: "POST", url: `/admin/servers/${serverID}/${kind}/plan`, data: moveStateless ? { move_stateless: true } : undefined });

export const reqPlanRollingPatch = (serverIDs: number[], moveStateless = false) =>
    fetchApi<ServerOpPlans>({ method: "POST", url: "/admin/servers/patch/plan", data: moveStateless ? { server_ids: serverIDs, move_stateless: true } : { server_ids: serverIDs } });

export const reqRunServerOp = (serverID: number, kind: ServerOpKind, body: { plan_id: string; confirm_name: string; ack_unmanaged_vms?: boolean; move_stateless?: boolean }) =>
    fetchApi<{ operation: ServerOperation; rolling_id?: string }>({ method: "POST", url: `/admin/servers/${serverID}/${kind}`, data: body });

/** confirm_names in plan order. */
export const reqRunRollingPatch = (body: { rolling_id: string; confirm_names: string[]; ack_unmanaged_vms?: boolean; move_stateless?: boolean }) =>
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
