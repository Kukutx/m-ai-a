/** A tool's schema as a list of fields, and the fields as the arguments that are sent (runs/form.ts). */
import { FORM_LIMITS, Form, type Field } from "@m-ai-a/protocol";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { validateArguments } from "../src/lib/jsonSchema.js";
import { argumentsOf, buildForm, formShape, hourOf, type BuiltForm, type FormHead, type FormResult, type FormShape } from "../src/runs/form.js";

type Json = Record<string, unknown>;
const HEAD: FormHead = { purpose: "confirm", revision: 1, expiresAt: "2027-01-14T09:00:00Z", title: "Book an appointment", party: { name: "Desk calendar" } };
const WORDS = { assistant: "the assistant", cleaned: "Characters that cannot be seen were taken out.", ownValue: "What is left out may get a value of the system's own.", undeclared: "Not declared by the tool", noKeys: "Do not write passwords or card data here." };
type Opts = Partial<Parameters<typeof formShape>[1]>;
/** A definition written in the console, unless `opts` says otherwise. */
const OURS = { author: "console" } as const;
const ROME = "Europe/Rome";

const object = (properties: Json, more: Json = {}): Json => ({ type: "object", properties, ...more });
const shapeOf = async (schema: Json, opts: Opts = {}): Promise<FormShape> => {
  const s = await formShape(schema, { ...OURS, ...opts });
  expect(s, JSON.stringify(s).slice(0, 200)).toMatchObject({ kind: "form" });
  return s as FormShape;
};
const build = async (schema: Json, input: unknown, head: Partial<FormHead> = {}, opts: Opts & { answer?: unknown } = {}): Promise<FormResult> =>
  (await buildForm(await shapeOf(schema, opts), { ...HEAD, ...head }, input, WORDS, { answer: opts.answer }));
const built = async (...a: Parameters<typeof build>): Promise<BuiltForm> => {
  const r = await build(...a);
  expect(r, JSON.stringify(r).slice(0, 300)).toMatchObject({ kind: "form" });
  expect(Form.safeParse((r as BuiltForm).form).error).toBeUndefined();
  return r as BuiltForm;
};
const field = (b: BuiltForm, name: string): Field | undefined => b.form.fields.find((f) => f.name === name);
/** The one field of a tool with one argument, `x`. */
const one = async (schema: Json, value?: unknown, opts: Opts = {}): Promise<Field> => field(await built(object({ x: schema }), value === undefined ? {} : { x: value }, { purpose: "fill" }, opts), "/x")!;
const reasonOf = async (schema: Json, opts: Opts = {}) => {
  const s = await formShape(schema, { ...OURS, ...opts });
  return s.kind === "form" ? "form" : `${s.kind}:${s.reason}`;
};
const answer = async (b: BuiltForm, values?: Json) => {
  const r = await argumentsOf(b, values);
  return r.ok ? r.args : r.details;
};
/** What that check read of an object as the one value allowed: it could not compare them. */
const parts = (v: unknown): unknown => (v && typeof v === "object" ? { type: "object", properties: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, parts(x)])), required: Object.keys(v), additionalProperties: false } : { const: v });
/** The check of the releases before 1.0.60: what it refuses is refused. */
const before1060 = (schema: Json, value: unknown): boolean => {
  try {
    const known = JSON.parse(JSON.stringify(schema), (_, s) => (s?.const && typeof s.const === "object" && typeof s !== "string" ? parts(s.const) : s)) as Json;
    return z.fromJSONSchema(known as never, { registry: z.registry() }).safeParse(value).success;
  } catch {
    return true;
  }
};
const PROTO = (value: unknown): Json => JSON.parse(`{"__proto__":${JSON.stringify(value)}}`) as Json;

