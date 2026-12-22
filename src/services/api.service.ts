import { redirectToLogin } from "@/lib/sso";
import { ApiResponse } from "@/types";
import axios, { AxiosError, AxiosRequestConfig, AxiosResponse } from "axios";
import { attachMonitor, monitor, newClientRequestId, sessionFailureLevel } from "./monitor.service";

const BASE_API_URL = process.env.NEXT_PUBLIC_LATTICE_API ?? "";

const axiosApi = axios.create({
    baseURL: BASE_API_URL,
    headers: {
        "Content-Type": "application/json",
    },
    validateStatus: () => true,
    withCredentials: true,
    timeout: 10000,
});

const REQUEST_ID_HEADER = "X-Request-ID";

// Every call carries an X-Request-ID. lattice-api adopts it as its own request
// id, so a browser event (even a timeout that never got a response) joins the
// API's logs for the same request. Kept on config.meta for the Monitor reporter.
axiosApi.interceptors.request.use((config) => {
    const existing = config.headers.get(REQUEST_ID_HEADER);
    const requestId = typeof existing === "string" && existing !== "" ? existing : newClientRequestId();
    config.headers.set(REQUEST_ID_HEADER, requestId);
    config.meta = { ...config.meta, requestId, startTime: Date.now() };
    return config;
});

attachMonitor(axiosApi);

const MAX_GET_RETRIES = 3;

/** Hard navigation to one of this app's own auth landing pages — never a URL from a response. */
function goToAuthPage(path: "/unauthorized" | "/pending") {
    window.location.assign(new URL(path, window.location.origin).toString());
}

const CREDENTIAL_ENDPOINTS = ["/auth/login"];

function isCredentialEndpoint(url: string | undefined): boolean {
    if (!url) return false;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    return CREDENTIAL_ENDPOINTS.includes(path);
}

export const fetchApi = async <T>(
    config: AxiosRequestConfig,
): Promise<ApiResponse<T>> => {
    const isGet = (config.method ?? "GET").toUpperCase() === "GET";
    const maxAttempts = isGet ? MAX_GET_RETRIES : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        // Whether a failure of this attempt is retried below. The Monitor
        // reporter reads the same flags, so only the final failure is reported.
        const canRetry = isGet && attempt < maxAttempts;
        const attemptConfig: AxiosRequestConfig = {
            ...config,
            meta: {
                ...config.meta,
                attempt,
                retryOnNetworkError: canRetry,
                retryOnServerError: canRetry,
            },
        };
        try {
            const response = await executeRequest<T>(attemptConfig, null);

            if (
                response.status === 403 &&
                !response.success &&
                "error_code" in response &&
                response.error_code === 4003 &&
                typeof window !== "undefined"
            ) {
                goToAuthPage("/unauthorized");
                return response;
            }

            if (
                response.status === 403 &&
                !response.success &&
                "error_code" in response &&
                response.error_code === 4004 &&
                typeof window !== "undefined"
            ) {
                goToAuthPage("/pending");
                return response;
            }

            // A 401 from the login endpoint means "wrong password", not "session
            // expired" — refreshing there only fired a pointless /auth/refresh on
            // every failed sign-in.
            if (response.status === 401 && !isCredentialEndpoint(config.url)) {
                const refreshResult = await handle401Response<T>(attemptConfig);
                if (refreshResult) return refreshResult;

                // Refresh failed — the session is genuinely gone. Rather than
                // hard-navigating out of any editor with unsaved work, notify the
                // app so it can warn / open a re-auth prompt, and only fall back
                // to a redirect when nobody handles the event (or we're not
                // already on an auth page, to avoid redirect loops).
                if (typeof window !== "undefined") {
                    const evt = new CustomEvent("lattice:session-expired", {
                        cancelable: true,
                    });
                    const handled = !window.dispatchEvent(evt);
                    const path = window.location.pathname;
                    const onAuthPage =
                        path === "/login" ||
                        path === "/unauthorized" ||
                        path === "/pending";
                    if (!handled && !onAuthPage) {
                        // /login tries a silent SSO sign-in first and
                        // comes back here (return_to) when it succeeds.
                        redirectToLogin();
                    }
                }
                return response;
            }

            // For GET requests, retry on 5xx errors
            if (canRetry && !response.success && response.status >= 500) {
                await new Promise((r) => setTimeout(r, 1000 * attempt));
                continue;
            }

            return response;
        } catch (err: unknown) {
            const status = err instanceof AxiosError ? (err.response?.status ?? 500) : 500;
            const message = err instanceof AxiosError ? err.message : "Request failed unexpectedly";

            // For GET requests, retry on network/5xx errors
            if (canRetry) {
                await new Promise((r) => setTimeout(r, 1000 * attempt));
                continue;
            }

            return {
                success: false,
                status,
                error: "request_failed",
                error_message: message ?? "Request failed unexpectedly",
                error_code: -1,
                request_id: err instanceof AxiosError ? err.config?.meta?.requestId : undefined,
            };
        }
    }

    // Fallback — should not reach here, but satisfies TypeScript
    return {
        success: false,
        status: 500,
        error: "request_failed",
        error_message: "Request failed after retries",
        error_code: -1,
    };
};

