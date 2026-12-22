"use client";

import { useEffect, useRef } from "react";
import type { VM } from "@/types";
import { vmTimeline, type PhaseState } from "@/lib/vms";
import { cn } from "@/lib/utils";

const DOT: Record<PhaseState, string> = {
  done: "bg-healthy border-healthy",
  active: "bg-pending border-pending animate-pulse",
  failed: "bg-failed border-failed",
  todo: "bg-transparent border-border-strong",
};

/** Cloning disk → … → Online, with the failure and the console tail. */
export function VMProgress({ vm }: { vm: VM }) {
  const steps = vmTimeline(vm);
  const consoleRef = useRef<HTMLPreElement>(null);

  // Keep the newest console lines in view as they arrive.
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [vm.console_tail]);

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap gap-x-1 gap-y-3" aria-label="Provisioning progress">
        {steps.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2 text-xs" aria-current={s.state === "active" ? "step" : undefined}>
            <span className={cn("h-2.5 w-2.5 rounded-full border-2", DOT[s.state])} aria-hidden />
            <span className={s.state === "todo" ? "text-muted" : s.state === "failed" ? "text-failed" : "text-primary"}>
              {s.label}
              <span className="sr-only"> ({s.state})</span>
            </span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-border" aria-hidden />}
          </li>
        ))}
      </ol>
      {vm.status === "failed" && vm.error && (
        <div className="rounded-md border border-failed/40 bg-failed/10 px-3 py-2 text-sm text-failed">
          {vm.error}
          {vm.attempt > 1 && <span className="text-xs text-muted"> · attempt {vm.attempt}</span>}
        </div>
      )}
      <div>
        <div className="text-[11px] uppercase tracking-wider text-muted mb-1">Console {vm.console_tail ? "" : "· nothing yet"}</div>
        <pre ref={consoleRef} className="mono text-[11px] leading-relaxed bg-surface-alt rounded-md p-3 max-h-72 overflow-auto whitespace-pre-wrap text-secondary" tabIndex={0} aria-label="Console output">
          {vm.console_tail || "The VM's serial console appears here once it boots."}
        </pre>
      </div>
    </div>
  );
}
