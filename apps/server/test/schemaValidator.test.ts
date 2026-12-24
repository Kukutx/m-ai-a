/** What this server adds to the validator (lib/schemaValidator.ts): which schemas it reads, how, and how it says what is wrong. */
import { describe, expect, it } from "vitest";
import { argumentIssues, isSupportedSchema, unreadSchema, validateArguments } from "../src/lib/jsonSchema.js";
import { readSchema, unicodePattern } from "../src/lib/schemaValidator.js";

type Json = Record<string, unknown>;
const of = (x: unknown, more: Json = {}): Json => ({ type: "object", properties: { x }, ...more });
const valid = (x: unknown, value: unknown, more: Json = {}) => validateArguments(of(x, more), { x: value }) === null;
const unread = (x: unknown, more: Json = {}) => unreadSchema(of(x, more));

describe("a schema that cannot be read", () => {
  it("is named by the place of its first problem, and every call is refused", () => {
    for (const [x, place] of [
      [{ type: "strange" }, "type"],
      [{ type: ["string", "strange"] }, "type.1"],
      [{ type: "string", maxLength: "3" }, "maxLength"],
      [{ type: "string", maxLength: -1 }, "maxLength"],
      [{ type: "string", minLength: 1.5 }, "minLength"],
      [{ type: "number", minimum: "1" }, "minimum"],
      [{ type: "number", multipleOf: 0 }, "multipleOf"],
      [{ type: "string", format: 1 }, "format"],
      [{ type: "string", pattern: 1 }, "pattern"],
      [{ type: "string", pattern: "(" }, "pattern"],
      [{ type: "object", patternProperties: { "(": { type: "string" } } }, "patternProperties"],
      [{ type: "object", required: "a" }, "required"],
      [{ type: "string", required: true }, "required"],
      [{ type: "object", properties: { a: "string" } }, "properties.a"],
      [{ type: "object", properties: ["a"] }, "properties"],
      [{ type: "object", additionalProperties: "false" }, "additionalProperties"],
      [{ type: "object", dependentRequired: { a: "b" } }, "dependentRequired.a"],
      [{ type: "array", items: { type: "string", maxLength: "3" } }, "items.maxLength"],
      [{ type: "array", items: [{ type: "text" }] }, "items.0.type"],
      [{ type: "array", uniqueItems: "yes" }, "uniqueItems"],
      [{ anyOf: { type: "string" } }, "anyOf"],
      [{ enum: "a" }, "enum"],
      [{ $dynamicRef: "#node" }, "$dynamicRef"],
      [{ $recursiveRef: "#" }, "$recursiveRef"],
      [{ $ref: "https://example.com/code.json" }, "$ref"],
      [{ $ref: "#/$defs/none" }, "$ref"],
      [{ $ref: 1 }, "$ref"],
      [{ type: "number", divisibleBy: 2 }, "divisibleBy"],
      [{ disallow: "string" }, "disallow"],
    ] as const) {
      const said = JSON.stringify(x);
      expect(unread(x), said).toMatch(new RegExp(`^properties\\.x\\.${place.replace(/[.$]/g, "\\$&")}`));
      for (const value of [{}, { x: "a" }, { x: 1 }, { x: { a: "b" } }]) expect(validateArguments(of(x), value), said).toContain("the tool was not called");
    }
    expect(validateArguments(of({ type: "strange" }), {})).toBe("(root): the server cannot read the tool's parameters (properties.x.type), so no arguments are right: go on without this tool; the tool was not called");
    expect(argumentIssues(of({ type: "strange" }), {})).toMatchObject([{ code: "custom", path: [] }]);
  });

  it("also where nothing leads to the problem", () => {
    expect(unread({ type: "string" }, { $defs: { unused: { $ref: "#/$defs/none" } } })).toBe("$defs.unused.$ref");
    expect(unread({ type: "string" }, { $defs: { unused: { minimum: "1" } } })).toBe("$defs.unused.minimum");
  });

  it("with addresses that say two things, or none", () => {
    expect(unread({ type: "string" }, { $defs: { a: { $id: "https://example.com/a" }, b: { $id: "https://example.com/a" } } })).toBe("$id, $ref");
    expect(unread({ $id: "https://example.com/b/", $ref: "#/$defs/t" }, { $defs: { t: { type: "string" } } })).toMatch(/\$ref$/);
    expect(unread({ $ref: "http://" })).toBe("$id, $ref");
    // A name that would pass for a place, and one given twice.
    const t = { type: "string", maxLength: 1 };
    expect(unread({ $ref: "#/$defs/t" }, { $defs: { t, z: { $anchor: "/$defs/t" } } })).toBe("$defs.z.$anchor");
    expect(unread({ $ref: "#/$defs/t" }, { $defs: { t, z: { $id: "#/$defs/t" } } })).toBe("$defs.z.$id");
    expect(unread({ $ref: "#t" }, { $defs: { t: { ...t, $anchor: "t" }, z: { $anchor: "t" } } })).toBe("$defs.t.$anchor");
    expect(valid({ $ref: "#t" }, "ab", { $defs: { t: { ...t, $anchor: "t" } } })).toBe(false);
  });

  it("where a reference leads outside what the standard knows", () => {
    const x = { $ref: "#/x-kinds/t" };
    expect(unread(x, { "x-kinds": { t: { type: "string", maxLength: "3" } } })).toBe("properties.x.$ref.maxLength");
    expect(valid(x, "abcd", { "x-kinds": { t: { type: "string", maxLength: 3 } } })).toBe(false);
    expect(unread({ type: "string" }, { "x-kinds": { t: { maxLength: "3" } } }), "nothing leads there: no schema").toBeNull();
  });

  it("nested without end", () => {
    let deep: Json = {};
    for (let i = 0; i < 20_000; i++) deep = { not: deep };
    expect(readSchema(of(deep))).toEqual({ unread: "depth" });
    expect(validateArguments(of(deep), { x: 1 })).toContain("the tool was not called");
  });

  it("the place is cut: a name may be as long as its author likes", () => {
    expect(unreadSchema({ type: "object", properties: { ["a".repeat(5000)]: { type: "strange" } } })).toHaveLength(200);
  });
});

