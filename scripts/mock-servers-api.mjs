#!/usr/bin/env node
// Fixture mode for tophatting the Servers, VM and patch pages (APL-924, APL-930, APL-931, APL-1024) without a real
// lattice-api or Hyper-V host: a tiny HTTP server answering /auth/self (an
// admin) and every /admin/servers* + /admin/updates route with seeded fake
// data, in the shapes lattice-api's handlers return. Any other GET answers an
// empty list so the dashboard chrome renders.
//
//   node scripts/mock-servers-api.mjs            # listens on :8787 (PORT to change)
//   NEXT_PUBLIC_LATTICE_API=http://localhost:8787 PORT=3031 npx next dev
//   PLAN_TTL_S=40 node scripts/mock-servers-api.mjs   # patch/rearm plans expire after 40 s
//     (default 900, the API's 15 min); a run with an expired plan answers the
//     API's 409 "the plan expired: plan again", and every re-plan adds one
//     more update so the modal's "Plan refreshed" diff has something to show.
//
// Host ops (APL-1024): sterling's agent is outdated and allows agent.update
// but not images.build (so Build image shows disabled with the reason);
// waterfall is offline. Its images include a stale build. POST
// .../agent/update and .../images/build start a running operation (an
// update mid-verify, a build with progress) and answer it; a second one
// on the same server answers 409 busy. HOSTOPS_WRITABLE=1 lets sterling
// build images too. Patch plans honour move_stateless and accept_stateful_downtime
// (web-preview, ~768 MB, moves to bare-metal-2; queue and orders-pg block
// unless accepted, then go down with the host).
//
// Nothing here is real: names, ids and numbers are made up.
import http from "node:http";

const PORT = Number(process.env.PORT ?? 8787);
const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const H = 3_600_000, D = 24 * H;

const servers = [
  { id: 1, name: "sterling", hostname: "sterling.lan", os_family: "windows", os_version: "10.0.20348", build: "20348", ubr: 2849, edition: "Windows Server 2022 Datacenter Evaluation", hypervisor: "Hyper-V 10.0.20348", agent_version: "v0.4.0", agent_latest_version: "v0.5.0", agent_outdated: true, image_names: ["ubuntu-2404"], capabilities: {}, writable_modules: ["hyperv", "agent.update"], status: "online", last_seen_at: iso(8_000), cpu_overcommit_ratio: 2, ram_reserve_mb: 8192, vm_storage_path: "D:\\Hyper-V", vm_vswitch: "External", maintenance_until: null, updated_at: iso(D), created_at: iso(30 * D), agent_provisioning_enabled: true, connected: true },
  { id: 2, name: "waterfall", hostname: "waterfall.lan", os_family: "windows", os_version: "10.0.20348", build: "20348", ubr: 2700, edition: "Windows Server 2022 Standard", hypervisor: "Hyper-V 10.0.20348", agent_version: "v0.3.2", agent_latest_version: "v0.5.0", agent_outdated: true, image_names: [], capabilities: {}, writable_modules: [], status: "offline", last_seen_at: iso(3 * H), cpu_overcommit_ratio: 1.5, ram_reserve_mb: 4096, vm_storage_path: null, vm_vswitch: null, maintenance_until: iso(-6 * H), updated_at: iso(D), created_at: iso(30 * D), agent_provisioning_enabled: false, connected: false },
];

if (process.env.HOSTOPS_WRITABLE === "1") servers[0].writable_modules.push("images.build");

const vms = {
  1: [
    { hv_id: "6f1c0a2e-1111-4b2a-9c1d-000000000001", name: "lattice-vm-12", state: "Running", vcpus: 8, startup_mb: 16384, assigned_mb: 16384, lattice_vm_id: 12, managed: true, observed_at: iso(60_000) },
    { hv_id: "6f1c0a2e-1111-4b2a-9c1d-000000000002", name: "lattice-vm-13", state: "Running", vcpus: 8, startup_mb: 16384, assigned_mb: 16384, lattice_vm_id: 13, managed: true, observed_at: iso(60_000) },
    { hv_id: "6f1c0a2e-1111-4b2a-9c1d-000000000003", name: "APLB Authority", state: "Running", vcpus: 4, startup_mb: 8192, assigned_mb: 8192, lattice_vm_id: null, managed: false, observed_at: iso(60_000) },
    { hv_id: "6f1c0a2e-1111-4b2a-9c1d-000000000004", name: "build-scratch", state: "Off", vcpus: 2, startup_mb: 4096, assigned_mb: 0, lattice_vm_id: null, managed: false, observed_at: iso(60_000) },
  ],
  2: [
    { hv_id: "7a2d0b3f-2222-4c3b-8d2e-000000000001", name: "lattice-vm-14", state: "Running", vcpus: 4, startup_mb: 8192, assigned_mb: 8192, lattice_vm_id: 14, managed: true, observed_at: iso(3 * H) },
  ],
};

const images = {
  1: [
    { name: "ubuntu-2404", version: "2026.11.12", os: "Ubuntu 24.04.1 LTS", path: "D:\\Hyper-V\\images\\ubuntu-2404-2026.11.12.vhdx", sha256: "9f2c4e81b07d3a6c55e1f0d28a4b7c93e1d0f6a2b8c4d5e6f708192a3b4c5d6e", size_bytes: 3.4 * 1024 ** 3, built_at: iso(41 * D), observed_at: iso(10 * 60_000) },
    { name: "ubuntu-2404", version: "2026.10.02", os: "Ubuntu 24.04.1 LTS", path: "D:\\Hyper-V\\images\\ubuntu-2404-2026.10.02.vhdx", sha256: "41aa07c3e9b2d8f61c5e4d3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a190807", size_bytes: 3.3 * 1024 ** 3, built_at: iso(82 * D), observed_at: iso(10 * 60_000) },
  ],
  2: [],
};

