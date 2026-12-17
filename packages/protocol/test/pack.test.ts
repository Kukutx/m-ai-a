/** The pack types: built from the API's input types, ids turned into slugs, the safeguard list and its comparisons. */
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  ActionInput,
  hasCredentials,
  AssistantInput,
  EvalCaseInput,
  EvalSuiteInput,
  guardKept,
  guardWeaker,
  KnowledgeSourceFields,
  KnowledgeSourceInput,
  McpServerInput,
  Pack,
  PACK_GUARDS,
  PACK_ID_FIELDS,
  PACK_LEFT_OUT,
  PackAction,
  PackAssistant,
  PackInput,
  PackMcpServer,
  PackSource,
  PackWidget,
  PlaybookInput,
  VerifiedAnswerInput,
  WidgetInput,
} from "../src/index.js";

type Def = { type: string; innerType?: z.ZodType; in?: z.ZodType; element?: z.ZodType; shape?: Record<string, z.ZodType> };
const def = (s: z.ZodType) => (s as unknown as { _zod: { def: Def } })._zod.def;

/** The schema under optional, nullable, default and pipes. */
function bare(s: z.ZodType): z.ZodType {
  for (;;) {
    const d = def(s);
    if (d.innerType && ["optional", "nullable", "default", "prefault", "readonly", "catch", "nonoptional"].includes(d.type)) s = d.innerType;
    else if (d.type === "pipe" && d.in) s = d.in;
    else return s;
  }
}

/** Paths of the fields of an object schema (nested objects and array elements included). */
function paths(schema: z.ZodType, prefix = ""): string[] {
  const s = bare(schema);
  const d = def(s);
  if (d.type === "array" && d.element) return paths(d.element, prefix);
  if (d.type !== "object") return [];
  const shape = (s as unknown as { shape: Record<string, z.ZodType> }).shape;
  return Object.entries(shape).flatMap(([k, v]) => [prefix ? `${prefix}.${k}` : k, ...paths(v, prefix ? `${prefix}.${k}` : k)]);
}
/** An id field: `id`, or a name ending in `Id` or `Ids`. */
const ID_FIELD = /^id$|Ids?$/;
const ids = (name: string, schema: z.ZodType) => paths(schema).filter((p) => ID_FIELD.test(p.split(".").at(-1)!)).map((p) => `${name}.${p}`);

