import yaml from "js-yaml";

/**
 * Where a stack's compose YAML references `${VAR}`: per variable, the compose
 * services that use it and how. Used by the Environment tab so a variable can't
 * end up on the wrong service unnoticed (APL-669: an SNS key was placed under
 * `ledger-web` instead of `ledger-api` and shipped to the frontend).
 */

/** Label for references outside `services:` (networks, volumes, x- blocks). */
export const TOP_LEVEL = "(top-level)";

/**
 * How a reference treats an unset variable at deploy (lattice-api ≥ v1.9.14
 * expands Compose's operator forms):
 * - `plain`: `${VAR}` or `$VAR`. Unset, it reaches the container as literal text.
 * - `fallback`: `${VAR:-x}`, `${VAR-x}`, `${VAR:+x}`, `${VAR+x}`. Never literal.
 * - `required`: `${VAR:?msg}`, `${VAR?msg}`. Unset, the deploy fails with a 400.
 */
export type RefKind = "plain" | "fallback" | "required";

export interface ComposeRef {
  name: string;
  kind: RefKind;
}

export interface ComposeEnvRefs {
  /** var name → service names (sorted) that reference it. */
  byVar: Map<string, string[]>;
  /** var name → every way it is referenced. */
  kinds: Map<string, Set<RefKind>>;
  /** Service names in compose order. Empty when the YAML didn't parse. */
  services: string[];
  /** True when the YAML didn't parse: refs come from a plain text scan with no services. */
  parseFailed: boolean;
}

// ${VAR}, ${VAR<op>word} with op one of :- - :? ? :+ +, and bare $VAR.
// `$$` is compose's escape for a literal `$`, so it never starts a reference.
const REF = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+])[^}]*)?\}|([A-Za-z_][A-Za-z0-9_]*))/g;

function kindOf(op: string | undefined): RefKind {
  if (!op) return "plain";
  return op.endsWith("?") ? "required" : "fallback";
}

/** References in one string, with their operator kind, honouring `$$` escapes. */
export function parseRefs(s: string): ComposeRef[] {
  const out: ComposeRef[] = [];
  const unescaped = s.replace(/\$\$/g, "\u0000\u0000");
  for (const m of unescaped.matchAll(REF)) {
    out.push(m[1] ? { name: m[1], kind: kindOf(m[2]) } : { name: m[3], kind: "plain" });
  }
  return out;
}

/** Variable names referenced in one string. */
export function refsInString(s: string): string[] {
  return parseRefs(s).map((r) => r.name);
}

function collect(node: unknown, into: ComposeRef[]): void {
  if (typeof node === "string") {
    into.push(...parseRefs(node));
  } else if (Array.isArray(node)) {
    for (const item of node) collect(item, into);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      // Keys can interpolate too (rare, but compose allows it in some places).
      into.push(...parseRefs(k));
      collect(v, into);
    }
  }
}

/** Parse compose YAML and map each referenced variable to the services that use it. */
export function composeEnvRefs(composeYaml: string | undefined | null): ComposeEnvRefs {
  const byVarSets = new Map<string, Set<string>>();
  const kinds = new Map<string, Set<RefKind>>();
  const add = (refs: ComposeRef[], where: string) => {
    for (const { name, kind } of refs) {
      if (!byVarSets.has(name)) byVarSets.set(name, new Set());
      byVarSets.get(name)!.add(where);
      if (!kinds.has(name)) kinds.set(name, new Set());
      kinds.get(name)!.add(kind);
    }
  };
  const finish = (services: string[], parseFailed: boolean): ComposeEnvRefs => ({
    byVar: new Map([...byVarSets].map(([k, v]) => [k, [...v].sort()])),
    kinds,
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
      add(parseRefs(line), TOP_LEVEL);
    }
    return finish([], true);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return finish([], false);

  const services: string[] = [];
  for (const [key, value] of Object.entries(doc as Record<string, unknown>)) {
    if (key === "services" && value && typeof value === "object" && !Array.isArray(value)) {
      for (const [svc, def] of Object.entries(value as Record<string, unknown>)) {
        services.push(svc);
        const refs: ComposeRef[] = [];
        collect(def, refs);
        add(refs, svc);
      }
    } else {
      const refs: ComposeRef[] = [];
      collect(value, refs);
      add(refs, TOP_LEVEL);
    }
  }
  return finish(services, false);
}

export interface UnsetRefs {
  /** Unset and used as `${VAR:?}`/`${VAR?}` somewhere: the deploy fails with a 400. */
  required: string[];
  /** Unset and used plainly somewhere (and never required): reaches the container literally. */
  literal: string[];
}

/**
 * Referenced variables with no stack or global value, split by what happens at
 * deploy. Variables only used with a fallback operator are fine unset and left out.
 */
export function undefinedRefs(refs: ComposeEnvRefs, defined: Iterable<string>): UnsetRefs {
  const have = new Set(defined);
  const required: string[] = [];
  const literal: string[] = [];
  for (const [name, kinds] of refs.kinds) {
    if (have.has(name)) continue;
    if (kinds.has("required")) required.push(name);
    else if (kinds.has("plain")) literal.push(name);
  }
  return { required: required.sort(), literal: literal.sort() };
}
