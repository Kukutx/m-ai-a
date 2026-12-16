/**
 * An organisation's colour in the classic console (lib/brand.js): it replaces the theme's accent by the active
 * theme's own rules, light and dark, through the tokens' functions (consoleTheme.test.ts checks the copy of them and
 * the contrast of what they give on the console's surfaces).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isServerImagePath } from "@m-ai-a/protocol";
import * as tokens from "@m-ai-a/tokens";
import { beforeAll, describe, expect, it } from "vitest";

type Vars = Record<string, string>;
let accentTokens: (hex: string, theme?: string) => { light: Vars; dark: Vars };
let brandCss: (hex: string | null, theme?: string) => string;
let accentContrast: (hex: string, theme?: string) => { page: number; text: number };
let currentTheme: () => string;
let accentVars: (colors: Vars, names: readonly string[]) => Vars;
let attribute: string | null = null;
let shadeForWhite: (hex: string) => string;
let cleanBrand: (b: unknown) => { page: Record<string, unknown> | null; language: string | null };
type Brand = { name?: string | null; logo?: string | null; page?: Record<string, unknown> | null; language?: string | null };
let brandName: (b: Brand) => string;
let brandLogos: (b: Brand) => string[];
let signInTexts: (b: Brand, lang: string) => { title: string | null; text: string | null; serviceText: string | null };
let tabIcon: (sources: (string | null | undefined)[], done?: (href: string) => void) => void;
let PRODUCT_NAME: string;

const ADMIN = join(import.meta.dirname, "..", "static", "admin");

beforeAll(async () => {
  // The console modules are plain browser modules: give them the little they read when loaded, in English.
  const g = globalThis as Record<string, unknown>;
  g.document ??= { documentElement: { getAttribute: (name: string) => (name === "data-console-theme" ? attribute : null) } };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ accentTokens, brandCss, accentContrast, currentTheme, shadeForWhite, cleanBrand, brandName, brandLogos, signInTexts, tabIcon, PRODUCT_NAME } = await import("../static/admin/lib/brand.js"));
  // @ts-expect-error plain browser module without types
  ({ accentVars } = await import("../static/admin/lib/themeVars.js"));
});

/** The declarations of the block `selector` in a stylesheet. */
function block(text: string, selector: string): Vars {
  const at = text.indexOf(`${selector}{`);
  if (at < 0) throw new Error(`no block ${selector}`);
  const body = text.slice(at + selector.length + 1, text.indexOf("}", at));
  return Object.fromEntries(body.split(";").filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")), d.slice(d.indexOf(":") + 1)]));
}

describe("the sign-in page's images", () => {
  // The console keeps its own copy of the server's rule (no build step): both take and refuse the same addresses.
  it("are taken by the console exactly when the server takes them", () => {
    const paths = ["/immagini/logo.png", "/m@2x.png?v=2", "/a/b-c_d.svg", "//x.example/a.png", "/\\x.png", "/a/../b.png", "/a/..", "/a/%2e%2e/b.png", "/.%2E/x.png", "/a%2Fb.png", "/a%5cb.png", "javascript:alert(1)", "https://x.example/a.png", "/a b.png", "logo.png"];
    for (const path of paths) expect(cleanBrand({ page: { logo: path } }).page?.logo === path, path).toBe(isServerImagePath(path));
    expect(paths.filter(isServerImagePath)).toEqual(["/immagini/logo.png", "/m@2x.png?v=2", "/a/b-c_d.svg"]);
  });
});

describe("the widget colour's darker shade (1.0.50)", () => {
  // Colours white text fails on, where the chat writes dark text: the button offers a shade that carries white text.
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  it("darkens a light colour until white text reaches 4.5:1, in the same hue, and no further", () => {
    for (const color of ["#a7f3d0", "#f59e0b", "#60a5fa", "#ffe600", "#ffffff"]) {
      const shade = shadeForWhite(color);
      expect(shade, color).not.toBe(color);
      expect(tokens.contrast(shade, "#ffffff"), color).toBeGreaterThanOrEqual(4.5);
      // The nearest: one step lighter does not reach it.
      const k = Math.max(...rgb(shade).map((v, i) => v / (rgb(color)[i]! || 1)));
      const lighter = "#" + rgb(color).map((v) => Math.min(255, Math.round(v * Math.min(1, k + 0.03))).toString(16).padStart(2, "0")).join("");
      if (color !== "#ffffff") expect(tokens.contrast(lighter, "#ffffff"), color).toBeLessThan(4.5);
      // Same hue: the channels keep their order.
      const order = (hex: string) => rgb(hex).map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i).join();
      if (color !== "#ffffff") expect(order(shade), color).toBe(order(color));
    }
    expect(shadeForWhite("#1d4ed8")).toBe("#1d4ed8");
  });

  it("is what the Appearance note's button sets", () => {
    const view = readFileSync(join(ADMIN, "views", "widgets.js"), "utf8");
    expect(view).toMatch(/f\.accent\.value = shadeForWhite\(f\.accent\.value\)/);
    // A press keeps the focus in the field: the field's help does not fold and move the button from under the pointer.
    expect(view).toMatch(/text: tx\("Use a darker shade"\),[\s\S]{0,300}onmousedown: \(e\) => e\.preventDefault\(\),\s*onclick:/);
  });
});

