"use client";

import type { HostMetrics, ServerInventoryData } from "@/types";
import { formatRate } from "@/lib/servers";
import { Empty, Panel, ToneText } from "./ServerUI";

export function ServerNetworkTab({ inventory, live }: { inventory: ServerInventoryData | null; live: HostMetrics | null }) {
  const nicInfo = new Map((inventory?.nics ?? []).map((n) => [n.name, n]));
  const nics = live?.nics ?? [];
  const vsw = live?.vswitches ?? [];
  return (
    <div className="p-4 space-y-4">
      <Panel title={<>Adapters <span className="muted">live</span></>}>
        {nics.length === 0 ? <Empty>{live ? "No adapters in the live sample." : "Live adapter traffic appears while the agent is connected."}</Empty> : (
          <table className="data-table">
            <thead><tr><th>Adapter</th><th>Link</th><th>Rx</th><th>Tx</th><th>Errors</th><th>Drops</th><th className="hidden md:table-cell">vSwitch</th></tr></thead>
            <tbody>
              {nics.map((n) => (
                <tr key={n.name} className="!cursor-default">
                  <td className="text-primary">{n.name}</td>
                  <td className="text-xs"><ToneText tone={n.link_up ? "ok" : "crit"}>{n.link_up ? `up · ${n.speed_mbps >= 1000 ? `${n.speed_mbps / 1000} Gb/s` : `${n.speed_mbps} Mb/s`}` : "down"}</ToneText></td>
                  <td className="mono text-xs">{formatRate(n.rx_bps)}</td>
                  <td className="mono text-xs">{formatRate(n.tx_bps)}</td>
                  <td className="mono text-xs"><ToneText tone={n.errors > 0 ? "warn" : "muted"}>{n.errors}</ToneText></td>
                  <td className="mono text-xs"><ToneText tone={n.drops > 0 ? "warn" : "muted"}>{n.drops}</ToneText></td>
                  <td className="text-xs hidden md:table-cell">{nicInfo.get(n.name)?.vswitch || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel title="Virtual switches">
        {vsw.length === 0 && (inventory?.vswitches ?? []).length === 0 ? <Empty>No virtual switches.</Empty> : (
          <table className="data-table">
            <thead><tr><th>Name</th><th>Type</th><th>Uplink</th><th>VLAN</th><th>Rx</th><th>Tx</th></tr></thead>
            <tbody>
              {(inventory?.vswitches ?? vsw.map((v) => ({ name: v.name, type: "", nic: "", vlan: null }))).map((v) => {
                const l = vsw.find((x) => x.name === v.name);
                return (
                  <tr key={v.name} className="!cursor-default">
                    <td className="text-primary">{v.name}</td><td className="text-xs">{v.type || "—"}</td><td className="text-xs">{v.nic || "—"}</td>
                    <td className="mono text-xs">{v.vlan ?? "—"}</td>
                    <td className="mono text-xs">{l ? formatRate(l.rx_bps) : "—"}</td><td className="mono text-xs">{l ? formatRate(l.tx_bps) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
