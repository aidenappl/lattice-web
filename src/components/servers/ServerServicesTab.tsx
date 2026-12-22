"use client";

import type { ServerHealthCheck } from "@/types";
import { SERVICE_EVENT_CHECKS, healthLabel, healthTone, sortHealth } from "@/lib/servers";
import { timeAgo } from "@/lib/utils";
import { Dot, Empty, Evidence, Panel } from "./ServerUI";

/** Services and event-log findings: the health checks that come from them, evidence in full. */
export function ServerServicesTab({ health }: { health: ServerHealthCheck[] }) {
  const svc = sortHealth(health.filter((c) => SERVICE_EVENT_CHECKS.includes(c.key)));
  return (
    <div className="p-4">
      <Panel title={<>Services &amp; events <span className="muted">from the agent&apos;s health checks</span></>}>
        {svc.length === 0 ? <Empty>No service or event checks reported yet.</Empty> : (
          <ul className="divide-y divide-border-subtle">
            {svc.map((c) => (
              <li key={c.key} className="px-4 py-3 flex gap-3">
                <span className="pt-1.5"><Dot tone={healthTone(c.status)} label={c.status} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-primary">{healthLabel(c.key)}</span>
                    <span className="text-[11px] text-muted">{timeAgo(c.observed_at)}</span>
                  </div>
                  {c.summary && <div className="text-xs text-secondary">{c.summary}</div>}
                  <Evidence value={c.evidence} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