const capacity = (id) => {
  const list = vms[id];
  const m = list.filter((v) => v.managed), u = list.filter((v) => !v.managed);
  const lp = id === 1 ? 32 : 16, ram = id === 1 ? 131072 : 65536, s = servers.find((x) => x.id === id);
  const mem = (v) => Math.max(v.startup_mb, v.assigned_mb);
  const sum = (a, f) => a.reduce((x, v) => x + f(v), 0);
  const budget = Math.floor(lp * s.cpu_overcommit_ratio);
  return {
    logical_processors: lp, cpu_overcommit_ratio: s.cpu_overcommit_ratio, vcpu_budget: budget,
    vcpu_allocated: sum(list, (v) => v.vcpus), vcpu_allocated_managed: sum(m, (v) => v.vcpus), vcpu_allocated_unmanaged: sum(u, (v) => v.vcpus),
    vcpu_free: budget - sum(list, (v) => v.vcpus), memory_total_mb: ram, ram_reserve_mb: s.ram_reserve_mb,
    memory_allocated_mb: sum(list, mem), memory_allocated_managed_mb: sum(m, mem), memory_allocated_unmanaged_mb: sum(u, mem),
    memory_allocatable_mb: ram - s.ram_reserve_mb, vm_count: list.length, managed_vm_count: m.length,
  };
};

const live = (id) => id !== 1 ? null : {
  received_at: iso(5_000),
  metrics: {
    ts: iso(6_000),
    cpu: { lp_count: 32, total_run_pct: 41.5, hypervisor_run_pct: 3.2, parent_pct: 2.1, wait_per_dispatch_ns: 9200, per_lp_pct: null },
    memory: { total_mb: 131072, available_mb: 52000, committed_mb: 78000, host_reserve_mb: 8192 },
    disks: [{ name: "0 C:", read_iops: 120, write_iops: 340, read_bps: 8_400_000, write_bps: 21_000_000, read_latency_ms: 1.8, write_latency_ms: 4.6, queue_len: 0.4 }],
    volumes: [{ path: "C:\\", total_bytes: 479e9, free_bytes: 210e9 }, { path: "D:\\", total_bytes: 3.84e12, free_bytes: 0.61e12 }],
    nics: [{ name: "Ethernet 1", rx_bps: 2_400_000, tx_bps: 1_100_000, errors: 0, drops: 0, link_up: true, speed_mbps: 10000 }, { name: "Ethernet 2", rx_bps: 0, tx_bps: 0, errors: 3, drops: 12, link_up: false, speed_mbps: 0 }],
    vswitches: [{ name: "External", rx_bps: 2_300_000, tx_bps: 1_000_000 }],
    vms: [
      { hv_id: vms[1][0].hv_id, name: "lattice-vm-12", state: "Running", vcpus: 8, cpu_guest_pct: 22, mem_assigned_mb: 16384, mem_demand_mb: 11000, mem_pressure: 67, disks: [{ path: "D:\\x", read_iops: 50, write_iops: 200, read_bps: 2_000_000, write_bps: 9_000_000, size_bytes: 0, max_bytes: 0 }], nics: [] },
      { hv_id: vms[1][1].hv_id, name: "lattice-vm-13", state: "Running", vcpus: 8, cpu_guest_pct: 9, mem_assigned_mb: 16384, mem_demand_mb: 7000, mem_pressure: 43, disks: [], nics: [] },
      { hv_id: vms[1][2].hv_id, name: "APLB Authority", state: "Running", vcpus: 4, cpu_guest_pct: 71, mem_assigned_mb: 8192, mem_demand_mb: 8000, mem_pressure: 97, disks: [{ path: "D:\\y", read_iops: 300, write_iops: 90, read_bps: 14_000_000, write_bps: 3_000_000, size_bytes: 0, max_bytes: 0 }], nics: [] },
    ],
    agent: { cpu_pct: 0.4, rss_mb: 38 },
  },
};

const inventory = (id) => ({
  server_id: id, collected_at: iso(5 * H),
  data: {
    system: { manufacturer: "Dell Inc.", model: "PowerEdge R740xd", serial: "FAKE123", bios_version: "2.19.1", bios_date: "2025-03-11", secure_boot: true, tpm: true },
    cpu: { model: "Intel Xeon Gold 6230R", sockets: 2, cores: 52, threads: 104, base_mhz: 2100, max_mhz: 4000, virtualization: true },
    memory: { total_mb: 131072, slots_total: 12, ecc: true, dimms: Array.from({ length: 8 }, (_, i) => ({ slot: `DIMM A${i + 1}`, size_mb: 16384, speed_mhz: 2933, part_number: "M393A2K43DB3", manufacturer: "Samsung" })) },
    disks: [
      { id: "0", model: "Dell BOSS-S1", serial: "BOSS001", firmware: "2.5.13", size_bytes: 479e9, media_type: "SSD", bus_type: "SATA" },
      { id: "1", model: "PERC H740P", serial: "PERC001", firmware: "51.16", size_bytes: 3.84e12, media_type: "SSD", bus_type: "RAID" },
    ],
    volumes: [
      { path: "C:\\", label: "OS", fs: "NTFS", size_bytes: 479e9, free_bytes: 210e9, bitlocker: "off" },
      { path: "D:\\", label: "VMs", fs: "ReFS", size_bytes: 3.84e12, free_bytes: 0.61e12, bitlocker: "off" },
    ],
    nics: [
      { name: "Ethernet 1", mac: "00-15-5D-0A-0B-01", speed_mbps: 10000, driver_version: "1.11.41.0", vswitch: "External" },
      { name: "Ethernet 2", mac: "00-15-5D-0A-0B-02", speed_mbps: 0, driver_version: "1.11.41.0", vswitch: "" },
    ],
    vswitches: [{ name: "External", type: "External", nic: "Ethernet 1", vlan: null }, { name: "Internal", type: "Internal", nic: "", vlan: 20 }],
    os: { edition: "Windows Server 2022 Datacenter Evaluation", version: "21H2", build: "20348", ubr: 2849, install_date: "2026-01-04", domain: "WORKGROUP", timezone: "Eastern Standard Time", time_source: "time.windows.com" },
    hyperv: { version: "10.0.20348", numa_nodes: 2, vm_path: "D:\\Hyper-V", vhd_path: "D:\\Hyper-V\\Virtual Hard Disks", live_migration: false },
  },
});

