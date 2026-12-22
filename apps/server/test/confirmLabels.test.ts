/**
 * A confirmation's argument titles (1.0.55): the visitor's card names each argument as the tool's own schema titles
 * it, as written, and the others by their name; nothing is made up from the names.
 */
import { describe, expect, it } from "vitest";
import { argumentLabels, LABEL_MAX } from "../src/runs/tools.js";

const def = (properties: unknown) => ({ parameters: { type: "object", properties } as Record<string, unknown> });

describe("confirmation labels", () => {
  it("takes each argument's title from the schema, as written, and leaves the others out", () => {
    const schema = def({ iban: { type: "string", title: "IBAN" }, pecAddress: { type: "string", title: "  Indirizzo PEC " }, amount: { type: "number" }, note: { title: "" } });
    expect(argumentLabels(schema, { iban: "IT60X0542811101000000123456", pecAddress: "x@example.com", amount: 3, note: "n" })).toEqual({ iban: "IBAN", pecAddress: "Indirizzo PEC" });
    // Only the arguments of the call.
    expect(argumentLabels(schema, { amount: 3 })).toBeUndefined();
    expect(argumentLabels(schema, { iban: "x" })).toEqual({ iban: "IBAN" });
  });

  it("caps a long title and ignores what is not a title", () => {
    const long = "A".repeat(LABEL_MAX + 20);
    expect(argumentLabels(def({ a: { title: long } }), { a: 1 })).toEqual({ a: "A".repeat(LABEL_MAX) });
    expect(argumentLabels(def({ a: { title: 42 } }), { a: 1 })).toBeUndefined();
    expect(argumentLabels(def({ a: "title" }), { a: 1 })).toBeUndefined();
    // Names an object has by itself are no titles.
    expect(argumentLabels(def({}), { constructor: 1, toString: 2 })).toBeUndefined();
    expect(argumentLabels(def([{ title: "x" }]), { 0: 1 })).toBeUndefined();
    expect(argumentLabels({ parameters: {} }, { a: 1 })).toBeUndefined();
  });

  it("cuts a long title between characters, so the event stores as JSON (a half emoji would not)", () => {
    const at80 = `${"x".repeat(LABEL_MAX - 1)}😀 more`;
    const label = argumentLabels(def({ a: { title: at80 } }), { a: 1 })!.a;
    expect(label).toBe("x".repeat(LABEL_MAX - 1));
    expect(/[\uD800-\uDBFF]$/.test(label)).toBe(false);
    expect(JSON.stringify(label)).not.toMatch(/\\ud83d/i);
    const at79 = `${"x".repeat(LABEL_MAX - 2)}😀 more`;
    expect(argumentLabels(def({ a: { title: at79 } }), { a: 1 })!.a).toBe(`${"x".repeat(LABEL_MAX - 2)}😀`);
  });

  it("tells apart two arguments shown under the same words, by their names", () => {
    const schema = def({ from: { title: "Data" }, to: { title: "Data" }, office: { title: "Ufficio" }, Ufficio: {} });
    expect(argumentLabels(schema, { from: "2026-12-01", to: "2026-12-31" })).toEqual({ from: "Data (from)", to: "Data (to)" });
    // A title that is another argument's name, shown by its name.
    expect(argumentLabels(schema, { office: 1, Ufficio: 2 })).toEqual({ office: "Ufficio (office)" });
    // Once in the call: the title alone.
    expect(argumentLabels(schema, { from: "2026-12-01", office: 1 })).toEqual({ from: "Data", office: "Ufficio" });
  });
});
