/**
 * The console's help assistant and update notice (1.0.55), without a database: the shipped guide read into parts and
 * searched, the answer written only by the organisation's own model connection (never the server's), and the notes
 * for customers a person has not seen.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerHelp, citedParts, helpPrompt, renumber } from "../src/help/answer.js";
import { anchorOf, compareVersions, guideLanguage, loadGuide, parseNotes, resolveGuideDir, searchGuide, sectionsOf, unseenNotes, withoutGuideLinks } from "../src/help/guide.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";

/** Answers with a fixed text and records what it was asked. */
class Writer implements ChatModel {
  readonly provider = "test";
  readonly model = "writer";
  calls: ChatRequest[] = [];
  constructor(
    readonly id: string,
    private readonly text: string,
  ) {}
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls.push(req);
    yield { type: "text", text: this.text };
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

/** The repository's own guide (docs/guide), as a checkout reads it. */
const shipped = loadGuide(resolveGuideDir(undefined));

const tinyGuide = () => {
  const dir = mkdtempSync(join(tmpdir(), "guide-"));
  mkdirSync(join(dir, "it"));
  mkdirSync(join(dir, "en"));
  writeFileSync(
    join(dir, "it", "guida.md"),
    "# Guida\n\nIntro.\n\n## Base di conoscenza\n\nLe fonti dell'assistente.\n\n### Aggiungere un sito web\n\nPremi **Aggiungi fonte**, scegli **Sito web** e incolla l'indirizzo. Vedi i [ruoli](per-iniziare.md#ruoli).\n\n## Widget\n\nIl codice da incollare nel sito.\n",
  );
  writeFileSync(join(dir, "en", "guide.md"), "# Guide\n\n## Knowledge\n\nAdd a website with **Add source**.\n");
  writeFileSync(join(dir, "it", "novita.md"), "# Novità per i clienti\n\nTesto.\n\n## 1.0.55\n\n### Novità\n\n- **Aiuto nella console.** Una domanda.\n");
  return loadGuide(dir);
};

describe("the shipped guide", () => {
  it("is found in a checkout and read into parts in both languages", () => {
    expect(shipped.dir).not.toBeNull();
    expect(shipped.sections.it.length).toBeGreaterThan(100);
    expect(shipped.sections.en.length).toBeGreaterThan(100);
    // The release notes are the notice's, not the help's.
    expect(shipped.sections.it.some((s) => s.id.startsWith("it/novita"))).toBe(false);
    expect(shipped.notes).toContain("# Novità per i clienti");
  });

  it("finds the part that says how to do something, in the console's language", () => {
    const it1 = searchGuide(shipped, "come aggiungo un sito web alla base di conoscenza?", "it");
    expect(it1[0]!.section.path.at(-1)).toBe("Aggiungere un sito web");
    const en = searchGuide(shipped, "how do I add a website to the knowledge", "en");
    expect(en[0]!.section.path.at(-1)).toBe("Add a website");
    // Chinese consoles read the English guide.
    expect(guideLanguage("zh")).toBe("en");
    expect(searchGuide(shipped, "invite a person", "zh")[0]!.section.id).toMatch(/^en\//);
  });

  it("counts the page open a little, never alone", () => {
    expect(searchGuide(shipped, "xyzzy nothing", "it", { page: "Base di conoscenza" })).toEqual([]);
    const plain = searchGuide(shipped, "eliminare", "it", { limit: 20 });
    const onPage = searchGuide(shipped, "eliminare", "it", { page: "Widget", limit: 20 });
    const rank = (hits: typeof plain) => hits.findIndex((h) => h.section.path[0] === "Widget");
    expect(rank(onPage)).toBeGreaterThanOrEqual(0);
    expect(rank(onPage)).toBeLessThanOrEqual(rank(plain) < 0 ? Infinity : rank(plain));
  });
});

describe("guide parts", () => {
  it("splits at headings outside code, with GitHub's anchors and links to other pages as words", () => {
    const parts = sectionsOf("it", "x.md", "# T\n\nIntro\n\n## Una parte\n\n```php\n# not a heading\n```\n\n### Più giù\n\n[ruoli](per-iniziare.md#ruoli) e [sito](https://example.com)\n\n## Una parte\n\nDue\n");
    expect(parts.map((p) => [p.id, p.path])).toEqual([
      ["it/x", []],
      ["it/x#una-parte", ["Una parte"]],
      ["it/x#più-giù", ["Una parte", "Più giù"]],
      ["it/x#una-parte-1", ["Una parte"]],
    ]);
    expect(parts[1]!.content).toContain("# not a heading");
    expect(parts[2]!.content).toBe("ruoli e [sito](https://example.com)");
    expect(anchorOf("Richieste all'operatore")).toBe("richieste-alloperatore");
    expect(withoutGuideLinks("[a](#b) [c](mailto:x@example.com)")).toBe("a [c](mailto:x@example.com)");
  });
});

describe("the help assistant's answer", () => {
  const ask = { question: "Come aggiungo un sito web?", lang: "it", page: "Base di conoscenza" };

  it("is written only by the organisation's own connection, citing the guide's parts", async () => {
    const guide = tinyGuide();
    const server = new Writer("server", "server's answer [1]");
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    r.register(server, ["standard"]);
    // No connection of its own: no written answer, even though the server's model could write one.
    const none = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 });
    expect(none).toMatchObject({ answer: null, reason: "no_model" });
    expect(none.more[0]!.path.at(-1)).toBe("Aggiungere un sito web");
    expect(server.calls).toHaveLength(0);

    const own = new Writer("mdl_own", "Premi **Aggiungi fonte** [2], poi **Sito web** [2][9].");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["private"] }]);
    const out = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 });
    expect(server.calls).toHaveLength(0);
    expect(own.calls).toHaveLength(1);
    const call = own.calls[0]!;
    expect(call.system).toContain("Write in Italian");
    expect(call.system).toContain("«Base di conoscenza»");
    expect(call.messages[0]!.content).toContain("Question: Come aggiungo un sito web?");
    expect(call.messages[0]!.content).toContain("[1] Guida › Base di conoscenza › Aggiungere un sito web");
    // The cited part is [1] in what the panel shows; a number it was not given is dropped.
    const given = helpPrompt(ask.question, searchGuide(guide, ask.question, "it", { page: ask.page })).given;
    expect(out.answer).toBe(renumber("Premi **Aggiungi fonte** [2], poi **Sito web** [2][9].", given, citedParts("Premi [2]", given)));
    expect(out.answer).toBe("Premi **Aggiungi fonte** [1], poi **Sito web** [1].");
    expect(out.sources.map((s) => s.path.at(-1))).toEqual([given[1]!.path.at(-1)]);
    // Another organisation does not reach this one's connection.
    const other = await answerHelp(guide, r.forTenant("ten_b").ownConnections(), ask, { timeoutMs: 5000 });
    expect(other).toMatchObject({ answer: null, reason: "no_model" });
    expect(own.calls).toHaveLength(1);
  });

  it("says when the guide has nothing, without calling a model", async () => {
    const own = new Writer("mdl_own", "x");
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    expect(await answerHelp(tinyGuide(), r.forTenant("ten_a").ownConnections(), { question: "zzzz qqqq", lang: "it", page: null }, { timeoutMs: 5000 })).toEqual({
      answer: null,
      reason: "no_match",
      sources: [],
      more: [],
    });
    expect(own.calls).toHaveLength(0);
  });

  it("answers in the console's language, English for one the guide is not written in", () => {
    const g = tinyGuide();
    const hits = searchGuide(g, "add a website", "zh");
    expect(hits[0]!.section.id).toBe("en/guide#knowledge");
  });
});