describe("pack types", () => {
  it("turns every id field of the API's input types into a slug or leaves it out", () => {
    const found = [
      ...ids("AssistantInput", AssistantInput),
      ...ids("WidgetInput", WidgetInput),
      ...ids("KnowledgeSourceInput", KnowledgeSourceFields),
      ...ids("VerifiedAnswerInput", VerifiedAnswerInput),
      ...ids("ActionInput", ActionInput),
      ...ids("McpServerInput", McpServerInput),
      ...ids("PlaybookInput", PlaybookInput),
      ...ids("EvalSuiteInput", EvalSuiteInput),
      ...ids("EvalCaseInput", EvalCaseInput),
    ].sort();
    expect(found).toEqual(Object.keys(PACK_ID_FIELDS).sort());
    // …and the pack has none but its own id and those it keeps as they are.
    const kept = Object.values(PACK_ID_FIELDS).filter((v): v is string => v !== null && ID_FIELD.test(v.split(".").at(-1)!));
    expect(paths(Pack).filter((p) => ID_FIELD.test(p.split(".").at(-1)!)).sort()).toEqual(["id", ...kept].sort());
  });

  it("leaves out what belongs to the installation", () => {
    for (const f of PACK_LEFT_OUT.widgets) expect(PackWidget.shape).not.toHaveProperty(f);
    expect(PackAction.shape).not.toHaveProperty("enabled");
    expect(PackMcpServer.shape).not.toHaveProperty("enabled");
    expect(PackAssistant.shape).not.toHaveProperty("changeNote");
    // Every other field of the input types is in the pack.
    for (const f of Object.keys(WidgetInput.shape)) if (!(PACK_LEFT_OUT.widgets as readonly string[]).includes(f)) expect(PackWidget.shape).toHaveProperty(f);
    for (const f of Object.keys(ActionInput.shape)) if (f !== "enabled") expect(PackAction.shape).toHaveProperty(f);
  });

  it("names guard fields that exist in their sections", () => {
    const sections: Record<string, z.ZodType> = { assistant: PackAssistant, widgets: PackWidget, sources: PackSource, actions: PackAction, mcpServers: PackMcpServer };
    for (const g of PACK_GUARDS) expect(paths(sections[g.section]!), `${g.section}.${g.field}`).toContain(g.field);
  });

  it("applies the source rules to the pack's sources too", () => {
    expect(KnowledgeSourceInput.safeParse({ name: "x", type: "url" }).success).toBe(false);
    expect(KnowledgeSourceInput.safeParse({ name: "x", type: "api", url: "https://a.example" }).success).toBe(false);
    expect(PackSource.safeParse({ slug: "x", name: "x", type: "url" }).success).toBe(false);
    expect(PackSource.safeParse({ slug: "x", name: "x", type: "api", url: "https://a.example" }).success).toBe(false);
    expect(PackSource.safeParse({ slug: "x", name: "x", type: "manual", answers: [] }).success).toBe(false);
    expect(PackSource.safeParse({ slug: "x", name: "x", type: "answers", answers: [{ question: "q", answer: "a" }] }).success).toBe(true);
    expect(PackSource.safeParse({ slug: "Not A Slug", name: "x", type: "manual" }).success).toBe(false);
  });

  it("finds a user name where the URL parser does, after three slashes too", () => {
    expect(hasCredentials("https://bot:pw@shop.example/x")).toBe(true);
    expect(hasCredentials("https:///bot:pw@shop.example/x")).toBe(true);
    expect(hasCredentials("https://shop.example/x@y")).toBe(false);
    expect(PackInput.safeParse({ name: "u", type: "address", required: true, suggested: "https:///bot:pw@shop.example/x" }).success).toBe(false);
  });

  it("guards a widget's privacy acknowledgement and the features that collect or send more", () => {
    const fields = PACK_GUARDS.map((g) => `${g.section}.${g.field}:${g.kind}`);
    expect(fields).toEqual(
      expect.arrayContaining([
        "widgets.theme.privacyAck.enabled:switch",
        "assistant.memory:enable",
        "assistant.clientTools:enable",
        "widgets.features.voice:enable",
        "widgets.features.attachments:enable",
      ]),
    );
  });

  it("never suggests a secret, nor an address with a user name", () => {
    expect(PackInput.safeParse({ name: "k", type: "secret", required: false, suggested: "https://a.example" }).success).toBe(false);
    expect(PackInput.safeParse({ name: "u", type: "address", required: true, suggested: "https://bot:pw@a.example/x" }).success).toBe(false);
    expect(PackInput.safeParse({ name: "u", type: "address", required: true, suggested: "https://a.example/x" }).success).toBe(true);
  });
});

describe("guard comparisons", () => {
  it("tells a weaker file value for each kind", () => {
    expect(guardWeaker("switch", true, false)).toBe(true);
    expect(guardWeaker("switch", false, true)).toBe(false);
    expect(guardWeaker("list", ["Rossi", "x"], ["rossi"])).toBe(true);
    expect(guardWeaker("list", ["Rossi"], ["  rossi ", "y"])).toBe(false);
    expect(guardWeaker("template", "public-services", null)).toBe(true);
    expect(guardWeaker("template", "public-services", "education")).toBe(true);
    expect(guardWeaker("template", null, "education")).toBe(false);
    expect(guardWeaker("signed-in", "signed-in", "everyone")).toBe(true);
    expect(guardWeaker("signed-in", "everyone", "signed-in")).toBe(false);
    expect(guardWeaker("groups", ["staff"], ["staff", "public"])).toBe(true);
    expect(guardWeaker("groups", ["staff", "board"], ["staff"])).toBe(false);
    expect(guardWeaker("groups", ["public"], ["public", "staff"])).toBe(false);
    expect(guardWeaker("tools", ["a"], null)).toBe(true);
    expect(guardWeaker("tools", ["a"], ["a", "b"])).toBe(true);
    expect(guardWeaker("tools", null, ["a"])).toBe(false);
    // Off here, on in the file: a feature that collects or sends more.
    expect(guardWeaker("enable", false, true)).toBe(true);
    expect(guardWeaker("enable", undefined, true)).toBe(true);
    expect(guardWeaker("enable", true, false)).toBe(false);
    expect(guardWeaker("enable", false, false)).toBe(false);
  });

  it("keeps the target's value, adding the file's new entries to a blocked list", () => {
    expect(guardKept("switch", true, false)).toBe(true);
    expect(guardKept("list", ["Rossi", "x"], ["rossi", "y", "Y"])).toEqual(["Rossi", "x", "y"]);
    expect(guardKept("tools", ["a"], null)).toEqual(["a"]);
  });
});
