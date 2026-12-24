/**
 * The classic console's look comes from the tokens' themes (packages/tokens) and nowhere else:
 * - themes.css and lib/tokens.js are what scripts/classicTheme.ts writes from the tokens now (no drift);
 * - the JavaScript copy of the tokens' colour functions gives what the tokens give, for any colour, theme and scheme;
 * - the server knows the same themes as the tokens;
 * - admin.css and the console's scripts hold no colour, font family or px text size of their own (a short list of
 *   exceptions, each with its reason), and every variable they read is defined;
 * - text the classic console draws on surfaces of its own (tinted notices, a hovered row) stays readable.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as tokens from "@m-ai-a/tokens";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_NAMES } from "../src/lib/consoleTheme.js";
import { classicThemesCss, classicTokensJs, outdated, sameCode, THEMES_CSS } from "../scripts/classicTheme.ts";
// @ts-expect-error plain browser module without types
import * as copy from "../static/admin/lib/tokens.js";
// @ts-expect-error plain browser module without types
import { accentVars, COLOR_VARS } from "../static/admin/lib/themeVars.js";

const ADMIN = join(import.meta.dirname, "..", "static", "admin");
/** A stylesheet or script without its comments, which may name anything. */
const uncommented = (text: string) => text.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const css = uncommented(readFileSync(join(ADMIN, "admin.css"), "utf8"));
/** The console's other stylesheets (inbox.css…), held to the same rules; themes.css is generated. */
const otherCss = readdirSync(ADMIN)
  .filter((f) => f.endsWith(".css") && f !== "admin.css" && f !== "themes.css")
  .map((f) => uncommented(readFileSync(join(ADMIN, f), "utf8")))
  .join("\n");
const themesCss = readFileSync(THEMES_CSS, "utf8");
/** The frame's stylesheet, which the console loads at /admin/frame.css (it defines the --cf-* variables). */
const frameCss = readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "tokens", "frame", "frame.css"), "utf8");
const scripts = readdirSync(ADMIN, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".js") && !f.replace(/\\/g, "/").endsWith("lib/tokens.js"))
  .map((f) => [f.replace(/\\/g, "/"), uncommented(readFileSync(join(ADMIN, f), "utf8"))] as const);

/** Colours an organisation might pick: pale, saturated, dark, black and white, a strong blue, the product's teal. */
const ACCENTS = ["#ffe600", "#a3e635", "#00ffff", "#ff69b4", "#e30613", "#8a1538", "#2563eb", "#0b7f86", "#111111", "#000000", "#ffffff"];
const SCHEMES = ["light", "dark"] as const;

describe("classic console theme files", () => {
  it("are what the generator writes from the tokens now", () => {
    expect(outdated(), "run pnpm --filter @m-ai-a/server theme").toEqual([]);
    expect(themesCss.replace(/\r\n/g, "\n")).toBe(classicThemesCss());
    // The same code, whatever Node version stripped the types (sameCode).
    const tokensJs = readFileSync(join(ADMIN, "lib", "tokens.js"), "utf8");
    expect(sameCode(tokensJs, classicTokensJs()), "run pnpm --filter @m-ai-a/server theme").toBe(true);
  });

  it("has every theme of the tokens, the default on :root and the others by name", () => {
    expect(themesCss).toMatch(/\n:root\{/);
    for (const name of tokens.THEME_NAMES.filter((n) => n !== tokens.DEFAULT_THEME)) {
      expect(themesCss).toContain(`:root:where([${tokens.THEME_ATTRIBUTE}="${name}"]){`);
      expect(themesCss).toContain(`:root:where([${tokens.THEME_ATTRIBUTE}="${name}"])[data-theme="dark"]{`);
    }
  });

  it("gives the server the tokens' theme names, the default first", () => {
    expect([...THEME_NAMES]).toEqual([...tokens.THEME_NAMES]);
    expect(DEFAULT_THEME).toBe(tokens.DEFAULT_THEME);
    expect(THEME_NAMES[0]).toBe(tokens.DEFAULT_THEME);
  });
});

describe("the tokens' colour functions in the classic console (lib/tokens.js)", () => {
  it("hold the same themes", () => {
    expect(copy.THEMES).toEqual(tokens.THEMES);
    expect(copy.THEME_NAMES).toEqual(tokens.THEME_NAMES);
    expect(copy.ACCENT_COLORS).toEqual(tokens.ACCENT_COLORS);
    for (const name of tokens.THEME_NAMES) expect(copy.themeShape(name)).toEqual(tokens.themeShape(name));
  });

  it("work out the same colours for any organisation colour, theme and scheme", () => {
    for (const name of tokens.THEME_NAMES) {
      for (const scheme of SCHEMES) {
        expect(copy.themeColors(name, scheme)).toEqual(tokens.themeColors(name, scheme));
        for (const hex of ACCENTS) {
          expect(copy.themeColors(name, scheme, hex), `${name} ${scheme} ${hex}`).toEqual(tokens.themeColors(name, scheme, hex));
          expect(copy.brandVars(hex, scheme, name)).toEqual(tokens.brandVars(hex, scheme, name));
        }
      }
    }
  });

  it("map every colour the classic console reads to a colour the themes have", () => {
    const names = Object.keys(tokens.themeColors(tokens.DEFAULT_THEME, "light"));
    for (const [v, c] of Object.entries(COLOR_VARS as Record<string, string>)) expect(names, `${v} ← ${c}`).toContain(c);
    // An organisation's colour sets exactly the variables whose colour comes from the accent.
    const set = Object.keys(accentVars(tokens.themeColors(tokens.DEFAULT_THEME, "light", "#8a1538"), tokens.ACCENT_COLORS));
    expect(set).toContain("--accent");
    expect(set).toContain("--fill-from");
    expect(set).not.toContain("--bg");
  });
});

/** The rules of admin.css after its first block (the proportions of the theme's values), and of the other stylesheets. */
const rules = `${css.slice(css.indexOf("\n}\n") + 3)}\n${otherCss}`;
const ruleList = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));