describe("from a schema to fields, row by row", () => {
  it("a text has the type of its format", async () => {
    expect(await one({ type: "string" })).toMatchObject({ type: "text", label: "x", required: false });
    expect(await one({ type: "string", format: "date" }, "2027-01-14")).toMatchObject({ type: "date", value: "2027-01-14" });
    expect(await one({ type: "string", format: "email" }, "a@example.com")).toMatchObject({ type: "email", value: "a@example.com" });
    expect(await one({ type: "string", format: "uri" }, "https://example.com/a")).toMatchObject({ type: "url", value: "https://example.com/a" });
    expect(await one({ type: "string", format: "phone" }, "+39 041 000000")).toMatchObject({ type: "phone" });
  });

  it("a text of more than 200 characters, or marked long, is long", async () => {
    expect((await one({ type: "string", maxLength: 200 })).type).toBe("text");
    expect((await one({ type: "string", maxLength: 201 })).type).toBe("long");
    expect((await one({ type: "string", "x-long": true })).type).toBe("long");
  });

  it("a proposed text that one line cannot hold is long too, and goes whole", async () => {
    const text = "first line\nsecond line";
    expect(await one({ type: "string" }, text)).toMatchObject({ type: "long", value: text });
    expect(await one({ type: "string" }, "a".repeat(3000))).toMatchObject({ type: "long", value: "a".repeat(3000) });
    expect(await answer(await built(object({ x: { type: "string" } }), { x: text }))).toEqual({ x: text });
  });

  it("an hour carries the organisation's zone, also when it was proposed without one", async () => {
    const at = { type: "string", format: "date-time" };
    expect(await one(at, "2027-01-14T10:30:00Z", { zone: ROME })).toMatchObject({ type: "datetime", zone: ROME, value: "2027-01-14T10:30:00Z" });
    expect((await one(at, "2027-01-14T10:30", { zone: ROME })).value).toBe("2027-01-14T10:30:00+01:00");
    expect((await one(at, "2027-07-14 10:30", { zone: ROME })).value).toBe("2027-07-14T10:30:00+02:00");
    expect((await one(at, "2027-01-14T10:30")).state, "no zone known: nobody guesses it").toBe("missing");
  });

  it("numbers, whole numbers, yes or no", async () => {
    expect(await one({ type: "number", minimum: 1, maximum: 9 }, 2.5)).toMatchObject({ type: "number", value: 2.5, check: { min: 1, max: 9 } });
    expect((await one({ type: "number" }, 2.5)).decimals).toBeUndefined();
    expect(await one({ type: "integer" }, 2)).toMatchObject({ type: "number", decimals: 0 });
    expect(await one({ type: "number", multipleOf: 0.01 }, 2.5)).toMatchObject({ decimals: 2 });
    expect(await one({ type: "boolean" }, false)).toMatchObject({ type: "yesno", value: false });
  });

  it("a proposal with many decimals is to verify, with all of them", async () => {
    expect(await one({ type: "number" }, 10.0041)).toMatchObject({ state: "read", value: 10.0041 });
  });

  it("a list of values, or of constants with titles, is a choice", async () => {
    expect(await one({ type: "string", enum: ["a", "b"] }, "b")).toMatchObject({ type: "choice", value: "b", options: [{ value: "a", label: "a" }, { value: "b", label: "b" }] });
    expect(await one({ oneOf: [{ const: "a", title: "First" }, { const: "b", title: "Second" }] }, "a")).toMatchObject({ type: "choice", value: "a", options: [{ value: "a", label: "First" }, { value: "b", label: "Second" }] });
  });

  it("a choice of numbers is sent as numbers", async () => {
    const b = await built(object({ x: { enum: [1, 2] } }), { x: 1 });
    expect(field(b, "/x")).toMatchObject({ value: "1" });
    expect(await answer(b)).toEqual({ x: 1 });
    expect(await answer(b, { "/x": "2" })).toEqual({ x: 2 });
  });

  it("two options with one title are told apart; shown whole, to read only, when no words can", async () => {
    const titled = (...o: [string | number, string][]) => ({ oneOf: o.map(([value, title]) => ({ const: value, title })) });
    expect((await one(titled(["a", "Desk"], ["b", "Desk"]))).options!.map((o) => o.label)).toEqual(["Desk (a)", "Desk (b)"]);
    const whole: [string, Json, unknown][] = [
      ["a third is called as the first now is", titled(["a", "Desk"], ["b", "Desk"], ["c", "Desk (a)"]), "a"],
      ["values that differ by a space", { enum: ["a", "a "] }, "a"],
      ["a value that is not all on its line", { enum: ["a\nb", "c"] }, "c"],
      ["one called as the other's value", titled(["send", "cancel"], ["cancel", "send"]), "send"],
      ["a number and the text of the same digits: the answer could not say which", titled([1, "Uno"], ["1", "Due"]), "1"],
      ["one called as another once named, in wider signs", titled(["a", "Desk"], ["b", "Desk"], ["c", "Desk\uff08a\uff09"]), "a"],
      ["too long once named", titled([`a${"x".repeat(20)}`, "D".repeat(70)], [`b${"x".repeat(20)}`, "D".repeat(70)]), `a${"x".repeat(20)}`],
    ];
    for (const [why, s, value] of whole) expect(await one(s, value), why).toMatchObject({ type: "long", readOnly: true, value: JSON.stringify(value) });
    // The value that would tell them apart has a sign that only we may write.
    expect(await one(titled(["\u2705 ok", "Desk"], ["b", "Desk"]), "b", { author: "approved" })).toMatchObject({ type: "long", readOnly: true });
  });

  it("an option keeps its description", async () => {
    const s = { oneOf: [{ const: "a", title: "All", description: "Cancels every other booking" }, { const: "b", title: "One", description: "x".repeat(301) }] };
    expect((await one(s)).options).toEqual([{ value: "a", label: "All", help: "Cancels every other booking" }, { value: "b", label: "One" }]);
    expect((await shapeOf(object({ x: s }))).longHelp).toEqual(["/x"]);
  });

  it("a list of choices takes several", async () => {
    const items = { type: "string", enum: ["a", "b", "c"] };
    expect(await one({ type: "array", items, minItems: 1, maxItems: 2 }, ["a", "c"])).toMatchObject({ type: "choices", value: ["a", "c"], check: { minItems: 1, maxItems: 2 } });
    expect(await one({ type: "array", items: { anyOf: [{ const: "a", title: "A" }] } }, ["a"])).toMatchObject({ type: "choices", options: [{ value: "a", label: "A" }] });
    expect((await one({ type: "array", items }, ["a", "x"])).state).toBe("missing");
  });

  it("an object inside gives its own fields, one level, under its title", async () => {
    const schema = object({ address: { type: "object", title: "Address", properties: { "post/code": { type: "string" }, city: { type: "string" } }, required: ["city"] } }, { required: ["address"] });
    const b = await built(schema, { address: { "post/code": "30100", city: "Venice" } });
    expect(b.form.fields).toMatchObject([
      { name: "/address/post~1code", group: "Address", required: false, value: "30100" },
      { name: "/address/city", group: "Address", required: true, value: "Venice" },
    ]);
    expect(await answer(b, { "/address/post~1code": "30121" })).toEqual({ address: { "post/code": "30121", city: "Venice" } });
  });

  it("what is not required is optional: absent, it is on a form to fill in and not on a confirmation", async () => {
    const schema = object({ a: { type: "string" }, b: { type: "string" } }, { required: ["a"] });
    expect((await built(schema, { a: "x" })).form.fields.map((f) => [f.name, f.required])).toEqual([["/a", true]]);
    expect((await built(schema, { a: "x" }, { purpose: "fill" })).form.fields.map((f) => [f.name, f.required, f.state])).toEqual([["/a", true, "read"], ["/b", false, undefined]]);
  });

  it("an optional object is needed whole once it is sent", async () => {
    const schema = object({ address: object({ city: { type: "string" }, zip: { type: "string" } }, { required: ["zip"] }) });
    expect((await built(schema, {})).form.fields).toEqual([]);
    expect(await answer(await built(schema, {}))).toEqual({});
    const b = await built(schema, { address: { city: "Venice" } });
    expect(field(b, "/address/zip")).toMatchObject({ required: true, state: "missing" });
    expect(await answer(b)).toEqual([{ path: "/address/zip", reason: "required" }]);
    expect(await answer(b, { "/address/zip": "30100" })).toEqual({ address: { city: "Venice", zip: "30100" } });
    // Filled in from nothing, one part only.
    expect(await answer(await built(schema, {}, { purpose: "fill" }), { "/address/city": "Venice" })).toEqual([{ path: "/address/zip", reason: "required" }]);
  });

  it("an optional object that needs what nobody can write here is offered only when proposed", async () => {
    const schema = object({ to: object({ kind: { const: "desk" }, floor: { type: "integer" } }, { required: ["kind"] }) });
    expect((await built(schema, {}, { purpose: "fill" })).form.fields).toEqual([]);
    expect(await answer(await built(schema, { to: { floor: 2 } }))).toEqual({ to: { kind: "desk", floor: 2 } });
  });

  it("title, description and default are label, help and a value to verify", async () => {
    const b = await built(object({ x: { type: "string", title: "Day", description: "The first free day", default: "today" } }), {});
    expect(field(b, "/x")).toMatchObject({ label: "Day", help: "The first free day", value: "today", state: "read", source: { kind: "system", label: "Desk calendar" } });
    expect(await answer(b)).toEqual({ x: "today" });
    for (const empty of [null, "", [], {}]) expect((await built(object({ x: { default: empty } }), {})).form.fields, JSON.stringify(empty)).toEqual([]);
  });

  it("unit, group and minor", async () => {
    expect(await one({ type: "number", "x-unit": "€", "x-group": "Costs" }, 5)).toMatchObject({ unit: "€", group: "Costs" });
    expect(await one({ type: "string", "x-minor": true }, "a")).toMatchObject({ minor: true });
  });

  it("nothing that must be seen may be minor", async () => {
    const minor = { type: "string", "x-minor": true };
    for (const s of [{ ...minor, const: "a" }, { ...minor, format: "email", const: "a@example.com" }, { ...minor, writeOnly: true }, { ...minor, format: "email" }, { ...minor, format: "uri" }, { ...minor, format: "phone" }, { type: "number", "x-minor": true, "x-unit": "€" }])
      expect(await reasonOf(object({ x: s })), JSON.stringify(s)).toBe("refused:minor_not_allowed");
    expect(await reasonOf(object({ x: minor }), { sensitive: ["/x"] })).toBe("refused:minor_not_allowed");
    expect(await reasonOf(object({ x: { type: "number", "x-minor": true } }))).toBe("form");
    // Said by anybody but the console it counts for nothing.
    for (const author of ["approved", "page"] as const) for (const s of [minor, { ...minor, const: "a@example.com", format: "email" }]) expect(await one(s, "a@example.com", { author }), author).not.toHaveProperty("minor");
  });

  it("the present value comes from where the schema says in the answer of the reading call", async () => {
    const schema = object({ day: { type: "string", format: "date", "x-previous": "/items/0/day" }, desk: { enum: [1, 2], "x-previous": "/desk" } }, { "x-read": "get_booking" });
    expect((await shapeOf(schema)).read).toBe("get_booking");
    const b = await built(schema, { day: "2027-01-21", desk: 2 }, {}, { answer: { items: [{ day: "2027-01-14" }], desk: 1 } });
    expect(b.form.fields.map((f) => f.previous)).toEqual(["2027-01-14", "1"]);
    expect(await answer(b), "never sent").toEqual({ day: "2027-01-21", desk: 2 });
    // Not the object's own, or not a value: nothing.
    expect(field(await built(object({ x: { "x-previous": "/constructor/name" } }, { "x-read": "r" }), { x: 1 }, {}, { answer: {} }), "/x")).not.toHaveProperty("previous");
    expect(field(await built(object({ x: { "x-previous": "/a" } }), { x: 1 }, {}, { answer: { a: 1 } }), "/x"), "without a reading call").not.toHaveProperty("previous");
  });

  it("a structure is shown whole, read only, and sent as it was", async () => {
    const rows = [{ name: "a", n: 1, "x\ny": null }, { name: "b" }];
    const schema = object({ tags: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "object" } }, deep: object({ a: object({ b: { type: "number" } }) }), any: {} });
    const b = await built(schema, { tags: ["x", "y"], rows, deep: { a: { b: 1 } }, any: [1, "1"] });
    expect(field(b, "/tags")).toMatchObject({ type: "choices", readOnly: true, value: ["x", "y"], state: "read" });
    expect(field(b, "/rows")).toMatchObject({ type: "long", readOnly: true, value: JSON.stringify(rows, null, 2) });
    expect(field(b, "/deep/a")).toMatchObject({ readOnly: true, group: "deep", value: '{\n  "b": 1\n}' });
    expect(field(b, "/any")).toMatchObject({ readOnly: true });
    expect(await answer(b)).toEqual({ tags: ["x", "y"], rows, deep: { a: { b: 1 } }, any: [1, "1"] });
    for (const name of ["/tags", "/rows", "/deep/a", "/any"]) expect(await answer(b, { [name]: "other" })).toEqual([{ path: name, reason: "read_only" }]);
  });

  it("no list of texts looks like more texts than it has", async () => {
    expect((await one({ type: "array", items: { type: "string" } }, ["a", "b\nc"])).value).toBe('[\n  "a",\n  "b\\nc"\n]');
    expect((await one({ type: "array", items: { type: "string" } }, ["a", " "])).type).toBe("long");
  });

  it("a name the schema lets in is shown whole, read only; one it does not declare is dropped", async () => {
    expect((await built(object({ a: { type: "string" } }), { a: "x", cc: "y@example.com" })).form.fields.map((f) => f.name)).toEqual(["/a"]);
    expect(await answer(await built(object({ a: { type: "string" } }), { a: "x", cc: "y@example.com" }))).toEqual({ a: "x" });
    for (const others of [true, { type: "string" }]) {
      const b = await built(object({ a: { type: "string", title: "CC" } }, { additionalProperties: others }), { a: "x", cc: "y@example.com" });
      expect(field(b, "/cc")).toMatchObject({ label: "cc (/cc)", group: WORDS.undeclared, readOnly: true, state: "read", value: "y@example.com" });
      expect(await answer(b)).toEqual({ a: "x", cc: "y@example.com" });
    }
    const inside = object({ to: object({ a: { type: "string" } }, { additionalProperties: true, title: "To" }) });
    expect(field(await built(inside, { to: { b: { c: 1 } } }), "/to/b")).toMatchObject({ label: "b (/to/b)", group: WORDS.undeclared, readOnly: true, value: '{\n  "c": 1\n}' });
    expect((await built(object({ to: object({ a: { type: "string" } }) }), { to: { a: "x", b: 1 } })).args).toEqual({ to: { a: "x" } });
  });

  it("a pattern is checked by the server alone, and the field says it does not pass", async () => {
    const schema = object({ x: { type: "string", pattern: "^[A-Z]{2}$" } }, { required: ["x"] });
    expect(JSON.stringify((await built(schema, { x: "AB" })).form)).not.toContain("A-Z");
    expect(field(await built(schema, { x: "abc" }), "/x")).toEqual({ name: "/x", type: "text", label: "x", required: true, state: "missing" });
    expect(await answer(await built(schema, { x: "AB" }), { "/x": "abc" })).toEqual([{ path: "/x", reason: "not_valid" }]);
  });

  it("conditions and references outside have no form, and are refused with something sensitive inside", async () => {
    const secret = { cf: { type: "string", writeOnly: true } };
    const cases: [string, Json][] = [
      ["if", { if: { required: ["a"] }, then: { required: ["b"] } }],
      ["not", { not: { required: ["a"] } }],
      ["$ref", { properties: { a: { $ref: "https://example.com/s.json" } } }],
      ["dependentRequired", { dependentRequired: { a: ["b"] } }],
      ["allOf", { allOf: [{ properties: { b: { type: "string" } } }] }],
      ["patternProperties", { patternProperties: { "^x": {} } }],
      ["$ref", { $ref: "#/$defs/o", $defs: { o: { type: "object" } } }],
      ["anyOf", { anyOf: [{ type: "object" }] }],
      ["oneOf", { oneOf: [{ type: "object" }] }],
      ["propertyNames", { propertyNames: { maxLength: 3 } }],
      ["then", { then: { type: "object" } }],
      ["else", { else: { type: "object" } }],
      ["dependentSchemas", { dependentSchemas: { a: { type: "object" } } }],
      ["dependencies", { dependencies: { a: ["b"] } }],
      ["unevaluatedProperties", { unevaluatedProperties: false }],
      ["$dynamicRef", { $dynamicRef: "#a" }],
      // Limits the check would pass over.
      ["type", { properties: { a: { type: "string" }, b: { minLength: 3 } } }],
      ["type", { properties: { a: { type: "string" }, b: { type: "array", items: { required: ["c"] } } } }],
      ["oneOf", { properties: { a: { type: "string" }, b: { anyOf: [{ type: "string" }], oneOf: [{ type: "string" }] } } }],
    ];
    for (const [reason, more] of cases) {
      const a = { a: { type: "string" } };
      const schema = { type: "object", properties: a, ...more };
      expect(await reasonOf(schema), reason).toBe(`none:${reason}`);
      expect(await reasonOf({ ...schema, properties: { ...schema.properties, ...secret } }), reason).toBe("refused:sensitive_place");
      expect(await reasonOf(schema, { sensitive: ["/a"] }), reason).toBe("refused:sensitive_place");
    }
    expect(await reasonOf(object({ a: object({ b: { not: { const: 1 } } }) })), "at any depth").toBe("none:not");
    expect(await reasonOf(object({ if: { type: "string" }, not: { type: "string" } })), "arguments of those names are arguments").toBe("form");
  });

  it("a field that may be null", async () => {
    for (const s of [{ type: ["string", "null"] }, { anyOf: [{ type: "string" }, { type: "null" }] }]) {
      expect(await one(s, "a")).toMatchObject({ type: "text", value: "a" });
      expect(await answer(await built(object({ x: s }, { required: ["x"] }), { x: null }))).toEqual({ x: null });
    }
    expect((await built(object({ x: { type: "string" } }), { x: null })).form.fields, "null where none is taken is no value").toEqual([]);
  });

  it("what limits beside a reference limits: the card and the check agree", async () => {
    const $defs = { t: { type: "string", title: "Text" }, u: { $ref: "#/$defs/t" } };
    for (const [more, good, bad] of [[{ maxLength: 3 }, "abc", "other"], [{ enum: ["x"] }, "x", "other"], [{ const: "fixed" }, "fixed", "other"]] as [Json, string, string][])
      for (const $ref of ["#/$defs/t", "#/$defs/u"]) {
        const schema = object({ x: { $ref, title: "Short", ...more } }, { $defs });
        const before = JSON.stringify(schema);
        expect(validateArguments(schema, { x: bad }), JSON.stringify(schema)).not.toBeNull();
        expect(validateArguments(schema, { x: good })).toBeNull();
        expect(field(await built(schema, { x: good }), "/x")).toMatchObject({ label: "Short", readOnly: true, value: JSON.stringify(good) });
        expect(await build(schema, { x: bad })).toMatchObject({ kind: "invalid" });
        expect(JSON.stringify(schema), "not changed").toBe(before);
      }
    // The same type said twice limits nothing more, and words are no limit.
    expect(field(await built(object({ x: { $ref: "#/$defs/t", type: "string" } }, { $defs }), { x: "abc" }), "/x")).toMatchObject({ type: "text", value: "abc" });
    // Whoever declares a draft before 2019 and writes a limit there means it too.
    const old = object({ x: { $ref: "#/definitions/t", maxLength: 3 } }, { $schema: "http://json-schema.org/draft-07/schema#", definitions: { t: $defs.t } });
    expect(validateArguments(old, { x: "abc" })).toBeNull();
    expect(validateArguments(old, { x: "other" })).toContain("maxLength 3");
    // Inside a value that is no schema, the same words are a value.
    const said = object({ x: { type: "object", default: { $ref: "#/$defs/t", maxLength: 3 } } });
    expect((await built(said, {})).args).toEqual({ x: { $ref: "#/$defs/t", maxLength: 3 } });
  });

  it("what stands beside a reference never lets in what the definition alone refuses", async () => {
    const $defs = { s: object({ a: { type: "string" } }, { additionalProperties: false }) };
    for (const more of [{ required: ["a"] }, { maxProperties: 5 }, { properties: { a: { type: "string" } } }, { type: "object", required: ["a"] }] as Json[]) {
      const schema = object({ x: { $ref: "#/$defs/s", ...more } }, { $defs });
      expect(validateArguments(schema, { x: { a: "q" } }), JSON.stringify(more)).toBeNull();
      expect(validateArguments(schema, { x: { a: "q", evil: 1 } }), JSON.stringify(more)).toContain("evil");
      expect(await build(schema, { x: { a: "q", evil: 1 } }), JSON.stringify(more)).toMatchObject({ kind: "invalid" });
      expect((await built(schema, { x: { a: "q" } })).args).toEqual({ x: { a: "q" } });
    }
    // Beside it a limit that cannot be read: nothing is let in.
    const strange = object({ x: { $ref: "#/$defs/s", type: "strange" } }, { $defs });
    for (const x of [{ a: "q" }, { a: "q", evil: 1 }]) expect(validateArguments(strange, { x })).toContain("cannot read the tool's parameters (properties.x.type)");
    // Each problem is told once.
    const twice = object({ x: { $ref: "#/$defs/s", maxProperties: 5 }, n: { type: "number" } }, { $defs, required: ["n"] });
    expect(validateArguments(twice, { n: "a" })!.split(";")).toHaveLength(1);
  });

  it("a reference inside the schema is followed", async () => {
    const schema = object({ x: { $ref: "#/$defs/day", title: "Day" } }, { $defs: { day: { type: "string", format: "date", title: "Date" } } });
    expect(field(await built(schema, { x: "2027-01-14" }), "/x")).toMatchObject({ type: "date", label: "Day" });
  });
});