const health = () => [
  { key: "disk.health", status: "ok", summary: "2 disks healthy", evidence: { disks: 2 }, observed_at: iso(10 * 60_000) },
  { key: "disk.reliability", status: "warn", summary: "PERC virtual disk wear 82%", evidence: { disk: "PERC H740P", wear_pct: 82, temperature_c: 41 }, observed_at: iso(10 * 60_000) },
  { key: "hyperv.services", status: "ok", summary: "vmms, vmcompute running", evidence: { vmms: "Running", vmcompute: "Running" }, observed_at: iso(10 * 60_000) },
  { key: "vss.writers", status: "crit", summary: "Microsoft Hyper-V VSS Writer failed", evidence: { writer: "Microsoft Hyper-V VSS Writer", state: "Failed", last_error: "Retryable error" }, observed_at: iso(10 * 60_000) },
  { key: "time.drift", status: "ok", summary: "offset 12 ms", evidence: { offset_ms: 12, source: "time.windows.com" }, observed_at: iso(10 * 60_000) },
  { key: "os.unexpected_shutdown", status: "ok", summary: "none in 30 days", evidence: null, observed_at: iso(10 * 60_000) },
  { key: "certs.expiring", status: "unknown", summary: "could not read the certificate store", evidence: { error: "access denied" }, observed_at: iso(10 * 60_000) },
];

let uid = 1;
const upd = (o) => ({ id: uid++, server_id: 1, worker_id: null, source: "wua", update_id: `u-${uid}`, title: null, classification: null, severity: null, size_bytes: null, released_at: null, reboot_required: false, state: "pending", hresult: null, installed_at: null, first_seen_at: iso(3 * D), ...o });
const updates = (id) => ({
  pending: id !== 1 ? [] : [
    upd({ title: "2026-12 Cumulative Update for Microsoft server operating system version 21H2 for x64-based Systems (KB5048654)", classification: "Security Updates", severity: "Critical", size_bytes: 412e6, released_at: iso(12 * D), reboot_required: true }),
    upd({ title: "2026-12 Cumulative Update for .NET Framework 3.5, 4.8 and 4.8.1 (KB5048702)", classification: "Security Updates", severity: "Important", size_bytes: 88e6, released_at: iso(12 * D) }),
    upd({ title: "Security Intelligence Update for Microsoft Defender Antivirus - KB2267602 (Version 1.421.1)", classification: "Definition Updates", size_bytes: 1e6, released_at: iso(D) }),
  ],
  history: id !== 1 ? [] : [
    upd({ title: "2026-11 Cumulative Update for Microsoft server operating system version 21H2 (KB5046616)", state: "installed", installed_at: iso(20 * D), hresult: "0x00000000" }),
    upd({ title: "2026-11 Servicing Stack Update (KB5046700)", state: "failed", installed_at: iso(20 * D + H), hresult: "0x800F0922" }),
    upd({ title: "2026-10 Cumulative Update for Microsoft server operating system version 21H2 (KB5044281)", state: "installed", installed_at: iso(52 * D), hresult: "0x00000000" }),
  ],
  status: {
    server_id: id, worker_id: null, checked_at: iso(2 * H), check_ok: id === 1, check_error: id === 1 ? null : "0x8024402C: could not reach Windows Update",
    reboot_pending: id === 1, reboot_pending_since: id === 1 ? iso(4 * D) : null, reboot_reasons: id === 1 ? ["Windows Update", "Pending file rename"] : [],
    licence: id === 1 ? { name: "Windows(R), ServerDatacenterEval edition", status: "licensed", eval: true, expires_at: iso(-115 * D), rearms_remaining: 5 } : { name: "Windows(R), ServerStandard edition", status: "licensed", eval: false, expires_at: null, rearms_remaining: null },
    defender: { enabled: true, definitions_version: "1.421.1", definitions_age_hours: 20 }, last_upgrade_at: null, updated_at: iso(2 * H),
  },
});

const series = (id, range) => {
  const span = { "1h": H, "6h": 6 * H, "24h": D, "7d": 7 * D, "30d": 30 * D, "180d": 180 * D, "2y": 730 * D }[range] ?? 6 * H;
  const n = 96, step = span / n, host = [], volumes = [];
  for (let i = 0; i < n; i++) {
    const t = now - span + i * step, w = Math.sin(i / 8);
    host.push({ bucket: new Date(t).toISOString(), samples: 4, cpu_run_pct: 35 + 15 * w + (i % 13 === 0 ? 30 : 0), cpu_hypervisor_pct: 3 + w, cpu_parent_pct: 2, cpu_wait_ns: 9000,
      mem_total_mb: 131072, mem_available_mb: 52000 - 4000 * w, mem_committed_mb: 78000 + i * 20, disk_read_iops: 100, disk_write_iops: 300, disk_read_bps: 8e6 + 3e6 * w,
      disk_write_bps: 2e7 + 6e6 * Math.cos(i / 5), disk_latency_ms: 2 + Math.abs(w) * 2, disk_latency_max_ms: 6 + Math.abs(w) * 8, net_rx_bps: 2.4e6 + 1e6 * w, net_tx_bps: 1.1e6 + 5e5 * w,
      agent_cpu_pct: 0.4, agent_rss_mb: 38 });
    volumes.push({ path: "C:\\", bucket: new Date(t).toISOString(), total_bytes: 479e9, free_bytes: 215e9 - i * 5e7 });
    volumes.push({ path: "D:\\", bucket: new Date(t).toISOString(), total_bytes: 3.84e12, free_bytes: 0.7e12 - i * 9e8 });
  }
  return { resolution: span <= 6 * H ? "1m" : span <= 7 * D ? "5m" : "1h", since: new Date(now - span).toISOString(), host: id === 1 ? host : [], volumes: id === 1 ? volumes : [] };
};

