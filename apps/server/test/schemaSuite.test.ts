/**
 * The official JSON Schema test suite, read by this server's own function: what it says of a value is what the standard
 * says. fixtures/json-schema-suite/cases.json holds the cases of https://github.com/json-schema-org/JSON-Schema-Test-Suite
 * at commit 5010d028b8ad1ae1cce4ee85e495730cd38f374a for 2020-12 and draft-07 (its licence is beside them), without the
 * optional ones, those that need a schema from elsewhere and the formats for addresses in other alphabets.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSchema } from "../src/lib/schemaValidator.js";

interface Case {
  description: string;
  drafts: number[];
  schema: Record<string, unknown> | boolean;
  /** Valid or not, the value, what it shows. */
  tests: [boolean, unknown, string][];
}
const cases = JSON.parse(readFileSync(new URL("fixtures/json-schema-suite/cases.json", import.meta.url), "utf8")) as Record<string, Case[]>;

/** Where this server says something else than the suite, by draft: how often, by file. */
function differences(of: (file: string) => boolean, draft: number) {
  const out = { accepted: [] as string[], refused: [] as string[], unread: [] as string[], tests: 0 };
  for (const [file, list] of Object.entries(cases).filter(([f]) => of(f)))
    for (const c of list.filter((x) => x.drafts.includes(draft))) {
      out.tests += c.tests.length;
      const check = readSchema(c.schema as Record<string, unknown>);
      if (typeof check !== "function") out.unread.push(`${file}: ${c.description} (${check.unread})`);
      else
        for (const [valid, value, what] of c.tests) {
          const said = check(value, 5) === null;
          if (said !== valid) out[said ? "accepted" : "refused"].push(`${file}: ${c.description}: ${what}`);
        }
    }
  return out;
}
const isFormat = (file: string) => file.startsWith("format-");
const byFile = (list: string[]) => list.reduce<Record<string, number>>((n, x) => ({ ...n, [x.split(":")[0]!]: (n[x.split(":")[0]!] ?? 0) + 1 }), {});

describe("the official test suite", () => {
  it("2020-12: every required case, but for schemas that are not read (so nothing is let in)", () => {
    const d = differences((f) => !isFormat(f), 2020);
    expect(d.tests).toBeGreaterThan(1200);
    expect(d).toMatchObject({ accepted: [], refused: [] });
    // `$dynamicRef` and `$dynamicAnchor`, and an `$id` beside a `$ref` inside the schema: drafts differ on what it moves.
    expect(d.unread.filter((x) => !x.endsWith("$dynamicRef)"))).toEqual([
      "dynamicRef: A $ref to a $dynamicAnchor in the same schema resource behaves like a normal $ref to an $anchor (items.$ref)",
      "dynamicRef: A $ref to a $dynamicAnchor ignores a $dynamicAnchor of the same name in the dynamic scope ($ref)",
      "id: refs with relative uris and defs ($ref)",
      "id: relative refs with absolute uris and defs ($ref)",
      "id: order of evaluation: $id and $ref on nested schema ($ref)",
      "id: URN ref with nested pointer ref ($ref)",
    ]);
  });

  it("draft-07: every required case, but a limit beside a `$ref` counts here too", () => {
    const d = differences((f) => !isFormat(f), 7);
    expect(d.tests).toBeGreaterThan(870);
    expect(d).toMatchObject({ accepted: [], refused: ["ref-legacy: ref overrides any sibling keywords: ref valid, maxItems ignored"], unread: ["id-legacy: $ref prevents a sibling $id from changing the base uri ($ref)"] });
  });

  it("formats: nothing that is none passes, but for the names of hosts in other alphabets", () => {
    const d = differences(isFormat, 2020);
    expect(d.tests).toBeGreaterThan(700);
    expect(d.unread).toEqual([]);
    expect(d.accepted.filter((x) => !x.startsWith("format-hostname:"))).toEqual([]);
    // Allowed by the standard, refused here (docs/tools.md, "JSON Schema").
    expect(byFile(d.refused)).toEqual({ "format-date-time": 3, "format-email": 17, "format-time": 1, "format-uri": 2, "format-uri-reference": 2, "format-uuid": 2 });
  });
});
