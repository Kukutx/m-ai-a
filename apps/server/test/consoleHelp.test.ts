/**
 * The console's help assistant and update notice (1.0.55), without a database: the shipped guide read into parts and
 * searched, the answer written only by the organisation's own model connection (never the server's), and the notes
 * for customers a person has not seen.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { answerHelp, helpBudget, helpPrompt, helpSystem, ownLabels } from "../src/help/answer.js";
import { anchorOf, compareVersions, guideDirCandidates, guideLanguage, loadGuide, parseNotes, resolveGuideDir, sectionsOf, unseenNotes, withoutGuideLinks, type Guide } from "../src/help/guide.js";
import { notesFor } from "../src/help/notes.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { findParts, leadOf, type SearchOptions } from "../src/help/search.js";
import { partOfTask, TASKS } from "../src/help/tasks.js";
import { entriesOf } from "../src/help/topics.js";
import { topicsFor } from "../src/help/topics.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";

/** Answers with a fixed text and records what it was asked. */
class Writer implements ChatModel {
  readonly provider = "test";
  readonly model = "writer";
  calls: ChatRequest[] = [];
  constructor(
    readonly id: string,
    private readonly text: string,
    readonly contextTokens?: number,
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

/** Who asks: a role, and what it may do. */
const who = (role: Role = "admin") => ({ role, can: (p: Parameters<typeof ROLE_PERMISSIONS.admin.includes>[0]) => ROLE_PERMISSIONS[role].includes(p) });

/** The repository's own guide (docs/guide), as a checkout reads it. */
const shipped = loadGuide(resolveGuideDir(undefined));
const searchGuide = (guide: Guide, question: string, lang: string, opts: SearchOptions = {}) => findParts(guide, question, guideLanguage(lang), opts).hits;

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

  it("is found beside the server's dist as the image and the installation packages lay it out, else in a checkout", () => {
    const root = mkdtempSync(join(tmpdir(), "layout-"));
    // The image and the packages: app/dist/help/guide.js beside app/guide.
    const app = join(root, "app");
    mkdirSync(join(app, "dist", "help"), { recursive: true });
    mkdirSync(join(app, "guide", "it"), { recursive: true });
    expect(resolveGuideDir(undefined, guideDirCandidates(join(app, "dist", "help")))).toBe(join(app, "guide"));
    // A checkout: apps/server/dist/help and docs/guide.
    const repo = join(root, "repo");
    mkdirSync(join(repo, "apps", "server", "dist", "help"), { recursive: true });
    mkdirSync(join(repo, "docs", "guide"), { recursive: true });
    expect(resolveGuideDir(undefined, guideDirCandidates(join(repo, "apps", "server", "dist", "help")))).toBe(join(repo, "docs", "guide"));
    // Neither: no guide, and nothing found in it.
    const none = resolveGuideDir(undefined, guideDirCandidates(join(root, "a", "b", "dist", "help")));
    expect(none).toBeNull();
    expect(loadGuide(none)).toEqual({ dir: null, sections: { it: [], en: [] }, notes: null });
    // GUIDE_DIR wins; this checkout's source finds the repository's guide.
    expect(resolveGuideDir(join(root, "set"), guideDirCandidates(join(app, "dist", "help")))).toBe(join(root, "set"));
    expect(resolveGuideDir(undefined)).toBe(shipped.dir);
  });

  it("is said missing once, at start", async () => {
    const warned: string[] = [];
    const log = createLogger("silent");
    log.warn = ((_: unknown, msg?: string) => void warned.push(String(msg))) as typeof log.warn;
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", GUIDE_DIR: join(tmpdir(), `no-guide-${process.pid}-${Date.now()}`) });
    const s = createServices(cfg, { log, models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    try {
      createApp(s);
    } finally {
      await s.sql.end({ timeout: 1 });
    }
    expect(warned.filter((m) => m.startsWith("user guide not found"))).toHaveLength(1);
  });

  it("finds the part that says how to do something, in the console's language", () => {
    const it1 = searchGuide(shipped, "come aggiungo un sito web alla base di conoscenza?", "it");
    expect(it1[0]!.section.path.at(-1)).toBe("Aggiungere un sito alle fonti");
    const en = searchGuide(shipped, "how do I add a website to the knowledge", "en");
    expect(en[0]!.section.path.at(-1)).toBe("Add a website to the sources");
    // Chinese consoles read the English guide.
    expect(guideLanguage("zh")).toBe("en");
    expect(searchGuide(shipped, "invite a person", "zh")[0]!.section.id).toMatch(/^en\//);
  });

  it("goes by the words of the question; the page open settles what they leave open", () => {
    const first = (q: string, page: string | null) => searchGuide(shipped, q, "it", { page })[0]?.section.id;
    // The same colleague is meant on any page.
    for (const page of ["widgets", "inbox", "settings", "overview", null]) expect(first("come aggiungo un collega", page), String(page)).toBe("it/come-si-fa#aggiungere-un-collega");
    // A colour is the chat's or the console's: the page says which, and where it does not both are offered.
    expect(first("Come cambio il colore?", "widgets")).toBe("it/come-si-fa#cambiare-i-colori-della-chat");
    expect(findParts(shipped, "Come cambio il colore?", "it", { page: "widgets" }).fit).toBe("clear");
    expect(first("Come cambio il colore?", "settings")).toBe(partOfTask("logo", "it"));
    const elsewhere = findParts(shipped, "Come cambio il colore?", "it", { page: "overview" });
    expect(elsewhere.fit).toBe("near");
    for (const key of ["colors", "logo"]) expect(elsewhere.hits.slice(0, elsewhere.offered).map((h) => h.section.id), key).toContain(partOfTask(key, "it"));
    expect(first("a cosa serve questa pagina?", "knowledge")).toBe("it/guida-amministratori#base-di-conoscenza");
    expect(searchGuide(shipped, "xyzzy qwrtz", "it")).toEqual([]);
    expect(first("xyzzy qwrtz", "knowledge")).toBe("it/guida-amministratori#base-di-conoscenza");
  });

  it("goes on from the question before, when this one has no subject of its own", () => {
    const next = (before: string | null) => searchGuide(shipped, "e per un file?", "it", { page: "knowledge", before })[0]!.section.id;
    expect(next("Come aggiungo un sito web?")).toBe("it/come-si-fa#caricare-un-pdf-o-un-altro-file");
    const more = searchGuide(shipped, "e poi?", "it", { page: "overview", before: "Come invito un collega?" });
    expect(more[0]!.section.id).toBe("it/come-si-fa#aggiungere-un-collega");
  });

  it("reads a mistyped word as the guide's nearest one, never a word the guide does not have", () => {
    const first = (q: string, lang = "it") => searchGuide(shipped, q, lang)[0]?.section.id;
    expect(first("agiungere un colega")).toBe("it/come-si-fa#aggiungere-un-collega");
    expect(first("cambiare la pasword")).toBe("it/come-si-fa#cambiare-la-tua-password");
    expect(first("add a coleague", "en")).toBe("en/how-to#add-a-colleague");
    for (const q of ["rifiuti ingombranti", "la mia bolletta dell'acqua", "parcheggio residenti"]) expect(findParts(shipped, q, "it", { page: "overview" }).fit, q).toBe("none");
  });

  it("does not take a word the guide only writes in an example for what the guide is about", () => {
    for (const q of ["quando scade la tari?", "certificato di nascita", "carta d'identità"]) expect(findParts(shipped, q, "it", { page: "overview" }).fit, q).toBe("none");
  });

  it("shows of a part a few lines first: all of a «How to», else how it opens or the sentences asked about", () => {
    const lead = (q: string, page: string) => searchGuide(shipped, q, "it", { page })[0]!;
    const steps = lead("Come cambio i colori della chat?", "widgets");
    expect(steps.lead).toBe(steps.section.content);
    expect(steps.lead.match(/^\d\. /gm)!.length).toBeGreaterThanOrEqual(2);
    const page = lead("a cosa serve questa pagina?", "widgets");
    expect(page.section.id).toBe("it/guida-amministratori#widget");
    expect(page.lead).toMatch(/^Il widget è la chat/);
    expect(lead("non vedo il pulsante per rispondere", "inbox").lead).toContain("Il tuo ruolo");
    for (const s of [...shipped.sections.it, ...shipped.sections.en]) expect((leadOf(s, null).match(/\*\*/g)?.length ?? 0) % 2, s.id).toBe(0);
  });

  it("shows first what the part says of the thing asked about: its row, the sentence with its name, or how the part opens", () => {
    const lead = (q: string, page: string, lang: "it" | "en" = "it") => {
      const found = findParts(shipped, q, lang, { page });
      return { fit: found.fit, id: found.hits[0]?.section.id, lead: found.hits[0]?.lead ?? "" };
    };
    // A thing with a row of its own in a table: its name, what it is and what else the row says, by the column's name.
    expect(lead("che cos'è un token", "overview")).toMatchObject({ fit: "clear", id: "it/per-iniziare#parole-da-conoscere" });
    expect(lead("che cos'è un token", "overview").lead).toMatch(/^\*\*Token\*\*\. L'unità/);
    expect(lead("what is a widget", "overview", "en").lead).toMatch(/^\*\*Widget\*\*\. The chat window[^|]*\n\nWhere it is: \*\*Widgets\*\*$/);
    expect(lead("la chiave API è stata rifiutata", "models").lead).toMatch(/^«la chiave API è stata rifiutata»\. La chiave è sbagliata[^|]*Che cosa fare: Crea una nuova chiave/);
    // Never one row of many the question says little of, nor a sentence it shares one word with.
    expect(lead("significato avvisi panoramica", "account").lead).toMatch(/^È pensato per chi segue/);
    // Two words of a question in a line of the part say too little for that line to come first.
    expect(lead("nessun avviso sonoro", "account").lead).toMatch(/^Vale per le notifiche del computer/);
    expect(lead("what should I check every week", "account", "en")).toEqual({ fit: "clear", id: "en/admin-guide#a-weekly-routine", lead: "" });
    expect(lead("che cos'è una fonte", "knowledge").lead).toMatch(/^Raccoglie le fonti/);
    // A name far into the passage: the sentence that has it.
    expect(lead("what does \"to watch\" mean", "overview", "en").lead).toContain("**to watch**");
    // A list is shown from its first point on, not by that one alone.
    expect(lead("come fa a rispondere", "account").lead).toMatch(/^1\. .*\n2\. /);
  });

  it("gives the lines of a long part that fit, not all of it", () => {
    const hit = searchGuide(shipped, "Come metto dei link nella schermata iniziale?", "it", { page: "widgets" })[0]!;
    expect(hit.section.content.length).toBeGreaterThan(10_000);
    expect(hit.excerpt.length).toBeLessThanOrEqual(2_600);
    expect(hit.excerpt.toLowerCase()).toContain("link");
    expect(hit.lead.length).toBeLessThanOrEqual(600);
  });

  it("leaves out what the person's role does not open", () => {
    const ids = (role: Role) => searchGuide(shipped, "Come aggiungo un collega?", "it", { page: "inbox", who: who(role) }).map((h) => h.section.id);
    expect(ids("admin").slice(0, 2)).toEqual(["it/come-si-fa#aggiungere-un-collega", "it/guida-amministratori#invitare-una-persona"]);
    expect(ids("agent")).not.toContain("it/come-si-fa#aggiungere-un-collega");
    expect(ids("agent")).not.toContain("it/guida-amministratori#invitare-una-persona");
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
  const ask = { question: "Come aggiungo un sito web?", lang: "it", page: "Base di conoscenza", who: who() };

  it("is written only by the organisation's own connection, resting on the guide's parts", async () => {
    const guide = tinyGuide();
    const server = new Writer("server", "server's answer [1]");
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    r.register(server, ["standard"]);
    // No connection of its own: no written answer, even though the server's model could write one.
    const none = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 });
    expect(none).toMatchObject({ answer: null, reason: "no_model" });
    expect(none.more[0]!.path.at(-1)).toBe("Aggiungere un sito web");
    expect(server.calls).toHaveLength(0);

    const own = new Writer("mdl_own", "Premi **Aggiungi fonte**, poi **Sito web**.\n\nPARTS: 1, 9");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["private"] }]);
    const out = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 });
    expect(server.calls).toHaveLength(0);
    expect(own.calls).toHaveLength(1);
    const call = own.calls[0]!;
    expect(call.system).toContain("Write in Italian");
    expect(call.system).toContain("The person's role is Amministratore.");
    expect(call.system).toContain("«Base di conoscenza»");
    expect(call.messages[0]!.content).toContain("Question: Come aggiungo un sito web?");
    expect(call.messages[0]!.content).toContain("[1] Guida › Base di conoscenza › Aggiungere un sito web");
    // The parts it names are the answer's sources, out of the text; a number it was not given is dropped.
    expect(out.answer).toBe("Premi **Aggiungi fonte**, poi **Sito web**.");
    expect(out.sources.map((s) => s.path.at(-1))).toEqual(["Aggiungere un sito web"]);
    expect(out.more.map((s) => s.id)).not.toContain(out.sources[0]!.id);
    // Another organisation does not reach this one's connection.
    const other = await answerHelp(guide, r.forTenant("ten_b").ownConnections(), ask, { timeoutMs: 5000 });
    expect(other).toMatchObject({ answer: null, reason: "no_model" });
    expect(own.calls).toHaveLength(1);
  });