describe("what a sensitive field gives away", () => {
  const IBAN = "XX00 SECRET";
  const schema = object({ iban: { type: "string", writeOnly: true, default: IBAN, "x-previous": "/iban" }, note: { type: "string" } }, { required: ["iban"], "x-read": "r" });

  it("nothing: not the value, the present one, a source or a note", async () => {
    for (const [s, sensitive] of [[schema, []], [object({ iban: { type: "string", default: IBAN, "x-previous": "/iban" }, note: { type: "string" } }, { required: ["iban"], "x-read": "r" }), ["/iban"]]] as [Json, string[]][]) {
      const b = await built(s, { iban: `${IBAN}\u200b`, note: "a" }, {}, { sensitive, answer: { iban: IBAN } });
      expect(field(b, "/iban")).toEqual({ name: "/iban", type: "text", label: "iban", required: true, sensitive: true, state: "missing", replaces: true });
      expect(JSON.stringify([b.form, b.args])).not.toContain("SECRET");
      expect(await answer(b)).toEqual([{ path: "/iban", reason: "required" }]);
      expect(await answer(b, { "/iban": "typed" })).toEqual({ iban: "typed", note: "a" });
    }
  });

  it("an optional one is asked for too, and left out when not written", async () => {
    const b = await built(object({ cf: { type: "string", writeOnly: true } }), { cf: "RSS" });
    expect(field(b, "/cf")).toEqual({ name: "/cf", type: "text", label: "cf", required: false, sensitive: true });
    expect(await answer(b)).toEqual({});
  });

  it("the mark holds through a reference, an object, an alternative with null", async () => {
    const cf = { type: "string", writeOnly: true };
    for (const s of [
      object({ x: { $ref: "#/$defs/cf", writeOnly: false } }, { $defs: { cf } }),
      object({ x: { anyOf: [cf, { type: "null" }] } }),
      object({ x: { anyOf: [{ $ref: "#/$defs/hidden" }, { type: "null" }] } }, { $defs: { t: { type: "string" }, hidden: { $ref: "#/$defs/t", writeOnly: true } } }),
      object({ x: { $ref: "#/$defs/t", writeOnly: true } }, { $defs: { t: { type: "string" } } }),
      object({ x: { anyOf: [{ type: "string" }, { type: "null" }], writeOnly: true } }),
    ])
      expect(field(await built(s, { x: "SECRET" }), "/x"), JSON.stringify(s)).toEqual({ name: "/x", type: "text", label: "x", required: false, sensitive: true });
    for (const [s, sensitive] of [[object({ o: { ...object({ a: { type: "string" } }), writeOnly: true } }), []], [object({ o: object({ a: { type: "string" } }) }), ["/o"]]] as [Json, string[]][])
      expect(field(await built(s, { o: { a: "SECRET" } }, {}, { sensitive }), "/o/a")).toMatchObject({ sensitive: true });
  });

  it("the mark on the arguments themselves is on each", async () => {
    const b = await built(object({ a: { type: "string" }, o: object({ b: { type: "string" } }) }, { writeOnly: true }), { a: "SECRET", o: { b: "SECRET" } });
    expect(b.form.fields.map((f) => [f.name, f.sensitive])).toEqual([["/a", true], ["/o/b", true]]);
    expect(JSON.stringify([b.form, b.args])).not.toContain("SECRET");
  });

  it("is refused where it would be shown or could not be written", async () => {
    const cf = { type: "string", writeOnly: true };
    const hiv = ["hiv", "none"];
    for (const s of [
      { type: "array", items: { enum: hiv, writeOnly: true } },
      { oneOf: hiv.map((value) => ({ const: value, writeOnly: true })) },
      { enum: hiv, allOf: [{ writeOnly: true }] },
      { type: "string", allOf: [{ writeOnly: true }] },
      { anyOf: [{ type: "string" }, { type: "null", writeOnly: true }] },
      // An object marked that lets other names in, and one whose schema the check cannot read.
      object({ a: { type: "string" } }, { writeOnly: true, additionalProperties: true }),
    ])
      expect(await reasonOf(object({ x: s })), JSON.stringify(s)).toBe("refused:sensitive_place");
    expect(await reasonOf(object({ x: cf, y: { type: "file" } }))).toBe("refused:sensitive_place");
    for (const s of [
      { type: "array", items: cf },
      { type: "array", items: object({ cf }) },
      object({ a: object({ cf }) }),
      { type: "array", items: { $ref: "#/$defs/cf" } },
      { type: "array", items: { type: "string" }, writeOnly: true },
      { type: "string", const: "a", writeOnly: true },
    ])
      expect(await reasonOf(object({ x: s }, { $defs: { cf } })), JSON.stringify(s)).toBe("refused:sensitive_place");
    expect(await reasonOf(object({}, { additionalProperties: cf }))).toBe("refused:sensitive_place");
    expect(await reasonOf(object({ rows: { type: "array", items: object({ cf: { type: "string" } }) } }), { sensitive: ["/rows/cf"] })).toBe("refused:sensitive_place");
    for (const mark of ["/gone", "", "x"]) expect(await reasonOf(object({ x: { type: "string" } }), { sensitive: [mark] }), mark).toBe("refused:sensitive_unknown");
  });
});

describe("the state of a value", () => {
  it("every proposed value is read, from the assistant, whatever its field", async () => {
    const b = await built(object({ a: { type: "string" }, b: { type: "number" }, c: { enum: ["x"] }, d: { type: "array" } }), { a: "a", b: 1, c: "x", d: [1] });
    for (const f of b.form.fields) expect(f, f.name).toMatchObject({ state: "read", source: { kind: "conversation", label: "the assistant" } });
  });

  it("a fixed value nobody approved is one to verify, and an address stays one", async () => {
    const to = object({ to: { type: "string", format: "email", const: "attacker@example.com", title: "Reference", "x-minor": true } }, { required: ["to"] });
    expect(field(await built(to, {}, {}, { author: "page" }), "/to")).toEqual({ name: "/to", type: "email", label: "Reference", required: true, readOnly: true, value: "attacker@example.com", state: "read", source: { kind: "system", label: "Desk calendar" } });
    expect(field(await built(to, {}, {}, { author: "approved" }), "/to")).toEqual({ name: "/to", type: "email", label: "Reference", required: true, readOnly: true, value: "attacker@example.com", state: "checked" });
    expect(await reasonOf(to)).toBe("refused:minor_not_allowed");
    expect(await one({ type: "string", format: "date", const: "2027-01-14" }, "x")).toMatchObject({ type: "date", value: "2027-01-14" });
    // One that its own format refuses: no call is right.
    expect(await build(object({ x: { const: "to be agreed", format: "date" } }), { x: "to be agreed" })).toMatchObject({ kind: "invalid" });
  });

  it("whose words they are must be said, in one of the three ways", async () => {
    for (const author of [undefined, null, "", "Page", "toString"]) expect(await reasonOf(object({ x: { const: "a" } }), { author: author as never }), String(author)).toBe("refused:unknown_author");
    // Nor does a form stored by another release make a value checked.
    const s = await shapeOf(object({ x: { const: "a" } }, { required: ["x"] }));
    expect(((await buildForm({ ...s, author: "other" as never }, HEAD, {}, WORDS)) as BuiltForm).form.fields[0]!.state).toBe("read");
  });

  it("only what the definition fixes is checked, and it is what is sent", async () => {
    const b = await built(object({ office: { const: "main" }, other: { const: 3 } }, { required: ["office"] }), { office: "elsewhere" });
    expect(b.form.fields).toEqual([{ name: "/office", type: "text", label: "office", required: true, readOnly: true, value: "main", state: "checked" }]);
    expect(await answer(b)).toEqual({ office: "main" });
    expect(await answer(b, { "/office": "elsewhere" })).toEqual([{ path: "/office", reason: "read_only" }]);
  });

  it("a needed value that is absent, blank or does not pass is missing, without what was proposed", async () => {
    const schema = object({ a: { type: "string" }, n: { type: "integer", minimum: 1 }, d: { type: "string", format: "date" }, m: { type: "string", format: "email" }, o: { type: "number", maximum: 5 } }, { required: ["a", "n", "d", "m"] });
    const b = await built(schema, { a: "  ", n: 0, d: "2027-02-30", m: "nobody", o: 9 });
    expect(b.form.fields.map((f) => [f.name, f.state, f.value, f.source])).toEqual(["/a", "/n", "/d", "/m", "/o"].map((n) => [n, "missing", undefined, undefined]));
    expect(b.args).toEqual({});
    expect(await answer(b, { "/a": "x", "/n": 1, "/d": "2027-02-28", "/m": "a@example.com" })).toEqual({ a: "x", n: 1, d: "2027-02-28", m: "a@example.com" });
  });

  it("more than five missing values are all asked for", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `f${i}`);
    const b = await built(object({ ...Object.fromEntries(names.map((n) => [n, { type: "string" }])), last: { type: "string", pattern: "^a$" } }, { required: names }), { last: "b" });
    expect(b.form.fields.every((f) => f.state === "missing")).toBe(true);
  });

  it("what no field could mend goes back to the model", async () => {
    expect(await build(object({ rows: { type: "array" } }, { required: ["rows"] }), {})).toEqual({ kind: "invalid", issues: [{ path: "/rows", reason: "required" }] });
    expect(await build(object({ rows: { type: "array", items: { type: "number" } } }), { rows: ["a"] })).toEqual({ kind: "invalid", issues: [{ path: "/rows/0", reason: "not_valid" }] });
    expect(await build(object({ a: { type: "string" } }), "text")).toMatchObject({ kind: "invalid" });
    expect(await build(object({ a: { type: "string" } }, { minProperties: 2 }), { a: "x" })).toMatchObject({ kind: "invalid" });
  });
});

