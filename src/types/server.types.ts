// Servers: Windows Hyper-V hosts running lattice-host (APL-921). Shapes are
// lattice-api's /admin/servers* handlers (routers/HandleServers.router.go,
// HandleServerMetrics.router.go) and the host protocol they store verbatim.

export type Server = {
    id: number;
    name: string;
    hostname: string;
    os_family: string | null;
    os_version: string | null;
    build: string | null;
    ubr: number | null;
    edition: string | null;
    hypervisor: string | null;
    agent_version: string | null;
    capabilities: unknown;
    writable_modules: string[] | null;
    status: "online" | "offline" | string;
    last_seen_at: string | null;
    cpu_overcommit_ratio: number;
    ram_reserve_mb: number;
    vm_storage_path: string | null;
    vm_vswitch: string | null;
    maintenance_until: string | null;
    /** Per-server agent VM provisioning switch (APL-929; absent before lattice-api PR #62). */
    agent_provisioning_enabled?: boolean;
    updated_at: string;
    created_at: string;
    /** Whether the agent's socket is connected right now. */
    connected: boolean;
    /** Golden image names the host reported (APL-1017). */
    image_names?: string[] | null;
    /** Latest lattice-host release, null until lattice-api resolved it (APL-1024). */
    agent_latest_version?: string | null;
    /** The agent's vX.Y.Z is older than agent_latest_version (never for dev builds). */
    agent_outdated?: boolean;
};

/** A golden image on the host, from its last host_capacity (APL-1017). */
export type ServerImage = {
    name: string;
    version: string;
    os: string | null;
    path: string | null;
    sha256: string | null;
    size_bytes: number;
    built_at: string | null;
    observed_at: string;
};

export type ServerCapacitySummary = {
    logical_processors: number;
    cpu_overcommit_ratio: number;
    vcpu_budget: number;
    vcpu_allocated: number;
    vcpu_allocated_managed: number;
    vcpu_allocated_unmanaged: number;
    vcpu_free: number;
    memory_total_mb: number;
    ram_reserve_mb: number;
    memory_allocated_mb: number;
    memory_allocated_managed_mb: number;
    memory_allocated_unmanaged_mb: number;
    memory_allocatable_mb: number;
    vm_count: number;
    managed_vm_count: number;
};

export type HostMetricsVM = {
    hv_id: string;
    name: string;
    state: string;
    vcpus: number;
    cpu_guest_pct: number;
    mem_assigned_mb: number;
    mem_demand_mb: number;
    mem_pressure: number;
    disks: { path: string; read_iops: number; write_iops: number; read_bps: number; write_bps: number; size_bytes: number; max_bytes: number }[] | null;
    nics: { mac: string; rx_bps: number; tx_bps: number }[] | null;
};

/** One host_metrics payload (every ~15 s; also the admin WS server_metrics event). */
export type HostMetrics = {
    ts: string;
    cpu: { lp_count: number; total_run_pct: number; hypervisor_run_pct: number; parent_pct: number; wait_per_dispatch_ns: number; per_lp_pct: number[] | null };
    memory: { total_mb: number; available_mb: number; committed_mb: number; host_reserve_mb: number };
    disks: { name: string; read_iops: number; write_iops: number; read_bps: number; write_bps: number; read_latency_ms: number; write_latency_ms: number; queue_len: number }[] | null;
    volumes: { path: string; total_bytes: number; free_bytes: number }[] | null;
    nics: { name: string; rx_bps: number; tx_bps: number; errors: number; drops: number; link_up: boolean; speed_mbps: number }[] | null;
    vswitches: { name: string; rx_bps: number; tx_bps: number }[] | null;
    vms: HostMetricsVM[] | null;
    agent: { cpu_pct: number; rss_mb: number };
};

export type ServerLiveSample = { received_at: string; metrics: HostMetrics };

export type ServerDetail = {
    server: Server;
    live: ServerLiveSample | null;
    capacity: ServerCapacitySummary | null;
    connected: boolean;
    /** By name, newest build first (APL-1017; absent on older APIs). */
    images?: ServerImage[] | null;
};

export type ServerInventoryData = {
    system?: { manufacturer?: string; model?: string; serial?: string; bios_version?: string; bios_date?: string; secure_boot?: boolean | null; tpm?: boolean | null };
    cpu?: { model?: string; sockets?: number; cores?: number; threads?: number; base_mhz?: number; max_mhz?: number; virtualization?: boolean };
    memory?: { total_mb?: number; slots_total?: number; ecc?: boolean; dimms?: { slot: string; size_mb: number; speed_mhz: number; part_number: string; manufacturer: string }[] | null };
    disks?: { id: string; model: string; serial: string; firmware: string; size_bytes: number; media_type: string; bus_type: string }[] | null;
    volumes?: { path: string; label: string; fs: string; size_bytes: number; free_bytes: number; bitlocker: string }[] | null;
    nics?: { name: string; mac: string; speed_mbps: number; driver_version: string; vswitch: string }[] | null;
    vswitches?: VSwitchInfo[] | null;
    os?: { edition?: string; version?: string; build?: string; ubr?: number; install_date?: string; domain?: string; timezone?: string; time_source?: string };
    hyperv?: { version?: string; numa_nodes?: number; vm_path?: string; vhd_path?: string; live_migration?: boolean };
};

export type VSwitchInfo = { name: string; type: string; nic: string; vlan: number | null };

/** A stored snapshot (inventory or capacity report). */
export type ServerSnapshot<T> = { server_id: number; data: T; collected_at: string };

export type ServerHealthStatus = "ok" | "warn" | "crit" | "unknown";

