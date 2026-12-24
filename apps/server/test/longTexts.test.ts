/** Long texts are read faster (the time is the CPU time spent reading), and as before. */
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import type { ExtractedDocument } from "../src/knowledge/extract.js";
import { decodeEntities, renderItem } from "../src/knowledge/connectors/jsonApi.js";
import { headerColumns } from "../src/knowledge/answersFile.js";
import { normalizeUrl } from "../src/knowledge/crawl.js";
import { withoutMarks } from "../src/knowledge/normattiva.js";
import { addressForms } from "../src/knowledge/pages.js";
import { parseLlmsTxt, readTask, tidyLines } from "../src/knowledge/readText.js";

const cpuMs = (since: NodeJS.CpuUsage) => {
  const used = process.cpuUsage(since);
  return (used.user + used.system) / 1000;
};
/** The result of `run`, which must take less than 600 ms. */
async function quickly<T>(run: () => T | Promise<T>): Promise<T> {
  const t = process.cpuUsage();
  const result = await run();
  expect(cpuMs(t)).toBeLessThan(600);
  return result;
}
const read = (kind: "text" | "markdown", text: string, name: string) =>
  readTask({ kind, bytes: Buffer.from(text), contentType: "", name, baseUrl: undefined }) as ExtractedDocument;
const markdown = (text: string) => read("markdown", text, "il-file.md");

describe("long texts", () => {
  it("a long plain text reads quickly", async () => {
    const text = `a${"\n".repeat(60_000)}b`;
    expect(await quickly(() => read("text", text, "gli-orari.txt"))).toEqual({ title: "gli orari", text });
  });

  it("a long front matter reads quickly", async () => {
    const doc = await quickly(() => markdown(`---\ntitle: Orari${" ".repeat(40_000)}estivi\ndate: 2026-07-01\n---\nTesto`));
    expect(doc.title).toMatch(/^Orari +estivi$/);
    expect(doc.published).toBe("2026-07-01");
  });

  it("a long page is tidied quickly", async () => {
    const spaces = " ".repeat(60_000);
    expect(await quickly(() => tidyLines(`a${spaces}b${spaces}\nc`))).toBe(`a${spaces}b\nc`);
  });

  it("a long list of links reads quickly", async () => {
    const links = (md: string) => parseLlmsTxt(md, "https://example.org/llms.txt");
    expect(await quickly(() => links("[".repeat(80_000)))).toEqual([]);
    expect(await quickly(() => links("[](".repeat(40_000)))).toEqual([]);
    expect(await quickly(() => links(Array.from({ length: 60_000 }, (_, i) => `[p](/${i})`).join("\n")))).toHaveLength(60_000);
  });
});

describe("long fields of an api item", () => {
  const cfg = { itemsPath: "", fields: { id: "id", title: "t", body: "b" }, bodyFormat: "text", pagination: { type: "none" } } as Parameters<typeof renderItem>[1];
  const content = async (b: string) => (await renderItem({ id: "1", t: "Avviso", b }, cfg, "https://example.org/api")).doc?.content;

  it("a long field reads quickly", async () => {
    const spaces = " ".repeat(80_000);
    expect(await quickly(() => content(`a${spaces}b`))).toBe(`# Avviso\n\na${spaces}b`);
  });

  it("a long field with tags reads quickly", async () => {
    const tags = "<p".repeat(60_000);
    expect(await quickly(() => content(tags))).toBe(`# Avviso\n\n${tags}`);
  });
});

describe("entities", () => {
  /** Each entity parsed alone. */
  const oneByOne = (s: string) => s.replace(/&(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/gi, (m) => parse(m).text);

  it("a long text with many entities reads quickly", async () => {
    const line = "L&#39;ufficio &egrave; aperto dal luned&igrave; al venerd&igrave;.\n";
    expect(await quickly(() => decodeEntities(line.repeat(60_000)))).toBe("L'ufficio è aperto dal lunedì al venerdì.\n".repeat(60_000));
  });

  it("a long text with many different entities reads quickly", async () => {
    const numbers = Array.from({ length: 100_000 }, (_, i) => 0x10000 + i);
    expect(await quickly(() => decodeEntities(numbers.map((n) => `&#${n};`).join("")))).toBe(numbers.map((n) => String.fromCodePoint(n)).join(""));
  });

  it("gives each entity as it is alone", () => {
    const numbers = Array.from({ length: 1000 }, (_, i) => `&#${i};&#x${(0xd700 + i).toString(16)};&#${0x10ff00 + i};`);
    const others = ["&egrave;", "&Egrave;", "&amp;lt;", "&nbsp;", "&no;", "&semi;", "&NotEqualTilde;", "&#X27;", "&#0065;", "&#9999999;", "& amp;", "&amp", "\u0001-\u0001", "&;"];
    for (const s of [...numbers, ...others, numbers.join(""), others.join(""), others.join("a")]) expect(decodeEntities(s), s.slice(0, 40)).toBe(oneByOne(s));
  });
});

describe("the text of a law", () => {
  it("a long article reads quickly", async () => {
    expect(await quickly(() => withoutMarks(`a${"\n".repeat(80_000)}b`))).toBe("a\nb");
  });

  it("is read as before without the amendment marks", () => {
    const before = (text: string) =>
      text.replace(/\(\(\s*/g, "").replace(/\s*\)\)/g, "").replace(/[ \t\u00A0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();
    const folder = new URL("./fixtures/normattiva/", import.meta.url);
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:html|json|xml)$/.test(f));
    expect(files.length).toBeGreaterThan(5);
    const texts = files.map((f) => readFileSync(new URL(f.replaceAll("\\", "/"), folder), "utf8"));
    for (const text of [...texts, "((a ))", "a \n )) b", "(( a\r\n\r\n))))", "a )\u00a0))", " ))"]) expect(withoutMarks(text)).toBe(before(text));
  });
});

describe("the first row of a file of answers", () => {
  it("a long cell reads quickly", async () => {
    expect(await quickly(() => headerColumns([`a${":".repeat(80_000)}b`, "Risposta"]))).toBeNull();
  });
});

describe("addresses", () => {
  // Each parameter with a name of its own, in letters.
  const name = (i: number) => String(i).replace(/\d/g, (d) => "abcdefghij"[+d]!);
  const long = `https://example.org/a?id=1&${Array.from({ length: 8000 }, (_, i) => `utm_${name(i)}=1`).join("&")}&b=2`;

  it("a long address reads quickly", async () => {
    expect(await quickly(() => normalizeUrl(long))).toBe("https://example.org/a?id=1&b=2");
    expect(await quickly(() => addressForms(long))).toContain("https://example.org/a?id=1&b=2");
  });

  it("lose the parameters that only track a visit, one by one or together", () => {
    const names = /^(utm_\w+|gclid|fbclid|msclkid|mc_cid|mc_eid|ref|_ga)$/i;
    const oneByOne = (href: string) => {
      const u = new URL(href);
      u.hash = "";
      for (const k of [...u.searchParams.keys()]) if (names.test(k)) u.searchParams.delete(k);
      return u.toString();
    };
    const parts = ["ref=1", "a=b%20c", "a=b+c", "UTM_Source=x", "è=à", "q=1'2", "", "=", "x", "ref", "a=%zz", "%72ef=1", "a=~!*()", "gclid=&a", "?", "#ref=1"];
    for (const x of parts) for (const y of parts) for (const z of parts) {
      const href = `https://example.org/p%20q?${[x, y, z].join("&")}`;
      expect(normalizeUrl(href), href).toBe(oneByOne(href));
    }
  });
});