// ─── Token refresh ──────────────────────────────────────────────────────────
// Two layers:
//   1. Reactive (401 handler): catches expired tokens on API calls, refreshes,
//      and retries the original request.
//   2. Proactive (activity-aware scheduler): refreshes ~60s before expiry IF
//      the user is actively using the app. If idle, defers until next activity.
//
// Both use the same doRefresh() with a shared singleton promise so concurrent
// callers never fire parallel /auth/refresh requests.

type RefreshResult = { token: string; expiresAt: string | null };

const MAX_REFRESH_ATTEMPTS = 2;

let refreshPromise: Promise<RefreshResult | null> | null = null;

/** The outcome of one /auth/refresh attempt that did not succeed. */
type RefreshFailure = {
    requestId: string;
    status?: number;
    body?: { error?: unknown; error_message?: unknown; error_code?: unknown };
    error?: unknown;
};

/**
 * Reports a refresh that finally failed (after any retry). A 401/403 means the
 * session is genuinely over (or the visitor never signed in) — expected, so
 * info. A 5xx or no response at all means the API could not refresh a session
 * that may still be valid — an error. Anything else (429, other 4xx) is a
 * warning.
 */
const reportRefreshFailure = (f: RefreshFailure, attempts: number): void => {
    if (!monitor) return;
    const level = sessionFailureLevel(f.status);
    const body = f.body ?? {};
    const err = f.error instanceof Error ? f.error : undefined;
    monitor.emit("auth.refresh.failed", level, {
        requestId: f.requestId,
        data: {
            status_code: f.status,
            error: typeof body.error === "string" ? body.error : undefined,
            error_code:
                typeof body.error_code === "number"
                    ? body.error_code
                    : err instanceof AxiosError
                      ? err.code
                      : undefined,
            error_message:
                typeof body.error_message === "string" ? body.error_message : err ? err.message : undefined,
            attempts,
        },
    });
};

const headerString = (headers: unknown, name: string): string | undefined => {
    if (typeof headers !== "object" || headers === null) return undefined;
    const v: unknown = (headers as Record<string, unknown>)[name];
    return typeof v === "string" && v !== "" ? v : undefined;
};

const doRefresh = async (): Promise<RefreshResult | null> => {
    let failure: RefreshFailure | null = null;
    let attempts = 0;
    for (let attempt = 1; attempt <= MAX_REFRESH_ATTEMPTS; attempt++) {
        attempts = attempt;
        // A bare axios call, not axiosApi (whose 401 handling would recurse), so
        // it sets its own X-Request-ID for lattice-api to adopt.
        const requestId = newClientRequestId();
        try {
            const refreshResponse = await axios.post(
                `${BASE_API_URL}/auth/refresh`,
                {},
                {
                    withCredentials: true,
                    validateStatus: () => true,
                    timeout: 10000,
                    headers: { [REQUEST_ID_HEADER]: requestId },
                },
            );

            if (refreshResponse.status === 200 && refreshResponse.data?.success) {
                return {
                    token: refreshResponse.data.data.token as string,
                    expiresAt: (refreshResponse.data.data.expires_at as string) ?? null,
                };
            }

            failure = {
                requestId: headerString(refreshResponse.headers, "x-request-id") ?? requestId,
                status: refreshResponse.status,
                body:
                    typeof refreshResponse.data === "object" && refreshResponse.data !== null
                        ? refreshResponse.data
                        : undefined,
            };

            // Definitive auth failure — don't retry
            if (refreshResponse.status === 401) {
                break;
            }
        } catch (err: unknown) {
            // Network error — retried below
            failure = { requestId, error: err };
        }

        // Transient error (429, 5xx, network) — retry once after a brief pause
        if (attempt < MAX_REFRESH_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 1000));
        }
    }
    if (failure) reportRefreshFailure(failure, attempts);
    return null;
};

