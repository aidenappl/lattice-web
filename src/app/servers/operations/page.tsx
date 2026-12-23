"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Server, ServerOperation } from "@/types";
import { reqGetServerOperations } from "@/services/serverops.service";
import { reqGetServers } from "@/services/servers.service";
import { PageLoader } from "@/components/ui/loading";
import { LoadError, loadErrorReason } from "@/components/ui/load-error";
import { timeAgo } from "@/lib/utils";
import { OP_STATUS_LABEL, STEP_LABELS, opActive, opKindLabel, opPriority, opStatusTone } from "@/lib/serverops";
import { ToneText } from "@/components/servers/ServerUI";

const POLL_MS = 5000;

/** Patch, rearm, agent update and image build history across servers, newest first (the API returns 50). */
export default function ServerOperationsPage() {
  const [ops, setOps] = useState<ServerOperation[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [o, s] = await Promise.all([reqGetServerOperations(), reqGetServers()]);
    if (o.success) {
      // Plans that were never run are noise here.
      setOps((o.data ?? []).filter((x) => x.status !== "planned"));
      setLoadError(null);
    } else setLoadError(loadErrorReason(o));
    if (s.success) setServers(s.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    document.title = "Lattice - Server operations";
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const anyActive = ops.some((o) => opActive(o.status));
  useEffect(() => {
    if (!anyActive) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [anyActive, load]);

  const name = useMemo(() => new Map(servers.map((s) => [s.id, s.name])), [servers]);

  if (loading) return <PageLoader />;

  return (
    <div>
      <div className="page-header">
        <div className="flex-1">
          <div className="text-xs text-muted mb-1"><Link href="/servers" className="hover:text-primary">Servers</Link> /</div>
          <div className="page-title">Operations</div>
          <div className="page-subtitle">Patch, licence rearm, agent update and image build runs</div>
        </div>
      </div>
      <div className="py-6">
        {loadError ? <LoadError title="Operations unavailable" message="The operation history could not be loaded." reason={loadError} onRetry={load} /> : (
          <div className="panel">
            <table className="data-table">
              <thead><tr><th>#</th><th>Server</th><th>Kind</th><th>Status</th><th className="hidden md:table-cell">Step</th><th className="hidden lg:table-cell">Started</th><th className="hidden lg:table-cell">Finished</th></tr></thead>
              <tbody>
                {ops.length === 0 ? (
                  <tr><td colSpan={7} className="text-center text-sm text-muted !py-12">No operation has run yet.</td></tr>
                ) : ops.map((o) => {
                  const pri = opPriority(o.status);
                  return (
                    <tr key={o.id} className="!cursor-default">
                      <td><Link href={`/servers/operations/${o.id}`} className="text-primary hover:text-info mono">#{o.id}</Link></td>
                      <td className="text-xs"><Link href={`/servers/${o.server_id}`} className="hover:text-info">{name.get(o.server_id) ?? `#${o.server_id}`}</Link>{o.rolling_id && <span className="text-muted"> · rolling {(o.rolling_index ?? 0) + 1}</span>}</td>
                      <td className="text-xs">{opKindLabel(o.kind)}</td>
                      <td className="text-xs"><ToneText tone={opStatusTone(o.status)}>{OP_STATUS_LABEL[o.status] ?? o.status}</ToneText>{pri && <span className="ml-1 text-[10px] mono text-failed">{pri}</span>}</td>
                      <td className="text-xs hidden md:table-cell text-secondary">{o.step ? (STEP_LABELS[o.step] ?? o.step) : "—"}</td>
                      <td className="text-xs hidden lg:table-cell">{o.started_at ? timeAgo(o.started_at) : "—"}</td>
                      <td className="text-xs hidden lg:table-cell">{o.finished_at ? timeAgo(o.finished_at) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