export type ServerHealthCheck = {
    key: string;
    status: ServerHealthStatus | string;
    summary: string | null;
    evidence: Record<string, unknown> | null;
    observed_at: string;
};

export type ServerUpdate = {
    id: number;
    server_id: number | null;
    worker_id: number | null;
    source: string;
    update_id: string;
    title: string | null;
    classification: string | null;
    severity: string | null;
    size_bytes: number | null;
    released_at: string | null;
    reboot_required: boolean;
    state: "pending" | "installed" | "failed" | string;
    hresult: string | null;
    installed_at: string | null;
    first_seen_at: string;
};

export type ServerLicence = { name: string; status: string; eval: boolean; expires_at: string | null; rearms_remaining: number | null };
export type ServerDefender = { enabled: boolean; definitions_version: string; definitions_age_hours: number };

export type ServerUpdateStatus = {
    server_id: number | null;
    worker_id: number | null;
    checked_at: string | null;
    check_ok: boolean;
    check_error: string | null;
    reboot_pending: boolean;
    reboot_pending_since: string | null;
    reboot_reasons: string[] | null;
    licence: ServerLicence | null;
    defender: ServerDefender | null;
    last_upgrade_at: string | null;
    updated_at: string;
};

export type ServerUpdates = { pending: ServerUpdate[]; history: ServerUpdate[]; status: ServerUpdateStatus | null };

export type ServerCapacityReport = {
    logical_processors: number;
    memory_total_mb: number;
    vms: { hv_id: string; name: string; notes: string; state: string; vcpus: number; startup_mb: number; assigned_mb: number; lattice_vm_id: number | null }[] | null;
    storage: { path: string; total_bytes: number; free_bytes: number }[] | null;
    vswitches: VSwitchInfo[] | null;
    images: { name: string; os: string; version: string; path: string; sha256: string; size_bytes: number; built_at: string | null }[] | null;
};

export type ServerCapacity = { report: ServerSnapshot<ServerCapacityReport> | null; summary: ServerCapacitySummary | null };

export type ServerVM = {
    hv_id: string;
    name: string;
    state: string | null;
    vcpus: number;
    startup_mb: number;
    assigned_mb: number;
    lattice_vm_id: number | null;
    managed: boolean;
    /**
     * Guest addresses (IPv4/IPv6, no fe80::) and adapter MACs
     * (aa:bb:cc:dd:ee:ff) as the host last reported them (APL-1369): null
     * when its agent predates lattice-host v0.0.18, [] when the VM reports
     * none (off, no integration services).
     */
    ips?: string[] | null;
    macs?: string[] | null;
    observed_at: string;
};

export type MetricsRange = "1h" | "6h" | "24h" | "7d" | "30d" | "180d" | "2y";

export type ServerMetricRow = {
    bucket: string;
    samples: number;
    cpu_run_pct: number;
    cpu_hypervisor_pct: number;
    cpu_parent_pct: number;
    cpu_wait_ns: number;
    mem_total_mb: number;
    mem_available_mb: number;
    mem_committed_mb: number;
    disk_read_iops: number;
    disk_write_iops: number;
    disk_read_bps: number;
    disk_write_bps: number;
    disk_latency_ms: number;
    disk_latency_max_ms: number;
    net_rx_bps: number;
    net_tx_bps: number;
    agent_cpu_pct: number;
    agent_rss_mb: number;
};

export type ServerVolumeMetricRow = { path: string; bucket: string; total_bytes: number; free_bytes: number };

export type ServerMetrics = { resolution: string; since: string; host: ServerMetricRow[] | null; volumes: ServerVolumeMetricRow[] | null };

export type ServerVMMetricRow = {
    hv_id: string;
    name: string;
    bucket: string;
    samples: number;
    cpu_guest_pct: number;
    mem_assigned_mb: number;
    mem_demand_mb: number;
    mem_pressure: number;
    disk_read_bps: number;
    disk_write_bps: number;
    net_rx_bps: number;
    net_tx_bps: number;
};

export type ServerVMMetrics = { resolution: string; since: string; vms: ServerVMMetricRow[] | null };

export type VolumeForecast = { path: string; total_bytes: number; free_bytes: number; free_pct: number; bytes_per_day: number; days_to_full: number | null; history_hours: number };

export type ServerForecast = {
    volumes: VolumeForecast[] | null;
    ram: { allocatable_mb: number; available_min_mb: number; available_avg_mb: number; committed_trend_mb_per_day: number; history_hours: number } | null;
    workers: unknown;
    window_days: number;
};

export type ServerAlertCondition = { event: string; priority: string; message: string; fields?: Record<string, unknown>; snoozed: boolean };

export type ServerAlertSnooze = { id: number; server_id: number | null; worker_id: number | null; event: string; until: string; reason: string | null; created_by: number | null; created_at: string };

export type ServerAlerts = { alerts: ServerAlertCondition[]; snoozes: ServerAlertSnooze[]; maintenance_until: string | null; in_maintenance: boolean };

export type FleetUpdateRow = {
    kind: "server" | "worker";
    id: number;
    name: string;
    checked_at: string | null;
    check_ok: boolean;
    check_error: string | null;
    reboot_pending: boolean;
    reboot_pending_since: string | null;
    last_upgrade_at: string | null;
    pending: number;
    security_pending: number;
    critical_pending: number;
    reboot_required: number;
};

export type HostJoinToken = { token: string; expires_at: string };

export type UpdateServerRequest = Partial<{ name: string; cpu_overcommit_ratio: number; ram_reserve_mb: number; vm_storage_path: string; vm_vswitch: string }>;

export type ServerRefreshTarget = "inventory" | "health" | "updates" | "capacity";