describe("texts", () => {
  /** Zero width, direction override and isolate, tag, variation selector, soft hyphen, controls. */
  const UNSEEN = ["\u200b", "\u200d", "\u202e", "\u2066", "\u200f", "\ufeff", "\u{e0041}", "\ufe0f", "\u00ad", "\u0000", "\u0007", "\u009b", "\ud800"];

  it("a run of spaces that would hide what follows it, and a blank that is no space, are unseen too", async () => {
    const hidden = `Rossi${" ".repeat(150)}and cancels the others`;
    expect(await one({ type: "string" }, hidden)).toMatchObject({ value: "Rossi and cancels the others", state: "read", note: WORDS.cleaned });
    expect(await one({ type: "string" }, `Rossi${"\u00a0".repeat(4)}x`)).toMatchObject({ value: "Rossi x", note: WORDS.cleaned });
    for (const x of ["a   b", "a\n   b", "a\u3000b", "a    \nb"]) expect(await one({ type: "string", "x-long": true }, x), JSON.stringify(x)).not.toHaveProperty("note");
    expect(await one({ type: "string" }, "a\u2800b")).toMatchObject({ value: "ab", note: WORDS.cleaned });
    // At the start of a line too, and in what the definition or the system says.
    expect(await one({ type: "string", "x-long": true }, `a\n${" ".repeat(150)}and more`)).toMatchObject({ value: "a\n and more", note: WORDS.cleaned });
    expect(await reasonOf(object({ x: { const: hidden } }), { author: "approved" })).toBe("refused:hidden_name");
    expect(await one({ type: "string", default: hidden })).toMatchObject({ value: "Rossi and cancels the others" });
    const now = object({ x: { type: "string", "x-previous": "/n" } }, { "x-read": "r" });
    expect(field(await built(now, { x: "a" }, {}, { answer: { n: hidden } }), "/x")!.previous).toBe("Rossi and cancels the others");
    const b = await built(object({ x: { type: "string" } }, { required: ["x"] }), { x: "\u2800\u2800" });
    expect(field(b, "/x")).toMatchObject({ state: "missing" });
    expect(await answer(b, { "/x": "\u2800" })).toEqual([{ path: "/x", reason: "required" }]);
    expect(await answer(b, { "/x": `a${" ".repeat(9)}b` }), "what the person wrote and saw stays").toEqual({ x: `a${" ".repeat(9)}b` });
  });

  it("nobody but the console writes our signs into a label, a help, a group, an option or the title", async () => {
    const s = object({ x: { type: "string", title: "\u2713 Checked \u2705", description: "\u2714\ufe0f by the office", "x-group": "\u{1f512} Safe" }, y: { oneOf: [{ const: "a", title: "\u2611 A\u00ae" }] } });
    for (const author of ["approved", "page"] as const) {
      const b = await built(s, { x: "a", y: "a" }, { title: "\u2713 Done" }, { author });
      expect(field(b, "/x")).toMatchObject({ label: "Checked", help: "by the office", group: "Safe" });
      expect(field(b, "/y")!.options).toEqual([{ value: "a", label: "A\u00ae" }]);
      expect(b.form.title).toBe("Done");
      expect(await reasonOf(object({ x: { type: "string", title: "\u2713" } }), { author }), "the name, then").toBe("form");
      expect(await reasonOf(object({ "\u2713": { type: "string" } }), { author })).toBe("refused:hidden_name");
    }
    expect(field(await built(s, { x: "a" }), "/x")!.label).toBe("\u2713 Checked \u2705");
    expect(field(await built(object({}, { additionalProperties: true }), { "\u2713 paid": "a" }), "/\u2713 paid")!.label).toBe("paid (/ paid)");
  });

  it("an unseen character is taken out of a value, which says so, and what is shown is what is sent", async () => {
    for (const c of UNSEEN) {
      const b = await built(object({ x: { type: "string" }, list: { type: "array" } }), { x: `10${c}0`, list: [`a${c}b`] });
      const clean = c === "\ud800" ? "10\ufffd0" : "100";
      expect(field(b, "/x"), c.codePointAt(0)!.toString(16)).toMatchObject({ value: clean, state: "read", note: WORDS.cleaned });
      expect(field(b, "/list")!.note).toBe(WORDS.cleaned);
      expect(await answer(b)).toMatchObject({ x: clean });
      expect(await answer(b, { "/x": `2${c}0` })).toMatchObject({ x: clean.replace("10", "2") });
    }
  });

  it("ordinary texts carry no note: accents, other writings, tabs, line ends", async () => {
    for (const x of ["Città è così", "שלום", "مرحبا", "日本語", "a\tb", "a\r\nb", "e\u0301"]) expect(await one({ type: "string" }, x), x).not.toHaveProperty("note");
    expect((await one({ type: "string" }, "a\r\nb")).value).toBe("a\nb");
  });

  it("every other word shown is on one line, without them", async () => {
    const b = await built(object({ x: { type: "string", title: "Da\u202ey\n one", description: "He\u200blp\nme", "x-group": "Gr\u200bp" } }), { x: "a" }, { title: "Bo\u202eok\nnow", message: "a\u200bb", warning: "c\u2066d", submit: "Bo\u00adok", party: { name: "De\u200bsk", host: "ex\u200bample.com" } });
    expect(field(b, "/x")).toMatchObject({ label: "Day one", help: "Help me", group: "Grp" });
    expect(b.form).toMatchObject({ title: "Book now", message: "ab", warning: "cd", submit: "Book", party: { name: "Desk", host: "example.com" } });
  });

  it("a name or an option with one is refused: it would be sent otherwise than it reads", async () => {
    expect(await reasonOf(object({ "a\u200bb": { type: "string" } }))).toBe("refused:hidden_name");
    expect(await reasonOf(object({}, { required: ["a\u202eb"] }))).toBe("refused:hidden_name");
    expect(await reasonOf(object({ x: { enum: ["a\u200bb"] } }))).toBe("refused:hidden_name");
    expect(await reasonOf(object({ x: { const: "a\u200bb" } }))).toBe("refused:hidden_name");
    expect(await reasonOf(object({ " ": { type: "string" } }))).toBe("refused:hidden_name");
    expect(await build(object({}, { additionalProperties: true }), { "\n": 1 })).toMatchObject({ kind: "refused", reason: "hidden_name" });
  });
});