describe("an organisation's colour in the classic console", () => {
  it("sets the accent's variables by the theme's rules, light, dark picked and dark from the system", () => {
    for (const theme of tokens.THEME_NAMES) {
      for (const hex of ["#8a1538", "#ffe600", "#2563eb"]) {
        const out = brandCss(hex, theme);
        const want = (scheme: "light" | "dark") => accentVars(tokens.themeColors(theme, scheme, hex), tokens.ACCENT_COLORS);
        expect(block(out, ":root"), `${theme} ${hex} light`).toEqual(want("light"));
        expect(block(out, ':root[data-theme="dark"]'), `${theme} ${hex} dark`).toEqual(want("dark"));
        expect(block(out, ':root:not([data-theme="light"])'), `${theme} ${hex} system dark`).toEqual(want("dark"));
        expect(accentTokens(hex, theme)).toEqual({ light: want("light"), dark: want("dark") });
      }
    }
  });

  it("follows the gradient of a theme that has one, and stays flat on one that has none", () => {
    const vars = (theme: string) => accentTokens("#8a1538", theme).light;
    // The designer's rule for an organisation: a darker shade of its colour into the colour itself.
    const maia = vars("m-ai-a");
    expect(maia["--fill-from"]).not.toBe(maia["--fill-via"]);
    expect(maia["--fill-via"]).toBe(maia["--fill-to"]);
    const flat = vars("institutional");
    expect(new Set([flat["--fill-from"], flat["--fill-via"], flat["--fill-to"]]).size).toBe(1);
  });

  it("uses the theme the server wrote on the page, and the default without one", () => {
    attribute = null;
    expect(currentTheme()).toBe(tokens.DEFAULT_THEME);
    attribute = "institutional";
    expect(currentTheme()).toBe("institutional");
    expect(brandCss("#8a1538")).toBe(brandCss("#8a1538", "institutional"));
    attribute = "no-such-theme";
    expect(currentTheme()).toBe(tokens.DEFAULT_THEME);
    attribute = null;
  });

  it("sets nothing without a colour or for one that is not a colour", () => {
    for (const v of [null, "", "red", "#12345", "#1234567", "#GGGGGG"]) expect(brandCss(v)).toBe("");
  });

  it("measures the colour as chosen against the theme's page and button text", () => {
    const light = tokens.themeColors(tokens.DEFAULT_THEME, "light", "#ffe600");
    const c = accentContrast("#ffe600", tokens.DEFAULT_THEME);
    expect(c.page).toBeCloseTo(Math.min(tokens.contrast("#ffe600", light.background), tokens.contrast("#ffe600", light.card)), 5);
    expect(c.page).toBeLessThan(4.5);
    expect(c.text).toBeCloseTo(tokens.contrast("#ffe600", light["primary-foreground"]), 5);
  });
});

