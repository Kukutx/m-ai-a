/**
 * The console's Help module on a small stand-in for the browser (as other console tests use, without toggleAttribute
 * and other newer DOM methods): loading it and changing who is signed in must not throw, since resetHelp runs inside
 * changeIdentity, before anything is drawn for the next person (a throw there would stop signing in).
 */
import { beforeAll, describe, expect, it } from "vitest";

let session: any;
let attributes: string[] = [];

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
  };
  g.localStorage = storage();
  (g.localStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-lang", "en");
  g.sessionStorage = storage();
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // An element with only the oldest attribute methods.
  const el = () => ({ setAttribute: (k: string) => void attributes.push(`set ${k}`), removeAttribute: (k: string) => void attributes.push(`remove ${k}`) });
  g.document = { documentElement: {}, visibilityState: "visible", getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  g.window = { addEventListener() {} };
  g.matchMedia = () => ({ matches: false, addEventListener() {} });
  g.location = { hash: "", pathname: "/admin/", reload() {} };
  session = await import("../static/admin/lib/session.js");
  await import("../static/admin/lib/help.js");
});

describe("the Help module on an older DOM", () => {
  it("lets whoever is signed in change without touching the page it never covered", () => {
    attributes = [];
    expect(() => session.changeIdentity()).not.toThrow();
    expect(() => session.forgetKept()).not.toThrow();
    expect(attributes).toEqual([]);
  });
});