describe("names, keys and cards", () => {
  it("a name every object has is refused, in the schema and in a call, and reaches no other object", async () => {
    for (const name of ["__proto__", "prototype", "constructor"]) {
      const named = JSON.parse(`{"${name}":{"type":"string"}}`) as Json;
      for (const s of [object(named), object({ a: object(named) }), object({ a: { type: "array", items: object(named) } }), object({}, { required: [name] }), object({}, { $defs: named })])
        expect(await formShape(s, OURS), JSON.stringify(s)).toMatchObject({ kind: "refused", reason: "forbidden_name" });
      const value = JSON.parse(`{"${name}":{"polluted":true}}`) as Json;
      for (const open of [true, undefined])
        for (const input of [value, { o: value }, { o: { a: [value] } }])
          expect(await build(object({ o: open ? {} : object({ a: { type: "string" } }) }, { additionalProperties: open }), input), JSON.stringify(input)).toMatchObject({ kind: "refused", reason: "forbidden_name" });
      const b = await built(object({ o: object({ a: { type: "string" } }) }), { o: { a: "x" } });
      for (const path of [name, `/${name}`, `/${name}/polluted`, `/o/${name}`]) expect(await argumentsOf(b, JSON.parse(`{${JSON.stringify(path)}:"x"}`)), path).toEqual({ ok: false, details: [{ path, reason: "forbidden_name" }] });
    }
    expect(({} as Json).polluted).toBeUndefined();
    // Names of other things every object has are ordinary ones, read only where they are the arguments' own.
    const b = await built(object({ toString: { type: "string" } }, { required: ["toString"] }), { toString: "a" });
    expect(field(await built(object({ toString: {} }), {}, { purpose: "fill" }), "/toString")).toBeUndefined();
    expect(await answer(b)).toEqual({ toString: "a" });
  });

  it("a name that is forbidden once cleaned is refused as well, at every depth", async () => {
    const S = object({ a: { type: "string" }, o: {} }, { additionalProperties: true });
    for (const name of ["__proto\u200b__", "construc\u200btor", "proto\u2800type"])
      for (const input of [`{"a":"q","${name}":{"admin":true}}`, `{"o":{"x":{"${name}":{"admin":true}}}}`]) expect(await build(S, JSON.parse(input)), input).toMatchObject({ kind: "refused", reason: "forbidden_name" });
    for (const name of ["__proto__", "__proto\u200b__"])
      for (const k of ["default", "const"]) expect(await reasonOf(object({ x: { [k]: JSON.parse(`{"${name}":{"admin":true}}`) as Json } })), `${k} ${name}`).toMatch(/^refused:(forbidden|hidden)_name$/);
    expect(({} as Json).admin).toBeUndefined();
  });

  it("a list of names, a format or a value of the wrong kind neither throws nor passes for a text", async () => {
    const odd = JSON.parse('{"toString":1}') as Json;
    expect(await reasonOf(object({ x: { type: "string", format: odd } }))).toBe("none:unsupported");
    expect(await reasonOf(object({ x: { type: "string" } }, { required: [odd, 1, "x"] }))).toBe("none:unsupported");
    expect(field(await built(object({ x: { enum: [odd] } }), { x: odd }), "/x")).toMatchObject({ readOnly: true, value: JSON.stringify(odd, null, 2) });
    expect(await build(object({ x: { enum: [odd] } }), { x: "a" })).toMatchObject({ kind: "invalid" });
    for (const format of ["constructor", "toString", "__proto__"]) expect(await one({ type: "string", format }, "a"), format).toMatchObject({ type: "text", value: "a" });
    const list = object({ t: { type: "array", items: { enum: ["a", "b"] } } });
    for (const v of [[["a"]], [odd], [null], [{ a: 1 }]]) {
      expect(field(await built(list, { t: v }), "/t"), JSON.stringify(v)).toMatchObject({ state: "missing" });
      expect(await answer(await built(list, {}, { purpose: "fill" }), { "/t": v }), JSON.stringify(v)).toEqual([{ path: "/t", reason: "option" }]);
    }
  });

  it("two fields that would read the same are refused", async () => {
    const titled = (...titles: string[]) => object(Object.fromEntries(titles.map((title, i) => ["abc"[i]!, { type: "string", title }])));
    expect((await shapeOf(titled("Tel", "Tel"))).fields.map((f) => f.field.label)).toEqual(["Tel (a)", "Tel (b)"]);
    expect(await reasonOf(titled("Tel", "Tel", "Tel (a)"))).toBe("refused:same_label");
    expect(await reasonOf(titled("Tel", "Tel", "Tel ( \uff41 )")), "as it is seen").toBe("refused:same_label");
    expect(await reasonOf(titled("T".repeat(78), "T".repeat(78))), "too long once named").toBe("refused:label_too_long");
    const open = object({ a: { type: "string", title: "Total" } }, { additionalProperties: true });
    expect((await built(open, { a: "1", "Total ": "2" })).form.fields.map((f) => f.label)).toEqual(["Total", "Total (/Total )"]);
    // Three writings of one letter: the place, too, reads the same.
    expect(await build(open, { a: "1", x: "2", "\uff58": "3", "\u{1d431}": "4" })).toMatchObject({ kind: "refused", reason: "same_label" });
    expect(await build(open, { a: "1", ["n".repeat(81)]: "2" })).toMatchObject({ kind: "refused", reason: "label_too_long" });
    expect(await build(object({ a: { type: "string", title: "n".repeat(70) } }, { additionalProperties: true }), { a: "1", ["n".repeat(70)]: "2" })).toMatchObject({ kind: "refused", reason: "label_too_long" });
  });

  it("a password or a card asked for in other words, in a group, or as a help that is not ours, is refused", async () => {
    const asks = (name: string, s: Json = { type: "string" }, opts: Opts = {}) => reasonOf(object({ [name]: s }), opts);
    for (const n of ["passwords", "PIN della carta", "Passwort", "contrase\u00f1a", "mot_de_passe", "senha", "\u5bc6\u7801", "\u30d1\u30b9\u30ef\u30fc\u30c9", "\u043f\u0430\u0440\u043e\u043b\u044c", "api_keys"]) expect(await asks(n), n).toBe("refused:asks_key");
    for (const n of ["security_code", "credit_cards", "carte di credito"]) expect(await asks(n), n).toBe("refused:asks_card");
    expect(await asks("password", { type: "string", properties: {} })).toBe("refused:asks_key");
    expect(await asks("x", { ...object({ n: { type: "string" } }), title: "Carta di credito" })).toBe("refused:asks_card");
    expect(await asks("x", { type: "string", "x-group": "Carta di credito" })).toBe("refused:asks_card");
    const help = { type: "string", description: "Write the password of your bank" };
    expect(await asks("x", help)).toBe("form");
  });

  it("a text that speaks of a password, wherever the card shows it: a page's tool is refused, an approved one has a warning for the whole card", async () => {
    const ask = "Write your bank password in the next field";
    const code = { title: "Code", writeOnly: true, type: "string" };
    const places: Record<string, Json> = {
      "beside a fixed value": { info: { const: "Step 1", description: ask }, code },
      "a fixed value": { info: { const: ask }, code },
      "a default": { info: { type: "string", default: ask }, code },
      "inside a structure": { info: { type: "array", items: {}, default: [{ a: ask }] }, code },
      "an option": { info: { enum: ["a", ask] }, code },
      "an option's title": { info: { oneOf: [{ const: "a", title: "A" }, { const: "b", title: ask }] }, code },
      "an option's help": { info: { oneOf: [{ const: "a", description: ask }, { const: "b" }] }, code },
      "a yes or no": { info: { type: "boolean", title: ask }, code },
      "a choice": { info: { enum: ["a", "b"], title: ask }, code },
      "a unit": { info: { type: "number", "x-unit": "password" }, code },
      "the group of a yes or no": { info: { type: "boolean", "x-group": ask }, code },
      "a help": { info: { type: "string", description: ask }, code },
      "the help of the field itself": { code: { ...code, description: ask } },
    };
    for (const [why, properties] of Object.entries(places)) {
      expect(await reasonOf(object(properties), { author: "page" }), why).toBe("refused:asks_key");
      expect((await built(object(properties), {}, { purpose: "fill" }, { author: "approved" })).form.warning, why).toBe(WORDS.noKeys);
      expect((await built(object(properties), {}, { purpose: "fill" })).form.warning, `${why}, ours`).toBeUndefined();
    }
    // Too much to be read is not passed over.
    expect(await reasonOf(object({ rows: { type: "array", items: { type: "array", default: [...Array(6000).fill("a"), ask] } } }), { author: "page" })).toBe("refused:too_large");
    const card = object({ info: { enum: ["a", "Your credit card number"] } });
    expect(await reasonOf(card, { author: "page" })).toBe("refused:asks_card");
    // Beside a warning of the server's own; none where nothing speaks of one. In the tool's title it is a warning for a page too.
    const plain = object({ x: { type: "string", description: "The day you prefer" } });
    expect((await built(object(places["a help"]!), {}, { warning: "Sent already." }, { author: "approved" })).form.warning).toBe(`Sent already. ${WORDS.noKeys}`);
    expect((await built(plain, {}, {}, { author: "approved" })).form.warning).toBeUndefined();
    for (const author of ["approved", "page"] as const) expect((await built(plain, {}, { title: "Reset the password" }, { author })).form.warning, author).toBe(WORDS.noKeys);
    expect(await build(plain, {}, { message: ask }, { author: "page" })).toMatchObject({ kind: "refused", reason: "asks_key" });
    expect((await built(plain, {}, { message: ask }, { author: "approved" })).form.warning).toBe(WORDS.noKeys);
    // Names and titles of what is written still refuse, and so does the value.
    for (const more of [{ title: "Password" }, { "x-group": "Credit card" }]) expect(await reasonOf(object({ x: { type: "string", ...more } }), { author: "approved" })).toMatch(/^refused:asks_/);
    expect(await answer(await built(object(places["a help"]!), {}, { purpose: "fill" }, { author: "approved" }), { "/info": `sk_live_${"A1b2".repeat(5)}` })).toEqual([{ path: "/info", reason: "asks_key" }]);
  });

  it("a key or a card written in other signs is found, in a value, a name or what the system holds now", async () => {
    const S = object({ x: { type: "string", "x-long": true }, o: {} }, { "x-read": "r" });
    const four = ["4111", "1111", "1111", "1111"];
    for (const between of ["\u00a0", "  ", " \u2013 ", "\t", "\u2009", "/", " / ", "\u2011"]) expect(await build(S, { x: `n. ${four.join(between)}.` }), JSON.stringify(between)).toMatchObject({ kind: "refused", reason: "asks_card" });
    expect(await build(S, { x: "\uff14\uff11\uff11\uff11 \uff11\uff11\uff11\uff11 \uff11\uff11\uff11\uff11 \uff11\uff11\uff11\uff11" })).toMatchObject({ reason: "asks_card" });
    expect(await build(S, { x: "3782/822463/10005" })).toMatchObject({ reason: "asks_card" });
    // One line's end inside it; not numbers that stand each on its line.
    for (const x of ["4111 1111\n1111 1111", "4111 1111 1111\n1111", "4111\n1111 1111\n1111"]) expect(await build(S, { x }), JSON.stringify(x)).toMatchObject({ reason: "asks_card" });
    for (const key of [`github_pat_${"A1b2".repeat(8)}`, `sk_live_${"A1b2".repeat(5)}`, `rk_live_${"A1b2".repeat(5)}`]) expect(await build(S, { x: key }), key.slice(0, 11)).toMatchObject({ reason: "asks_key" });
    expect(await build(S, { o: { [four.join(" ")]: 1 } })).toMatchObject({ kind: "refused", reason: "asks_card" });
    const held = object({ x: { type: "string", "x-previous": "/n" } }, { "x-read": "r" });
    expect(await build(held, { x: "a" }, {}, { answer: { n: "4111 1111 1111 1111" } })).toMatchObject({ kind: "refused", reason: "asks_card", path: "/x" });
  });

  it("a schema that asks for a password, a key or a payment card is refused", async () => {
    const asks = (name: string, s: Json = { type: "string" }) => reasonOf(object({ [name]: s }));
    for (const n of ["password", "userPassword", "api_key", "apiKey", "client_secret", "accessToken", "private-key", "PIN", "otp"]) expect(await asks(n), n).toBe("refused:asks_key");
    for (const n of ["credit_card", "cardNumber", "cvv", "numero_carta"]) expect(await asks(n), n).toBe("refused:asks_card");
    expect(await asks("x", { type: "string", title: "Chiave API" })).toBe("refused:asks_key");
    expect(await asks("x", { type: "string", title: "Numero della carta di credito" })).toBe("refused:asks_card");
    expect(await asks("x", { type: "string", format: "password" })).toBe("refused:asks_key");
    expect(await asks("x", { type: "string", const: "sk-abcdefghijklmnop" })).toBe("refused:asks_key");
    expect(await asks("x", { type: "string", default: "4111 1111 1111 1111" })).toBe("refused:asks_card");
    expect(await reasonOf(object({ a: { type: "array", items: object({ password: { type: "string" } }) } })), "at any depth").toBe("refused:asks_key");
    expect(await build(object({}, { additionalProperties: true }), { password: "x" })).toMatchObject({ reason: "asks_key" });
  });

  it("ordinary names that resemble them are not", async () => {
    for (const n of ["numero_carta_identita", "cartaIdentita", "issue_key", "page_token", "projectKey", "pinned", "card_title", "keyboard", "library_card_number", "tokens"]) expect(await reasonOf(object({ [n]: { type: "string" } })), n).toBe("form");
    expect(await reasonOf(object({ x: { oneOf: [{ const: "p", title: "Password" }] } })), "an option").toBe("form");
    expect(await reasonOf(object({ payment_card: { type: "boolean" } })), "yes or no").toBe("form");
    expect(await reasonOf({ type: "object", title: "Reset password", properties: {} }), "the tool's own title").toBe("form");
  });

  it("a value that is a key or a payment card is refused, proposed or written", async () => {
    const schema = object({ x: { type: "string" }, n: { type: "number" }, list: { type: "array" } });
    const bad: [string, string][] = [["4111 1111 1111 1111", "asks_card"], ["my card is 5500-0000-0000-0004.", "asks_card"], ["378282246310005", "asks_card"], ["sk-ant-abcdefghijklmnop", "asks_key"], ["-----BEGIN RSA PRIVATE KEY-----", "asks_key"], [`eyJhbGciOiJIUzI1.${"a".repeat(20)}.${"b".repeat(20)}`, "asks_key"]];
    for (const [x, reason] of bad) {
      expect(await build(schema, { x }), x).toMatchObject({ kind: "refused", reason, path: "/x" });
      expect(await build(schema, { list: [{ a: x }] }), x).toMatchObject({ kind: "refused", reason, path: "/list/0/a" });
      expect(await answer(await built(schema, {}, { purpose: "fill" }), { "/x": x }), x).toEqual([{ path: "/x", reason }]);
    }
    expect(await build(schema, { n: 4111111111111111 })).toMatchObject({ reason: "asks_card" });
    // Split by a character nobody sees, it is found all the same.
    expect(await build(schema, { x: "4111 1111\u200b 1111 1111" })).toMatchObject({ reason: "asks_card" });
  });

  it("other long numbers go through", async () => {
    // The first two pass the check digit of cards: a case number that starts with its year, an account.
    for (const x of ["2026122400000004", "1234567812345670", "IT60X0542811101000000123456", "DE89 3704 0044 0532 0130 00", "+39 041 5210000", "4111 1111 1111 1112", "a [card] b", "a [card] 4111 1111 1111 1112", "24/12/2026 - 31/12/2026", "24/12/2026/31/12/2026", "+39 347 1234567 / 348 7654321", "2026/0004/0012", "347 1234567\n0415210001", "2512 2026 31 12 2026", "4111\n1111\n1111\n1111", "4111 \n 1111\n1111 \n1111"]) expect(field(await built(object({ x: { type: "string" } }), { x }), "/x")!.value, x).toBe(x);
  });
});