/** Shared entry point — deduplicates concurrent refresh calls. */
function getRefreshPromise(): Promise<RefreshResult | null> {
    if (!refreshPromise) {
        refreshPromise = doRefresh().finally(() => {
            refreshPromise = null;
        });
    }
    return refreshPromise;
}

/**
 * Refreshes the session through the same deduplicated path as the 401 handler,
 * for callers that are not axios requests — the admin WebSocket, whose upgrade
 * fails with a bare 1006 once the access cookie has expired in an idle tab.
 * Resolves true when a new token was issued.
 */
export async function refreshSession(): Promise<boolean> {
    const result = await getRefreshPromise();
    if (!result) return false;
    scheduleNextRefresh(result.expiresAt);
    return true;
}

const handle401Response = async <T>(
    originalConfig: AxiosRequestConfig,
): Promise<ApiResponse<T> | null> => {
    const result = await getRefreshPromise();
    if (result) {
        // Reschedule proactive refresh with the new expiry
        scheduleNextRefresh(result.expiresAt);

        // fetchApi returns this response as-is, so a 5xx here is final. A
        // thrown network error still reaches fetchApi's retry loop.
        return await executeRequest<T>(
            {
                ...originalConfig,
                meta: { ...originalConfig.meta, retryOnServerError: false },
            },
            result.token,
        );
    }
    return null;
};

// ─── Activity-aware proactive refresh ───────────────────────────────────────
// Tracks user activity and schedules token refresh relative to expiry.
// Active user → refresh 60s before expiry.
// Idle user   → skip refresh, defer until next interaction.
// Tab return  → check expiry immediately.

const ACTIVITY_THRESHOLD_MS = 5 * 60 * 1000;  // 5 min — user considered "active"
const REFRESH_BEFORE_EXPIRY_MS = 60 * 1000;   // Refresh 60s before token expires
const DEFAULT_TOKEN_LIFETIME_MS = 14 * 60 * 1000; // Fallback if no expires_at
const ACTIVITY_DEBOUNCE_MS = 2000;             // Throttle activity events

let lastUserActivity = 0;
let tokenExpiresAt: number | null = null;
let refreshTimeoutId: ReturnType<typeof setTimeout> | null = null;
let pendingRefreshOnActivity = false;
let activityListenersAttached = false;
let activityThrottleTimer: ReturnType<typeof setTimeout> | null = null;

function isUserActive(): boolean {
    return Date.now() - lastUserActivity < ACTIVITY_THRESHOLD_MS;
}

function onUserActivity() {
    if (activityThrottleTimer) return;
    lastUserActivity = Date.now();
    activityThrottleTimer = setTimeout(() => {
        activityThrottleTimer = null;
    }, ACTIVITY_DEBOUNCE_MS);

    // If we skipped a refresh due to inactivity, do it now
    if (pendingRefreshOnActivity) {
        pendingRefreshOnActivity = false;
        performScheduledRefresh();
    }
}

function attachActivityListeners() {
    if (activityListenersAttached || typeof window === "undefined") return;
    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((e) => window.addEventListener(e, onUserActivity, { passive: true }));
    activityListenersAttached = true;
}

function detachActivityListeners() {
    if (!activityListenersAttached || typeof window === "undefined") return;
    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((e) => window.removeEventListener(e, onUserActivity));
    activityListenersAttached = false;
}