describe("what is read", () => {
  it("limits without a type beside them, and beside an `enum`, a `const` or a `$ref`", () => {
    const $defs = { t: { type: "object", properties: { a: { type: "string" } } } };
    expect(valid({ maxLength: 2 }, "abc")).toBe(false);
    expect(valid({ maxLength: 2 }, 12345)).toBe(true);
    expect(valid({ type: "array", maxItems: 1 }, [1, 2])).toBe(false);
    expect(valid({ type: "object", required: ["b"] }, {})).toBe(false);
    expect(valid({ enum: ["abc", "a"], maxLength: 2 }, "abc")).toBe(false);
    expect(valid({ $ref: "#/$defs/t", additionalProperties: false }, { a: "x" }, { $defs })).toBe(false);
    expect(valid({ $ref: "#/$defs/t", required: ["b"] }, {}, { $defs })).toBe(false);
    expect(valid({ if: { const: "a" }, then: false }, "a")).toBe(false);
  });

  it("the keywords of older drafts", () => {
    const old = { $schema: "http://json-schema.org/draft-04/schema#", definitions: { n: { type: "number", minimum: 1, exclusiveMinimum: true, maximum: 5, exclusiveMaximum: false } } };
    const n = { $ref: "#/definitions/n" };
    for (const [v, is] of [[1, false], [2, true], [5, true], [6, false]] as const) expect(valid(n, v, old), String(v)).toBe(is);
    expect(argumentIssues(of(n, old), { x: 1 })).toMatchObject([{ code: "too_small", minimum: 1, inclusive: false, origin: "number", path: ["x"] }]);
    expect(valid({ type: "number", exclusiveMinimum: true }, 1), "no limit to exclude").toBe(true);
    // `id` is a name, not an address.
    expect(valid({ $ref: "#/$defs/t" }, "abc", { id: "https://example.com/a", $defs: { t: { id: "t", type: "string", maxLength: 2 } } })).toBe(false);
    expect(valid({ type: "array", items: [{ type: "string" }], additionalItems: false }, ["a", 1])).toBe(false);
    expect(valid({ type: "object", dependencies: { a: ["b"] } }, { a: 1 })).toBe(false);
  });

  it("no name of the validator's own is taken from the schema", () => {
    const $defs = { t: { type: "string", maxLength: 1 }, free: {} };
    expect(valid({ $ref: "#/$defs/t", __absolute_ref__: "#/$defs/free" }, "abc", { $defs })).toBe(false);
  });

  it("names every object has are names like others", () => {
    for (const name of ["toString", "constructor", "__proto__"]) {
      const schema = JSON.parse(`{"type":"object","properties":{"${name}":{"type":"string","maxLength":1}},"required":["${name}"],"additionalProperties":false}`) as Json;
      expect(validateArguments(schema, {}), name).toBe(`${name}: is required`);
      expect(validateArguments(schema, JSON.parse(`{"${name}":"ab"}`)), name).toContain("maxLength 1");
      expect(validateArguments(schema, JSON.parse(`{"${name}":"a"}`)), name).toBeNull();
      expect(validateArguments({ type: "object", properties: { a: { type: "string" } }, additionalProperties: false }, JSON.parse(`{"${name}":"a"}`)), name).toContain(name);
    }
  });

  it("an integer past what a number holds exactly is refused", () => {
    expect(valid({ type: "integer" }, Number.MAX_SAFE_INTEGER)).toBe(true);
    for (const n of [2 ** 53, -(2 ** 53), 1e21]) expect(valid({ type: "integer" }, n), String(n)).toBe(false);
    expect(valid({ type: ["integer", "null"], maximum: 1e30 }, 2 ** 53)).toBe(false);
    expect(valid({ type: "integer", minimum: 3 }, 2), "its own limit still counts").toBe(false);
    expect(valid({ type: "number" }, 1e21)).toBe(true);
  });

  it("what this server asks beyond the standard lets in nothing under a `not`", () => {
    for (const [x, value] of [
      [{ not: { type: "integer" } }, 2 ** 53],
      [{ not: { format: "email" } }, '"a b"@example.com'],
      [{ not: { format: "uri-reference" } }, "1:b"],
      [{ oneOf: [{ type: "string" }, { format: "date-time" }] }, "2027-01-14T10:30:00z"],
    ] as const) expect(valid(x, value), JSON.stringify(x)).toBe(false);
  });

  it("the schema given is not changed", () => {
    const schema = of({ $ref: "#/$defs/t" }, { id: "a", $defs: { t: { type: "integer", minimum: 1, exclusiveMinimum: true }, p: { pattern: "[\\w-.]" } } });
    const before = JSON.stringify(schema);
    expect(validateArguments(schema, { x: 1 })).not.toBeNull();
    expect(JSON.stringify(schema)).toBe(before);
    expect(isSupportedSchema(Object.freeze(schema))).toBe(true);
  });
});

