"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import type { ServerAlerts } from "@/types";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-modal";
import { reqDeleteServerSnooze, reqEndServerMaintenance, reqSetServerMaintenance, reqSnoozeServerAlert } from "@/services/servers.service";
import { Empty, Panel, ToneText } from "./ServerUI";

const SNOOZES = [
  { minutes: 60, label: "1 h" },
  { minutes: 8 * 60, label: "8 h" },
  { minutes: 24 * 60, label: "1 d" },
  { minutes: 7 * 24 * 60, label: "7 d" },
];

const MAINTENANCE_HOURS = [1, 4, 24, 72];

/** Current alert conditions, snoozes and maintenance. Changing them needs editor (the API's RequireEditor). */
export function ServerAlertsPanel({ serverID, alerts, canAct, onChanged }: { serverID: number; alerts: ServerAlerts | null; canAct: boolean; onChanged: () => void }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  if (!alerts) return null;

  const run = async (key: string, fn: () => Promise<{ success: boolean; error_message?: string }>, ok: string) => {
    setBusy(key);
    const res = await fn();
    setBusy(null);
    if (res.success) {
      toast.success(ok);
      onChanged();
    } else toast.error(res.error_message || "Request failed");
  };

  const startMaintenance = async (hours: number) => {
    const yes = await confirm({ title: `Maintenance for ${hours} h?`, message: "No alerts fire for this server until it ends. Monitoring continues.", confirmLabel: "Start maintenance", variant: "warning" });
    if (!yes) return;
    const until = new Date(Date.now() + hours * 3_600_000).toISOString();
    await run("maint", () => reqSetServerMaintenance(serverID, until), "Maintenance started");
  };

  return (
    <Panel
      title={<>Alerts <span className="muted">{alerts.alerts.length} active</span></>}
      right={
        alerts.in_maintenance ? (
          <span className="flex items-center gap-2 text-[11px]">
            <ToneText tone="warn">maintenance until {new Date(alerts.maintenance_until!).toLocaleString()}</ToneText>
            {canAct && <Button size="sm" variant="ghost" loading={busy === "maint"} onClick={() => run("maint", () => reqEndServerMaintenance(serverID), "Maintenance ended")}>End</Button>}
          </span>
        ) : canAct ? (
          <span className="flex items-center gap-1 text-[11px] text-muted">
            Maintenance:
            {MAINTENANCE_HOURS.map((h) => (
              <Button key={h} size="sm" variant="ghost" disabled={busy !== null} onClick={() => startMaintenance(h)}>{h} h</Button>
            ))}
          </span>
        ) : null
      }
    >
      {alerts.alerts.length === 0 ? <Empty>No alert conditions right now.</Empty> : (
        <ul className="divide-y divide-border-subtle">
          {alerts.alerts.map((a) => {
            const sn = alerts.snoozes.find((s) => s.event === a.event);
            return (
              <li key={a.event} className="px-4 py-2.5 flex flex-wrap items-center gap-3">
                <ToneText tone={a.priority === "critical" || a.priority === "high" ? "crit" : "warn"} className="text-[11px] mono w-16 shrink-0">{a.priority}</ToneText>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-primary">{a.message}</div>
                  <div className="text-[11px] text-muted mono">{a.event}{sn && ` · snoozed until ${new Date(sn.until).toLocaleString()}`}</div>
                </div>
                {canAct && (sn ? (
                  <Button size="sm" variant="ghost" loading={busy === `un-${sn.id}`} onClick={() => run(`un-${sn.id}`, () => reqDeleteServerSnooze(serverID, sn.id), "Snooze removed")}>Unsnooze</Button>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-muted">
                    Snooze
                    {SNOOZES.map((s) => (
                      <Button key={s.minutes} size="sm" variant="ghost" disabled={busy !== null}
                        onClick={() => run(`sn-${a.event}`, () => reqSnoozeServerAlert(serverID, { event: a.event, minutes: s.minutes }), `Snoozed for ${s.label}`)}>
                        {s.label}
                      </Button>
                    ))}
                  </span>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
