/**
 * The comparison of two versions of an assistant (views/assistants.js configDiff) goes through the configuration's keys
 * that have a label (CONFIG_LABELS): a key without one is never compared, so two versions that differ only there would
 * read «Same configuration as the live version». Every key of the configuration a version stores has a label, or is on
 * the short list below with its reason. Read from the console's source; no browser.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AssistantConfig } from "@m-ai-a/protocol";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(import.meta.dirname, "..", "static", "admin", "views", "assistants.js"), "utf8");

/** The keys of an object literal `const NAME = { … };` in the source, at its first level. */
function literalKeys(name: string): string[] {
  const start = source.indexOf(`const ${name} = {`);
  expect(start, name).toBeGreaterThan(-1);
  const body = source.slice(source.indexOf("{", start) + 1, source.indexOf("\n};", start));
  return [...body.matchAll(/(?:^|[\s,{])([A-Za-z]\w*):\s*tx\(/g)].map((m) => m[1]!);
}

/** Keys left out of the comparison on purpose, each with its reason. */
const LEFT_OUT: Record<string, string> = {};

describe("the version comparison of an assistant", () => {
  it("has a label for every key of the configuration", () => {
    const labelled = new Set(literalKeys("CONFIG_LABELS"));
    const missing = Object.keys(AssistantConfig.shape).filter((k) => !labelled.has(k) && !(k in LEFT_OUT));
    expect(missing).toEqual([]);
  });

  it("names nothing the configuration does not have", () => {
    const keys = new Set(Object.keys(AssistantConfig.shape));
    expect(literalKeys("CONFIG_LABELS").filter((k) => !keys.has(k))).toEqual([]);
  });
});
