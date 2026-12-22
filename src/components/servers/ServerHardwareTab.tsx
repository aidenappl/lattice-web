"use client";

import type { ServerHealthCheck, ServerInventoryData } from "@/types";
import { formatGB, formatMB, healthTone } from "@/lib/servers";
import { Dot, Empty, Evidence, KV, Panel } from "./ServerUI";

/** Disk wear/temperature/health come from the disk.health and disk.reliability checks. */
function diskEvidence(health: ServerHealthCheck[], key: string) {
  return health.find((c) => c.key === key) ?? null;
}

export function ServerHardwareTab({ inventory, collectedAt, health }: { inventory: ServerInventoryData | null; collectedAt: string | null; health: ServerHealthCheck[] }) {
  if (!inventory) return <Empty>No inventory reported yet. Use Refresh → inventory, or wait for the next daily report.</Empty>;
  const dimms = inventory.memory?.dimms ?? [];
  const slots = Math.max(inventory.memory?.slots_total ?? 0, dimms.length);
  const bySlot = new Map(dimms.map((d) => [d.slot, d]));
  const slotNames = slots > dimms.length
    ? [...dimms.map((d) => d.slot), ...Array.from({ length: slots - dimms.length }, (_, i) => `empty ${i + 1}`)]
    : dimms.map((d) => d.slot);
  const diskHealth = diskEvidence(health, "disk.health");
  const diskRel = diskEvidence(health, "disk.reliability");

  return (
    <div className="p-4 space-y-4">
      {collectedAt && <div className="text-xs text-muted">Inventory collected {new Date(collectedAt).toLocaleString()}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel title="System">
          <dl className="px-4 py-3 text-sm">
            <KV label="Manufacturer">{inventory.system?.manufacturer}</KV>
            <KV label="Model">{inventory.system?.model}</KV>
            <KV label="Serial" mono>{inventory.system?.serial}</KV>
            <KV label="BIOS" mono>{[inventory.system?.bios_version, inventory.system?.bios_date].filter(Boolean).join(" · ") || null}</KV>
            <KV label="Secure Boot">{inventory.system?.secure_boot == null ? "unknown" : inventory.system.secure_boot ? "on" : "off"}</KV>
            <KV label="TPM">{inventory.system?.tpm == null ? "unknown" : inventory.system.tpm ? "present" : "absent"}</KV>
          </dl>
        </Panel>
        <Panel title="Processor">
          <dl className="px-4 py-3 text-sm">
            <KV label="Model">{inventory.cpu?.model}</KV>
            <KV label="Topology">{inventory.cpu ? `${inventory.cpu.sockets} sockets · ${inventory.cpu.cores} cores · ${inventory.cpu.threads} threads` : null}</KV>
            <KV label="Clock">{inventory.cpu?.base_mhz ? `${inventory.cpu.base_mhz} MHz base${inventory.cpu.max_mhz ? ` · ${inventory.cpu.max_mhz} max` : ""}` : null}</KV>
            <KV label="Virtualization">{inventory.cpu?.virtualization ? "enabled" : "off"}</KV>
            <KV label="NUMA nodes">{inventory.hyperv?.numa_nodes}</KV>
          </dl>
        </Panel>
      </div>

      <Panel title={<>Memory <span className="muted">{formatMB(inventory.memory?.total_mb ?? 0)}{inventory.memory?.ecc ? " · ECC" : ""} · {dimms.length} of {slots || "?"} slots</span></>}>
        {slotNames.length === 0 ? <Empty>No DIMM information.</Empty> : (
          <div className="p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {slotNames.map((slot) => {
              const d = bySlot.get(slot);
              return (
                <div key={slot} className={`rounded-md border p-2 text-[11px] ${d ? "border-brand/40 bg-brand/5" : "border-dashed border-border text-muted"}`}>
                  <div className="mono text-muted truncate" title={slot}>{d ? slot : "empty"}</div>
                  {d && <>
                    <div className="text-primary font-medium">{formatMB(d.size_mb)}</div>
                    <div className="text-secondary">{d.speed_mhz} MHz</div>
                    <div className="text-muted truncate" title={`${d.manufacturer} ${d.part_number}`}>{d.manufacturer}</div>
                  </>}
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <Panel title="Disks" right={diskHealth && <span className="inline-flex items-center gap-1.5 text-[11px]"><Dot tone={healthTone(diskHealth.status)} />health {diskHealth.status}</span>}>
        {(inventory.disks ?? []).length === 0 ? <Empty>No disks reported.</Empty> : (
          <table className="data-table">
            <thead><tr><th>Model</th><th>Size</th><th>Media</th><th className="hidden md:table-cell">Bus</th><th className="hidden lg:table-cell">Serial</th><th className="hidden lg:table-cell">Firmware</th></tr></thead>
            <tbody>
              {(inventory.disks ?? []).map((d) => (
                <tr key={d.id} className="!cursor-default">
                  <td className="text-primary">{d.model}</td>
                  <td className="mono text-xs">{formatGB(d.size_bytes)}</td>
                  <td className="text-xs">{d.media_type}</td>
                  <td className="text-xs hidden md:table-cell">{d.bus_type}</td>
                  <td className="mono text-xs hidden lg:table-cell">{d.serial}</td>
                  <td className="mono text-xs hidden lg:table-cell">{d.firmware}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(diskHealth || diskRel) && (
          <div className="px-4 py-3 border-t border-border-subtle grid grid-cols-1 md:grid-cols-2 gap-4">
            {[diskHealth, diskRel].filter(Boolean).map((c) => (
              <div key={c!.key}>
                <div className="text-xs text-primary flex items-center gap-1.5"><Dot tone={healthTone(c!.status)} />{c!.key === "disk.reliability" ? "Wear & temperature" : "Health"}: {c!.summary ?? c!.status}</div>
                <Evidence value={c!.evidence} />
              </div>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel title="Network adapters">
          {(inventory.nics ?? []).length === 0 ? <Empty>No adapters reported.</Empty> : (
            <table className="data-table">
              <thead><tr><th>Name</th><th>Speed</th><th className="hidden md:table-cell">MAC</th><th>vSwitch</th></tr></thead>
              <tbody>
                {(inventory.nics ?? []).map((n) => (
                  <tr key={n.name} className="!cursor-default">
                    <td className="text-primary">{n.name}<div className="text-[11px] text-muted mono">{n.driver_version}</div></td>
                    <td className="mono text-xs">{n.speed_mbps >= 1000 ? `${n.speed_mbps / 1000} Gb/s` : `${n.speed_mbps} Mb/s`}</td>
                    <td className="mono text-xs hidden md:table-cell">{n.mac}</td>
                    <td className="text-xs">{n.vswitch || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel title="Virtual switches">
          {(inventory.vswitches ?? []).length === 0 ? <Empty>No virtual switches.</Empty> : (
            <table className="data-table">
              <thead><tr><th>Name</th><th>Type</th><th>Uplink</th><th>VLAN</th></tr></thead>
              <tbody>
                {(inventory.vswitches ?? []).map((v) => (
                  <tr key={v.name} className="!cursor-default">
                    <td className="text-primary">{v.name}</td><td className="text-xs">{v.type}</td><td className="text-xs">{v.nic || "—"}</td><td className="mono text-xs">{v.vlan ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </div>
  );
}