describe("formats", () => {
  const good = (format: string, s: string) => valid({ type: "string", format }, s);

  it("checked by the stricter of the standard and what this server always asked", () => {
    for (const [format, right, wrong] of [
      ["date", "2027-01-14", "2027-02-30"],
      ["date-time", "2027-01-14T10:30:00+01:00", "2027-01-14 10:30:00Z"],
      ["date-time", "2027-01-14T10:30:00Z", "2027-01-14T10:30:60Z"],
      ["time", "10:30:00Z", "10:30"],
      ["email", "a@example.com", '"a b"@example.com'],
      ["uri", "https://example.com/a?b=c", "example.com"],
      ["uri", "http://intranet/x", "http://a b"],
      ["url", "http://intranet/x", "example.com"],
      ["uri-reference", "/a/b", "1:b"],
      ["uuid", "2eb8aa08-aa98-11ea-b4aa-73b441d16380", "2eb8aa08"],
      ["ipv4", "192.0.2.1", "192.0.2.256"],
      ["e164", "+390410000000", "041 0000"],
      ["base64", "YQ==", "a"],
      ["json-pointer", "/a/b", "a"],
    ] as const) {
      expect(good(format, right), `${format} ${right}`).toBe(true);
      expect(good(format, wrong), `${format} ${wrong}`).toBe(false);
    }
  });

  it("one that nobody knows only tells", () => {
    for (const format of ["phone", "password", "hasOwnProperty", "__proto__"]) expect(good(format, "a"), format).toBe(true);
  });
});

describe("patterns", () => {
  it("one that is good only without the `u` flag matches what it matched", () => {
    for (const [p, right, wrong] of [
      ["^[\\w-.]+$", "a-b.c", "a b"],
      ["^[\\w-\\ca-z]+$", "a-z", "b!"],
      ["^[\\w--x]$", "x", "!"],
      ["^\\d+\\-\\d+$", "1-2", "12"],
      ["^{a}$", "{a}", "a"],
      ["^\\@a$", "@a", "a"],
    ] as const) {
      for (const s of [right, wrong]) expect(new RegExp(p).test(s), `${p} ${s}`).toBe(s === right);
      expect(() => new RegExp(p, "u"), p).toThrow();
      expect(valid({ type: "string", pattern: p }, right), p).toBe(true);
      expect(valid({ type: "string", pattern: p }, wrong), p).toBe(false);
      expect(valid({ type: "object", patternProperties: { [p]: { type: "number" } } }, { [right]: "a" }), p).toBe(false);
      expect(valid({ type: "object", patternProperties: { [p]: { type: "number" } } }, { [wrong]: "a" }), p).toBe(true);
    }
  });

  it("two that become the same both count", () => {
    const patternProperties = { "^\\-a": { minLength: 3 }, "^-a": { type: "string" } };
    expect(valid({ patternProperties }, { "-ab": "abc" })).toBe(true);
    for (const v of ["ab", 1]) expect(valid({ patternProperties }, { "-ab": v })).toBe(false);
  });

  it("one that would mean something else with it is not read", () => {
    for (const p of ["^\\p{Lu}\\-$", "^\\u{61}\\-$", "^\\8$", "(?<a>.)\\k<b>"]) {
      expect(unicodePattern(p), p).toBe(p);
      expect(unread({ type: "string", pattern: p }), p).toBe("properties.x.pattern");
    }
    expect(valid({ type: "string", pattern: "^\\p{Lu}$" }, "È"), "good as it is").toBe(true);
  });
});

