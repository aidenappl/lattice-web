import { describe, expect, it } from "vitest";
import { composeEnvRefs, parseRefs, refsInString, TOP_LEVEL, undefinedRefs } from "./compose-refs";

describe("refsInString", () => {
  it("finds braced, defaulted and bare references", () => {
    expect(refsInString("${A} ${B:-x} ${C-y} ${D:?err} ${E+z} $F")).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
    ]);
  });

  it("treats $$ as an escaped literal dollar", () => {
    expect(refsInString("$${NOT_A_REF} $$BARE ${REAL}")).toEqual(["REAL"]);
  });
});

describe("composeEnvRefs", () => {
  const compose = [
    "services:",
    "  ledger-web:",
    "    image: web",
    "    environment:",
    "      PORT: \"3000\"",
    "      API_URL: ${API_URL}",
    "  ledger-api:",
    "    image: api",
    "    environment:",
    "      - NOTIFIER=${NOTIFIER}",
    "      - SNS_API_KEY=${SNS_API_KEY}",
    "      - API_URL=${API_URL}",
    "    # ${COMMENTED_OUT}",
    "networks:",
    "  default:",
    "    name: ${NETWORK_NAME}",
  ].join("\n");

  it("maps each variable to the services that reference it", () => {
    const refs = composeEnvRefs(compose);
    expect(refs.parseFailed).toBe(false);
    expect(refs.services).toEqual(["ledger-web", "ledger-api"]);
    expect(refs.byVar.get("API_URL")).toEqual(["ledger-api", "ledger-web"]);
    expect(refs.byVar.get("NOTIFIER")).toEqual(["ledger-api"]);
    expect(refs.byVar.get("SNS_API_KEY")).toEqual(["ledger-api"]);
    expect(refs.byVar.get("NETWORK_NAME")).toEqual([TOP_LEVEL]);
  });

  it("ignores YAML comments", () => {
    expect(composeEnvRefs(compose).byVar.has("COMMENTED_OUT")).toBe(false);
  });

  it("catches a secret placed under the wrong service (APL-669)", () => {
    const wrong = compose.replace(
      '      PORT: "3000"',
      '      PORT: "3000"\n      SNS_API_KEY: ${SNS_API_KEY}',
    );
    expect(composeEnvRefs(wrong).byVar.get("SNS_API_KEY")).toEqual(["ledger-api", "ledger-web"]);
  });

  it("falls back to a text scan when the YAML doesn't parse", () => {
    const refs = composeEnvRefs("services:\n  a: [unclosed\n  # ${SKIPPED}\n  b: ${X}");
    expect(refs.parseFailed).toBe(true);
    expect(refs.services).toEqual([]);
    expect(refs.byVar.get("X")).toEqual([TOP_LEVEL]);
    expect(refs.byVar.has("SKIPPED")).toBe(false);
  });

  it("handles empty input", () => {
    const refs = composeEnvRefs("");
    expect(refs.byVar.size).toBe(0);
    expect(refs.services).toEqual([]);
  });
});

describe("parseRefs", () => {
  it.each([
    ["${V}", "plain"],
    ["$V", "plain"],
    ["${V:-x}", "fallback"],
    ["${V-x}", "fallback"],
    ["${V:+x}", "fallback"],
    ["${V+x}", "fallback"],
    ["${V:?msg}", "required"],
    ["${V?msg}", "required"],
    ["${V:-}", "fallback"],
    ["${V:?}", "required"],
  ])("%s is %s", (s, kind) => {
    expect(parseRefs(s)).toEqual([{ name: "V", kind }]);
  });
});

describe("undefinedRefs", () => {
  const env = (...lines: string[]) =>
    composeEnvRefs(["services:", "  a:", "    environment:", ...lines.map((l) => `      ${l}`)].join("\n"));

  it("lists plain references with no value anywhere as literal", () => {
    const refs = env("X: ${X}", "Y: ${Y}", "Z: $Z");
    expect(undefinedRefs(refs, ["X"])).toEqual({ required: [], literal: ["Y", "Z"] });
  });

  it("leaves out fallback-only references: they never reach the container literally", () => {
    const refs = env("A: ${A:-a}", "B: ${B-b}", "C: ${C:+c}", "D: ${D+d}");
    expect(undefinedRefs(refs, [])).toEqual({ required: [], literal: [] });
    // Still referenced: not "unused", and the service chip shows.
    expect(refs.byVar.get("A")).toEqual(["a"]);
  });

  it("lists required references separately: the deploy fails with a 400", () => {
    const refs = env("R: ${R:?set R}", "S: ${S?}");
    expect(undefinedRefs(refs, [])).toEqual({ required: ["R", "S"], literal: [] });
  });

  it("counts a var as literal when any use is plain, even if another has a fallback", () => {
    const refs = env("M1: ${M:-x}", "M2: ${M}");
    expect(undefinedRefs(refs, [])).toEqual({ required: [], literal: ["M"] });
  });

  it("reports a var used both plainly and required as required", () => {
    const refs = env("Q1: ${Q}", "Q2: ${Q:?}");
    expect(undefinedRefs(refs, [])).toEqual({ required: ["Q"], literal: [] });
  });

  it("ignores set variables whatever the form", () => {
    const refs = env("R: ${R:?}", "P: ${P}");
    expect(undefinedRefs(refs, ["R", "P"])).toEqual({ required: [], literal: [] });
  });
});
