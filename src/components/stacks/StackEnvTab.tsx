"use client";

import { useEffect, useState, useMemo } from "react";
import { EnvVarEditor } from "@/components/ui/env-var-editor";
import { Button } from "@/components/ui/button";
import { reqGetGlobalEnvVars } from "@/services/admin.service";
import type { GlobalEnvVar } from "@/types";
import { composeEnvRefs, TOP_LEVEL, undefinedRefs } from "@/lib/compose-refs";

function UnsetBox({
  title,
  keys,
  servicesOf,
  children,
}: {
  title: string;
  keys: string[];
  servicesOf: (key: string) => string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4 rounded-lg border border-failed/30 bg-failed/5 p-3">
      <p className="text-xs text-failed font-medium mb-1.5">{title}</p>
      <ul className="space-y-0.5">
        {keys.map((key) => (
          <li key={key} className="text-[11px] font-mono text-secondary">
            {key}
            <span className="text-muted"> &larr; {servicesOf(key)}</span>
          </li>
        ))}
      </ul>
      <p className="text-[10px] text-muted mt-1.5">{children}</p>
    </div>
  );
}

function envKeys(raw: string): string[] {
  if (!raw.trim()) return [];
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? Object.keys(obj) : [];
  } catch {
    return [];
  }
}

interface StackEnvTabProps {
  envVars: string;
  onChange: (value: string) => void;
  onSave: () => void;
  saving: boolean;
  canEdit: boolean;
  highlightVar?: string;
  onClearHighlight?: () => void;
  composeYaml?: string;
  secretKeys?: Set<string>;
  onToggleSecret?: (key: string) => void;
  canUnmarkSecrets?: boolean;
}

export function StackEnvTab({
  envVars,
  onChange,
  onSave,
  saving,
  canEdit: userCanEdit,
  highlightVar,
  onClearHighlight,
  composeYaml,
  secretKeys,
  onToggleSecret,
  canUnmarkSecrets,
}: StackEnvTabProps) {
  const [globalVars, setGlobalVars] = useState<GlobalEnvVar[]>([]);
  const [globalLoading, setGlobalLoading] = useState(true);

  useEffect(() => {
    reqGetGlobalEnvVars().then((res) => {
      if (res.success) setGlobalVars(res.data ?? []);
      setGlobalLoading(false);
    });
  }, []);

  // Which compose services reference each ${VAR} (APL-669).
  const composeRefs = useMemo(() => composeEnvRefs(composeYaml), [composeYaml]);

  // Referenced in compose, plus global var keys (inherited, so always "in use").
  const referencedVars = useMemo(() => {
    const refs = new Set<string>(composeRefs.byVar.keys());
    for (const gv of globalVars) refs.add(gv.key);
    return refs;
  }, [composeRefs, globalVars]);

  // Referenced but defined nowhere: the container gets the literal text.
  // Referenced but defined nowhere. `${VAR:?}` fails the deploy; a plain
  // `${VAR}` reaches the container as literal text; fallback forms are fine.
  const unset = useMemo(
    () =>
      globalLoading
        ? { required: [], literal: [] }
        : undefinedRefs(composeRefs, [...envKeys(envVars), ...globalVars.map((g) => g.key)]),
    [composeRefs, envVars, globalVars, globalLoading],
  );
  const servicesOf = (key: string) => (composeRefs.byVar.get(key) ?? []).join(", ");

  return (
    <div className="card p-5">
      {/* Global Variables Section */}
      <div className="mb-4">
        <h3 className="text-xs font-medium text-muted uppercase tracking-wider mb-2">
          Inherited Global Variables
        </h3>
        {globalLoading ? (
          <div className="rounded-lg border border-border-subtle p-4">
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className="h-3.5 w-3.5 border-2 border-muted/30 border-t-muted rounded-full animate-spin" />
              Loading global variables...
            </div>
          </div>
        ) : globalVars.length > 0 ? (
          <>
            <div className="rounded-lg border border-border-subtle overflow-hidden overflow-x-auto">
              <table className="w-full min-w-[300px]">
                <tbody className="divide-y divide-border-subtle">
                  {globalVars.map((gv) => (
                    <tr key={gv.id}>
                      <td className="px-3 py-1.5 text-xs font-mono text-secondary w-1/3 break-all">
                        {gv.key}
                      </td>
                      <td className="px-3 py-1.5 text-xs font-mono text-muted">
                        {gv.is_secret ? "\u2022\u2022\u2022\u2022\u2022" : gv.value}
                      </td>
                      <td className="px-3 py-1.5 text-[10px] text-dimmed">global</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-muted mt-1">
              These are overridden by stack-level variables with the same key.
            </p>
          </>
        ) : (
          <div className="rounded-lg border border-border-subtle p-3">
            <p className="text-xs text-muted">No global variables configured</p>
          </div>
        )}
      </div>

      <h2 className="text-sm font-medium text-primary mb-4">
        Stack Environment Variables
      </h2>
      {unset.required.length > 0 && (
        <UnsetBox
          title={`Required by compose but not set (${unset.required.length})`}
          keys={unset.required}
          servicesOf={servicesOf}
        >
          The next deploy fails with a 400 until these have a value:{" "}
          <code className="font-mono">{"${VAR:?}"}</code> /{" "}
          <code className="font-mono">{"${VAR?}"}</code> require it.
        </UnsetBox>
      )}
      {unset.literal.length > 0 && (
        <UnsetBox
          title={`Referenced in compose but not set (${unset.literal.length})`}
          keys={unset.literal}
          servicesOf={servicesOf}
        >
          Add a value below or remove the reference: an unset{" "}
          <code className="font-mono">{"${VAR}"}</code> reaches the container as
          literal text. Fallback forms like{" "}
          <code className="font-mono">{"${VAR:-default}"}</code> are fine unset.
        </UnsetBox>
      )}
      {composeRefs.parseFailed && (
        <p className="mb-3 text-[10px] text-amber-400/80">
          The compose YAML doesn&apos;t parse, so references can&apos;t be traced to
          services ({TOP_LEVEL} shown instead).
        </p>
      )}
      <EnvVarEditor
        value={envVars}
        onChange={onChange}
        highlightVar={highlightVar}
        onClearHighlight={onClearHighlight}
        referencedVars={referencedVars}
        varServices={composeRefs.byVar}
        secretKeys={secretKeys}
        onToggleSecret={userCanEdit ? onToggleSecret : undefined}
        canUnmarkSecrets={canUnmarkSecrets}
      />
      {userCanEdit && (
        <div className="mt-3 flex justify-end">
          <Button size="sm" onClick={onSave} disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      )}
    </div>
  );
}