describe("the console's name and icon (1.0.52)", () => {
  const page = { logo: "/immagini/marchio.png", logoName: "Marchio" };
  const orgLogo = "data:image/png;base64,iVBORw0KGgo=";

  it("are the organization's, else the installation's mark, else the product's, each on its own", () => {
    expect(PRODUCT_NAME).toBe("M-AI-A");
    const brand = (b: unknown) => cleanBrand(b) as Brand;
    expect(brandName(brand({ name: "Comune di Esempio", page }))).toBe("Comune di Esempio");
    expect(brandName(brand({ page }))).toBe("Marchio");
    expect(brandName(brand({ page: { logo: page.logo } }))).toBe("M-AI-A");
    expect(brandName(brand({}))).toBe("M-AI-A");
    // Tried in turn (the menu and the tab): the organization's logo, then the installation's mark.
    expect(brandLogos(brand({ logo: orgLogo, page }))).toEqual([orgLogo, page.logo]);
    // The sign-in page gets the organization's logo as an address.
    expect(brandLogos(brand({ logoUrl: "/auth/brand/logo?v=1", page }))).toEqual(["/auth/brand/logo?v=1", page.logo]);
    expect(brandLogos(brand({ name: "Comune di Esempio", page }))).toEqual([page.logo]);
    expect(brandLogos(brand({ page: { logoName: "Marchio" } }))).toEqual([]);
  });

  it("put in the tab the first picture that loads, and the built-in icon when none does", async () => {
    const link = { href: "", type: "", removeAttribute(name: string) { if (name === "type") this.type = ""; } };
    const doc = globalThis.document as unknown as { querySelector?: (s: string) => unknown };
    const before = doc.querySelector;
    doc.querySelector = (selector: string) => (selector === "link[rel=icon]" ? link : null);
    const loads = new Set([orgLogo, page.logo]);
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        setTimeout(() => (loads.has(value) ? this.onload?.() : this.onerror?.()));
      }
    }
    const g = globalThis as Record<string, unknown>;
    const image = g.Image;
    g.Image = FakeImage;
    const icon = (sources: (string | null | undefined)[]) => new Promise<string>((resolve) => tabIcon(sources, resolve));
    try {
      expect(await icon([orgLogo, page.logo])).toBe(orgLogo);
      expect(link.type).toBe("image/png");
      expect(await icon([null, page.logo])).toBe(page.logo);
      expect(link.type).toBe("");
      // A picture that does not load gives way to the next, then to the built-in icon.
      expect(await icon(["/immagini/mancante.png", page.logo])).toBe(page.logo);
      expect(await icon(["/immagini/mancante.png", null])).toBe("./icon.svg");
      expect(link.type).toBe("image/svg+xml");
      expect(await icon([])).toBe("./icon.svg");
    } finally {
      g.Image = image;
      doc.querySelector = before;
    }
  });
});

describe("the sign-in page's texts in the person's language (1.0.52)", () => {
  const italian = { title: "Benvenuti", text: "Accedi per configurare M-AI-A.", serviceText: "Un servizio di Esempio", logoName: "M-AI-A" };
  const texts = (page: Record<string, unknown>, language: string | null, lang: string) => signInTexts(cleanBrand({ page, language }) as Brand, lang);
  const none = { title: null, text: null, serviceText: null };

  it("are the main texts only in their own language, and nothing (the console's own) in another", () => {
    expect(texts({ ...italian, language: "it" }, "en", "it")).toEqual({ title: "Benvenuti", text: "Accedi per configurare M-AI-A.", serviceText: "Un servizio di Esempio" });
    expect(texts({ ...italian, language: "it" }, "en", "en")).toEqual(none);
    expect(texts({ ...italian, language: "it" }, "en", "zh")).toEqual(none);
  });

  it("are in the installation's language when the page names none, as saved before 1.0.52", () => {
    expect(texts(italian, "it", "it").title).toBe("Benvenuti");
    expect(texts(italian, "it", "en")).toEqual(none);
    expect(texts(italian, "en", "en").title).toBe("Benvenuti");
    expect(texts(italian, "en", "it")).toEqual(none);
  });

  it("take a language's own version, field by field, and never the main text in its place", () => {
    const page = { ...italian, language: "it", texts: { en: { title: "Welcome" }, zh: { title: "欢迎", text: "登录", serviceText: "示例的服务" } } };
    expect(texts(page, "en", "en")).toEqual({ title: "Welcome", text: null, serviceText: null });
    expect(texts(page, "en", "zh")).toEqual({ title: "欢迎", text: "登录", serviceText: "示例的服务" });
    expect(texts(page, "en", "it").title).toBe("Benvenuti");
  });

  it("keep only versions of the right shape", () => {
    const page = cleanBrand({ page: { language: "IT", texts: { en: { title: "Welcome", other: "x" }, "en-GB": { title: "Hi" }, zh: { title: "" }, de: { title: "x".repeat(81) } } } }).page;
    expect(page).toEqual({ texts: { en: { title: "Welcome" } } });
  });
});
