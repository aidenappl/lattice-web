import type {
    Server, ServerDetail, ServerSnapshot, ServerInventoryData, ServerHealthCheck, ServerUpdates, ServerCapacity, ServerVM,
    ServerMetrics, ServerVMMetrics, ServerForecast, ServerAlerts, ServerAlertSnooze, FleetUpdateRow, HostJoinToken,
    UpdateServerRequest, ServerRefreshTarget, MetricsRange,
} from "@/types";
import { fetchApi } from "./api.service";

export const reqGetServers = () => fetchApi<Server[]>({ method: "GET", url: "/admin/servers" });

export const reqGetServer = (id: number) => fetchApi<ServerDetail>({ method: "GET", url: `/admin/servers/${id}` });

/** null data (with a message) until the host has reported. */
export const reqGetServerInventory = (id: number) =>
    fetchApi<ServerSnapshot<ServerInventoryData> | null>({ method: "GET", url: `/admin/servers/${id}/inventory` });

export const reqGetServerHealth = (id: number) => fetchApi<ServerHealthCheck[]>({ method: "GET", url: `/admin/servers/${id}/health` });

export const reqGetServerUpdates = (id: number) => fetchApi<ServerUpdates>({ method: "GET", url: `/admin/servers/${id}/updates` });

export const reqGetServerCapacity = (id: number) => fetchApi<ServerCapacity>({ method: "GET", url: `/admin/servers/${id}/capacity` });

export const reqGetServerVMs = (id: number) => fetchApi<ServerVM[]>({ method: "GET", url: `/admin/servers/${id}/vms` });

export const reqGetServerMetrics = (id: number, range: MetricsRange) =>
    fetchApi<ServerMetrics>({ method: "GET", url: `/admin/servers/${id}/metrics`, params: { range } });

/** hvID "all" returns every VM's rows. */
export const reqGetServerVMMetrics = (id: number, hvID: string, range: MetricsRange) =>
    fetchApi<ServerVMMetrics>({ method: "GET", url: `/admin/servers/${id}/vms/${encodeURIComponent(hvID)}/metrics`, params: { range } });

export const reqGetServerForecast = (id: number) => fetchApi<ServerForecast>({ method: "GET", url: `/admin/servers/${id}/forecast` });

export const reqGetServerAlerts = (id: number) => fetchApi<ServerAlerts>({ method: "GET", url: `/admin/servers/${id}/alerts` });

export const reqGetFleetUpdates = () => fetchApi<FleetUpdateRow[]>({ method: "GET", url: "/admin/updates" });

/** Session admin only: the API refuses API tokens (error_code 4031). The token is shown once. */
export const reqCreateHostJoinToken = () => fetchApi<HostJoinToken>({ method: "POST", url: "/admin/servers/join-tokens" });

/** Session admin only. Send only the fields that changed. */
export const reqUpdateServer = (id: number, data: UpdateServerRequest) =>
    fetchApi<Server>({ method: "PATCH", url: `/admin/servers/${id}`, data });

/** Session admin only. Soft-deletes the server and revokes its host token. */
export const reqDeleteServer = (id: number) => fetchApi<null>({ method: "DELETE", url: `/admin/servers/${id}` });

/** Editor. Asks the agent to report one area now; 409 when not connected. */
export const reqRefreshServer = (id: number, what: ServerRefreshTarget) =>
    fetchApi<{ command_id: string; what: string }>({ method: "POST", url: `/admin/servers/${id}/refresh`, data: { what } });

/** Editor. `until` is ISO, within 14 days. */
export const reqSetServerMaintenance = (id: number, until: string) =>
    fetchApi<{ maintenance_until: string | null }>({ method: "PUT", url: `/admin/servers/${id}/maintenance`, data: { until } });

export const reqEndServerMaintenance = (id: number) =>
    fetchApi<{ maintenance_until: null }>({ method: "DELETE", url: `/admin/servers/${id}/maintenance` });

/** Editor. Give `minutes` (or `until`), ending within 30 days. */
export const reqSnoozeServerAlert = (id: number, data: { event: string; minutes?: number; until?: string; reason?: string }) =>
    fetchApi<ServerAlertSnooze>({ method: "POST", url: `/admin/servers/${id}/snoozes`, data });

export const reqDeleteServerSnooze = (id: number, snoozeID: number) =>
    fetchApi<null>({ method: "DELETE", url: `/admin/servers/${id}/snoozes/${snoozeID}` });
