"use client";

import type { ServerCapacityReport, ServerForecast, ServerInventoryData } from "@/types";
import { formatGB } from "@/lib/servers";
import { Empty, Panel, ToneText } from "./ServerUI";

export function ServerStorageTab({ inventory, report, forecast, storagePath }: {
  inventory: ServerInventoryData | null;
  report: ServerCapacityReport | null;
  forecast: ServerForecast | null;
  storagePath: string | null;
}) {
  const fc = new Map((forecast?.volumes ?? []).map((v) => [v.path, v]));
  const inv = new Map((inventory?.volumes ?? []).map((v) => [v.path, v]));
  const vols = report?.storage ?? inventory?.volumes?.map((v) => ({ path: v.path, total_bytes: v.size_bytes, free_bytes: v.free_bytes })) ?? [];
  const images = report?.images ?? [];

  return (
    <div className="p-4 space-y-4">
      <Panel title={<>Volumes {storagePath && <span className="muted">VM storage path {storagePath}</span>}</>}>
        {vols.length === 0 ? <Empty>No volumes reported.</Empty> : (
          <table className="data-table">
            <thead><tr><th>Volume</th><th>Used</th><th>Free</th><th className="hidden md:table-cell">Trend</th><th>Full in</th><th className="hidden lg:table-cell">FS / BitLocker</th></tr></thead>
            <tbody>
              {vols.map((v) => {
                const used = v.total_bytes > 0 ? ((v.total_bytes - v.free_bytes) * 100) / v.total_bytes : 0;
                const f = fc.get(v.path);
                const i = inv.get(v.path);
                const tone = used >= 90 ? "crit" : used >= 80 ? "warn" : "ok";
                return (
                  <tr key={v.path} className="!cursor-default">
                    <td className="mono text-primary">{v.path}{i?.label && <span className="text-muted"> {i.label}</span>}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 rounded-full bg-surface-alt overflow-hidden" aria-hidden>
                          <div className={tone === "crit" ? "h-full bg-failed" : tone === "warn" ? "h-full bg-pending" : "h-full bg-healthy"} style={{ width: `${used}%` }} />
                        </div>
                        <ToneText tone={tone} className="mono text-xs">{used.toFixed(0)}%</ToneText>
                      </div>
                    </td>
                    <td className="mono text-xs">{formatGB(v.free_bytes)} of {formatGB(v.total_bytes)}</td>
                    <td className="mono text-xs hidden md:table-cell">{f ? `${f.bytes_per_day >= 0 ? "+" : ""}${formatGB(f.bytes_per_day)}/day` : "—"}</td>
                    <td className="text-xs">
                      {f?.days_to_full != null ? <ToneText tone={f.days_to_full < 14 ? "crit" : f.days_to_full < 60 ? "warn" : "ok"}>{Math.round(f.days_to_full)} days</ToneText> : <span className="text-muted">not filling</span>}
                    </td>
                    <td className="text-xs hidden lg:table-cell">{i ? `${i.fs} · ${i.bitlocker || "—"}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel title={<>Golden images <span className="muted">for new worker VMs</span></>}>
        {images.length === 0 ? <Empty>No images registered on this host (lattice-host image import).</Empty> : (
          <table className="data-table">
            <thead><tr><th>Name</th><th>OS</th><th>Version</th><th>Size</th><th className="hidden lg:table-cell">SHA-256</th><th>Built</th></tr></thead>
            <tbody>
              {images.map((im) => (
                <tr key={im.name} className="!cursor-default">
                  <td className="text-primary">{im.name}</td><td className="text-xs">{im.os}</td><td className="mono text-xs">{im.version}</td>
                  <td className="mono text-xs">{formatGB(im.size_bytes)}</td>
                  <td className="mono text-[11px] text-muted hidden lg:table-cell" title={im.sha256}>{im.sha256.slice(0, 16)}…</td>
                  <td className="text-xs">{im.built_at ? new Date(im.built_at).toLocaleDateString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