describe("the organisation's own connections", () => {
  it("leave out the server's deployments and the quotes-only mode, for every alias", async () => {
    const server = new Writer("server", "from the server");
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], fast: ["extractive"] } });
    r.register(server, ["standard"]);
    const view = r.forTenant("ten_a").ownConnections();
    expect(view.hasLanguageModel("standard")).toBe(false);
    expect(await view.completeWithReason("standard", { system: "s", prompt: "p" })).toEqual({ text: null, reason: "no_model" });
    r.setTenantDeployments("ten_a", [{ model: new Writer("mdl_a", "mine"), aliases: ["custom"] }]);
    expect(view.hasLanguageModel("standard")).toBe(true);
    expect(await view.complete("standard", { system: "s", prompt: "p" })).toBe("mine");
    // The tenant's usual view still puts the server's model first for `standard`.
    expect(await r.forTenant("ten_a").complete("standard", { system: "s", prompt: "p" })).toBe("from the server");
  });
});

describe("notes for customers", () => {
  const NOTES = [
    "# Novità per i clienti",
    "",
    "Intro.",
    "",
    "## 1.0.56 (in preparazione)",
    "",
    "### Novità",
    "",
    "- **Dopo.** Non ancora.",
    "",
    "## 1.0.55",
    "",
    "### Prima di aggiornare",
    "",
    "- **Backup.** Fatto prima.",
    "",
    "### Novità",
    "",
    "- **Aiuto.** Una riga",
    "  e la seconda.",
    "- **Avviso.** Una volta.",
    "",
    "### Correzioni",
    "",
    "- **Telefono.** Va a capo.",
    "",
    "## 1.0.54",
    "",
    "### Modifiche",
    "",
    "- **Vecchio.** Prima.",
    "",
    "## 1.0.10",
    "",
    "### Novità",
    "",
    "- **Molto vecchio.**",
  ].join("\n");

  it("reads each version's points, without what to do before upgrading, newest first", () => {
    const all = parseNotes(NOTES);
    expect(all.map((v) => v.version)).toEqual(["1.0.56", "1.0.55", "1.0.54", "1.0.10"]);
    expect(all[1]).toEqual({
      version: "1.0.55",
      sections: [
        { heading: "Novità", items: ["**Aiuto.** Una riga\ne la seconda.", "**Avviso.** Una volta."] },
        { heading: "Correzioni", items: ["**Telefono.** Va a capo."] },
      ],
    });
    expect(parseNotes("# Novità per i clienti\n\nNiente.\n")).toEqual([]);
    expect(parseNotes(tinyGuide().notes ?? "")[0]!.version).toBe("1.0.55");
  });

  it("shows a person the versions they have not seen, up to the one running", () => {
    const all = parseNotes(NOTES);
    const v = (list: { version: string }[]) => list.map((x) => x.version);
    expect(v(unseenNotes(all, "1.0.55", null))).toEqual(["1.0.55"]);
    expect(v(unseenNotes(all, "1.0.55", "1.0.10"))).toEqual(["1.0.55", "1.0.54"]);
    expect(v(unseenNotes(all, "1.0.55", "1.0.55"))).toEqual([]);
    // Seen on a newer server during an upgrade: nothing to show on the older one.
    expect(v(unseenNotes(all, "1.0.55", "1.0.56"))).toEqual([]);
    // A version without notes for customers announces nothing.
    expect(v(unseenNotes(all, "1.0.57", null))).toEqual([]);
    expect(compareVersions("1.0.9", "1.0.10")).toBe(-1);
    expect(compareVersions("1.1.0", "1.0.99")).toBe(1);
  });
});
