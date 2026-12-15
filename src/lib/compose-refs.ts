import yaml from "js-yaml";

/**
 * Where a stack's compose YAML references `${VAR}`: per variable, the compose
 * services that use it. Used by the Environment tab so a variable can't end up
 * on the wrong service unnoticed (APL-669: an SNS key was placed under
 * `ledger-web` instead of `ledger-api` and shipped to the frontend).
 */

/** Label for references outside `services:` (networks, volumes, x- blocks). */
export const TOP_LEVEL = "(top-level)";

export interface ComposeEnvRefs {
  /** var name → service names (sorted) that reference it. */
  byVar: Map<string, string[]>;
  /** Service names in compose order. Empty when the YAML didn't parse. */
  services: string[];
  /** True when the YAML didn't parse: refs come from a plain text scan with no services. */
  parseFailed: boolean;
}

// ${VAR}, ${VAR:-x}, ${VAR-x}, ${VAR:?x}, ${VAR?x}, ${VAR:+x}, ${VAR+x}, and bare $VAR.
// `$$` is compose's escape for a literal `$`, so it never starts a reference.
const REF = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?:[:]?[-?+][^}]*)?\}|([A-Za-z_][A-Za-z0-9_]*))/g;

/** Variable names referenced in one string, honouring `$$` escapes. */
export function refsInString(s: string): string[] {
  const out: string[] = [];
  const unescaped = s.replace(/\$\$/g, "\u0000\u0000");
  for (const m of unescaped.matchAll(REF)) {
    out.push(m[1] ?? m[2]);
  }
  return out;
}

function collect(node: unknown, into: Set<string>): void {
  if (typeof node === "string") {
    for (const v of refsInString(node)) into.add(v);
  } else if (Array.isArray(node)) {
    for (const item of node) collect(item, into);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      // Keys can interpolate too (rare, but compose allows it in some places).
      for (const r of refsInString(k)) into.add(r);
      collect(v, into);
    }
  }
}

function add(byVar: Map<string, Set<string>>, name: string, where: string): void {
  let set = byVar.get(name);
  if (!set) {
    set = new Set();
    byVar.set(name, set);
  }
  set.add(where);
}

/** Parse compose YAML and map each referenced variable to the services that use it. */
export function composeEnvRefs(composeYaml: string | undefined | null): ComposeEnvRefs {
  const byVarSets = new Map<string, Set<string>>();
  const finish = (services: string[], parseFailed: boolean): ComposeEnvRefs => ({
    byVar: new Map([...byVarSets].map(([k, v]) => [k, [...v].sort()])),
    services,
    parseFailed,
  });

  if (!composeYaml || !composeYaml.trim()) return finish([], false);

  let doc: unknown;
  try {
    doc = yaml.load(composeYaml);
  } catch {
    // Fall back to a text scan so the tab still knows which vars are used.
    for (const line of composeYaml.split("\n")) {
      if (line.trimStart().startsWith("#")) continue;
      for (const v of refsInString(line)) add(byVarSets, v, TOP_LEVEL);
    }
    return finish([], true);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return finish([], false);

  const services: string[] = [];
  for (const [key, value] of Object.entries(doc as Record<string, unknown>)) {
    if (key === "services" && value && typeof value === "object" && !Array.isArray(value)) {
      for (const [svc, def] of Object.entries(value as Record<string, unknown>)) {
        services.push(svc);
        const refs = new Set<string>();
        collect(def, refs);
        for (const r of refs) add(byVarSets, r, svc);
      }
    } else {
      const refs = new Set<string>();
      collect(value, refs);
      for (const r of refs) add(byVarSets, r, TOP_LEVEL);
    }
  }
  return finish(services, false);
}

/** Referenced variables with no stack or global value: they reach the container literally. */
export function undefinedRefs(refs: ComposeEnvRefs, defined: Iterable<string>): string[] {
  const have = new Set(defined);
  return [...refs.byVar.keys()].filter((k) => !have.has(k)).sort();
}
