import { describe, expect, it } from "vitest";
import { composeEnvRefs, refsInString, TOP_LEVEL, undefinedRefs } from "./compose-refs";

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

describe("undefinedRefs", () => {
  it("lists referenced variables with no value anywhere", () => {
    const refs = composeEnvRefs("services:\n  a:\n    environment:\n      X: ${X}\n      Y: ${Y}\n      Z: ${Z}");
    expect(undefinedRefs(refs, ["X", "Z"])).toEqual(["Y"]);
  });
});
