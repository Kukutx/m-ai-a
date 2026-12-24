/** Forms are an addition to /v1: a client or a server that does not know them sees no difference. */
import { describe, expect, it } from "vitest";
import { CreateRunRequest, Field, FORM_LIMITS, Form, RunEvent } from "../src/index.js";

const asked = { seq: 1, runId: "run_1", ts: "2027-01-14T09:00:00Z", type: "tool.input_required", data: { callId: "call_1", name: "book", title: "Book", kind: "confirmation", input: { day: "2027-01-14" }, labels: { day: "Day" }, timeoutMs: 120_000 } };
const form: Form = { v: 1, purpose: "confirm", revision: 1, expiresAt: "2027-01-14T09:00:00Z", title: "Book", party: { name: "Calendar" }, fields: [{ name: "/day", type: "date", label: "Day", required: true, value: "2027-01-14", state: "read" }] };

describe("forms", () => {
  it("today's question and today's confirmation read as they did, with nothing added", () => {
    expect(CreateRunRequest.parse({ content: "Hello" })).toEqual({ content: "Hello" });
    expect(RunEvent.parse(asked)).toEqual(asked);
  });

  it("a client of a later version may ask here, and one that names nothing", () => {
    for (const accepts of [{ form: 1 }, { form: 2 }, {}]) expect(CreateRunRequest.parse({ content: "Hello", accepts }).accepts).toEqual(accepts);
    expect(CreateRunRequest.parse({ content: "Hello", accepts: { form: 1, other: 3 } }).accepts).toEqual({ form: 1 });
    expect(CreateRunRequest.safeParse({ content: "Hello", accepts: { form: 0 } }).success).toBe(false);
  });

  it("a confirmation may carry one", () => {
    const e = { ...asked, data: { ...asked.data, input: {}, labels: {}, form } };
    expect(RunEvent.parse(e)).toEqual(e);
  });

  it("a sensitive field with anything of its value is no field", () => {
    const f = { name: "/id", type: "text", label: "Number", required: true, sensitive: true } as const;
    const source = { kind: "document", label: "Letter" } as const;
    expect(Field.safeParse({ ...f, state: "missing", replaces: true, help: "16 characters" }).success).toBe(true);
    for (const more of [{ value: "x" }, { value: null }, { previous: "x" }, { source }, { note: "x" }, { alternatives: [{ value: "x", source }] }]) expect(Field.safeParse({ ...f, ...more }).success, JSON.stringify(more)).toBe(false);
  });

  it("holds the limits", () => {
    const f = form.fields[0]!;
    const many = (n: number, x: object) => Array.from({ length: n }, () => x);
    expect(Form.safeParse({ ...form, fields: many(FORM_LIMITS.fields, f) }).success).toBe(true);
    expect(Form.safeParse({ ...form, fields: many(FORM_LIMITS.fields + 1, f) }).success).toBe(false);
    for (const more of [{ label: "a".repeat(81) }, { label: "" }, { help: "a".repeat(301) }, { options: many(101, { value: "a", label: "a" }) }, { options: [{ value: "a", label: "a", help: "a".repeat(301) }] }]) expect(Field.safeParse({ ...f, ...more }).success, Object.keys(more).join()).toBe(false);
    expect(Form.safeParse({ ...form, v: 2 }).success).toBe(false);
  });
});