const alerts = (id) => ({
  alerts: id !== 1 ? [{ event: "server.offline", priority: "critical", message: "waterfall has not reported for 3 h", snoozed: false }] : [
    { event: "server.reboot.overdue", priority: "high", message: "Reboot pending for 4 days", snoozed: false },
    { event: "server.update.critical_overdue", priority: "high", message: "KB5048654 (critical) pending for 12 days", snoozed: false },
    { event: "server.disk.wear", priority: "medium", message: "PERC H740P wear 82%", snoozed: true },
  ],
  snoozes: id !== 1 ? [] : [{ id: 7, server_id: 1, worker_id: null, event: "server.disk.wear", until: iso(-2 * D), reason: "replacement ordered", created_by: 1, created_at: iso(D) }],
  maintenance_until: servers.find((s) => s.id === id).maintenance_until,
  in_maintenance: id === 2,
});

const forecast = (id) => ({
  volumes: id !== 1 ? [] : [
    { path: "C:\\", total_bytes: 479e9, free_bytes: 210e9, free_pct: 43.8, bytes_per_day: 1.2e9, days_to_full: 175, history_hours: 168 },
    { path: "D:\\", total_bytes: 3.84e12, free_bytes: 0.61e12, free_pct: 15.9, bytes_per_day: 22e9, days_to_full: 27.7, history_hours: 168 },
  ],
  ram: id !== 1 ? null : { allocatable_mb: 122880, available_min_mb: 41000, available_avg_mb: 51000, committed_trend_mb_per_day: 300, history_hours: 168 },
  workers: null, window_days: 14,
});

const report = (id) => ({
  server_id: id, collected_at: iso(60_000),
  data: { logical_processors: 32, memory_total_mb: 131072, vms: [], storage: live(1).metrics.volumes, vswitches: inventory(id).data.vswitches,
    images: id !== 1 ? [] : [{ name: "ubuntu-2404", os: "Ubuntu 24.04 LTS", version: "2026.12.01", path: "C:\\ProgramData\\Lattice\\images\\ubuntu-2404\\ubuntu-2404-2026.12.01.vhdx", sha256: "9f2c" + "0".repeat(60), size_bytes: 3.1e9, built_at: iso(21 * D) }] },
});

const fleet = () => [
  { kind: "server", id: 1, name: "sterling", checked_at: iso(2 * H), check_ok: true, check_error: null, reboot_pending: true, reboot_pending_since: iso(4 * D), last_upgrade_at: null, pending: 3, security_pending: 2, critical_pending: 1, reboot_required: 1 },
  { kind: "server", id: 2, name: "waterfall", checked_at: iso(9 * D), check_ok: false, check_error: "0x8024402C: could not reach Windows Update", reboot_pending: false, reboot_pending_since: null, last_upgrade_at: null, pending: 0, security_pending: 0, critical_pending: 0, reboot_required: 0 },
  { kind: "worker", id: 4, name: "lattice-vm-12", checked_at: iso(H), check_ok: true, check_error: null, reboot_pending: false, reboot_pending_since: null, last_upgrade_at: iso(6 * D), pending: 14, security_pending: 5, critical_pending: 0, reboot_required: 0 },
  { kind: "worker", id: 5, name: "lattice-vm-13", checked_at: iso(H), check_ok: true, check_error: null, reboot_pending: true, reboot_pending_since: iso(30 * H), last_upgrade_at: iso(2 * D), pending: 0, security_pending: 0, critical_pending: 0, reboot_required: 0 },
];

