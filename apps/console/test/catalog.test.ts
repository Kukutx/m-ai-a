// The catalogue check (design §5): every text the code shows has its Italian, no entry is stale, a key lives in one
// file, placeholders match. And the design rule that keeps the look in one place (design §4.5 rule 6): no colour,
// radius, size or font value written in a component, a stylesheet or the page of the console or the kit; a theme
// (packages/tokens/src/themes.ts) is data the console reads, never a value written into it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_NAMES, THEMES } from "@m-ai-a/tokens";
import { FILES } from "../src/i18n";

const SRC = join(import.meta.dirname, "..", "src");
const KIT = join(import.meta.dirname, "..", "..", "..", "packages", "ui", "src");

const files = (dir: string, ext = /\.(ts|tsx)$/): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(f) ? [p] : [];
  });

const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
function usedKeys(): Set<string> {
  // A text as the code means it: escapes such as \" read as the character.
  const keys = new (class extends Set<string> {
    override add(raw: string) {
      return super.add(JSON.parse(`"${raw}"`) as string);
    }
  })();
  for (const f of files(KIT)) for (const m of readFileSync(f, "utf8").matchAll(new RegExp(String.raw`\bkitText\(\s*` + STR, "g"))) keys.add(m[1]!);
  for (const f of files(SRC)) {
    const s = readFileSync(f, "utf8");
    for (const re of [new RegExp(String.raw`\bt\(\s*` + STR, "g"), new RegExp(String.raw`\bmsg\(\s*` + STR, "g")]) for (const m of s.matchAll(re)) keys.add(m[1]!);
    for (const m of s.matchAll(new RegExp(String.raw`\bplural\([^,]+,\s*` + STR + String.raw`,\s*` + STR, "g"))) {
      keys.add(m[1]!);
      keys.add(m[2]!);
    }
  }
  return keys;
}

const placeholders = (s: string) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();

describe("catalogue", () => {
  const used = usedKeys();
  const it_ = Object.entries(FILES).filter(([name]) => name.endsWith("it.json") || name.startsWith("it/"));

  it("finds the texts in the code", () => {
    expect(used.size).toBeGreaterThan(100);
  });

  it("has the Italian of every text the code shows", () => {
    const all = new Set(it_.flatMap(([, c]) => Object.keys(c)));
    expect([...used].filter((k) => !all.has(k))).toEqual([]);
  });

  it("has no stale entry and no key in two files", () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [name, c] of it_) {
      for (const k of Object.keys(c)) {
        if (seen.has(k)) twice.push(`${k} (${seen.get(k)}, ${name})`);
        seen.set(k, name);
      }
    }
    expect(twice).toEqual([]);
    expect([...seen.keys()].filter((k) => !used.has(k))).toEqual([]);
  });

  it("keeps the placeholders of each text", () => {
    const wrong = it_.flatMap(([, c]) => Object.entries(c).filter(([k, v]) => placeholders(k).join() !== placeholders(v).join()).map(([k]) => k));
    expect(wrong).toEqual([]);
  });
});

/**
 * The only looks written outside packages/tokens, each with its reason: the word is taken out of its line before the
 * checks read it, so anything else on that line is still checked. A new entry needs a reason a reviewer accepts.
 */
const ALLOWED: readonly { file: RegExp; word: RegExp; reason: string }[] = [
  { file: /TotpEnrolment\.tsx$/, word: /\bbg-white\b/, reason: "A QR code is read by a camera on white, whatever the theme." },
  {
    file: /Gallery\.tsx$/,
    word: /\["decor-fill", "bg-primary bg-\(image:--decor-fill\)"\],/,
    reason: "The gallery's swatch of the decoration, drawn in an aria-hidden strip with no text (Tokens, Fills).",
  },
];