/**
 * Rules that draw something other than the console, so they keep their own colours:
 * - `.wl-…`: the preview of the chat widget's button and header in Widgets, in the widget's own colours;
 * - white behind an uploaded logo (`.brand .mark.logo`, `.logo-box`) and a QR code (`.totp-setup .qr`), which are
 *   made for a white background and must stay readable or scannable in the dark theme too;
 * - `.ib-dot`: the inbox's dot of a site, a hue per site (lib/sites.js) to tell sites apart, the same in every theme.
 * - `.ib-kind`: the same hue on the icon of a channel's kind (website, messaging) in the inbox's column of views.
 */
// The partners' logos on the dark sign-in page stand on white, the page they were drawn for, whatever the theme.
const OWN_COLOURS = [/\.wl-/, /^\.brand \.mark\.logo$/, /^\.logo-box( \.muted)?$/, /^\.totp-setup \.qr$/, /^\.ib-dot$/, /^\.ib-kind$/, /:is\(\.login-service,\.login-powered\) img$/];
const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(|(?<![\w-])(?:white|black)(?![\w-])/i;

describe("admin.css and the console's scripts", () => {
  it("hold no colour, font family or px text size of their own", () => {
    const found: string[] = [];
    for (const { selector, body } of ruleList) {
      // Icons drawn as masks: only their shape counts, the colour inside the data: address is never painted; nor is a
      // mask's gradient (only its transparency counts).
      const decls = body.replace(/url\("data:[^"]*"\)/g, "url()").replace(/(?:-webkit-)?mask-image:[^;]*/g, "mask-image:none");
      if (COLOUR.test(decls) && !OWN_COLOURS.some((r) => r.test(selector))) found.push(`${selector} { ${decls.match(COLOUR)![0]} }`);
      for (const m of decls.matchAll(/font-family:([^;]+)/g)) if (!/^\s*(var\(--font-[\w-]+\)|inherit)\s*$/.test(m[1]!)) found.push(`${selector} { font-family:${m[1]} }`);
      for (const m of decls.matchAll(/font(?:-size)?:[^;]*?(\d*\.?\d+px)/g)) if (!/\.wl-/.test(selector)) found.push(`${selector} { ${m[0]} }`);
    }
    for (const [file, text] of scripts) {
      for (const m of text.matchAll(/style:\s*"([^"]*)"/g)) {
        if (COLOUR.test(m[1]!) || /font-size:\s*\d*\.?\d+px|font-family:/.test(m[1]!)) found.push(`${file}: style "${m[1]}"`);
      }
    }
    expect(found).toEqual([]);
  });

  it("read only variables that are defined", () => {
    // Defined by the themes, admin.css, another of the console's stylesheets (look.css's row actions, say) or the frame's.
    const defined = new Set([...`${themesCss}\n${css}\n${otherCss}\n${frameCss}`.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
    // Set by the scripts on an element (lib/signin.js, views/widgets.js), or read with a fallback.
    const fromScripts = new Set([...scripts.flatMap(([, t]) => [...t.matchAll(/setProperty\("(--[\w-]+)"/g)].map((m) => m[1]!))]);
    const missing = new Set<string>();
    for (const m of `${css}\n${otherCss}`.matchAll(/var\((--[\w-]+)(\s*,)?/g)) if (!m[2] && !defined.has(m[1]!) && !fromScripts.has(m[1]!) && !/^--wl-/.test(m[1]!)) missing.add(m[1]!);
    for (const [, text] of scripts) for (const m of text.matchAll(/var\((--[\w-]+)\)/g)) if (!defined.has(m[1]!) && !fromScripts.has(m[1]!) && !/^--wl-/.test(m[1]!)) missing.add(m[1]!);
    expect([...missing]).toEqual([]);
  });
});

describe("text on the classic console's own surfaces", () => {
  it("puts errors on the error surface", () => {
    for (const selector of [".notice.error", ".badge.bad"]) expect(ruleList.find((r) => r.selector === selector)?.body, selector).toContain("background:var(--danger-soft)");
  });

  it("stays readable in every theme, light and dark, with any organisation colour", () => {
    const low: string[] = [];
    const check = (what: string, fg: string, bg: string) => {
      const r = tokens.contrast(fg, bg);
      if (r < 4.5) low.push(`${what}: ${fg} on ${bg} ${r.toFixed(2)}`);
    };
    for (const name of tokens.THEME_NAMES) {
      for (const scheme of SCHEMES) {
        for (const hex of [null, ...ACCENTS]) {
          const c = tokens.themeColors(name, scheme, hex);
          const at = `${name} ${scheme} ${hex ?? "own"}`;
          check(`${at} error notice and refused badge`, c.destructive, c["destructive-soft"]);
          // Links and accent text: on the page, cards, the menu and tinted wells (in notices a link takes the
          // notice's own colour: admin.css `.notice a`).
          for (const [k, bg] of Object.entries({ page: c.background, card: c.card, menu: c.sidebar, tint: c.accent })) check(`${at} link on ${k}`, c.primary, bg);
          // Text on a hovered row or button, on code, chips and notices.
          for (const [k, bg] of Object.entries({ hover: c.secondary, code: c.muted })) {
            check(`${at} text on ${k}`, c.foreground, bg);
            check(`${at} secondary text on ${k}`, c["muted-foreground"], bg);
          }
          check(`${at} warning notice`, c.warning, c["warning-soft"]);
          check(`${at} done badge`, c.success, c["success-soft"]);
          check(`${at} chosen menu entry`, c["sidebar-primary"], c["tint-from"]);
          check(`${at} chosen menu entry`, c["sidebar-primary"], c["tint-to"]);
          // What the classic console paints under it (look.css): the primary colour at 12% over the menu's own 3% tint.
          check(`${at} chosen menu entry, classic`, c["sidebar-primary"], tokens.mix(c.primary, tokens.mix(c.primary, c.sidebar, 0.03), 0.12));
          // Overview's first buttons and the Inbox's current view: the same text on the primary colour at 12% over a card.
          check(`${at} chosen button on a card, classic`, c["sidebar-primary"], tokens.mix(c.primary, c.card, 0.12));
          for (const stop of ["button-from", "button-via", "button-to"]) check(`${at} main button and avatar`, c["button-foreground"], c[stop]!);
          // The sign-in page's fields: the hint inside, "Show" in the primary colour, the hint under it on the card.
          check(`${at} placeholder`, c.placeholder, c.field);
          check(`${at} button in a field`, c.primary, c.field);
          check(`${at} hint under a field`, c["muted-foreground"], c.card);
          check(`${at} counter`, c["count-foreground"], c.count);
          check(`${at} danger button`, c["destructive-foreground"], c.destructive);
          check(`${at} danger button under the pointer`, c["destructive-foreground"], c["destructive-hover"]);
        }
      }
    }
    expect(low).toEqual([]);
  });
});
