export * from "./user.types";
export * from "./worker.types";
export * from "./stack.types";
export * from "./deployment.types";
export * from "./version.types";
export * from "./volume.types";
export * from "./admin.types";
export * from "./network.types";
export * from "./dashboard.types";
export * from "./webhook.types";
export * from "./database.types";
export * from "./automation.types";
export * from "./request.types";

export type SearchResults = {
    workers: { id: number; name: string; hostname: string; status: string }[];
    stacks: { id: number; name: string; description: string | null; status: string }[];
    containers: { id: number; stack_id: number; name: string; image: string; tag: string; status: string }[];
};

export type ApiToken = {
    id: number;
    user_id: number;
    name: string;
    scopes: string | null;
    expires_at: string | null;
    last_used_at: string | null;
    active: boolean;
    updated_at: string;
    inserted_at: string;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export type ApiSuccess<T> = {
    success: true;
    status: number;
    message: string;
    data: T;
};

export type ApiError = {
    success: false;
    status: number;
    error: string;
    error_message: string;
    error_code: number;
    /** The API's structured detail when it sent one (VM refusals, destroy's stack list). */
    data?: unknown;
    /** The X-Request-ID of the failed call (the API's echo, else the one sent). */
    request_id?: string;
};
export * from "./server.types";
export * from "./vm.types";
export * from "./serverop.types";