function scheduleNextRefresh(expiresAt?: string | null) {
    if (refreshTimeoutId) {
        clearTimeout(refreshTimeoutId);
        refreshTimeoutId = null;
    }

    if (expiresAt) {
        tokenExpiresAt = new Date(expiresAt).getTime();
    } else if (!tokenExpiresAt) {
        tokenExpiresAt = Date.now() + DEFAULT_TOKEN_LIFETIME_MS;
    }

    const msUntilExpiry = tokenExpiresAt - Date.now();
    const refreshIn = Math.max(5_000, msUntilExpiry - REFRESH_BEFORE_EXPIRY_MS);

    refreshTimeoutId = setTimeout(performScheduledRefresh, refreshIn);
}

async function performScheduledRefresh() {
    refreshTimeoutId = null;

    if (!isUserActive()) {
        // User is idle — defer until they interact again
        pendingRefreshOnActivity = true;
        return;
    }

    const result = await getRefreshPromise();
    if (result) {
        scheduleNextRefresh(result.expiresAt);
    }
    // If refresh failed, the reactive 401 handler catches it on next request
}

async function onVisibilityChange() {
    if (typeof document === "undefined" || document.visibilityState !== "visible") return;
    lastUserActivity = Date.now();

    if (!tokenExpiresAt) return;
    const msUntilExpiry = tokenExpiresAt - Date.now();

    if (msUntilExpiry < REFRESH_BEFORE_EXPIRY_MS) {
        // Token is close to or past expiry — refresh immediately (skip idle check)
        refreshTimeoutId = null;
        const result = await getRefreshPromise();
        if (result) {
            scheduleNextRefresh(result.expiresAt);
        } else if (msUntilExpiry <= 0) {
            // Token is fully expired and refresh failed — redirect to login
            if (typeof window !== "undefined") {
                redirectToLogin();
            }
        }
    }
}

export function startProactiveRefresh() {
    lastUserActivity = Date.now();
    pendingRefreshOnActivity = false;
    attachActivityListeners();
    scheduleNextRefresh();

    if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
    }
}

export function stopProactiveRefresh() {
    if (refreshTimeoutId) {
        clearTimeout(refreshTimeoutId);
        refreshTimeoutId = null;
    }
    if (activityThrottleTimer) {
        clearTimeout(activityThrottleTimer);
        activityThrottleTimer = null;
    }
    pendingRefreshOnActivity = false;
    tokenExpiresAt = null;
    detachActivityListeners();
    if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
    }
}

// ─── CSRF ───────────────────────────────────────────────────────────────────

function getCSRFToken(): string {
    if (typeof document === "undefined") return "";
    const match = document.cookie.match(/(?:^|;\s*)lattice-csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : "";
}

const executeRequest = async <T>(
    config: AxiosRequestConfig,
    token: string | null,
): Promise<ApiResponse<T>> => {
    const method = (config.method ?? "GET").toUpperCase();
    const needsCsrf = method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";

    const requestConfig: AxiosRequestConfig = {
        ...config,
        headers: {
            ...config.headers,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(needsCsrf ? { "X-CSRF-Token": getCSRFToken() } : {}),
        },
    };

    const response: AxiosResponse = await axiosApi.request(requestConfig);

    if (response.data?.success) {
        return {
            success: true,
            status: response.status,
            message: response.data.message,
            data: response.data.data as T,
        };
    }

    // A 2xx response with an empty/absent body is a success (e.g. a 204 from a
    // DELETE, or a handler that returns no envelope). lattice-api normally wraps
    // every response in { success, ... }, but empty-body 2xx must not be treated
    // as a failure just because there is no `success` flag to read.
    const isEmptyBody =
        response.data == null ||
        response.data === "" ||
        (typeof response.data === "object" &&
            Object.keys(response.data).length === 0);
    if (response.status >= 200 && response.status < 300 && isEmptyBody) {
        return {
            success: true,
            status: response.status,
            message: "OK",
            data: undefined as T,
        };
    }

    const echoedId: unknown = response.headers?.["x-request-id"];
    return {
        success: false,
        status: response.status,
        error: response.data?.error ?? "unknown_error",
        error_message: response.data?.error_message ?? "An unexpected error occurred",
        error_code: response.data?.error_code ?? 0,
        ...(response.data?.data !== undefined ? { data: response.data.data } : {}),
        request_id: typeof echoedId === "string" && echoedId !== "" ? echoedId : response.config?.meta?.requestId,
    };
};