// ---- VMs (APL-930 / APL-929) ----
const presets = [{ name: "S", vcpu: 2, ram_mb: 4096, disk_gb: 40 }, { name: "M", vcpu: 4, ram_mb: 8192, disk_gb: 80 }, { name: "L", vcpu: 8, ram_mb: 24576, disk_gb: 160 }];
const steps = (n) => ["clone_image", "resize_disk", "seed_iso", "new_vm", "configure", "start"].slice(0, n).map((st, i) => ({ job_id: "vm-12-create-1", op: "create", step: st, status: "running", at: iso((20 - i) * 60_000) }));
const vmBase = { image: "ubuntu-2404", mac: "00:15:5D:0A:0B:10", unifi_reservation: null, job_id: "vm-x-create-1", attempt: 1, drift: null, pending_spec: null, created_by_user_id: 1, created_by_token_id: null, agent_session: null, ref: null, plan_id: "plan-fixture", provisioning_at: iso(H), destroyed_at: null, failed_at: null, updated_at: iso(60_000) };
const vmRows = [
  { ...vmBase, id: 12, token_rotation: "rotated", token_rotated_at: iso(6 * D - 5 * 60_000), server_id: 1, worker_id: 4, name: "lattice-vm-12", vcpu: 8, ram_mb: 16384, disk_gb: 160, ip: "10.0.20.31", hv_id: vms[1][0].hv_id, status: "online", step: "joined", steps: steps(6), error: null, console_tail: "[  OK  ] Reached target Cloud-init target.\nlattice-runner: joined as worker 4", reason: "CI build capacity", online_at: iso(6 * D), created_at: iso(6 * D) },
  { ...vmBase, id: 13, token_rotation: "failed", token_rotated_at: null, server_id: 1, worker_id: 5, name: "lattice-vm-13", vcpu: 8, ram_mb: 16384, disk_gb: 160, ip: "10.0.20.32", hv_id: vms[1][1].hv_id, status: "online", step: "joined", steps: steps(6), error: null, console_tail: null, created_by_user_id: null, created_by_token_id: 7, agent_session: "umber-walrus", ref: "APL-930", reason: "load test for the deploy queue", online_at: iso(2 * D), created_at: iso(2 * D) },
  { ...vmBase, id: 15, server_id: 1, worker_id: null, name: "lattice-vm-15", vcpu: 4, ram_mb: 8192, disk_gb: 80, ip: "10.0.20.35", hv_id: null, status: "provisioning", step: "configure", steps: steps(5), error: null, console_tail: "Hyper-V: VM lattice-vm-15 created\nSetting processor count 4\nSetting memory 8192 MB\nAttaching seed.iso", reason: "preview environments", online_at: null, created_at: iso(4 * 60_000) },
  { ...vmBase, id: 16, server_id: 2, worker_id: null, name: "lattice-vm-16", vcpu: 2, ram_mb: 4096, disk_gb: 40, ip: null, hv_id: null, status: "failed", step: "awaiting_join", steps: steps(6), error: "awaiting_join: runner did not join within 15 minutes", console_tail: "cloud-init[812]: url_helper.py: Calling 'http://169.254.169.254' failed\ncloud-init[812]: lattice-runner install: could not resolve lattice-api", attempt: 2, created_by_user_id: null, created_by_token_id: 7, agent_session: "umber-walrus", ref: "APL-931", reason: "smoke test", online_at: null, failed_at: iso(10 * 60_000), created_at: iso(40 * 60_000) },
];
const plan = (body) => {
  const spec = { vcpu: body.vcpu ?? 4, ram_mb: body.ram_mb ?? 8192, disk_gb: body.disk_gb ?? 80 };
  const sid = body.server_id === "auto" || body.server_id == null ? 1 : Number(body.server_id);
  const c = capacity(sid);
  const ramFree = c.memory_allocatable_mb - c.memory_allocated_mb;
  const fit = spec.ram_mb > ramFree ? "no_fit" : spec.vcpu > c.vcpu_free ? "fits_overcommit" : "fits";
  const name = servers.find((s) => s.id === sid).name;
  return {
    plan_id: fit === "no_fit" ? null : "plan-" + spec.vcpu + "-" + spec.ram_mb, fit, placement: { server_id: sid, server_name: name, fit },
    detail: { fit, vcpu_budget: c.vcpu_budget, vcpu_allocated: c.vcpu_allocated, vcpu_free: c.vcpu_free, memory_free_mb: ramFree, disk_free_gb: 610,
      reasons: fit === "no_fit" ? [`needs ${spec.ram_mb} MB RAM, ${ramFree} MB free`] : [] },
    alternatives: fit === "no_fit" ? { shrink_to: { vcpu: Math.min(spec.vcpu, 4), ram_mb: Math.floor(ramFree / 4096) * 4096, disk_gb: spec.disk_gb },
      servers: [{ server_id: 2, server_name: "waterfall", fit: "fits" }], stopped_vms: [{ name: "build-scratch", hv_id: vms[1][3].hv_id, memory_mb: 4096, vcpus: 2, managed: false }] } : {},
    spec: { ...spec, server_id: sid, image: body.image }, expires_at: fit === "no_fit" ? null : new Date(now + 10 * 60_000).toISOString(),
  };
};
const agentProv = { enabled: true, host_share: 0.25, circuit_open: false, limits: { creates_per_hour: 3, circuit_failures: 2, circuit_window_s: 3600 } };
const tokens = [{ id: 7, user_id: 1, name: "relay agents", scopes: "read,servers:read,vms:plan,vms:create", expires_at: iso(-80 * D), last_used_at: iso(60_000), active: true, updated_at: iso(D), inserted_at: iso(10 * D) },
  { id: 8, user_id: 1, name: "ci", scopes: null, expires_at: null, last_used_at: iso(H), active: true, updated_at: iso(D), inserted_at: iso(40 * D) }];
const quota = (id) => ({ token_id: id, max_vms: 3, max_vcpu: 16, max_ram_mb: 32768, max_disk_gb: 400, allowed_images: id === 7 ? ["ubuntu-2404"] : null, allow_overcommit: false, default: id !== 7, updated_by: 1, updated_at: iso(D),
  used: id === 7 ? { vms: 2, vcpu: 10, ram_mb: 20480, disk_gb: 200 } : { vms: 0, vcpu: 0, ram_mb: 0, disk_gb: 0 } });

function vmRoute(method, path, body) {
  if (path === "/admin/vms/presets") return presets;
  if (path === "/admin/vms/plan") return plan(body ?? {});
  if (path === "/admin/vms" && method === "POST") return vmRows[2];
  if (path === "/admin/vms") return vmRows;
  if (path === "/admin/settings/vm-agent-provisioning") return method === "PUT" ? Object.assign(agentProv, body) : agentProv;
  if (path === "/admin/api-tokens") return method === "GET" ? tokens : undefined;
  let m = path.match(/^\/admin\/api-tokens\/(\d+)\/vm-quota$/);
  if (m) return quota(Number(m[1]));
  m = path.match(/^\/admin\/servers\/(\d+)\/agent-provisioning$/);
  if (m) return { server_id: Number(m[1]), agent_provisioning_enabled: !!body?.enabled };
  m = path.match(/^\/admin\/vms\/(\d+)(?:\/\w+)?$/);
  if (m) {
    const v = vmRows.find((x) => x.id === Number(m[1]));
    if (!v) return undefined;
    if (method === "DELETE" && v.worker_id) return { __status: 409, body: { success: false, error: "conflict", error_message: "the vm's worker still runs stacks; move or delete them first", error_code: 1000, data: { stacks: ["web-preview", "queue"] } } };
    return v;
  }
  return null;
}

