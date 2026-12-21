/**
 * Console, actions (1.0.55): an action saved with an empty Parameters field takes no arguments. The schema the console
 * saves then refuses an argument the model makes up, before the action's request is built (the executor checks the
 * arguments first), so nothing typed by the model reaches the query or the body of the call.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateArguments } from "../src/lib/jsonSchema.js";

const actions = readFileSync(join(import.meta.dirname, "..", "static", "admin", "views", "actions.js"), "utf8");
/** NO_ARGUMENTS of views/actions.js, read as data (its keys quoted). */
const literal = actions.match(/const NO_ARGUMENTS = (\{[^\n;]*\});/)?.[1];
const saved = literal ? (JSON.parse(literal.replace(/([{,]\s*)(\w+):/g, '$1"$2":')) as Record<string, unknown>) : null;

describe("an action without arguments", () => {
  it("is saved by the console with a schema that allows no other argument", () => {
    expect(saved).toEqual({ type: "object", properties: {}, additionalProperties: false });
    // An empty field saves it.
    expect(actions).toMatch(/f\.parameters\.value\.trim\(\) \? parseJson\(f\.parameters\.value, f\.parameters\) : NO_ARGUMENTS/);
  });

  it("refuses an argument the model makes up, and takes none", () => {
    expect(validateArguments(saved!, {})).toBeNull();
    expect(validateArguments(saved!, { requestId: "123" })).toMatch(/requestId|Unrecognized/i);
  });

  it("is not the open schema, which takes any argument", () => {
    expect(validateArguments({ type: "object", properties: {} }, { requestId: "123" })).toBeNull();
  });
});
