// The sign-in page's texts per language (1.0.52): what the console shows a person, and what a save may hold.
import { describe, expect, it } from "vitest";
import { SignInPagePatch, signInPageTexts } from "../src/index.js";

const italian = { title: "Benvenuti", text: "Accedi per configurare M-AI-A.", serviceText: "Un servizio di Esempio" };
const none = { title: null, text: null, serviceText: null };

describe("signInPageTexts", () => {
  it("gives the main texts only to a person whose console is in their language", () => {
    expect(signInPageTexts({ ...italian, language: "it" }, "en", "it")).toEqual(italian);
    expect(signInPageTexts({ ...italian, language: "it" }, "en", "en")).toEqual(none);
    expect(signInPageTexts({ ...italian, language: "it" }, "en", "zh")).toEqual(none);
  });

  it("takes the installation's language for texts that name none (saved before 1.0.52)", () => {
    expect(signInPageTexts({ ...italian, language: null }, "it", "it")).toEqual(italian);
    expect(signInPageTexts(italian, "en", "it")).toEqual(none);
    expect(signInPageTexts(italian, "en", "en")).toEqual(italian);
  });

  it("takes a language's version field by field, never the main text in a missing one's place", () => {
    const page = { ...italian, language: "it", texts: { en: { title: "Welcome" }, zh: { title: "欢迎", serviceText: "示例的服务" } } };
    expect(signInPageTexts(page, "en", "en")).toEqual({ title: "Welcome", text: null, serviceText: null });
    expect(signInPageTexts(page, "en", "zh")).toEqual({ title: "欢迎", text: null, serviceText: "示例的服务" });
    // A version in the main texts' own language is not used.
    expect(signInPageTexts({ ...page, texts: { it: { title: "Altro" } } }, "en", "it").title).toBe("Benvenuti");
    expect(signInPageTexts(null, "en", "en")).toEqual(none);
  });
});

describe("SignInPagePatch, language and versions", () => {
  it("takes a language code and versions of the three texts", () => {
    const r = SignInPagePatch.safeParse({ language: "it", texts: { en: { title: "Welcome", serviceText: "A service of Example" }, zh: { text: "登录" } } });
    expect(r.success).toBe(true);
    expect(SignInPagePatch.safeParse({ language: null, texts: null }).success).toBe(true);
  });

  it("refuses a language with a region, a name in a version, and texts too long or empty", () => {
    expect(SignInPagePatch.safeParse({ language: "it-IT" }).success).toBe(false);
    expect(SignInPagePatch.safeParse({ texts: { "en-GB": { title: "Hi" } } }).success).toBe(false);
    expect(SignInPagePatch.safeParse({ texts: { en: { logoName: "Name" } } }).data?.texts?.en).toEqual({});
    expect(SignInPagePatch.safeParse({ texts: { en: { title: "x".repeat(81) } } }).success).toBe(false);
    expect(SignInPagePatch.safeParse({ texts: { en: { title: "" } } }).success).toBe(false);
  });
});