// ---- Server operations (APL-931) ----
const opPlan = (id, kind, rolling, move = false, accept = false) => {
  const s = servers.find((x) => x.id === id);
  const one = id === 1;
  const bare = { worker_id: 2, worker_name: "bare-metal-2", server_id: null, free_memory_mb: 12288 };
  // APL-1388 / APL-1389: what stays goes down with the host when accepted; stacks carry a memory estimate.
  const downtime = one ? [
    { kind: "stack", name: "queue", stack_id: 22, worker_id: 5, worker: "lattice-vm-13", why: "named volume queue-data" },
    { kind: "database", name: "orders-pg", worker_id: 5, worker: "lattice-vm-13", why: "managed database" },
  ] : [];
  return {
    kind, ...(move ? { move_stateless: true } : {}), accept_stateful_downtime: accept, server_id: id, server_name: s.name,
    updates: kind === "patch" && one ? [
      { id: "u1", title: "2026-12 Cumulative Update for Microsoft server operating system version 21H2 for x64-based Systems (KB5048654)", classification: "Security Updates", severity: "Critical", size_bytes: 412e6, reboot_required: true },
      { id: "u2", title: "2026-12 Cumulative Update for .NET Framework 3.5, 4.8 and 4.8.1 (KB5048702)", classification: "Security Updates", severity: "Important", size_bytes: 88e6, reboot_required: false },
    ] : [],
    reboot_required: one, licence: kind === "rearm" ? { name: "Windows(R), ServerDatacenterEval edition", status: "licensed", eval: true, expires_at: iso(-12 * D), rearms_remaining: 5 } : null,
    managed_vms: one ? [{ vm_id: 12, name: "lattice-vm-12", status: "online", state: "Running", running: true, worker_id: 4 }, { vm_id: 13, name: "lattice-vm-13", status: "online", state: "Running", running: true, worker_id: 5 }] : [{ vm_id: 14, name: "lattice-vm-14", status: "online", state: "Running", running: true, worker_id: 6 }],
    workers: one ? [
      { worker_id: 4, name: "lattice-vm-12", connected: true, vm_id: 12, stacks: [{ stack_id: 21, name: "web-preview", worker_id: 4, movable: true, memory_estimate_mb: 768, memory_estimate_source: "limits", targets: [{ worker_id: 6, worker_name: "lattice-vm-14", server_id: 2, in_rolling_set: rolling, free_memory_mb: 3072 }, bare], only_targets_in_rolling_set: false, ...(move ? { will_move: true, move_target: { ...bare, remaining_free_mb: 12288 - 768 } } : {}) }], databases: [] },
      { worker_id: 5, name: "lattice-vm-13", connected: true, vm_id: 13, stacks: [{ stack_id: 22, name: "queue", worker_id: 5, movable: false, memory_estimate_mb: 512, memory_estimate_source: "default", reasons: ["named volume queue-data"], targets: [] }], databases: ["orders-pg"] },
    ] : [{ worker_id: 6, name: "lattice-vm-14", connected: true, vm_id: 14, stacks: [], databases: [] }],
    unmanaged_vms: one ? [{ hv_id: vms[1][2].hv_id, name: "APLB Authority", state: "Running", running: true }, { hv_id: vms[1][3].hv_id, name: "build-scratch", state: "Off", running: false }] : [],
    requires_unmanaged_ack: one,
    ...(move && one ? { move_targets: [{ worker_id: 2, worker_name: "bare-metal-2", server_id: null, free_memory_mb: 12288, reserved_mb: 0, assigned_mb: 768, remaining_free_mb: 12288 - 768, stacks: ["web-preview"] }] } : {}),
    downtime, requires_downtime_ack: downtime.length > 0,
    blockers: one ? [...(move ? [] : ["stack web-preview is still on lattice-vm-12"]), ...(accept ? [] : ["stack queue is still on lattice-vm-13", "database orders-pg is still on lattice-vm-13"])] : [],
    ready: !one || (move && accept),
    estimated_downtime: { vm_shutdown_s: 120, install_s: kind === "rearm" ? 30 : 1500, reboot_s: 300, vm_start_s: 180, total_s: kind === "rearm" ? 630 : 2100 },
  };
};
const PLAN_TTL_MS = Number(process.env.PLAN_TTL_S ?? 900) * 1000;
const planExpiry = new Map(); // plan_id or rolling_id -> ms
let planGen = 0;
const withGen = (p, gen) => (p.kind !== "patch" || gen < 2 ? p : {
  ...p, updates: [...(p.updates ?? []), ...Array.from({ length: gen - 1 }, (_, i) => ({ id: `g${i}`, title: `2026-12 Security Update for Windows Defender (KB50600${10 + i})`, classification: "Definition Updates", severity: null, size_bytes: 2e6, reboot_required: false }))],
});
const planEntries = (ids, kind, move = false, accept = false) => {
  planGen++;
  const exp = Date.now() + PLAN_TTL_MS;
  const out = { kind, ...(move ? { move_stateless: true } : {}), ...(accept ? { accept_stateful_downtime: true } : {}), plans: ids.map((id, i) => ({ plan_id: `plan-${kind}-${id}-g${planGen}`, operation_id: 100 + i, server_id: id, expires_at: new Date(exp).toISOString(), plan: withGen(opPlan(id, kind, ids.length > 1, move, accept), planGen) })), ...(ids.length > 1 ? { rolling_id: `roll-g${planGen}` } : {}) };
  for (const e of out.plans) planExpiry.set(e.plan_id, exp);
  if (out.rolling_id) planExpiry.set(out.rolling_id, exp);
  return out;
};
const expired409 = { __status: 409, body: { success: false, error: "conflict", error_message: "the plan expired: plan again", error_code: 1000 } };
const isExpired = (id) => (planExpiry.get(id) ?? Infinity) <= Date.now();
const stepLog = (list, at0) => list.map(([step, status, detail], i) => ({ step, status, ...(detail ? { detail } : {}), at: iso(at0 - i * 60_000) }));
const ops = [
  { id: 41, plan_id: "p41", kind: "patch", server_id: 2, rolling_id: null, rolling_index: null, status: "running", step: "updates_install",
    steps: stepLog([["maintenance_on", "ok"], ["drain_check", "ok"], ["vm_shutdown", "ok", { stopped: 1 }], ["updates_install", "started", { updates: 4 }]], 6 * 60_000),
    plan: opPlan(2, "patch", false), report: null, error: null, job_id: "srvop-41-updates_install-ab12", ack_unmanaged_vms: false, created_by_user_id: 1, expires_at: iso(-H), started_at: iso(7 * 60_000), finished_at: null, updated_at: iso(30_000), created_at: iso(8 * 60_000) },
  { id: 38, plan_id: "p38", kind: "patch", server_id: 1, rolling_id: null, rolling_index: null, status: "failed_host_unreachable", step: "host_return",
    steps: stepLog([["maintenance_on", "ok"], ["drain_check", "ok"], ["vm_shutdown", "ok", { stopped: 2 }], ["updates_install", "ok", { installed: 2 }], ["host_reboot", "ok"], ["host_return", "failed", { waited_s: 1800 }]], 3 * D),
    plan: opPlan(1, "patch", false), report: { installed: ["KB5046616"], maintenance_left_on: true, status: "failed_host_unreachable" }, error: "the agent did not reconnect within 30m0s", job_id: null, ack_unmanaged_vms: true, created_by_user_id: 1, expires_at: iso(3 * D), started_at: iso(3 * D + 10 * 60_000), finished_at: iso(3 * D - 30 * 60_000), updated_at: iso(3 * D), created_at: iso(3 * D + 11 * 60_000) },
  { id: 35, plan_id: "p35", kind: "rearm", server_id: 1, rolling_id: null, rolling_index: null, status: "succeeded", step: "maintenance_off",
    steps: stepLog([["maintenance_on", "ok"], ["drain_check", "ok"], ["vm_shutdown", "skipped"], ["licence_rearm", "ok"], ["host_reboot", "ok"], ["host_return", "ok"], ["vm_start", "skipped"], ["verify", "ok", { expires_at: "2027-03-30" }], ["maintenance_off", "ok"]], 20 * D),
    plan: opPlan(1, "rearm", false), report: { licence_after: { expires_at: "2027-03-30T00:00:00Z" }, status: "succeeded", maintenance_left_on: false }, error: null, job_id: null, ack_unmanaged_vms: true, created_by_user_id: 1, expires_at: iso(20 * D), started_at: iso(20 * D + 15 * 60_000), finished_at: iso(20 * D), updated_at: iso(20 * D), created_at: iso(20 * D + 16 * 60_000) },
];
// Agent updates and image builds (APL-1024): one host command each.
ops.push(
  { id: 33, plan_id: "p33", kind: "agent_update", server_id: 1, rolling_id: null, rolling_index: null, status: "succeeded", step: "restarting",
    steps: stepLog([["downloading", "started"], ["verifying", "started"], ["swapping", "started"], ["restarting", "ok", { version: "v0.4.0", from_version: "v0.3.2", starts: 1 }]], 25 * D),
    plan: { version: "v0.4.0", from_version: "v0.3.2" }, report: { status: "succeeded", version: "v0.4.0", from_version: "v0.3.2", starts: 1 }, error: null, job_id: "srvjob-p33", ack_unmanaged_vms: false, created_by_user_id: 1, expires_at: null, started_at: iso(25 * D + 2 * 60_000), finished_at: iso(25 * D - 2 * 60_000), updated_at: iso(25 * D), created_at: iso(25 * D + 2 * 60_000) },
  { id: 30, plan_id: "p30", kind: "image_build", server_id: 1, rolling_id: null, rolling_index: null, status: "failed", step: "build",
    steps: stepLog([["build", "started", { line: "packer: waiting for SSH", minutes: 3, state: "running" }], ["build", "failed", { message: "apt-get update failed: temporary failure resolving archive.ubuntu.com" }]], 30 * D),
    plan: { image: "ubuntu-2404", runner_ref: "latest" }, report: { status: "failed", error: "image_build_failed", message: "apt-get update failed: temporary failure resolving archive.ubuntu.com" }, error: "image_build_failed: apt-get update failed: temporary failure resolving archive.ubuntu.com", job_id: "srvjob-p30", ack_unmanaged_vms: false, created_by_user_id: 1, expires_at: null, started_at: iso(30 * D + 20 * 60_000), finished_at: iso(30 * D), updated_at: iso(30 * D), created_at: iso(30 * D + 20 * 60_000) },
);
let nextOp = 50;
const busy409 = (id) => ({ __status: 409, body: { success: false, error: "conflict", error_message: "another operation is running or queued on this server", error_code: 1000, data: { reason: "busy", server_id: id } } });
const notWritable409 = (id, mod) => ({ __status: 409, body: { success: false, error: "conflict", error_message: `the host does not allow ${mod}: add it to writable_modules in the host's host.yaml`, error_code: 1000, data: { reason: "module_not_writable", server_id: id, module: mod } } });
function trackedStart(id, kind, body) {
  const s = servers.find((x) => x.id === id);
  if (!s) return undefined;
  const mod = kind === "agent_update" ? "agent.update" : "images.build";
  if (!(s.writable_modules ?? []).includes(mod)) return notWritable409(id, mod);
  if (!s.connected) return { __status: 409, body: { success: false, error: "conflict", error_message: "the host is not connected", error_code: 1000, data: { reason: "disconnected", server_id: id, module: mod } } };
  if (ops.some((o) => o.server_id === id && (o.status === "running" || o.status === "queued"))) return busy409(id);
  const opID = nextOp++;
  const op = kind === "agent_update"
    ? { kind, step: "verifying", plan: { version: body?.version ?? s.agent_latest_version, from_version: s.agent_version }, report: null,
        steps: stepLog([["downloading", "started", { bytes: 18_874_368 }], ["verifying", "started"]], 40_000) }
    : { kind, step: "build", plan: { image: body?.image ?? "ubuntu-2404", runner_ref: body?.runner_ref ?? "latest" },
        report: { progress: { line: "==> hyperv-iso.ubuntu: Waiting for SSH to become available...", minutes: 7, state: "running" } },
        steps: stepLog([["build", "started", { line: "==> hyperv-iso.ubuntu: Creating build directory", minutes: 0, state: "running" }]], 7 * 60_000) };
  const row = { id: opID, plan_id: `p${opID}`, server_id: id, rolling_id: null, rolling_index: null, status: "running", error: null, job_id: `srvjob-p${opID}`, ack_unmanaged_vms: false,
    created_by_user_id: 1, expires_at: null, started_at: iso(7 * 60_000), finished_at: null, updated_at: iso(10_000), created_at: iso(7 * 60_000), ...op };
  ops.unshift(row);
  return row;
}