describe("what is said of a value", () => {
  const issues = (x: unknown, value: unknown, more: Json = {}) => argumentIssues(of(x, more), { x: value }, undefined, undefined, 100);

  it("the codes and limits the API documents", () => {
    for (const [x, value, issue] of [
      [{ type: "string" }, 1, { code: "invalid_type", expected: "string", message: 'does not match type "string"' }],
      [{ type: "string", minLength: 2 }, "a", { code: "too_small", origin: "string", minimum: 2, inclusive: true }],
      [{ type: "array", maxItems: 1 }, [1, 2], { code: "too_big", origin: "array", maximum: 1, inclusive: true }],
      [{ type: "object", maxProperties: 0 }, { a: 1 }, { code: "too_big", origin: "object", maximum: 0, inclusive: true }],
      [{ type: "number", exclusiveMaximum: 3 }, 3, { code: "too_big", origin: "number", maximum: 3, inclusive: false }],
      [{ type: "number", multipleOf: 2 }, 3, { code: "not_multiple_of" }],
      [{ type: "string", format: "date" }, "a", { code: "invalid_format", format: "date" }],
      [{ type: "string", pattern: "^b" }, "a", { code: "invalid_format", format: "regex" }],
      [{ enum: ["b", "c"] }, "a", { code: "invalid_value", message: 'does not match enum ["b","c"]' }],
      [{ const: "b" }, "a", { code: "invalid_value" }],
      [{ not: { type: "string" } }, "a", { code: "custom", message: "is excluded (not)" }],
      [{ uniqueItems: true }, [1, 1], { code: "custom", message: "does not match uniqueItems true" }],
    ] as const) expect(issues(x, value), JSON.stringify(x)).toEqual([expect.objectContaining({ path: ["x"], ...issue })]);
  });

  it("each problem at its own place, a missing one and an unknown one by name", () => {
    const rows = { type: "array", items: { type: "object", properties: { "a/b": { $ref: "#/$defs/n" } }, required: ['say "a"'], additionalProperties: false } };
    expect(issues(rows, [{ "a/b": 9, 'say "a"': 1 }, { "a/b": 1, evil: 1 }], { $defs: { n: { type: "number", maximum: 5 } } })!.map((i) => [i.path, i.code, i.keys, i.maximum])).toEqual([
      [["x", "0", "a/b"], "too_big", undefined, 5],
      [["x", "0"], "unrecognized_keys", ['say "a"'], undefined],
      [["x", "1", 'say "a"'], "invalid_type", undefined, undefined],
      [["x", "1"], "unrecognized_keys", ["evil"], undefined],
    ]);
  });

  it("of alternatives only that none fits, and the next problem after them is told", () => {
    const either = { anyOf: [{ type: "object", properties: { a: { type: "string" } }, additionalProperties: false }, { type: "number" }] };
    const schema = { type: "object", properties: { x: either, y: { type: "number" }, z: false } };
    expect(argumentIssues(schema, { x: { a: 1, b: 2 }, y: "a", z: 1 })!.map((i) => [i.path.join("."), i.code])).toEqual([["x", "invalid_union"], ["y", "invalid_type"], ["z", "custom"]]);
    expect(issues({ oneOf: [{ type: "number" }, { type: "integer" }] }, 1)).toMatchObject([{ code: "invalid_union" }]);
    expect(issues({ propertyNames: { maxLength: 1 } }, { ab: 1 })).toMatchObject([{ code: "invalid_key", path: ["x"] }]);
    expect(issues(false, 1)).toEqual([{ code: "custom", path: ["x"], message: "is not allowed" }]);
  });

  it("what the standard asks and what this server asks beside it are told together, each once", () => {
    const schema = { type: "object", properties: { a: { type: "integer" }, b: { type: "string", format: "date" }, c: { type: "string", format: "email" } } };
    const said = argumentIssues(schema, { a: 2 ** 53, b: "x", c: "x" }, undefined, undefined, 100)!;
    expect(said.map((i) => i.path.join(".")).sort()).toEqual(["a", "b", "c"]);
    expect(said.map((i) => i.message)).toContain('does not match format "email"');
    expect(said.find((i) => i.path[0] === "c")!.format).toBe("email");
  });

  it("a long limit is cut", () => {
    expect(issues({ enum: Array.from({ length: 5000 }, (_, i) => `v${i}`) }, "a")![0]!.message.length).toBeLessThan(450);
  });

  it("as many as were asked for", () => {
    const check = readSchema({ additionalProperties: { type: "number" } });
    expect(typeof check === "function" && check({ a: "a", b: "b", c: "c" }, 2)).toHaveLength(2);
  });
});
