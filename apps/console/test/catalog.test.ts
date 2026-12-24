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
      try {
        return super.add(JSON.parse(`"${raw}"`) as string);
      } catch {
        throw new Error(`A text the catalogue check cannot read (write it without this escape): "${raw}"`);
      }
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

/** CSS's 148 colour names (transparent and currentcolor are not colours of their own). */
const CSS_COLOUR_NAMES = [
  "lightgoldenrodyellow", "mediumspringgreen", "mediumaquamarine", "mediumslateblue", "mediumturquoise",
  "mediumvioletred", "blanchedalmond", "cornflowerblue", "darkolivegreen", "lightslategray", "lightslategrey",
  "lightsteelblue", "mediumseagreen", "darkgoldenrod", "darkslateblue", "darkslategray", "darkslategrey",
  "darkturquoise", "lavenderblush", "lightseagreen", "palegoldenrod", "paleturquoise", "palevioletred",
  "rebeccapurple", "antiquewhite", "darkseagreen", "lemonchiffon", "lightskyblue", "mediumorchid", "mediumpurple",
  "midnightblue", "darkmagenta", "deepskyblue", "floralwhite", "forestgreen", "greenyellow", "lightsalmon",
  "lightyellow", "navajowhite", "saddlebrown", "springgreen", "yellowgreen", "aquamarine", "blueviolet",
  "chartreuse", "darkorange", "darkorchid", "darksalmon", "darkviolet", "dodgerblue", "ghostwhite", "lightcoral",
  "lightgreen", "mediumblue", "papayawhip", "powderblue", "sandybrown", "whitesmoke", "aliceblue", "burlywood",
  "cadetblue", "chocolate", "darkgreen", "darkkhaki", "firebrick", "gainsboro", "goldenrod", "indianred",
  "lawngreen", "lightblue", "lightcyan", "lightgray", "lightgrey", "lightpink", "limegreen", "mintcream",
  "mistyrose", "olivedrab", "orangered", "palegreen", "peachpuff", "rosybrown", "royalblue", "slateblue",
  "slategray", "slategrey", "steelblue", "turquoise", "cornsilk", "darkblue", "darkcyan", "darkgray", "darkgrey",
  "deeppink", "honeydew", "lavender", "moccasin", "seagreen", "seashell", "crimson", "darkred", "dimgray", "dimgrey",
  "fuchsia", "hotpink", "magenta", "oldlace", "skyblue", "thistle", "bisque", "indigo", "maroon", "orange", "orchid",
  "purple", "salmon", "sienna", "silver", "tomato", "violet", "yellow", "azure", "beige", "black", "brown", "coral",
  "green", "ivory", "khaki", "linen", "olive", "wheat", "white", "aqua", "blue", "cyan", "gold", "gray", "grey",
  "lime", "navy", "peru", "pink", "plum", "snow", "teal", "red", "tan",
];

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
    file: /AuthLayout\.tsx$/,
    word: /\bdark:bg-white dark:ring-4 dark:ring-white\b/,
    reason: "Partners' logos are drawn for a light page: in dark they stand on a white plate, as in the classic console.",
  },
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
  const blank = (c: string) => c.replace(/[^\n]/g, " ");
  /**
   * A file's lines with its comments blanked, line numbers kept. A stylesheet's and the page's comments wherever they
   * are ("* {" and "/* … *\/ body {" are code); in a script the lines that open with //, /* or * (stripping the whole
   * text would take "image/*" or "https://" for comments).
   */
  const codeLines = (f: string): string[] => {
    const text = readFileSync(f, "utf8");
    if (f.endsWith(".css")) return text.replace(/\/\*[\s\S]*?\*\//g, blank).split("\n");
    if (f.endsWith(".html")) return text.replace(/<!--[\s\S]*?-->/g, blank).split("\n");
    return text.split("\n").map((line) => (/^\s*(\/\/|\/?\*)/.test(line) ? "" : line));
  };
  const scan = (test: (line: string, file: string) => boolean) => {
    const offenders: string[] = [];
    for (const f of sources())
      codeLines(f).forEach((line, i) => {
        if (line.trim() && test(allowed(line, f), f)) offenders.push(where(f, i, line));
      });
    return offenders;
  };
  /** The JSX tag around `at`: from its "<" to the ">" that closes it, braces and quotes balanced (`=>` is not an end). */
  const tagAround = (src: string, at: number): string | null => {
    const open = src.lastIndexOf("<", at);
    if (open < 0 || !/^<[A-Za-z]/.test(src.slice(open, open + 2))) return null;
    let depth = 0;
    let quote = "";
    for (let j = open + 1; j < src.length; j++) {
      const ch = src[j]!;
      if (quote) quote = ch === quote ? "" : quote;
      else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) return at < j ? src.slice(open, j + 1) : null;
    }
    return null;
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
      /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:ok)?l(?:ab|ch)\(|\bhwb\(|\b(?:bg|text|border|ring|fill|stroke|outline|from|to|via|shadow|decoration|caret|divide|placeholder|accent)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b|-\[#/;
    // CSS's own colour names: in a declaration (color: orange), an attribute (fill="tomato") or a bracket (bg-[tomato]).
    const name = `(?<![\\w-])(?:${CSS_COLOUR_NAMES.join("|")})(?![\\w-])`;
    const named = new RegExp(
      String.raw`\b(?:color|background(?:-color)?|fill|stroke|border(?:-[a-z]+)*|outline(?:-color)?|(?:box|text)-shadow|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?|stop-color|flood-color|lighting-color)\s*:[^;{}]*${name}` +
        String.raw`|\b(?:fill|stroke|color|stopColor|stop-color|floodColor)=["'{]\s*["']?${name}` +
        String.raw`|-\[(?:color:)?${name}\]`,
      "i",
    );
    expect(named.test("color: orange") && named.test("bg-[tomato]") && named.test('fill="RebeccaPurple"')).toBe(true);
    expect(named.test("background: var(--tint-fill)") || named.test("bg-(image:--button-fill)") || named.test("border: 1px solid transparent")).toBe(false);
    expect(scan((line) => colour.test(line) || named.test(line))).toEqual([]);
  });

  it("writes no px of text, space or corners: they come from the tokens, in rem (Tailwind's hairlines, h-px or border-2, are lines)", () => {
    expect(scan((line) => /\b\d+(?:\.\d+)?px\b/.test(line))).toEqual([]);
  });

  it("writes a day with its time through the kit's moment.ts, which keeps the two on one line", () => {
    const apart = (line: string) =>
      /new Date\([^)]*\)\.toLocaleString\(/.test(line) ||
      (/\b(?:hour|timeStyle):/.test(line) && /\b(?:day|weekday|dateStyle):/.test(line) && !line.includes("dateWithTime(")) ||
      (/`[^`]*\$\{[^`]*toLocaleTimeString\(/.test(line) && !line.includes("unparted("));
    expect(apart('const when = new Date(iso).toLocaleString(lang, { dateStyle: "medium" });')).toBe(true);
    expect(apart("return `${day}, ${at.toLocaleTimeString(lang)}`;")).toBe(true);
    expect(apart('dateWithTime(lang, iso, { weekday: "long", hour: "2-digit" })')).toBe(false);
    expect(scan((line, file) => !/[\\/]moment\.ts$/.test(file) && apart(line))).toEqual([]);
  });

  it("names a button that is only an icon by the kit's tooltip (IconButton, RowAction), not the browser's", () => {
    // The whole tag, on however many lines, at any of the icons' sizes, in quotes or braces.
    const browsers = (src: string) =>
      [...src.matchAll(/<\w*Button\b/g)].filter((m) => {
        const tag = tagAround(src, m.index + 1) ?? "";
        return /\ssize=\{?["']icon(?:-\w+)?["']/.test(tag) && /\stitle=/.test(tag);
      });
    for (const wrong of [
      '<Button size="icon" aria-label={t("Help")} title={t("Help")}>',
      '<Button\n  title={t("Help")}\n  onClick={() => open()}\n  size="icon-sm"\n/>',
      '<SidebarButton size={"icon-lg"} title="Help" />',
    ])
      expect(browsers(wrong), wrong).toHaveLength(1);
    for (const right of ['<IconButton name={t("Help")} onClick={() => open()} />', '<Button size="icon" aria-label={t("Help")}><span title="Help" /></Button>', '<Button size="sm" title={text}>{text}</Button>'])
      expect(browsers(right), right).toEqual([]);
    const offenders = sources().flatMap((f) => {
      const src = codeLines(f).map((line) => allowed(line, f)).join("\n");
      return browsers(src).map((m) => `${f.slice(f.lastIndexOf("src"))}:${lineOf(src, m.index)}`);
    });
    expect(offenders).toEqual([]);
  });

  it("names no font family: the stacks are each theme's, and a font file loads only when its theme names it", () => {
    // The family names any theme's stacks hold ("Poppins", "Outfit", "Segoe UI" …): written in a component or a
    // stylesheet they would stay when an installation picks another theme.
    const families = new Set(
      THEME_NAMES.flatMap((n) => Object.values(THEMES[n].fonts)).flatMap((stack) => [...stack.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]!)),
    );
    expect(families.size).toBeGreaterThan(2);
    // Also in a query string: <link href="…?family=Poppins:wght@400">.
    const named = new RegExp(String.raw`["'\s=+](?:${[...families].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[ +]")).join("|")})["',;\s:&]`);
    expect(scan((line) => /\bfont-family\s*:|\bfontFamily\b/.test(line) || named.test(line))).toEqual([]);
  });

  it("cuts no word with a hyphen of its own: a word goes whole on the next line, and only one longer than a line breaks", () => {
    expect(scan((line) => /\bhyphens-(?:auto|\[)/.test(line))).toEqual([]);
  });

  it("loads no font from Google's servers: the fonts are served from the console", () => {
    // A plain search for the hosts anywhere in a line (a pattern would read as a URL check to code scanning).
    const hosts = ["fonts.googleapis.com", "fonts.gstatic.com"];
    expect(scan((line) => hosts.some((h) => line.includes(h)))).toEqual([]);
  });

  it("draws the decoration only where nothing is read: an aria-hidden element without children, in the flow", () => {
    // decor-* is the designer's gradient as she drew it, not held to text contrast (tokens' themes.test.ts). The
    // buttons, the chosen menu entry and the avatars use button-fill and tint-fill, which are. The tag that names it
    // must itself be aria-hidden and close at once, and may not be laid under other content (absolute, fixed, inset).
    const wrong = (tag: string | null) =>
      !tag || !/\saria-hidden(?:="true"|=\{true\}|[\s/])/.test(tag) || !tag.endsWith("/>") || /(?:^|[\s"'`:])-?(?:absolute|fixed|inset-[\w-]+|-?z-\d+)\b/.test(tag);
    const offenders: string[] = [];
    for (const f of sources()) {
      const src = codeLines(f).map((line) => allowed(line, f)).join("\n");
      for (const m of src.matchAll(/\bdecor-/g)) if (wrong(tagAround(src, m.index))) offenders.push(`${f.slice(f.lastIndexOf("src"))}:${lineOf(src, m.index)}`);
    }
    const probe = (jsx: string) => wrong(tagAround(jsx, jsx.indexOf("decor-")));
    expect([
      probe('<span aria-hidden="true" className="h-2 bg-(image:--decor-fill)" />'),
      probe('<span className="bg-(image:--decor-fill)" /><i aria-hidden="true" />'),
      probe('<div aria-hidden="true" className="absolute inset-0 bg-(image:--decor-fill)" />'),
      probe('<div aria-hidden="true" className="bg-(image:--decor-fill)">Text</div>'),
    ]).toEqual([false, true, true, true]);
    expect(offenders).toEqual([]);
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