describe("the look lives in the tokens", () => {
  // Every component of the kit, every page, the gallery, the stylesheets and the page itself: a new one cannot slip.
  const LOOK = /\.(ts|tsx|css)$/;
  const sources = () => [...files(SRC, LOOK), ...files(KIT, LOOK), join(SRC, "..", "index.html")];
  const where = (f: string, i: number, line: string) => `${f.slice(f.lastIndexOf("src"))}:${i + 1}: ${line.trim().slice(0, 110)}`;
  const allowed = (line: string, f: string) => ALLOWED.reduce((l, a) => (a.file.test(f) ? l.replace(a.word, " ") : l), line);
  const scan = (test: (line: string, file: string) => boolean) => {
    const offenders: string[] = [];
    for (const f of sources())
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!/^\s*(\/\/|\/?\*)/.test(line) && test(allowed(line, f), f)) offenders.push(where(f, i, line));
        });
    return offenders;
  };
  /** The expression of each `attr={…}` in a file, braces balanced (strings and templates included). */
  const expressions = (src: string, attr: string): { at: number; expr: string }[] => {
    const out: { at: number; expr: string }[] = [];
    for (const m of src.matchAll(new RegExp(String.raw`\b${attr}=\{`, "g"))) {
      let depth = 1;
      let j = m.index + m[0].length;
      for (; j < src.length && depth; j++) depth += src[j] === "{" ? 1 : src[j] === "}" ? -1 : 0;
      out.push({ at: m.index, expr: src.slice(m.index + m[0].length, j - 1) });
    }
    return out;
  };
  const lineOf = (src: string, at: number) => src.slice(0, at).split("\n").length;
  /**
   * The class names written in a string, a className expression or a cva call: every literal's words. In a template
   * literal, the strings inside each ${…} count too (`mt-2 ${busy ? "px-8" : ""}` writes px-8).
   */
  const literalClasses = (expr: string): string[] =>
    [...expr.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)]
      .flatMap((m) => {
        if (m[3] === undefined) return (m[1] ?? m[2]!).split(/\s+/);
        const inside = [...m[3].matchAll(/\$\{([^}]*)\}/g)].flatMap((i) => literalClasses(i[1]!));
        return [...m[3].replace(/\$\{[^}]*\}/g, " ").split(/\s+/), ...inside];
      })
      .filter(Boolean);

  it("writes no colour in a component, a stylesheet or the page: hex, rgb(), hsl(), oklch() or a named colour", () => {
    const colour =
      /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\b(?:bg|text|border|ring|fill|stroke|outline|from|to|via|shadow|decoration|caret|divide|placeholder)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b|-\[#|\b(?:color|background(?:-color)?|fill|stroke|border(?:-[a-z]+)?-color)\s*:\s*(?:white|black|red|green|blue|gray|grey|teal|navy|silver)\b/;
    expect(scan((line) => colour.test(line))).toEqual([]);
  });

  it("writes no pixel size, of text or anything else: sizes come from the tokens, in rem", () => {
    expect(scan((line) => /\b\d+(?:\.\d+)?px\b/.test(line))).toEqual([]);
  });

  it("names no font family: the stacks are each theme's, and a font file loads only when its theme names it", () => {
    // The family names any theme's stacks hold ("Poppins", "Outfit", "Segoe UI" …): written in a component or a
    // stylesheet they would stay when an installation picks another theme.
    const families = new Set(
      THEME_NAMES.flatMap((n) => Object.values(THEMES[n].fonts)).flatMap((stack) => [...stack.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]!)),
    );
    expect(families.size).toBeGreaterThan(2);
    const named = new RegExp(String.raw`["'\s](?:${[...families].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})["',;\s]`);
    expect(scan((line) => /\bfont-family\s*:|\bfontFamily\b/.test(line) || named.test(line))).toEqual([]);
  });

  it("draws the decoration only where nothing is read: an aria-hidden element without children", () => {
    // decor-* is the designer's gradient as she drew it, not held to text contrast (tokens' themes.test.ts). The
    // buttons, the chosen menu entry and the avatars use button-fill and tint-fill, which are.
    expect(scan((line) => /\bdecor-/.test(line) && !/<\w+\b[^>]*\baria-hidden="true"[^>]*\/>/.test(line))).toEqual([]);
  });

  it("writes no radius, font, text size, line height, letter spacing or shadow of its own", () => {
    expect(scan((line) => /\b(?:rounded|font|shadow|leading|tracking)-\[|\btext-\[(?:length:)?[\d.]/.test(line))).toEqual([]);
  });

  it("sets no look through an arbitrary property: [border-radius:…], [box-shadow:…], [color:…]", () => {
    const property = /\[(?:[a-z-]*radius|box-shadow|text-shadow|font(?:-[a-z]+)?|letter-spacing|line-height|color|background(?:-[a-z]+)?|[a-z-]+-color|fill|stroke|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|gap|border(?:-[a-z]+)?):/;
    expect(scan((line) => property.test(line))).toEqual([]);
  });

  it("sizes space in steps of the density: no rem written in brackets", () => {
    // h-[2.3rem] or px-[1.1rem] would stay the same at every density; h-9 or --spacing(8) follow it.
    expect(scan((line) => /\[[^\]\s]*\d(?:\.\d+)?r?em\b[^\]\s]*\]/.test(line))).toEqual([]);
  });

  it("uses only the radii, shadows, text sizes and fonts the tokens define: others make no CSS at all", () => {
    // Tailwind's own scales are cleared (generated/console.css), so rounded-2xl, shadow-xl, text-4xl or a bare
    // `rounded` would draw nothing, silently.
    const theme = readFileSync(join(KIT, "..", "..", "tokens", "generated", "console.css"), "utf8");
    const names = (ns: string) => new Set([...theme.matchAll(new RegExp(String.raw`--${ns}-([\w-]+?):`, "g"))].map((m) => m[1]!).filter((n) => !n.includes("--")));
    const radius = new Set([...names("radius"), "none", "full"]);
    const shadow = new Set([...names("shadow"), "none"]);
    const text = names("text");
    const font = new Set([...names("font"), "thin", "extralight", "light", "normal", "medium", "semibold", "bold", "extrabold", "black"]);
    const SIDES = /^(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee)$/;
    const wrong = (cls: string): boolean => {
      const name = cls.slice(cls.lastIndexOf(":") + 1).replace(/^!|!$/g, "").replace(/\/\d+$/, "");
      const [head, ...rest] = name.split("-");
      if (name.includes("[") || name.includes("(")) return false;
      if (head === "rounded") {
        const size = rest[0] && SIDES.test(rest[0]) ? rest.slice(1) : rest;
        return !radius.has(size.join("-"));
      }
      if (head === "shadow") return !rest.length || (!shadow.has(rest.join("-")) && !/^(?:inner)$/.test(rest.join("-")) && !isColour(rest.join("-")));
      if (head === "text" && /^(?:\d*x[sl]|sm|base|lg|md)$/.test(rest.join("-"))) return !text.has(rest.join("-"));
      if (head === "font" && rest.length === 1 && !/^\d+$/.test(rest[0]!)) return !font.has(rest[0]!);
      return false;
    };
    const colours = new Set([...theme.matchAll(/--color-([\w-]+):/g)].map((m) => m[1]!));
    const isColour = (n: string) => colours.has(n);
    const offenders: string[] = [];
    for (const f of sources()) {
      const src = readFileSync(f, "utf8");
      src.split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\/?\*)/.test(line)) return;
        const bad = literalClasses(line).filter((c) => /^(?:[\w-]+:|!)*(?:rounded|shadow|text|font)(?:-|$|!)/.test(c) && wrong(c));
        if (bad.length) offenders.push(`${where(f, i, line)} → ${bad.join(" ")}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("puts no look in an inline style: a style object sets only custom properties", () => {
    // style={{ borderRadius: "0.3rem", color: "red" }} would pass every class check; a custom property
    // (--sidebar-width, --swatch) is read by a token-based class instead.
    const offenders: string[] = [];
    for (const f of [...files(SRC), ...files(KIT)]) {
      const src = readFileSync(f, "utf8");
      for (const { at, expr } of expressions(src, "style")) {
        const body = expr.trim();
        if (!body.startsWith("{")) continue; // a variable passed on (props) or a helper building custom properties
        const keys = [...body.matchAll(/(?:^|[{,])\s*([A-Za-z_$][\w$]*|"[^"]*"|'[^']*'|\[[^\]]*\])\s*:/g)].map((m) => m[1]!.replace(/^["']|["']$/g, ""));
        const look = keys.filter((k) => !k.startsWith("--"));
        if (look.length) offenders.push(`${f.slice(f.lastIndexOf("src"))}:${lineOf(src, at)}: style sets ${look.join(", ")}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("gives a kit component in a page only layout: its look comes from its variants", () => {
    // Placement, size and alignment; the rest (colour, padding, type, borders, corners, shadows) is the component's.
    // Both className="…" and every literal inside className={…} (cn(…), a condition) are read.
    const layout =
      /^(?:-?m[trblxyse]?-|(?:min-|max-)?[wh]-|size-|(?:shrink|grow|basis|order|col|row|self|justify|items|place|content|top|right|bottom|left|inset|z)-|flex-|(?:flex|grid|inline|inline-flex|block|hidden|contents|shrink-0|grow|absolute|relative|sticky|fixed|static|sr-only|truncate)$|text-(?:left|center|right|start|end)$)/;
    const offenders: string[] = [];
    for (const f of files(SRC)) {
      const src = readFileSync(f, "utf8");
      const kit = new Set([...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@m-ai-a\/ui\/components\/[^"]+"/g)].flatMap((m) => m[1]!.split(",").map((n) => n.trim()).filter(Boolean)));
      for (const m of src.matchAll(/<([A-Z]\w*)\s(?:[^<>]|=>)*?className=(?:"([^"]*)"|\{)/g)) {
        if (!kit.has(m[1]!)) continue;
        const classes = m[2] !== undefined ? m[2].split(/\s+/) : literalClasses(expressions(src.slice(m.index + m[0].length - "className={".length), "className")[0]?.expr ?? "");
        const bad = classes.filter((c) => c && (c.includes("[&") || !layout.test(c.slice(c.lastIndexOf(":") + 1))));
        if (bad.length) offenders.push(`${f.slice(f.lastIndexOf("src"))}:${lineOf(src, m.index)}: <${m[1]}> ${bad.join(" ")}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