const refusal409 = (ids) => ({ __status: 409, body: { success: false, error: "conflict", error_message: "the run is refused: move the stacks and databases off the affected workers, or acknowledge unmanaged vms", error_code: 1000,
  data: { refusals: Object.fromEntries(ids.filter((id) => id === 1).map((id) => { const p = opPlan(id, "patch", ids.length > 1); return [p.server_name, { server_id: id, reason: "stacks or databases are still on affected workers", blockers: p.blockers, requires_unmanaged_ack: true, unmanaged_vms: p.unmanaged_vms, workers: p.workers }]; })) } } });

function opsRoute(method, path, body) {
  if (path === "/admin/servers/operations") return ops;
  let m = path.match(/^\/admin\/servers\/operations\/(\d+)$/);
  if (m) return ops.find((o) => o.id === Number(m[1]));
  if (path === "/admin/servers/patch/plan") return planEntries(body?.server_ids ?? [], "patch", !!body?.move_stateless, !!body?.accept_stateful_downtime);
  if (path === "/admin/servers/patch") {
    if (isExpired(body?.rolling_id)) return expired409;
    return body?.confirm_names?.length ? refusal409([1, 2]) : null;
  }
  m = path.match(/^\/admin\/servers\/(\d+)\/(patch|rearm)\/plan$/);
  if (m) return planEntries([Number(m[1])], m[2], !!body?.move_stateless, !!body?.accept_stateful_downtime);
  m = path.match(/^\/admin\/servers\/(\d+)\/(agent\/update|images\/build)$/);
  if (m && method === "POST") return trackedStart(Number(m[1]), m[2] === "agent/update" ? "agent_update" : "image_build", body);
  m = path.match(/^\/admin\/servers\/(\d+)\/(patch|rearm)$/);
  if (m && method === "POST" && isExpired(body?.plan_id)) return expired409;
  if (m && method === "POST") return Number(m[1]) === 1 && m[2] === "patch" ? refusal409([1]) : { operation: ops[0] };
  return null;
}