  it("is read quickly when it is long, without spaces at the end of its lines", async () => {
    const spaces = " ".repeat(80_000);
    const own = new Writer("mdl_own", `Premi${spaces}qui [1].${spaces}\nPoi salva.`);
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["private"] }]);
    const t = process.cpuUsage();
    const out = await answerHelp(tinyGuide(), r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 20_000 });
    const used = process.cpuUsage(t);
    expect(out.answer).toBe("Premi qui.\nPoi salva.");
    expect((used.user + used.system) / 1000).toBeLessThan(500);
  });

  it("says when the guide has nothing, without calling a model", async () => {
    const own = new Writer("mdl_own", "x");
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    expect(await answerHelp(tinyGuide(), r.forTenant("ten_a").ownConnections(), { question: "zzzz qqqq", lang: "it", page: null, who: who() }, { timeoutMs: 5000 })).toEqual({
      answer: null,
      reason: "no_match",
      found: "nothing",
      sources: [],
      more: [],
      pages: [],
      other: null,
      starters: ["Che cosa posso chiederti?"],
    });
    expect(own.calls).toHaveLength(0);
  });

  it("without a model, gives a part as the answer only when it clearly fits: else a few, or that there is none and where to start", async () => {
    const view = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }).forTenant("ten_a").ownConnections();
    const say = (question: string, pageId: string, role: Role = "admin") => answerHelp(shipped, view, { question, lang: "it", page: null, pageId, who: who(role) }, { timeoutMs: 5000 });
    const steps = await say("Come cambio il colore?", "widgets");
    expect(steps).toMatchObject({ reason: "no_model", found: "answer", pages: [{ page: "widgets", open: true, roles: [] }], other: null, starters: [] });
    expect(steps.more[0]!.path.at(-1)).toBe("Cambiare i colori della chat");
    const near = await say("Come cambio il colore?", "overview");
    expect(near).toMatchObject({ reason: "no_model", found: "near", pages: [], starters: [] });
    expect(near.more.length).toBeLessThanOrEqual(3);
    // Surely about something else than the console, or not: each is said as it is.
    for (const [question, reason] of [["quando scade la tari?", "not_about"], ["domani piove sul sito?", "no_match"]] as const) {
      const nothing = await say(question, "overview");
      expect(nothing, question).toMatchObject({ reason, found: "nothing", more: [], pages: [] });
      expect(nothing.starters).toHaveLength(3);
    }
  });

  it("to somebody who does not know what to ask, says where to start and offers the page's own questions", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const say = (question: string, more: Partial<HelpAsk> = {}) => answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang: "it", page: null, pageId: "widgets", who: who("admin"), ...more }, { timeoutMs: 5000 });
    const own = ["Come cambio i colori della chat?", "Come metto la chat sul sito?", "Perché la chat non si vede sul sito?"];
    for (const [lang, words] of [
      ["it", "ciao|cosa devo fare adesso|Come funziona?|non capisco|ciao, non so cosa fare|aiuto!|e adesso?|?"],
      ["en", "hello|what do I do now?|How does it work?|I don't understand|help me please"],
      ["zh", "你好|怎么用？|我现在该做什么？|看不懂|帮帮我"],
    ] as const)
      for (const q of words.split("|")) expect(await say(q, { lang }), q).toMatchObject({ answer: null, reason: "no_question", found: "nothing", more: [], pages: [], starters: { 0: { it: "Da dove comincio?", en: "Where do I start?", zh: "我该从哪里开始？" }[lang], length: 4 } });
    expect((await say("ciao")).starters).toEqual(["Da dove comincio?", ...own]);
    // Where to start is for who sets things up, and of the page of the figures already.
    expect((await say("ciao", { who: who("agent"), pageId: "inbox" })).starters[0]).toBe("Come rispondo a una richiesta?");
    expect((await say("ciao", { pageId: "overview" })).starters).toHaveLength(3);
    // Something is asked: of a thing, of the page, of the help.
    for (const q of ["come funziona la chat", "ciao, come aggiungo un collega?", "non capisco i numeri", "come funziona questa pagina", "cosa puoi fare?", "come si fa?"]) expect((await say(q)).reason, q).not.toBe("no_question");
    // After an answer it goes on from that one; what it means a model can say in other words.
    const history = [{ question: "Come cambio i colori della chat?", answer: "In Widget premi Modifica." }];
    expect((await say("come funziona?", { history })).reason).not.toBe("no_question");
    expect((await say("non capisco", { history })).reason).toBe("no_question");
    const own2 = new Writer("mdl_own", "Premi la matita accanto al nome della chat.\nPARTS: 1");
    r.setTenantDeployments("ten_a", [{ model: own2, aliases: ["standard"] }]);
    expect((await say("ciao")).reason).toBe("no_question");
    expect(own2.calls).toHaveLength(0);
    expect((await say("non capisco", { history })).answer).toMatch(/^Premi la matita/);
  });

  it("takes all the blanks between two words for one", async () => {
    const view = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }).forTenant("ten_a").ownConnections();
    const say = (question: string) => answerHelp(shipped, view, { question, lang: "it", page: null, pageId: "widgets", who: who() }, { timeoutMs: 5000 });
    const plain = await say("come cambio i colori");
    const t = process.cpuUsage();
    for (const blank of [" ", "\n", "\t", "\u00a0", " ", "\n", "\t", " "]) expect(await say(`come cambio${blank.repeat(960)}i colori`)).toEqual(plain);
    const used = process.cpuUsage(t);
    expect((used.user + used.system) / 1000).toBeLessThan(1_000);
  });

  it("tells how to do a thing from how it is now, for something another role does", async () => {
    const view = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }).forTenant("ten_a").ownConnections();
    const how = async (question: string, pageId: string, lang = "it") => (await answerHelp(shipped, view, { question, lang, page: null, pageId, who: who("agent") }, { timeoutMs: 5000 })).other?.how;
    for (const [q, page, lang] of [["vorrei cambiare i colori della chat", "widgets"], ["cambiare i colori della chat", "widgets"], ["dove cambio il colore della chat", "widgets"], ["Impostare gli orari di apertura e i giorni di chiusura", "hours"], ["I want to change the chat's colors", "widgets", "en"], ["怎么修改聊天窗口的颜色？", "widgets", "zh"], ["Get an e-mail when someone is waiting", "hours", "en"]] as const) expect(await how(q, page, lang), q).toBe(true);
    for (const [q, page, lang] of [["siamo aperti sabato?", "hours"], ["dove vedo i colori della chat", "widgets"], ["what days are we closed", "hours", "en"]] as const) expect(await how(q, page, lang), q).toBe(false);
  });

  it("answers in the console's language, English for one the guide is not written in", () => {
    const g = tinyGuide();
    const hits = searchGuide(g, "add a website", "zh");
    expect(hits[0]!.section.id).toBe("en/guide#knowledge");
  });

  it("gives no written answer that rests on none of the guide's parts: what clearly fits is offered, not given as the answer", async () => {
    const guide = tinyGuide();
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const chat = new Writer("mdl_own", "Ecco un lungo saggio su un altro argomento, senza la guida.\nNONE");
    r.setTenantDeployments("ten_a", [{ model: chat, aliases: ["standard"] }]);
    const out = await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { ...ask, question: "aggiungere un sito" }, { timeoutMs: 5000 });
    expect(chat.calls).toHaveLength(1);
    expect(out).toMatchObject({ answer: null, reason: "not_in_guide", found: "near", sources: [] });
    expect(out.more[0]!.id).toBe(partOfTask("website", "it"));
    // Nor when the model says that the parts do not answer.
    const no = new Writer("mdl_own", "NONE");
    r.setTenantDeployments("ten_a", [{ model: no, aliases: ["standard"] }]);
    const about = (question: string) => answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang: "it", page: null, pageId: "teams", who: who() }, { timeoutMs: 5000 });
    const none = await about("domani piove sul sito?");
    expect(none).toMatchObject({ answer: null, reason: "not_in_guide", found: "nothing", more: [], pages: [] });
    expect(none.starters).toHaveLength(3);
    expect(no.calls).toHaveLength(1);
    // What is surely not about the console is not even sent to it: a visitor's own matter pasted here goes nowhere.
    for (const question of ["come faccio la residenza?", "quando scade la tari?"]) expect(await about(question), question).toMatchObject({ answer: null, reason: "not_about", found: "nothing", more: [], pages: [] });
    expect(no.calls).toHaveLength(1);
    // A number it was not given is no citation either.
    const made = new Writer("mdl_own", "Premi **Aggiungi fonte**.\nPARTS: 7");
    r.setTenantDeployments("ten_a", [{ model: made, aliases: ["standard"] }]);
    expect(await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 })).toMatchObject({ answer: null, reason: "not_in_guide" });
    // One that forgot to name its parts, saying what one of them says, is still given, with that part.
    const said = "Premi **Aggiungi fonte**, scegli **Sito web** e incolla l'indirizzo del sito: diventa una fonte dell'assistente.";
    r.setTenantDeployments("ten_a", [{ model: new Writer("mdl_own", said), aliases: ["standard"] }]);
    const kept = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000 });
    expect(kept.answer).toBe(said);
    expect(kept.sources.map((p) => p.path.at(-1))).toEqual(["Aggiungere un sito web"]);
  });

  it("that sends to a button that is not there is not given, whatever parts it names: what the search found is, as with no model", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const say = async (text: string, question = "Come faccio a cambiare il colore della chat?") => {
      r.setTenantDeployments("ten_a", [{ model: new Writer("mdl_own", `${text}\nPARTS: 1`), aliases: ["standard"] }]);
      return answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang: "it", page: null, pageId: "widgets", who: who() }, { timeoutMs: 5000 });
    };
    for (const text of ["Premi **Colora tutto**.", "Apri **Widget → Colora tutto** e scegli il colore."]) {
      const out = await say(text);
      expect(out, text).toMatchObject({ answer: null, reason: "not_in_guide", found: "answer", sources: [] });
      expect(out.more[0]!.id).toBe(partOfTask("colors", "it"));
    }
    // The guide's names, the console's, one the person wrote, a word only stressed and what heads a line are no such thing.
    for (const text of ["Apri **Widget** e premi **Modifica**.", "Premi **Esci**.", "Si può **sempre** cambiare.", "**Buono a sapersi**\n1. Apri **Widget**.", "**Buono a sapersi:** apri **Widget**.", "- **Buono a sapersi**: apri **Widget**."]) expect((await say(text)).answer, text).toBe(text);
    expect((await say("Apri il widget **Sportello Verde**.", "come cambio il colore della chat Sportello verde")).answer).toBe("Apri il widget **Sportello Verde**.");
  });

  it("without the parts it rests on, shows no text of its own: what the search found, as with no model", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const say = async (text: string, question: string, pageId: string) => {
      r.setTenantDeployments("ten_a", [{ model: new Writer("mdl_own", text), aliases: ["standard"] }]);
      return answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang: "it", page: null, pageId, who: who() }, { timeoutMs: 5000 });
    };
    for (const text of ["Ciao! Come posso aiutarti con la console?", "La guida non dice come si fa. Prova a chiedere a un amministratore.", "Apri il menu **File** e premi **Stampa**.", "Premi **Salva** in alto a destra.", "In **Widget** premi **Modifica**, in **Aspetto** scegli il **Colore principale** e premi **Pubblica subito**."]) {
      const sure = await say(text, "Come cambio il colore?", "widgets");
      expect(sure, text).toMatchObject({ answer: null, reason: "not_in_guide", found: "answer", pages: [{ page: "widgets" }] });
      expect(sure.more[0]!.id, text).toBe(partOfTask("colors", "it"));
      const near = await say(text, "Come cambio il colore?", "overview");
      expect(near, text).toMatchObject({ answer: null, reason: "not_in_guide", found: "near" });
      expect(near.more.length, text).toBeGreaterThan(0);
    }
    // A text that is the guide's, without its line: where the steps are found for sure they win; where not, it is the answer.
    const its = "In **Widget** premi **Modifica** sulla riga della chat, in **Aspetto** scegli il **Colore principale**, guarda l'**Anteprima** e premi **Salva**.";
    const surely = await say(its, "Come cambio il colore?", "widgets");
    expect(surely).toMatchObject({ answer: null, reason: "not_in_guide", found: "answer" });
    expect(surely.more[0]!.id).toBe(partOfTask("colors", "it"));
    const unsure = await say(its, "Come cambio il colore?", "overview");
    expect(unsure).toMatchObject({ answer: its, reason: null });
    expect(unsure.sources.map((p) => p.id)).toContain(partOfTask("colors", "it"));
  });

  it("says what kept a written answer from coming, with what the guide says all the same", async () => {
    for (const reason of ["timeout", "failed", "empty"] as const) {
      const view = { hasLanguageModel: () => true, contextTokens: () => null, completeWithReason: async () => ({ text: null, reason }) } as unknown as Parameters<typeof answerHelp>[1];
      const out = await answerHelp(shipped, view, { question: "Come cambio il colore?", lang: "it", page: null, pageId: "widgets", who: who() }, { timeoutMs: 5000 });
      expect(out).toMatchObject({ answer: null, reason, found: "answer" });
    }
  });

  it("to a thank-you gives a line, not the answer before again, and asks no model", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "x");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    const history = [{ question: "Come cambio il colore?", answer: "Premi **Modifica**." }];
    const say = (question: string, lang = "it") => answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang, page: null, pageId: "widgets", history, who: who() }, { timeoutMs: 5000 });
    for (const text of ["grazie", "ok", "Ok, grazie mille!", "Perfetto."]) expect(await say(text), text).toMatchObject({ answer: "Per un'altra domanda, scrivi qui sotto.", found: "answer", sources: [], more: [], pages: [] });
    expect((await say("thanks a lot", "en")).answer).toBe("For another question, write below.");
    expect((await say("好的，谢谢", "zh")).answer).toBe("如有其他问题，请在下方输入。");
    expect(own.calls).toHaveLength(0);
    // With a question in it, it is one.
    for (const text of ["ok e il logo?", "grazie, e per togliere un collega"]) expect((await say(text)).answer, text).toBeNull();
  });

  it("knows an entry of «How to» by its title when the parts do not answer: then the guide's own words are the answer", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    // Asked in words that say nothing of colours; the model finds the title in the list it was given.
    const vague = { question: "non sta bene con il resto della pagina", lang: "it", page: null, pageId: "insights", who: who() };
    const say = async (text: (number: string) => string, q: Parameters<typeof answerHelp>[2] = vague) => {
      const own = new Writer("mdl_own", "");
      (own as unknown as { stream: ChatModel["stream"] }).stream = async function* (this: Writer, req: ChatRequest) {
        own.calls.push(req);
        const prompt = String((req.messages[0] as { content: unknown }).content);
        yield { type: "text" as const, text: text(/^T(\d+) Cambiare i colori della chat$/m.exec(prompt)?.[1] ?? "?") };
        yield { type: "usage" as const, inputTokens: 10, outputTokens: 5 };
      };
      r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
      return { out: await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), q, { timeoutMs: 5000 }), own };
    };
    const { out, own } = await say((n) => `TITLE: ${n}`);
    expect(own.calls).toHaveLength(1);
    expect(own.calls[0]!.system).toContain("TITLE: 12");
    expect(out).toMatchObject({ answer: null, reason: null, found: "answer", sources: [], starters: [], pages: [{ page: "widgets", open: true, roles: [] }] });
    expect(out.more.map((p) => p.id)).toEqual([partOfTask("colors", "it")]);
    expect(out.more[0]!.lead).toBe(out.more[0]!.content);
    // Of something else the person's role does: who does it, as the search says it.
    expect((await say((n) => `TITLE: ${n}`, { ...vague, who: who("viewer") })).out).toMatchObject({ answer: null, reason: "other_role", other: { name: "Cambiare i colori della chat", roles: ["owner", "admin"] }, more: [] });
    // A number no title has is nothing; words of its own with a title are not the answer.
    for (const text of ["TITLE: 99", "TITLE: 0", "TITLE: none", "NONE"]) expect((await say(() => text)).out, text).toMatchObject({ answer: null, reason: "not_in_guide" });
    expect((await say((n) => `Premi il pulsante rosso.\nTITLE: ${n}`)).out).toMatchObject({ answer: null, found: "answer" });
    // Parts it did use are the answer, whatever else it names.
    expect((await say((n) => `Si fa così.\nPARTS: 1\nTITLE: ${n}`)).out.answer).toBe("Si fa così.");
  });

  it("gives the entry of a title chosen from the list as it is, without a model", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "x");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    const view = r.forTenant("ten_a").ownConnections();
    for (const lang of ["it", "en", "zh"]) {
      const language = guideLanguage(lang);
      const topics = topicsFor(shipped, language, who("owner"));
      expect(topics.flatMap((g) => g.topics)).toHaveLength(TASKS.length);
      for (const topic of topics.flatMap((g) => g.topics)) {
        const out = await answerHelp(shipped, view, { question: topic, lang, page: null, pageId: "overview", who: who("owner") }, { timeoutMs: 5000 });
        expect(out, topic).toMatchObject({ answer: null, reason: null, found: "answer", other: null });
        expect(out.more[0]!.path.at(-1), topic).toBe(topic);
        expect(out.pages, topic).toHaveLength(1);
      }
    }
    expect(own.calls).toHaveLength(0);
    // Only what the role does is in its list; asked by its name all the same, it says who does it.
    const agent = topicsFor(shipped, "it", who("agent"));
    expect(agent.flatMap((g) => g.topics)).toContain("Rispondere a una richiesta");
    expect(agent.flatMap((g) => g.topics)).not.toContain("Aggiungere un collega");
    expect(agent.every((g) => g.topics.length > 0)).toBe(true);
    expect(await answerHelp(shipped, view, { question: "Aggiungere un collega", lang: "it", page: null, who: who("agent") }, { timeoutMs: 5000 })).toMatchObject({ reason: "other_role", other: { name: "Aggiungere un collega" } });
  });

  it("goes on from the turns before, sent along as a person's words, the last three at most and short", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "Premi **Aggiungi fonte**.\nPARTS: 1");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    const history = [1, 2, 3, 4].map((n) => ({ question: `Domanda ${n}`, answer: `Risposta ${n} ${"lunga ".repeat(200)}` }));
    await answerHelp(tinyGuide(), r.forTenant("ten_a").ownConnections(), { ...ask, history }, { timeoutMs: 5000 });
    const said = String((own.calls[0]!.messages[0] as { content: unknown }).content);
    expect(own.calls[0]!.messages).toHaveLength(1);
    expect(said).not.toContain("Domanda 1");
    expect(said).toContain("They asked: Domanda 4\nYou answered: Risposta 4");
    expect(said.length).toBeLessThan(4_000);
    expect(own.calls[0]!.system).not.toContain("Domanda");
  });

  it("names the pages it speaks of as links from the console's own list, never an address of the model's", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "Apri **Widget → Modifica**, poi [qui](https://evil.example) o **/admin/evil**.\nPARTS: 1");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    const view = r.forTenant("ten_a").ownConnections();
    const q = { question: "Come cambio il colore del widget?", lang: "it", page: null, pageId: "widgets" };
    const out = await answerHelp(shipped, view, { ...q, who: who("admin") }, { timeoutMs: 5000 });
    expect(out.answer).toBe("Apri **Widget → Modifica**, poi qui o **/admin/evil**.");
    expect(out.pages).toEqual([{ page: "widgets", open: true, roles: [] }]);
    // Who may look but not change is told who can.
    const viewer = await answerHelp(shipped, view, { ...q, question: "Che cos'è un widget?", who: who("viewer") }, { timeoutMs: 5000 });
    expect(viewer.pages).toEqual([{ page: "widgets", open: true, roles: ["owner", "admin"] }]);
    expect(own.calls.at(-1)!.system).toContain("This role opens but cannot change:");
    // And the model is told of the pages the role does not open, so that it sends nobody there.
    const agent = await answerHelp(shipped, view, { question: "Come si risponde a una richiesta arrivata?", lang: "it", page: null, pageId: "inbox", who: who("agent") }, { timeoutMs: 5000 });
    expect(agent.answer).toBeTruthy();
    expect(own.calls.at(-1)!.system).toMatch(/This role does not open: .*Utenti e accesso/);
    expect(own.calls.at(-2)!.system).not.toMatch(/This role does not open: .*Widget/);
  });

  it("says what it is and who can do it, and the page to see it on when they open it, without asking a model, when the person's role cannot", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "x");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    const out = await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question: "Come invito una persona?", lang: "it", page: null, pageId: "inbox", who: who("agent") }, { timeoutMs: 5000 });
    expect(out).toMatchObject({ answer: null, reason: "other_role", more: [], pages: [], starters: [], other: { name: "Aggiungere un collega", roles: ["owner", "admin"] } });
    // A page the role opens, without changing it: it sees there how it is, also when it asked only that.
    const colour = await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question: "Come cambio il colore della chat?", lang: "it", page: null, pageId: "widgets", who: who("agent") }, { timeoutMs: 5000 });
    expect(colour).toMatchObject({ reason: "other_role", pages: [{ page: "widgets", open: true }], other: { name: "Cambiare i colori della chat", roles: ["owner", "admin"], how: true } });
    const open = await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question: "siamo aperti sabato?", lang: "it", page: null, pageId: "hours", who: who("agent") }, { timeoutMs: 5000 });
    expect(open).toMatchObject({ reason: "other_role", pages: [{ page: "hours", open: true }], other: { roles: ["owner", "admin"], how: false } });
    // What an Owner alone does: that role only, also to an administrator, by the entry's first sentence.
    const erase = (role: Role) => answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question: "Come elimino un assistente?", lang: "it", page: null, pageId: "assistants", who: who(role) }, { timeoutMs: 5000 });
    expect(await erase("editor")).toMatchObject({ reason: "other_role", other: { name: "Eliminare un assistente o un widget", roles: ["owner"] } });
    expect((await erase("admin")).more[0]?.content).toMatch(/^Può farlo solo il \*\*Proprietario\*\*/);
    // Of the provider's own guide, not even that there is such a chapter.
    for (const question of ["Come si apre", "Accesso di assistenza", "Che cosa non vedi"]) {
      expect((await answerHelp(shipped, r.forTenant("ten_a").ownConnections(), { question, lang: "it", page: null, who: who("owner") }, { timeoutMs: 5000 })).other, question).toBeNull();
    }
    expect(own.calls.filter((c) => JSON.stringify(c.messages).includes("Console del fornitore"))).toHaveLength(0);
  });

  it("answers the provider's staff from their own guide, and says nothing of a customer's console", async () => {
    const view = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }).forTenant("ten_a").ownConnections();
    const staff = { role: "viewer" as const, can: (p: string) => p === "security:manage", provider: true };
    const say = (question: string) => answerHelp(shipped, view, { question, lang: "it", page: null, pageId: "team", who: staff }, { timeoutMs: 5000 });
    for (const [question, part] of [["Come sospendo un cliente?", "sospendere-un-cliente"], ["Accesso di assistenza", "accesso-di-assistenza"], ["cambiare la password", "cambiare-la-tua-password"]] as const) {
      const out = await say(question);
      expect(out, question).toMatchObject({ found: "answer", other: null });
      expect(out.more[0]!.id, question).toContain(`#${part}`);
    }
    // In other words, a few chapters of it.
    const near = await say("entrare come assistenza da un cliente");
    expect(near.found).toBe("near");
    expect(near.more[0]!.id).toContain("it/console-del-fornitore#");
    for (const question of ["Aggiungere un collega", "come aggiungo un sito", "Come cambio i colori della chat?", "da dove comincio"]) {
      const out = await say(question);
      expect(out, question).toMatchObject({ other: null, pages: [] });
      expect(out.more.filter((p) => TASKS.some((t) => t.page !== "account" && p.id === partOfTask(t.key, "it"))), question).toEqual([]);
    }
    const topics = topicsFor(shipped, "it", staff);
    expect(topics.flatMap((g) => g.topics)).toContain("Sospendere, eliminare e recuperare l'accesso");
    for (const customers of ["Aggiungere un collega", "Da dove cominciare"]) expect(topics.flatMap((g) => g.topics)).not.toContain(customers);
    expect(topicsFor(shipped, "it", who("owner")).flatMap((g) => g.topics)).not.toContain("Clienti");
  });

  it("gives a Chinese console the English guide with the names its own buttons show", () => {
    expect(ownLabels("Press **Invite** under **Settings → Console look**, then **Nowhere at all**.", "zh")).not.toContain("**Invite**");
    expect(ownLabels("then **Nowhere at all**.", "zh")).toBe("then **Nowhere at all**.");
  });

  it("asks the organisation's allowance just before the call: used up, the parts only and no call", async () => {
    const guide = tinyGuide();
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "Premi **Aggiungi fonte**.\nPARTS: 1");
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    let asked = 0;
    const out = await answerHelp(guide, r.forTenant("ten_a").ownConnections(), ask, { timeoutMs: 5000, mayAnswer: async () => (asked++, false) });
    expect(out).toMatchObject({ answer: null, reason: "limit", sources: [] });
    expect(out.more[0]!.path.at(-1)).toBe("Aggiungere un sito web");
    expect(own.calls).toHaveLength(0);
    // Nothing in the guide fits: the allowance is not touched.
    await answerHelp(guide, r.forTenant("ten_a").ownConnections(), { ...ask, question: "zzzz qqqq" }, { timeoutMs: 5000, mayAnswer: async () => (asked++, true) });
    expect(asked).toBe(1);
  });
});

