import type { ServerOperation, ServerOpKind, ServerOpPlans } from "@/types";
import { fetchApi } from "./api.service";

// Server patch / rearm (APL-931). Plans and runs are session-admin only
// (the API answers 4031 to API tokens); reads are open to any signed-in role.
// A run's 409 keeps data.refusals in ApiError.data.

export const reqPlanServerOp = (serverID: number, kind: ServerOpKind) =>
    fetchApi<ServerOpPlans>({ method: "POST", url: `/admin/servers/${serverID}/${kind}/plan` });

export const reqPlanRollingPatch = (serverIDs: number[]) =>
    fetchApi<ServerOpPlans>({ method: "POST", url: "/admin/servers/patch/plan", data: { server_ids: serverIDs } });

export const reqRunServerOp = (serverID: number, kind: ServerOpKind, body: { plan_id: string; confirm_name: string; ack_unmanaged_vms?: boolean }) =>
    fetchApi<{ operation: ServerOperation; rolling_id?: string }>({ method: "POST", url: `/admin/servers/${serverID}/${kind}`, data: body });

/** confirm_names in plan order. */
export const reqRunRollingPatch = (body: { rolling_id: string; confirm_names: string[]; ack_unmanaged_vms?: boolean }) =>
    fetchApi<{ operation: ServerOperation; rolling_id?: string }>({ method: "POST", url: "/admin/servers/patch", data: body });

/** Newest first, at most 50. */
export const reqGetServerOperations = (params?: { server_id?: number; status?: string }) =>
    fetchApi<ServerOperation[]>({ method: "GET", url: "/admin/servers/operations", params });

export const reqGetServerOperation = (id: number) => fetchApi<ServerOperation>({ method: "GET", url: `/admin/servers/operations/${id}` });