const user = { id: 1, email: "admin@example.test", name: "Fixture Admin", role: "admin", auth_type: "local", active: true };

function route(method, path, body) {
  if (path === "/auth/self") return user;
  const or = opsRoute(method, path, body);
  if (or !== null) return or;
  const vr = vmRoute(method, path, body);
  if (vr !== null) return vr;
  if (path === "/admin/updates") return fleet();
  if (path.startsWith("/admin/versions")) return { api: { current: "", latest: "" }, web: { current: "", latest: "" }, runner: { latest: "", workers: [] } };
  if (path === "/admin/servers") return method === "GET" ? servers : null;
  if (path === "/admin/servers/join-tokens") return { token: "hjt_FIXTUREONLY", expires_at: new Date(now + 30 * 60_000).toISOString() };
  const m = path.match(/^\/admin\/servers\/(\d+)(?:\/(.*))?$/);
  if (m) {
    const id = Number(m[1]), sub = m[2] ?? "", s = servers.find((x) => x.id === id);
    if (!s) return undefined;
    if (method !== "GET") return { ok: true };
    if (sub === "") return { server: s, images: images[id] ?? [], live: live(id), capacity: capacity(id), connected: s.connected };
    if (sub === "inventory") return inventory(id);
    if (sub === "health") return id === 1 ? health() : [];
    if (sub === "updates") return updates(id);
    if (sub === "vms") return vms[id];
    if (sub === "capacity") return { report: report(id), summary: capacity(id) };
    if (sub === "forecast") return forecast(id);
    if (sub === "alerts") return alerts(id);
    if (sub.endsWith("/metrics")) return { resolution: "5m", since: iso(D), vms: [] };
  }
  return method === "GET" ? [] : { ok: true };
}

http.createServer((req, res) => {
  const origin = req.headers.origin ?? "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token, X-Request-ID");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    let body;
    try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
    let data;
    if (url.pathname.match(/^\/admin\/servers\/\d+\/metrics$/)) data = series(Number(url.pathname.split("/")[3]), url.searchParams.get("range") ?? "6h");
    else data = route(req.method, url.pathname, body);
    res.setHeader("Content-Type", "application/json");
    if (data === undefined) return res.writeHead(404).end(JSON.stringify({ success: false, error: "not_found", error_message: "resource not found", error_code: 1000 }));
    if (data && data.__status) return res.writeHead(data.__status).end(JSON.stringify(data.body));
    res.writeHead(200).end(JSON.stringify({ success: true, message: "OK", data }));
  });
}).listen(PORT, () => console.log(`mock lattice-api (servers fixture) on http://localhost:${PORT}`));