describe("the prompt and the connection's context window", () => {
  /** A guide of six long parts (about 3,500 characters each, or `repeat` sentences) that all fit the question. */
  const longGuide = (repeat = 60) => {
    const dir = mkdtempSync(join(tmpdir(), "guide-"));
    mkdirSync(join(dir, "it"));
    mkdirSync(join(dir, "en"));
    const body = (n: number) => `Per collegare un modello premi **Aggiungi modello** (${n}). ${"Il modello risponde dalle fonti della base di conoscenza. ".repeat(repeat)}`;
    const parts = [1, 2, 3, 4, 5, 6].map((n) => `## Collegare un modello ${n}\n\n${body(n)}\n`).join("\n");
    writeFileSync(join(dir, "it", "guida.md"), `# Guida\n\n${parts}`);
    writeFileSync(join(dir, "en", "guide.md"), "# Guide\n\n## Models\n\nConnect a model.\n");
    return loadGuide(dir);
  };
  const q = { question: "Come collego un modello?", lang: "it", page: null, who: who() };
  const reg = (contextTokens?: number) => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const own = new Writer("mdl_own", "Premi **Aggiungi modello**.\nPARTS: 1", contextTokens);
    r.setTenantDeployments("ten_a", [{ model: own, aliases: ["standard"] }]);
    return { view: r.forTenant("ten_a").ownConnections(), own };
  };
  /** What the call holds, in characters, and what it leaves the answer. */
  const size = (c: ChatRequest) => c.system.length + c.messages.map((m) => ("content" in m ? String(m.content) : "")).join("").length;

  it("fits a small window: fewer parts, the instructions and the question whole, room left for the answer", async () => {
    const guide = longGuide();
    expect(searchGuide(guide, q.question, "it").length).toBeGreaterThanOrEqual(3);
    const { view, own } = reg(2400);
    expect((await answerHelp(guide, view, q, { timeoutMs: 5000 })).answer).toBe("Premi **Aggiungi modello**.");
    const call = own.calls[0]!;
    expect(call.system).toBe(helpSystem("it", null, who()));
    expect(call.messages[0]!.content).toContain("Question: Come collego un modello?");
    // At 3 characters a token (cautious for Italian), the prompt and the answer stay inside the window.
    expect(call.maxOutputTokens).toBeLessThanOrEqual(600);
    expect(size(call) / 3 + call.maxOutputTokens!).toBeLessThanOrEqual(2400);
    expect(call.messages[0]!.content).toContain("[1] Guida › Collegare un modello");
    expect(call.messages[0]!.content).toContain("[2] Guida");
    expect(call.messages[0]!.content).not.toContain("[3] Guida");
  });

  it("counts a question in another script (Chinese) a token a character, so it fits the window too", async () => {
    // Parts of about 1,500 characters: how many fit follows the room left closely.
    const guide = longGuide(26);
    const { view, own } = reg(4096);
    // A long question typed in Chinese (up to the 1,000 characters a question may have), with the guide's words in it.
    const zh = { ...q, question: `Come collego un modello? ${"请详细说明每一个步骤".repeat(97)}` };
    expect(zh.question.length).toBeLessThanOrEqual(1000);
    await answerHelp(guide, view, zh, { timeoutMs: 5000 });
    const call = own.calls[0]!;
    const text = call.system + call.messages.map((m) => ("content" in m ? String(m.content) : "")).join("");
    // Each character outside ASCII a token, the rest at 3 characters a token: still inside the window.
    const nonAscii = [...text].filter((ch) => ch.charCodeAt(0) >= 128).length;
    expect(Math.ceil((text.length - nonAscii) / 3) + nonAscii + call.maxOutputTokens!).toBeLessThanOrEqual(4096);
    expect(call.messages[0]!.content).toContain("[1] Guida › Collegare un modello");
  });

  it("counts a page title in another script in the instructions, so a small window still holds them", async () => {
    const guide = longGuide();
    const { view, own } = reg(1024);
    // A console page named in Chinese (up to the 120 characters a page title may have).
    const page = "知识库与网站来源的设置页面".repeat(9);
    expect(page.length).toBeLessThanOrEqual(120);
    await answerHelp(guide, view, { ...q, page }, { timeoutMs: 5000 });
    const call = own.calls[0]!;
    expect(call.system).toContain(`«${page}»`);
    const text = call.system + call.messages.map((m) => ("content" in m ? String(m.content) : "")).join("");
    const nonAscii = [...text].filter((ch) => ch.charCodeAt(0) >= 128).length;
    expect(Math.ceil((text.length - nonAscii) / 3) + nonAscii + call.maxOutputTokens!).toBeLessThanOrEqual(1024);
  });

  it("gives the smallest window a part cut to fit and a shorter answer; without a window set, the usual sizes", async () => {
    const guide = longGuide();
    const small = reg(1024);
    expect((await answerHelp(guide, small.view, q, { timeoutMs: 5000 })).answer).not.toBeNull();
    const call = small.own.calls[0]!;
    expect(call.maxOutputTokens).toBe(256);
    expect(size(call) / 3 + call.maxOutputTokens!).toBeLessThanOrEqual(1024);
    expect(call.messages[0]!.content).toContain("[1] Guida › Collegare un modello");
    expect(call.messages[0]!.content).not.toContain("[2] Guida");

    const wide = reg();
    await answerHelp(guide, wide.view, q, { timeoutMs: 5000 });
    expect(wide.own.calls[0]!.maxOutputTokens).toBe(1_500);
    // The lines that fit, not whole chapters: half of what was sent before 1.0.59.
    expect(wide.own.calls[0]!.messages[0]!.content.length).toBeGreaterThan(3_000);
    expect(wide.own.calls[0]!.messages[0]!.content.length).toBeLessThan(6_500);
    expect(helpBudget(null, "s", "q")).toEqual({ maxOutputTokens: 1_500, guideChars: Infinity });
    // A window that cannot hold the instructions, the question and a part: no call, the parts shown.
    expect(helpPrompt(q.question, searchGuide(guide, q.question, "it"), 300).given).toEqual([]);
  });

  it("sends the other titles only where there is room beside the parts, and never more than the room", () => {
    const guide = longGuide();
    const entries = entriesOf(shipped, "it");
    const list = entries.map((s, i) => `T${i + 1} ${s.path.at(-1)}`).join("\n");
    const hits = searchGuide(guide, q.question, "it");
    const sent = (chars?: number) => {
      const { prompt, given, titles } = helpPrompt(q.question, hits, chars, { entries });
      return { titles: titles.length, of: prompt.slice(prompt.indexOf("[1]"), prompt.indexOf("Question:")).length, given: given.length };
    };
    for (const chars of [2_000, list.length + 2_400]) expect(sent(chars), `${chars}`).toMatchObject({ titles: 0, given: expect.any(Number) });
    for (const chars of [list.length + 2_600, list.length + 5_000, 6_000 + list.length / 2]) {
      const { titles, of, given } = sent(chars);
      expect(titles, `${chars}`).toBe(entries.length);
      expect(given).toBeGreaterThan(0);
      // The heading of the list and the blank lines aside.
      expect(of, `${chars}`).toBeLessThanOrEqual(chars + 60);
    }
    expect(sent()).toMatchObject({ titles: entries.length });
    expect(helpPrompt(q.question, hits, undefined, { entries: [] }).prompt).not.toContain("TITLE");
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

  it("serve the help with a connection the admins gave its task before one connected earlier for another", async () => {
    const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const fast = new Writer("mdl_fast", "Fast.\nPARTS: 1");
    const standard = new Writer("mdl_standard", "Standard.\nPARTS: 1");
    r.setTenantDeployments("ten_a", [
      { model: fast, aliases: ["fast"] },
      { model: standard, aliases: ["standard"] },
    ]);
    const out = await answerHelp(tinyGuide(), r.forTenant("ten_a").ownConnections(), { question: "Come aggiungo un sito web?", lang: "it", page: null, who: who() }, { timeoutMs: 5000 });
    expect(out.answer).toBe("Standard.");
    expect(standard.calls).toHaveLength(1);
    expect(fast.calls).toHaveLength(0);
    // Only connections for other tasks: the first of them still answers.
    r.setTenantDeployments("ten_a", [{ model: fast, aliases: ["fast"] }]);
    expect(await r.forTenant("ten_a").ownConnections().complete("standard", { system: "s", prompt: "p" })).toBe("Fast.\nPARTS: 1");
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

  it("leaves out what is about pages the person does not open, and says nothing when that was all", () => {
    const note = (...items: string[]) => ({ version: "1.0.55", sections: [{ heading: "Novità", items }] });
    const items = (list: { sections: { items: string[] }[] }[]) => list.flatMap((v) => v.sections.flatMap((s) => s.items));
    const settings = "**Logo.** In **Impostazioni** si carica il logo.";
    const either = "**Colori.** Nei **Widget** e in **Impostazioni** si scelgono i colori.";
    const everyone = "**Telefono.** Le tabelle vanno a capo, con le impostazioni di prima.";
    const all = [note(settings, either, everyone)];
    expect(items(notesFor(all, who("owner")))).toEqual([settings, either, everyone]);
    expect(items(notesFor(all, who("agent")))).toEqual([either, everyone]);
    expect(notesFor([note(settings)], who("agent"))).toEqual([]);
    const provider = "**Console del fornitore.** Un elenco nuovo.";
    expect(notesFor([note(provider)], who("owner"))).toEqual([]);
    expect(notesFor([note(provider)], { ...who("viewer"), provider: true })).toHaveLength(1);
    // The shipped notes: everyone is left with something, an operator with less than an owner.
    const shippedNotes = parseNotes(shipped.notes ?? "").slice(0, 5);
    expect(items(notesFor(shippedNotes, who("agent"))).length).toBeLessThan(items(shippedNotes).length);
    expect(items(notesFor(shippedNotes, who("agent"))).length).toBeGreaterThan(0);
  });
});
