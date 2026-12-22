"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ServerOperation, ServerOpKind } from "@/types";
import { Button } from "@/components/ui/button";
import { PatchPlanModal } from "@/components/serverops/PatchPlanModal";
import { reqGetServerOperations } from "@/services/serverops.service";
import { OP_STATUS_LABEL, opPriority, opStatusTone } from "@/lib/serverops";
import type { Server, ServerUpdates } from "@/types";
import { isSecurityUpdate, kbLink, latestCumulative, licenceCountdown, osHeadline, rebootAge, updateCounts } from "@/lib/servers";
import { formatBytes, timeAgo } from "@/lib/utils";
import { Empty, KV, Panel, ToneText } from "./ServerUI";

type Filter = "all" | "security" | "critical" | "reboot";

function Title({ title, id }: { title: string | null; id: string }) {
  const kb = kbLink(title);
  return (
    <span>
      <span className="text-primary">{title ?? id}</span>
      {kb && <a href={kb.url} target="_blank" rel="noopener noreferrer" className="ml-2 text-[11px] text-info hover:underline">{kb.kb} ↗</a>}
    </span>
  );
}

/** canOperate: an admin (plans and runs are session-admin only in the API). */
export function ServerUpdatesTab({ server, updates, canOperate = false }: { server: Server; updates: ServerUpdates | null; canOperate?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [planKind, setPlanKind] = useState<ServerOpKind | null>(null);
  const [ops, setOps] = useState<ServerOperation[]>([]);

  useEffect(() => {
    let live = true;
    void reqGetServerOperations({ server_id: server.id }).then((r) => {
      if (live && r.success) setOps((r.data ?? []).filter((o) => o.status !== "planned").slice(0, 5));
    });
    return () => {
      live = false;
    };
  }, [server.id]);
  const pending = useMemo(() => updates?.pending ?? [], [updates]);
  const history = useMemo(
    () => [...(updates?.history ?? [])].sort((a, b) => (b.installed_at ?? b.first_seen_at).localeCompare(a.installed_at ?? a.first_seen_at)),
    [updates],
  );
  if (!updates) return <Empty>No update report yet.</Empty>;
  const st = updates.status;
  const counts = updateCounts(pending);
  const cu = latestCumulative(pending);
  const reboot = st ? rebootAge(st.reboot_pending, st.reboot_pending_since) : null;
  const lic = licenceCountdown(st?.licence);
  const shown = pending.filter((u) =>
    filter === "all" ? true : filter === "security" ? isSecurityUpdate(u) : filter === "critical" ? (u.severity ?? "").toLowerCase() === "critical" : u.reboot_required,
  );

  return (
    <div className="p-4 space-y-4">
      {(canOperate || ops.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {canOperate && (
            <>
              <Button size="sm" onClick={() => setPlanKind("patch")} disabled={!server.connected} title={server.connected ? undefined : "The server is not connected"}>Plan patch</Button>
              {st?.licence?.eval && <Button size="sm" variant="secondary" onClick={() => setPlanKind("rearm")} disabled={!server.connected}>Plan rearm</Button>}
            </>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-muted">
            {ops.map((o) => (
              <Link key={o.id} href={`/servers/operations/${o.id}`} className="hover:text-primary">
                {o.kind} #{o.id} <ToneText tone={opStatusTone(o.status)}>{OP_STATUS_LABEL[o.status] ?? o.status}</ToneText>{opPriority(o.status) === "P1" && " (P1)"}
              </Link>
            ))}
            <Link href="/servers/operations" className="hover:text-primary">All operations →</Link>
          </span>
        </div>
      )}
      {canOperate && planKind && <PatchPlanModal open kind={planKind} serverIDs={[server.id]} onClose={() => setPlanKind(null)} />}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Panel title="Patch level">
          <dl className="px-4 py-3 text-sm">
            <KV label="Installed">{osHeadline(server)}</KV>
            <KV label="Latest cumulative">{cu ? <ToneText tone="warn">{kbLink(cu.title)?.kb ?? cu.update_id} pending</ToneText> : <ToneText tone="ok">installed</ToneText>}</KV>
            <KV label="Last check">{st?.checked_at ? timeAgo(st.checked_at) : "never"}</KV>
            {st && !st.check_ok && <KV label="Check error"><ToneText tone="crit">{st.check_error ?? "failed"}</ToneText></KV>}
          </dl>
        </Panel>
        <Panel title="Reboot & licence">
          <dl className="px-4 py-3 text-sm">
            <KV label="Reboot">{reboot ? <ToneText tone={reboot.tone}>pending {reboot.label}</ToneText> : "not required"}</KV>
            {(st?.reboot_reasons ?? []).length > 0 && <KV label="Why">{st!.reboot_reasons!.join(", ")}</KV>}
            <KV label="Licence">{st?.licence?.name ?? "—"}</KV>
            <KV label="Expires"><ToneText tone={lic.tone}>{lic.label}</ToneText></KV>
            {st?.licence?.rearms_remaining != null && <KV label="Rearms left">{st.licence.rearms_remaining}</KV>}
          </dl>
        </Panel>
        <Panel title="Defender">
          <dl className="px-4 py-3 text-sm">
            <KV label="Real-time">{st?.defender ? (st.defender.enabled ? <ToneText tone="ok">on</ToneText> : <ToneText tone="crit">off</ToneText>) : "—"}</KV>
            <KV label="Definitions" mono>{st?.defender?.definitions_version}</KV>
            <KV label="Age">{st?.defender ? <ToneText tone={st.defender.definitions_age_hours > 72 ? "warn" : "ok"}>{Math.round(st.defender.definitions_age_hours)} h</ToneText> : "—"}</KV>
          </dl>
        </Panel>
      </div>

      <Panel
        title={<>Pending <span className="muted">{counts.total} · {counts.security} security · {counts.critical} critical</span></>}
        right={
          <div className="flex gap-1" role="group" aria-label="Filter pending updates">
            {(["all", "security", "critical", "reboot"] as Filter[]).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                className={`segmented-option px-2 py-0.5 text-[11px] rounded ${filter === f ? "bg-surface-elevated text-primary" : "text-muted hover:text-primary"}`}>
                {f === "reboot" ? "needs reboot" : f}
              </button>
            ))}
          </div>
        }
      >
        {shown.length === 0 ? <Empty>{pending.length === 0 ? "Up to date." : "Nothing matches this filter."}</Empty> : (
          <table className="data-table">
            <thead><tr><th>Update</th><th className="hidden md:table-cell">Classification</th><th>Severity</th><th className="hidden lg:table-cell">Size</th><th className="hidden lg:table-cell">Released</th><th className="hidden sm:table-cell">Reboot</th></tr></thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id} className="!cursor-default">
                  <td className="text-sm"><Title title={u.title} id={u.update_id} /></td>
                  <td className="text-xs hidden md:table-cell">{u.classification ?? "—"}</td>
                  <td className="text-xs"><ToneText tone={(u.severity ?? "").toLowerCase() === "critical" ? "crit" : u.severity ? "warn" : "muted"}>{u.severity ?? "—"}</ToneText></td>
                  <td className="mono text-xs hidden lg:table-cell">{u.size_bytes ? formatBytes(u.size_bytes) : "—"}</td>
                  <td className="text-xs hidden lg:table-cell">{u.released_at ? new Date(u.released_at).toLocaleDateString() : "—"}</td>
                  <td className="text-xs hidden sm:table-cell">{u.reboot_required ? "yes" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel title={<>History <span className="muted">{history.filter((h) => h.state === "failed").length} failed</span></>}>
        {history.length === 0 ? <Empty>No install history yet.</Empty> : (
          <ol className="divide-y divide-border-subtle">
            {history.map((h) => (
              <li key={h.id} className="px-4 py-2 flex gap-3 text-sm">
                <span className="w-28 shrink-0 text-xs text-muted">{h.installed_at ? new Date(h.installed_at).toLocaleDateString() : "—"}</span>
                <span className="flex-1 min-w-0"><Title title={h.title} id={h.update_id} /></span>
                <span className="text-xs shrink-0">
                  {h.state === "failed" ? <ToneText tone="crit">failed {h.hresult ?? ""}</ToneText> : <ToneText tone="ok">{h.state}</ToneText>}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}
