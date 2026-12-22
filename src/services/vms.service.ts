import type { AgentProvisioning, VM, VMCreateRequest, VMPlan, VMPlanRequest, VMPreset, VMQuota, VMQuotaInput, VMSpec } from "@/types";
import { fetchApi } from "./api.service";

// Worker VMs (APL-930). Plan needs editor; create, start, stop, resize, retry
// and destroy need admin. Failures keep the API's `data` (destroy's 409 lists
// the stacks still on the worker).

export const reqGetVMPresets = () => fetchApi<VMPreset[]>({ method: "GET", url: "/admin/vms/presets" });

export const reqGetVMs = (params?: { server_id?: number; status?: string; include_destroyed?: boolean }) =>
    fetchApi<VM[]>({
        method: "GET",
        url: "/admin/vms",
        params: params && { ...params, include_destroyed: params.include_destroyed ? "true" : undefined },
    });

export const reqGetVM = (id: number) => fetchApi<VM>({ method: "GET", url: `/admin/vms/${id}` });

export const reqPlanVM = (data: VMPlanRequest) => fetchApi<VMPlan>({ method: "POST", url: "/admin/vms/plan", data });

/** Idempotent on plan_id: a repeat returns the VM already created. */
export const reqCreateVM = (data: VMCreateRequest) => fetchApi<VM>({ method: "POST", url: "/admin/vms", data });

export const reqStartVM = (id: number) => fetchApi<VM>({ method: "POST", url: `/admin/vms/${id}/start` });

export const reqStopVM = (id: number, body: { force?: boolean; timeout_s?: number } = {}) =>
    fetchApi<VM>({ method: "POST", url: `/admin/vms/${id}/stop`, data: body });

/** Omitted fields stay as they are. */
export const reqResizeVM = (id: number, spec: Partial<VMSpec>) => fetchApi<VM>({ method: "POST", url: `/admin/vms/${id}/resize`, data: spec });

export const reqRetryVM = (id: number) => fetchApi<VM>({ method: "POST", url: `/admin/vms/${id}/retry` });

export const reqDestroyVM = (id: number) => fetchApi<VM>({ method: "DELETE", url: `/admin/vms/${id}` });

// Agent controls (APL-929): reads need admin, writes a signed-in admin
// (RequireSessionAdmin, 4031 for API tokens).

export const reqGetAgentProvisioning = () =>
    fetchApi<AgentProvisioning>({ method: "GET", url: "/admin/settings/vm-agent-provisioning" });

export const reqSetAgentProvisioning = (body: { enabled: boolean; host_share?: number }) =>
    fetchApi<AgentProvisioning>({ method: "PUT", url: "/admin/settings/vm-agent-provisioning", data: body });

export const reqSetServerAgentProvisioning = (serverID: number, enabled: boolean) =>
    fetchApi<{ server_id: number; agent_provisioning_enabled: boolean }>({
        method: "PUT",
        url: `/admin/servers/${serverID}/agent-provisioning`,
        data: { enabled },
    });

export const reqGetVMQuota = (tokenID: number) => fetchApi<VMQuota>({ method: "GET", url: `/admin/api-tokens/${tokenID}/vm-quota` });

/** Replaces the quota; returns it with current usage. */
export const reqSetVMQuota = (tokenID: number, quota: VMQuotaInput) =>
    fetchApi<VMQuota>({ method: "PUT", url: `/admin/api-tokens/${tokenID}/vm-quota`, data: quota });