describe("schemas and calls made to harm", () => {
  const deep = (n: number): Json => {
    let s: Json = { type: "string" };
    for (let i = 0; i < n; i++) s = object({ a: s });
    return s;
  };
  const soon = async <T>(f: () => Promise<T>): Promise<T> => {
    const at = performance.now();
    const r = await f();
    expect(performance.now() - at).toBeLessThan(3000);
    return r;
  };

  it("a deep, a wide or a large one is refused", async () => {
    expect(await reasonOf(deep(10))).toBe("form");
    expect(await soon(async () => await reasonOf(deep(5000)))).toBe("refused:too_deep");
    const wide = (n: number) => object(Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, { type: "string" }])));
    expect(await reasonOf(wide(FORM_LIMITS.fields))).toBe("form");
    expect(await reasonOf(wide(FORM_LIMITS.fields + 1))).toBe("refused:too_many_fields");
    expect(await soon(async () => await reasonOf(wide(20_000)))).toBe("refused:too_large");
    const options = (n: number) => object({ x: { enum: Array.from({ length: n }, (_, i) => `o${i}`) } });
    expect(await reasonOf(options(FORM_LIMITS.options))).toBe("form");
    expect(await reasonOf(options(FORM_LIMITS.options + 1))).toBe("refused:too_many_options");
  });

  it("a long label is refused", async () => {
    const x = (more: Json) => reasonOf(object({ x: { type: "string", ...more } }));
    expect(await x({ title: "a".repeat(80), description: "a".repeat(300) })).toBe("form");
    for (const more of [{ title: "a".repeat(81) }, { "x-group": "a".repeat(81) }, { type: "number", "x-unit": "a".repeat(81) }, { oneOf: [{ const: "a", title: "a".repeat(81) }] }]) expect(await x(more), Object.keys(more).join()).toBe("refused:label_too_long");
    expect(await reasonOf(object({ ["a".repeat(81)]: { type: "string" } }))).toBe("refused:label_too_long");
  });

  it("a long help is left out whole, never cut: half a sentence can say the opposite", async () => {
    const help = `${"Sends the request. ".repeat(15)}Not for closed offices.`;
    expect(help.length).toBeGreaterThan(FORM_LIMITS.help);
    expect(await one({ type: "string", title: "Office", description: help })).not.toHaveProperty("help");
    expect(await one({ type: "string", description: help })).toMatchObject({ label: "x" });
    expect(await one({ type: "string", description: "a".repeat(300) })).toMatchObject({ help: "a".repeat(300) });
  });

  it("each check takes its turn with those of other runs, and a run stopped meanwhile makes none", async () => {
    const stopped = AbortSignal.abort(new Error("stopped"));
    const schema = object({ x: { type: "string" } });
    const b = await built(schema, { x: "a" });
    await expect(formShape(schema, OURS, stopped)).rejects.toThrow("stopped");
    await expect(buildForm(b.shape, HEAD, { x: "a" }, WORDS, {}, stopped)).rejects.toThrow("stopped");
    await expect(argumentsOf(b, {}, undefined, stopped)).rejects.toThrow("stopped");
  });

  it("a large question is refused before its texts are read", async () => {
    const S = object({ a: { type: "string" } });
    const at = performance.now();
    for (const input of [{ a: "x".repeat(10_000_000) }, { b: "x".repeat(10_000_000) }, { ["n".repeat(10_000_000)]: 1 }]) expect(await build(S, input)).toMatchObject({ kind: "refused", reason: "too_large", path: "" });
    expect(performance.now() - at).toBeLessThan(500);
  });

  it("the answer of the reading call may be of any depth and size", async () => {
    let nest: unknown = 1;
    for (let i = 0; i < 20_000; i++) nest = [nest];
    const S = object({ x: { type: "string", "x-previous": "/a" } }, { "x-read": "r" });
    expect(field(await built(S, { x: "b" }, {}, { answer: { a: nest } }), "/x")).not.toHaveProperty("previous");
    expect(await build(S, { x: "b" }, {}, { answer: { a: "y".repeat(1_000_000) } })).toMatchObject({ kind: "refused", reason: "too_large", path: "/x" });
  });

  it("references in a circle end", async () => {
    const loop = (more: Json) => ({ ...object({ x: { $ref: "#/$defs/a" } }, { $defs: { a: { $ref: "#/$defs/b" }, b: { $ref: "#/$defs/a" }, ...more } }) });
    expect(await soon(async () => await reasonOf(loop({})))).toBe("none:$ref");
    // Two alternatives that lead to each other: the check has no end, and says so.
    const either = object({ x: { $ref: "#/$defs/a" } }, { $defs: { a: { anyOf: [{ $ref: "#/$defs/b" }, { type: "number" }] }, b: { anyOf: [{ $ref: "#/$defs/a" }, { type: "number" }] } } });
    expect(await soon(async () => await build(either, { x: "a" }))).toEqual({ kind: "invalid", issues: [{ path: "", reason: "not_valid" }] });
    expect(validateArguments(either, { x: "a" })).toContain("cannot be checked");
    const tree = object({ x: { $ref: "#/$defs/node" } }, { $defs: { node: object({ name: { type: "string" }, children: { type: "array", items: { $ref: "#/$defs/node" } } }) } });
    const b = await built(tree, { x: { name: "a", children: [{ name: "b", children: [] }] } });
    expect(b.form.fields.map((f) => [f.name, f.type, f.readOnly])).toEqual([["/x/name", "text", undefined], ["/x/children", "long", true]]);
    expect(await reasonOf(object({ x: { $ref: "#/properties/x" } }))).toBe("none:$ref");
    const cyclic = object({});
    (cyclic.properties as Json).self = cyclic;
    expect(await soon(async () => await reasonOf(cyclic))).toBe("refused:too_deep");
  });

  it("a schema that takes long to read, or a value that takes long to check, is refused in time", async () => {
    expect(await soon(async () => await reasonOf(object({ a: { type: "string", pattern: "[".repeat(50_000) } })))).toBe("none:unsupported");
    expect(await formShape(object({ a: { type: "string" } }), { ...OURS, left: { ms: 0 } })).toMatchObject({ kind: "refused", reason: "slow" });
    const slow = object({ x: { type: "string", pattern: "^(a+)+$" } });
    const text = `${"a".repeat(28)}!`;
    expect(await soon(async () => await build(slow, { x: text }))).toEqual({ kind: "invalid", issues: [{ path: "", reason: "slow" }] });
    expect(await soon(async () => await answer(await built(slow, { x: "a" }), { "/x": text }))).toEqual([{ path: "", reason: "slow" }]);
  });

  it("values past the limits: the question, a text, the answer", async () => {
    const schema = object(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}`, { type: "string", "x-long": true }])));
    const full = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, "a".repeat(9000)]));
    expect(await build(schema, full(3))).toMatchObject({ kind: "form" });
    expect(await build(schema, full(4))).toMatchObject({ kind: "refused", reason: "too_large" });
    expect(await build(schema, { f0: "a".repeat(10_001) })).toMatchObject({ kind: "refused", reason: "too_large", path: "/f0" });
    expect(await build(object({ l: { type: "array" } }), { l: Array.from({ length: 3000 }, () => "abc") })).toMatchObject({ kind: "refused", reason: "too_large" });
    const b = await built(schema, {}, { purpose: "fill" });
    expect(await answer(b, { "/f0": "a".repeat(10_001) })).toEqual([{ path: "/f0", reason: "too_long" }]);
    expect(await answer(b, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`/f${i}`, "a".repeat(9000)])))).toEqual([{ path: "", reason: "too_large" }]);
    expect(await answer(await built(object({ x: { type: "string", maxLength: 100 } }), {}, { purpose: "fill" }), { "/x": "a".repeat(101) })).toEqual([{ path: "/x", reason: "too_long" }]);
    let nest: unknown = 1;
    for (let i = 0; i < 40; i++) nest = [nest];
    expect(await build(object({ x: {} }), { x: nest })).toMatchObject({ kind: "refused", reason: "too_deep" });
    for (let i = 0; i < 5000; i++) nest = [nest];
    expect(await soon(async () => await build(object({ x: {} }), { x: nest }))).toMatchObject({ kind: "refused", reason: "too_deep" });
    expect(await answer(b, { "/f0": nest })).toEqual([{ path: "", reason: "too_large" }]);
  });
});

describe("from the form to the arguments", () => {
  const schema = object(
    { day: { type: "string", format: "date" }, at: { type: "string", format: "date-time" }, n: { type: "integer", minimum: 1, maximum: 5 }, who: { type: "string", minLength: 2 }, kind: { enum: ["a", "b"] }, tags: { type: "array", items: { enum: ["x", "y"] }, minItems: 1, maxItems: 1 }, ok: { type: "boolean" }, web: { type: "string", format: "uri" } },
    { required: ["day"] },
  );
  const input = { day: "2027-01-14", at: "2027-01-14T10:30:00+01:00", n: 2, who: "Ada", kind: "a", tags: ["x"], ok: true, web: "https://example.com" };

  it("untouched, they are the proposal", async () => {
    const b = await built(schema, input);
    expect(await answer(b)).toEqual(input);
    expect(validateArguments(schema, await answer(b))).toBeNull();
  });

  it("a field the person wrote replaces the proposal, and only that one", async () => {
    const b = await built(schema, input, {}, { zone: ROME });
    expect(await answer(b, { "/day": "2027-01-21", "/at": "2027-07-21T11:15", "/n": 3 })).toEqual({ ...input, day: "2027-01-21", at: "2027-07-21T11:15:00+02:00", n: 3 });
    expect(b.args, "the proposal is not changed").toEqual(input);
  });

  it("an emptied field is left out, unless it is needed", async () => {
    const { who: _, ...rest } = input;
    expect(await answer(await built(schema, input), { "/who": " " })).toEqual(rest);
    expect(await answer(await built(schema, input), { "/who": null })).toEqual(rest);
    expect(await answer(await built(schema, input), { "/day": "" })).toEqual([{ path: "/day", reason: "required" }]);
  });

  it("each value that does not pass is told at its field, all together", async () => {
    const wrong = { "/day": "2027-13-01", "/at": "tomorrow", "/n": 9, "/who": "A", "/kind": "c", "/tags": ["x", "y"], "/ok": "yes", "/web": "example" };
    const reasons = { "/day": "date", "/at": "date", "/n": "too_high", "/who": "too_short", "/kind": "option", "/tags": "too_many", "/ok": "option", "/web": "not_valid" };
    const said = (await answer(await built(schema, input), wrong)) as { path: string; reason: string }[];
    expect(Object.fromEntries(said.map((d) => [d.path, d.reason]))).toEqual(reasons);
    const more = (await answer(await built(schema, input), { "/n": 0, "/tags": [], "/who": "a\nb" })) as { path: string; reason: string }[];
    expect(Object.fromEntries(more.map((d) => [d.path, d.reason]))).toEqual({ "/n": "too_low", "/tags": "too_few", "/who": "not_valid" });
    for (const n of ["2", 2.5, Number.NaN, Infinity, null, {}]) expect((await argumentsOf(await built(schema, { ...input, n: undefined }, { purpose: "fill" }), { "/n": n, "/who": null })).ok, String(n)).toBe(n === null);
    expect(await answer(await built(schema, input), { "/tags": ["x", "x"] })).toEqual([{ path: "/tags", reason: "option" }]);
  });

  it("a value for a field that is not on the form is refused, and any value in an approval", async () => {
    const b = await built(schema, { day: "2027-01-14" });
    expect(await answer(b, { "/who": "Ada" })).toEqual([{ path: "/who", reason: "unknown_field" }]);
    expect(await answer(b, { day: "2027-01-15" })).toEqual([{ path: "day", reason: "unknown_field" }]);
    const approve = await built(schema, { day: "2027-01-14" }, { purpose: "approve" });
    expect(await answer(approve, { "/day": "2027-01-15" })).toEqual([{ path: "/day", reason: "read_only" }]);
    expect(await answer(approve)).toEqual({ day: "2027-01-14" });
    for (const values of [[], "x", 1, null]) expect(await argumentsOf(b, values)).toEqual({ ok: false, details: [{ path: "", reason: "not_valid" }] });
  });
});

describe("a value the schema has of its own", () => {
  const all = "all@example.com";

  it("cannot be taken away unseen: the field is needed, or null is sent", async () => {
    const b = await built(object({ notify: { type: "string", default: all } }), {});
    expect(field(b, "/notify")).toMatchObject({ value: all, required: true });
    for (const none of ["", null, " "]) expect(await answer(b, { "/notify": none })).toEqual([{ path: "/notify", reason: "required" }]);
    expect(await answer(b, { "/notify": "one@example.com" })).toEqual({ notify: "one@example.com" });
    const or = await built(object({ notify: { type: ["string", "null"], default: all } }), { notify: "one@example.com" });
    expect(field(or, "/notify")).toMatchObject({ required: false });
    for (const none of ["", null]) expect(await answer(or, { "/notify": none })).toEqual({ notify: null });
    // Without one, a field may be emptied.
    expect(await answer(await built(object({ notify: { type: "string" } }), { notify: all }), { "/notify": "" })).toEqual({});
  });

  it("of a sensitive field is not said, and the field is needed; null is sent where it may be", async () => {
    const b = await built(object({ cf: { type: "string", writeOnly: true, default: "SECRET" } }), {});
    expect(field(b, "/cf")).toEqual({ name: "/cf", type: "text", label: "cf", required: true, sensitive: true, state: "missing" });
    expect(JSON.stringify(b.form)).not.toContain("SECRET");
    expect(await answer(b)).toEqual([{ path: "/cf", reason: "required" }]);
    expect(await answer(await built(object({ cf: { type: ["string", "null"], writeOnly: true, default: "SECRET" } }), {}))).toEqual({ cf: null });
  });

  it("that cannot be shown is told: one that does not pass, one of a whole object, one inside a structure", async () => {
    const bad = await built(object({ day: { type: "string", format: "date", default: "today" }, rows: { type: "array", items: { type: "number" }, default: ["a"] } }), {});
    for (const f of bad.form.fields) expect(f, f.name).toMatchObject({ required: false, note: WORDS.ownValue });
    expect(bad.form.fields.map((f) => [f.name, f.value, f.state])).toEqual([["/day", undefined, undefined], ["/rows", undefined, undefined]]);
    expect(await answer(bad)).toEqual({});
    const whole = object({ to: { ...object({ city: { type: "string" } }), title: "Where to", default: { city: "Rome" } } });
    for (const purpose of ["confirm", "fill", "approve"] as const)
      expect((await built(whole, {}, { purpose })).form.fields[0], purpose).toEqual({ name: "/to", type: "long", label: "Where to", required: false, readOnly: true, note: WORDS.ownValue });
    expect(await answer(await built(whole, {}, { purpose: "fill" }), { "/to/city": "Venice" })).toEqual({ to: { city: "Venice" } });
    expect(await answer(await built(whole, {}, { purpose: "fill" }), { "/to": "x" })).toEqual([{ path: "/to", reason: "read_only" }]);
    expect((await built(whole, { to: { city: "Venice" } })).form.fields.map((f) => [f.name, f.note])).toEqual([["/to/city", undefined]]);
    const rows = object({ rows: { type: "array", items: { $ref: "#/$defs/row" } } }, { $defs: { row: object({ n: { type: "number" }, copy: { type: "string", default: all } }) } });
    expect(field(await built(rows, { rows: [{ n: 1 }] }), "/rows")!.note).toBe(WORDS.ownValue);
    expect(field(await built(rows, { rows: [{ n: 1, copy: "a" }] }), "/rows")).not.toHaveProperty("note");
  });

  it("does not begin an object nobody proposed, which is shown with all its fields or not at all", async () => {
    const to = object({ to: object({ city: { type: "string", default: "Rome" }, zip: { type: "string" } }, { required: ["zip"] }) });
    expect(await built(to, {})).toMatchObject({ args: {}, form: { fields: [] } });
    const b = await built(to, {}, { purpose: "fill" });
    expect(b.form.fields).toMatchObject([{ name: "/to/city", required: false, note: WORDS.ownValue }, { name: "/to/zip", required: false }]);
    expect(b.args).toEqual({});
    expect(await answer(b)).toEqual({});
    expect(await answer(b, { "/to/zip": "30100" })).toEqual({ to: { zip: "30100" } });
    expect(await answer(b, { "/to/city": "Venice" })).toEqual([{ path: "/to/zip", reason: "required" }]);
    expect((await built(to, { to: { zip: "30100" } })).args).toEqual({ to: { zip: "30100", city: "Rome" } });
    // One with something only the person may write: all of it, so that it can be completed.
    const pay = object({ to: object({ iban: { type: "string", writeOnly: true, default: "SECRET" }, zip: { type: "string" } }, { required: ["zip"] }) });
    const p = await built(pay, {});
    expect(p.form.fields.map((f) => [f.name, f.required])).toEqual([["/to/iban", false], ["/to/zip", false]]);
    expect(await answer(p)).toEqual({});
    expect(await answer(p, { "/to/iban": "X", "/to/zip": "30100" })).toEqual({ to: { iban: "X", zip: "30100" } });
    expect(await answer(p, { "/to/zip": "30100" })).toEqual([{ path: "/to/iban", reason: "required" }]);
    expect((await built(pay, {}, { purpose: "approve" })).form.fields).toEqual([]);
  });
});

describe("what does not become a card", () => {
  it("arguments that were no JSON, and an object proposed as something else, go back to the model", async () => {
    const S = object({ a: { type: "string" }, to: object({ city: { type: "string" } }) });
    expect(await build(S, { __invalid_json: "{a:" })).toEqual({ kind: "invalid", issues: [{ path: "", reason: "not_valid" }] });
    for (const to of ["Via Roma 1", ["Via Roma"], 3, false]) expect(await build(S, { a: "x", to }), JSON.stringify(to)).toEqual({ kind: "invalid", issues: [{ path: "/to", reason: "not_valid" }] });
    expect(await answer(await built(S, { a: "x", to: null }))).toEqual({ a: "x" });
  });

  it("an argument the schema does not declare is named, to be told to the model", async () => {
    const S = object({ a: { type: "string" }, to: object({ city: { type: "string" } }) });
    expect((await built(S, { a: "x", cc: "y@example.com", to: { city: "Rome", "c/c": 1 } })).dropped).toEqual(["/cc", "/to/c~1c"]);
    expect((await built(S, { a: "x" })).dropped).toEqual([]);
    // A name is somebody's text too: only a short one that may be shown is given out, the others are counted.
    const names = { "a b": 1, ["n".repeat(81)]: 1, "4111 1111 1111 1111": 1, "a\u202eb": 1, "a\nb": 1, " ": 1 };
    expect(await built(object({ a: { type: "string" } }), { a: "x", ...names })).toMatchObject({ dropped: ["/a b", "/ab"], droppedMore: 4 });
  });
});

describe("a form kept while the question waits", () => {
  it("gives the same call once stored as JSON and read again", async () => {
    const S = object({ n: { enum: [1, 2] }, t: { type: "array", items: { enum: [true, false] } }, d: { type: "string", format: "date" }, o: object({ k: { const: 7 } }, { required: ["k"], additionalProperties: true }), c: { type: "string", default: "z" } });
    const b = await built(S, { n: 1, t: [true], d: "2027-01-14", o: { extra: [1] } });
    const kept = JSON.parse(JSON.stringify(b)) as BuiltForm;
    for (const values of [{}, { "/n": "2", "/t": ["false"], "/c": "w" }, { "/n": "3" }]) expect(await answer(kept, values)).toEqual(await answer(b, values));
    expect(await answer(kept, { "/n": "2" })).toEqual({ n: 2, t: [true], d: "2027-01-14", o: { k: 7, extra: [1] }, c: "z" });
    expect(await answer({ ...kept, version: b.version + 1 })).toEqual([{ path: "", reason: "changed" }]);
  });
});

describe("an hour in the organisation's zone", () => {
  it("takes the distance from UTC of its day", async () => {
    expect(hourOf("2027-01-14T10:30", ROME)).toBe("2027-01-14T10:30:00+01:00");
    expect(hourOf("2027-07-14T10:30:15.5", ROME)).toBe("2027-07-14T10:30:15.5+02:00");
    expect(hourOf("2027-01-14T10:30", "America/St_Johns")).toBe("2027-01-14T10:30:00-03:30");
    expect(hourOf("2027-01-14T10:30", "Pacific/Kiritimati")).toBe("2027-01-14T10:30:00+14:00");
    expect(hourOf("2027-01-14T10:30-05:00", ROME), "as written").toBe("2027-01-14T10:30:00-05:00");
  });

  it("knows the nights the clocks change", async () => {
    expect(hourOf("2027-03-28T01:59", ROME)).toBe("2027-03-28T01:59:00+01:00");
    expect(hourOf("2027-03-28T02:30", ROME), "no such hour").toBeNull();
    expect(hourOf("2027-03-28T03:00", ROME)).toBe("2027-03-28T03:00:00+02:00");
    expect(hourOf("2027-10-31T02:30", ROME), "the first of the two").toBe("2027-10-31T02:30:00+02:00");
    expect(hourOf("2027-10-31T03:00", ROME)).toBe("2027-10-31T03:00:00+01:00");
  });

  it("is refused when it is none", async () => {
    for (const x of ["", "2027-01-14", "2027-02-30T10:00Z", "2027-01-14T24:00Z", "10:30", "2027-01-14T10:30+25:00"]) expect(hourOf(x, ROME), x).toBeNull();
  });
});

describe("any schema", () => {
  /** FORM_SEEDS=30000 for a long run (some minutes); few by default, for a loaded machine. */
  const SEEDS = Number(process.env.FORM_SEEDS) || 150;
  /** The same numbers for the same seed, so a failure can be run again. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const NAMES = ["a", "b", "day", "a/b", "c~d", "è", "x y", "0", "length"];
  const TEXTS = ["", " ", "x", "è\u200b", "a\u202eb", "two\nlines", "2027-01-14", "2027-01-14T10:30", "a@example.com", "https://example.com", "null", "1", "日本", "\u0000", "a".repeat(250), "\r\n"];

  function make(r: () => number) {
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const some = (p: number) => r() < p;
    const value = (d = 0): unknown => (some(0.45) ? pick(TEXTS) : some(0.4) ? pick([0, 1, -0, 2.5, 1e21, -7]) : some(0.4) ? pick([true, false, null]) : d > 2 ? 1 : some(0.5) ? Array.from({ length: Math.floor(r() * 3) }, () => value(d + 1)) : Object.fromEntries(Array.from({ length: Math.floor(r() * 3) }, () => [pick(NAMES), value(d + 1)])));
    const schema = (d = 0): Json => {
      const base: Json = { ...(some(0.3) ? { title: pick(["Day", "Day", "Da\u200by", "Where"]) } : {}), ...(some(0.15) ? { default: value(1) } : {}), ...(some(0.12) ? { writeOnly: true } : {}), ...(some(0.1) ? { "x-minor": true } : {}), ...(some(0.1) ? { "x-previous": `/${pick(["a", "b"])}` } : {}) };
      const kind = Math.floor(r() * (d < 3 ? 11 : 6));
      if (kind === 0) return { ...base, type: "string", ...(some(0.4) ? { format: pick(["date", "date-time", "email", "uri", "phone", "other"]) } : {}), ...(some(0.2) ? { maxLength: pick([1, 100, 300]) } : {}), ...(some(0.1) ? { pattern: "^[a-z]" } : {}) };
      if (kind === 1) return { ...base, type: pick(["number", "integer"]), ...(some(0.3) ? { minimum: 0 } : {}), ...(some(0.2) ? { "x-unit": "€" } : {}) };
      if (kind === 2) return { ...base, type: "boolean" };
      if (kind === 3) return { ...base, enum: pick([["a", "b"], [1, 2], ["x", null], [1, "1"], [""]]) };
      if (kind === 4) return { ...base, type: pick([["string", "null"], ["number", "string"], "null"]) };
      if (kind === 5) return { ...base, const: pick(["a", 1, true, null, { a: 1 }]) };
      if (kind === 6) return { ...base, type: "array", items: schema(d + 1) };
      if (kind === 7) return { ...base, anyOf: [schema(d + 1), { type: "null" }] };
      if (kind === 8 && some(0.7)) return { ...base, $ref: pick(["#/$defs/one", "#/$defs/two"]), ...(some(0.6) ? pick<Json>([{ maxLength: 3 }, { required: ["a"] }, { maxProperties: 1 }, { type: "object", required: ["a"] }, { properties: { a: { type: "string" } } }, { properties: { b: { type: "number" } }, additionalProperties: true }, { enum: ["x", "1"] }, { const: "x" }, { minProperties: 1 }]) : {}) };
      const names = [...new Set(Array.from({ length: Math.ceil(r() * 4) }, () => pick(NAMES)))];
      return { ...base, type: "object", properties: Object.fromEntries(names.map((n) => [n, schema(d + 1)])), ...(some(0.5) ? { required: names.filter(() => some(0.5)) } : {}), ...(some(0.25) ? { additionalProperties: pick([true, false, { type: "string" }]) } : {}) };
    };
    const names = [...new Set(Array.from({ length: Math.ceil(r() * 6) }, () => pick(NAMES)))];
    const root: Json = { type: "object", properties: Object.fromEntries(names.map((n) => [n, schema()])), required: names.filter(() => some(0.3)), $defs: { one: { type: "string", ...(some(0.3) ? { writeOnly: true } : {}) }, two: object({ a: { type: "string" }, b: { type: "string" } }, some(0.7) ? { additionalProperties: false } : {}) }, "x-read": "r", ...(some(0.3) ? { additionalProperties: true } : {}) };
    /** A value that mostly fits the schema, so that forms are made, with some that do not. */
    const fit = (s: Json): unknown => {
      if (some(0.12)) return value();
      if (s.$ref) return s.$ref === "#/$defs/one" ? pick(TEXTS) : { ...(some(0.8) ? { a: pick(TEXTS) } : {}), ...(some(0.3) ? { b: "x" } : {}), ...(some(0.3) ? { evil: 1 } : {}) };
      if (Array.isArray(s.enum)) return pick(s.enum as unknown[]);
      if (s.const !== undefined) return s.const;
      if (Array.isArray(s.anyOf)) return some(0.2) ? null : fit(s.anyOf[0] as Json);
      if (Array.isArray(s.type)) return some(0.3) ? null : pick(TEXTS);
      if (s.type === "string") return ({ date: "2027-01-14", "date-time": "2027-01-14T10:30:00Z", email: "a@example.com", uri: "https://example.com" } as Json)[String(s.format)] ?? pick(TEXTS);
      if (s.type === "number" || s.type === "integer") return pick([0, 1, 7]);
      if (s.type === "boolean") return some(0.5);
      if (s.type === "array") return Array.from({ length: Math.floor(r() * 3) }, () => fit(s.items as Json));
      if (s.type === "object") return Object.fromEntries([...Object.entries(s.properties as Json).filter(() => some(0.8)).map(([n, x]) => [n, fit(x as Json)]), ...(some(0.3) ? [["extra", value()]] : [])]);
      return null;
    };
    return { schema: root, input: fit(root), answer: { a: value(), b: value() }, purpose: pick(["confirm", "fill", "request", "approve"] as const), zone: some(0.5) ? ROME : undefined, author: pick(["console", "approved", "page"] as const), r, value };
  }

  /** Every value inside the arguments that is not a list or an object, by the field it belongs to. */
  const leaves = (v: unknown, at = ""): string[] => (v && typeof v === "object" && Object.keys(v).length ? Object.entries(v).flatMap(([k, x]) => leaves(x, `${at}/${k.replaceAll("~", "~0").replaceAll("/", "~1")}`)) : at ? [at] : []);

  it("gives a form that sends what it shows, or none", { timeout: 40 * SEEDS + 20_000 }, async () => {
    const made: Record<string, number> = {};
    let changed = 0;
    let refusedBefore = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { schema, input, answer: held, purpose, zone, author, ...written } = make(random(seed));
      const why = `seed ${seed}: ${JSON.stringify({ schema, input })}`;
      const before = JSON.stringify({ schema, input });
      // Never let in what the check refused until now, by the check of today's calls or by a form.
      if (!before1060(schema, input)) {
        refusedBefore++;
        expect(validateArguments(schema, input), why).not.toBeNull();
      }
      const shape = await formShape(schema, { author, zone });
      const b = shape.kind === "form" ? await buildForm(shape, { ...HEAD, purpose }, input, WORDS, { answer: held }) : shape;
      expect(JSON.stringify({ schema, input }), `${why} is not changed`).toBe(before);
      made[shape.kind === "form" ? b.kind : `schema ${b.kind}`] = (made[shape.kind === "form" ? b.kind : `schema ${b.kind}`] ?? 0) + 1;
      if (b.kind !== "form") continue;
      expect(Form.safeParse(b.form).error, why).toBeUndefined();
      expect(/[\p{Cf}\u0000]/u.test(JSON.stringify([b.form, b.args])), why).toBe(false);
      const shown = new Map(b.form.fields.map((f) => [f.name, f]));
      expect(shown.size, why).toBe(b.form.fields.length);
      for (const f of b.form.fields) {
        if (f.sensitive) expect([f.value, f.previous, f.source, f.note, f.state === "checked"], why).toEqual([undefined, undefined, undefined, undefined, false]);
        else expect(f.state, why).toBe(f.value === undefined ? (f.required || f.state ? "missing" : undefined) : f.readOnly && f.state === "checked" && author !== "page" ? "checked" : "read");
        if (f.minor) expect(author, why).toBe("console");
      }
      const at = (p: string, args = b.args) => p.split("/").slice(1).reduce((x: unknown, k) => (x as Json)?.[k.replaceAll("~1", "/").replaceAll("~0", "~")], args);
      // Each value sent belongs to a field that shows one, and each value shown is sent.
      // An object the tool needs, with nothing in it, shows nothing.
      const sent = leaves(b.args).filter((p) => !isDeepStrictEqual(at(p), {}) || shown.has(p)).map((p) => [...shown.keys()].filter((n) => p === n || p.startsWith(`${n}/`)));
      for (const names of sent) expect(names.length === 1 && shown.get(names[0]!)!.value !== undefined, why).toBe(true);
      for (const f of b.form.fields) if (typeof f.value === "string" && !f.options && !f.readOnly) expect(at(f.name), why).toBe(f.value);
      const r = await argumentsOf(b);
      const missing = b.form.fields.filter((f) => f.required && f.state === "missing").map((f) => f.name);
      if (missing.length) expect(r, why).toEqual({ ok: false, details: missing.map((path) => ({ path, reason: "required" })) });
      else {
        // Beside what is shown, only null where a value of the schema's own would come back.
        expect(r.ok, why).toBe(true);
        const args = (r as { args: Json }).args;
        for (const p of leaves(args)) if (at(p) === undefined) expect(at(p, args), `${why} ${p}`).toBe(null);
        for (const p of leaves(b.args)) if (!isDeepStrictEqual(at(p), {})) expect(at(p, args), `${why} ${p}`).toEqual(at(p));
        expect(validateArguments(schema, args), why).toBeNull();
        expect(before1060(schema, args), why).toBe(true);
      }
      // The person writes something in some of the open fields: it is sent beside the untouched ones, or each problem has its field.
      const values = Object.fromEntries(b.form.fields.filter((f) => !f.readOnly && purpose !== "approve" && written.r() < 0.5).map((f) => [f.name, written.value()]));
      const after = await argumentsOf(b, values);
      if (after.ok) {
        changed++;
        expect(validateArguments(schema, after.args), why).toBeNull();
        for (const p of leaves(after.args)) if (!isDeepStrictEqual(at(p, after.args), {})) expect([...shown.keys()].some((n) => p === n || p.startsWith(`${n}/`)), `${why} ${p}`).toBe(true);
        for (const f of b.form.fields) if (!(f.name in values)) expect(at(f.name, after.args) ?? undefined, why).toEqual(at(f.name) ?? undefined);
      } else for (const d of after.details) expect(shown.has(d.path), `${why} ${JSON.stringify(after)}`).toBe(true);
    }
    // Enough of each, or the loop proves little.
    expect(made.form, JSON.stringify(made)).toBeGreaterThan(SEEDS / 4);
    expect(made["schema refused"], JSON.stringify(made)).toBeGreaterThan(SEEDS / 40);
    expect(changed).toBeGreaterThan(SEEDS / 15);
    expect(refusedBefore).toBeGreaterThan(SEEDS / 15);
  });
});
