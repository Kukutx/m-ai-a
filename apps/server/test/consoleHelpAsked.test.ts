/**
 * What the help shows without a model, for questions as people ask them: how people ask is in data/help (src/help/asked.ts),
 * these lists measure it and never go into it. The first time each of our own was asked, by the words of the guide only:
 * 37 of 48 answered, 7 wrong, and 2 of 9 without an answer in the guide were given one; the second 10 of 12, and 2 of 14; the
 * third 9 of 18, 7 wrong, and none of 12; the fourth 17 of 28, 5 among a few, 1 wrong, and 1 of 15; the fifth 14 of 30, 1 among a few,
 * 4 wrong. Then two of another writer, still by the guide's words: 59 of 120 right and 14 wrong, 28 of 60 and 5 wrong: whence
 * the ways of asking. The first time with them, three lists of 60 by others: 53 right and 2 wrong, 46 and 3, 53 and 1.
 */
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { askedFor, measuresOf, NOT_ABOUT, phrasesOf } from "../src/help/asked.js";
import { guideLanguage, loadGuide, resolveGuideDir } from "../src/help/guide.js";
import { HELP_PAGES, mayRead, namesOf, type Asker } from "../src/help/pages.js";
import { PARTS } from "../src/help/parts.js";
import { findParts } from "../src/help/search.js";
import { PROVIDER, STARTERS, starterPart } from "../src/help/starters.js";
import { partOfTask, taskOf } from "../src/help/tasks.js";
import { ASKED, ASKED_LATER, type Asked } from "./consoleHelpAsked.js";
import { ASKED_BY_ANOTHER, ASKED_BY_ANOTHER_LATER, ASKED_BY_OTHERS } from "./consoleHelpAskedByOthers.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p) });
const ask = ([question, page, role, , lang = "it"]: Asked) => {
  const language = guideLanguage(lang);
  return findParts(guide, question, language, { page, who: who(role), part: starterPart(question, page, language) });
};
/** Entries that are not the name of something to do. */
const STARTS_WITH_A_QUESTION = /^(?:da dove|che cosa|where|what)/i;
const said = (row: Asked) => `${row[0]} (${row[1]}, ${row[2]})`;

/** The parts that give what a row asks for: the entry of «How to», the chapter that explains the same, or the part. */
function wanted([, , , gives, lang = "it"]: Asked): string[] {
  const language = guideLanguage(lang);
  return gives.replace("not:", "").split("/").flatMap((key) => {
    const part = PARTS[language].get(key);
    if (!part) throw new Error(`no part ${key}`);
    const task = taskOf(part);
    return task ? [part, `${language}/${task.chapter[language]}`] : [part];
  });
}

/** «near»: among the few offered when it is not sure; «beside»: others are; «unsure»: «not found»; «wrong»: another is given as the answer. */
type Verdict = "right" | "near" | "unsure" | "beside" | "wrong";
function verdict(row: Asked): Verdict {
  const { hits, others, fit, offered } = ask(row);
  if (row[3] === "none") return others || fit === "clear" ? "wrong" : fit === "none" ? "right" : "beside";
  const parts = wanted(row);
  if (row[3].startsWith("not:")) {
    if (others) return parts.includes(others.id) ? "right" : "wrong";
    return fit === "clear" ? "wrong" : fit === "none" ? "unsure" : "beside";
  }
  if (others) return "wrong";
  if (fit === "none") return "unsure";
  const place = hits.slice(0, offered).findIndex((h) => parts.includes(h.section.id));
  return fit === "clear" ? (place === 0 ? "right" : "wrong") : place >= 0 ? "near" : "beside";
}
const the = (rows: readonly Asked[], ...v: Verdict[]) => rows.filter((r) => v.includes(verdict(r))).map(said);

const OURS = [...ASKED, ...ASKED_LATER];
const BY_OTHERS = [ASKED_BY_ANOTHER, ASKED_BY_ANOTHER_LATER, ...ASKED_BY_OTHERS];
const NONE = OURS.filter((r) => r[3] === "none");

describe("questions as people ask them, without a model", () => {
  it("of what the guide has no answer to, say so and show no part", () => {
    expect(NONE.length).toBeGreaterThanOrEqual(50);
    // Whatever page is open and whoever asks: neither turns a question the guide has no answer to into one it has.
    const everywhere = NONE.flatMap(([q, page, role, gives, lang]): Asked[] => [[q, page, role, gives, lang], [q, "widgets", "owner", gives, lang], [q, "inbox", "agent", gives, lang], [q, "team", "viewer", gives, lang]]);
    expect(the(everywhere, "wrong")).toEqual([]);
    expect(the(everywhere, "beside").length / everywhere.length).toBeLessThanOrEqual(0.02);
  });

  it("about something else than the console, are told so when it is sure, and never one the guide has an answer to", () => {
    const rows = [...OURS, ...BY_OTHERS.flat()];
    const told = rows.filter((r) => ask(r).elsewhere);
    expect(told.filter((r) => r[3] !== "none").map(said)).toEqual([]);
    expect(told.length / rows.filter((r) => r[3] === "none").length).toBeGreaterThanOrEqual(0.65);
    const elsewhere = (question: string, lang: "it" | "en" | "zh" = "it", more = {}) => findParts(guide, question, guideLanguage(lang), { page: "overview", who: who("admin"), ...more }).elsewhere;
    for (const [q, lang] of [["domani piove?", "it"], ["will it rain tomorrow?", "en"], ["明天会下雨吗？", "zh"]] as const) expect(elsewhere(q, lang), q).toBe(true);
    // Whatever page is open: it says nothing of such a question.
    for (const page of HELP_PAGES) expect(elsewhere("quando scade la tari?", "it", { page: page.id, before: "Come aggiungo un sito web?" }), page.id).toBe(true);
    // With one of the console's things in it, in words the help has not, or as the next question of a conversation: only that nothing was found.
    for (const q of ["domani piove sul sito?", "xyzzy qwrtz plugh"]) expect(ask([q, "overview", "admin", ""]), q).toMatchObject({ fit: "none", elsewhere: false });
    expect(elsewhere("e domani piove?", "it", { before: "come cambio i colori della chat?" })).toBe(false);
    // The lists are of a customer's console: of the provider's own they say nothing.
    expect(elsewhere("domani piove?", "it", { who: { can: () => true, provider: true } })).toBe(false);
  });

  it("of what the person's role does not do, name what it is and who does it", () => {
    const rows = OURS.filter((r) => r[3].startsWith("not:"));
    expect(rows.length).toBeGreaterThanOrEqual(37);
    expect(the(rows, "wrong")).toEqual([]);
    expect(the(rows, "right").length).toBeGreaterThanOrEqual(rows.length - 1);
  });

  it("of what they can do, give the steps, or the entry among a few when not sure, never a wrong one as the answer", () => {
    const rows = OURS.filter((r) => r[3] !== "none" && !r[3].startsWith("not:"));
    expect(the(rows, "wrong")).toEqual([]);
    expect(the(rows, "right").length / rows.length).toBeGreaterThanOrEqual(0.88);
    expect(the(rows, "unsure", "beside").length).toBeLessThanOrEqual(2);
  });

  it("asked by someone else, are answered or found among a few, and hardly ever answered wrong", () => {
    for (const rows of BY_OTHERS) {
      const answered = rows.filter((r) => r[3] !== "none");
      expect(the(rows, "wrong").length).toBeLessThanOrEqual(rows.length / 60);
      expect(the(answered, "unsure").length).toBeLessThanOrEqual(rows.length / 30);
      expect(the(answered, "right", "near").length / answered.length).toBeGreaterThanOrEqual(0.93);
      expect(the(rows, "right").length / rows.length).toBeGreaterThanOrEqual(0.85);
    }
  });

  it("of what is for everyone, are answered for every role, also about a page not everyone opens", () => {
    for (const role of ["owner", "admin", "editor", "analyst", "agent", "viewer"] as const)
      for (const [question, key] of [["da dove comincio?", "first-steps"], ["che differenza c'è tra redattore e operatore?", "roles"], ["come cambio la password?", "password"]] as const) {
        const { others, hits } = ask([question, "account", role, ""]);
        expect([others, hits[0]?.section.id], `${question} ${role}`).toEqual([null, partOfTask(key, "it")]);
      }
  });

  it("takes a word in any of its forms, and not for another that starts like it", () => {
    // Of a source, never the chat's font; to change one is not what the word means.
    for (const q of ["come cambio il nome a una fonte?", "modificare le fonti"]) {
      const { others, hits } = ask([q, "knowledge", "editor", ""]);
      expect([others, hits[0]?.section.id], q).toEqual([null, "it/guida-amministratori#base-di-conoscenza"]);
    }
    const happy = ask(["i visitatori sono contenti?", "overview", "admin", ""]);
    expect(happy.hits.slice(0, happy.offered).map((h) => h.section.id)).not.toContain("it/integrazione-sito#content-security-policy");
    const gives = (question: string, page: string) => ask([question, page, "admin", ""]).hits[0]?.section.id;
    // «sospendo» is not «sospeso», nor «invito» «invia».
    for (const q of ["Come sospendo la chat?", "sospendere la chat", "la chat va sospesa per un mese"]) expect(gives(q, "widgets"), q).toBe(partOfTask("pause", "it"));
    for (const q of ["Come invito una persona?", "invitare una persona", "vorrei invitare delle persone"]) expect(gives(q, "overview"), q).toBe(partOfTask("colleague", "it"));
    for (const q of ["chi ha modificato l'assistente?", "chi modifica l'assistente?"]) expect(gives(q, "audit"), q).toBe(partOfTask("who", "it"));
  });

  it("of a few plain words are answered on any page, or give the choice between the two things they ask for", () => {
    const offered = (question: string, lang: "it" | "en" | "zh", page: string) => {
      const { fit, hits, offered } = ask([question, page, "owner", "", lang]);
      return `${fit} ${hits.slice(0, fit === "clear" ? 1 : offered).map((h) => h.section.id).sort().join(" ")}`;
    };
    const plainest: [keys: string, it: string, en: string, zh: string][] = [
      ["first-steps", "da dove comincio?", "where do I start?", "从哪里开始？"],
      ["roles", "chi può fare cosa?", "who can do what?", "谁能做什么？"],
      ["reply", "come rispondo a una persona", "how do I answer a person", "怎么回复别人"],
      ["office", "come creo un ufficio", "how do I create an office", "怎么创建科室"],
      ["create", "come creo un assistente", "how do I create an assistant", "怎么创建助手"],
      ["embed", "come metto la chat sul nostro sito", "how do I put the chat on my website", "怎么把聊天放到网站上"],
      ["model", "come cambio modello", "how do I change the model", "怎么换模型"],
      ["leaver", "come tolgo un collega", "how do I remove a colleague", "怎么删除同事"],
      ["password", "come cambio la password", "how do I change my password", "怎么改密码"],
      ["figures", "quanto si usa la chat", "how much is the chat used", "有多少人用聊天"],
      ["cost", "quanto abbiamo speso", "how much did we spend", "花了多少钱"],
      ["language languages", "come cambio la lingua", "how do I change the language", "怎么改语言"],
      ["logo chat-logo", "come cambio il logo", "how do I change the logo", "怎么换标志"],
      ["colors logo", "come cambio i colori", "how do I change the colors", "怎么换颜色"],
    ];
    for (const [keys, ...texts] of plainest)
      for (const [i, lang] of (["it", "en", "zh"] as const).entries()) {
        const parts = keys.split(" ").map((key) => PARTS[guideLanguage(lang)].get(key)!).sort();
        for (const page of ["overview", "audit", "channels"]) expect(offered(texts[i]!, lang, page), `${texts[i]} on ${page}`).toBe(`${parts.length > 1 ? "near" : "clear"} ${parts.join(" ")}`);
      }
    // Three things it may be; the page open says which.
    expect(offered("ho sbagliato", "it", "overview")).toBe(`near ${["correct", "resend", "undo"].map((key) => partOfTask(key, "it")).sort().join(" ")}`);
    for (const [q, page, key] of [["ho sbagliato", "assistants", "undo"], ["come cambio il logo", "settings", "logo"], ["come cambio il logo", "widgets", "chat-logo"], ["come cambio la lingua", "account", "language"]] as const)
      expect(offered(q, "it", page), `${q} on ${page}`).toBe(`clear ${partOfTask(key, "it")}`);
    // «where» or nothing for «how» is the same question.
    for (const [q, lang, keys] of [["dove cambio i colori?", "it", ["colors", "logo"]], ["cambio il logo", "it", ["logo", "chat-logo"]], ["where do I change the colors", "en", ["colors", "logo"]]] as const)
      expect(offered(q, lang, "overview"), q).toBe(`near ${keys.map((key) => partOfTask(key, lang)).sort().join(" ")}`);
    // «Here» in people's own words is known: the page open is not put before what they mean.
    expect(offered("le scritte qui sono troppo piccole", "it", "overview")).toBe(`near ${[partOfTask("size", "it"), PARTS.it.get("menu")!].sort().join(" ")}`);
    // What asks for either says nothing of a longer question: there the page open does.
    for (const [page, key] of [["settings", "logo"], ["widgets", "colors"]] as const) expect(ask(["come cambio i colori per favore?", page, "owner", ""]).hits[0]!.section.id, page).toBe(partOfTask(key, "it"));
  });

  it("of what to do with a thing of the console, are answered by what tells it, or offer it, never by another as the answer", () => {
    // The thing in the three languages, and what tells how to make it, change it, take it away and see it.
    const things: [it: string, en: string, zh: string, create: string, edit: string, remove: string, see: string][] = [
      ["un assistente", "an assistant", "助手", "create", "edit", "delete", "assistant edit create together"],
      ["un widget", "a widget", "聊天组件", "widget", "edit-chat", "delete", "preview edit-chat together"],
      ["una fonte", "a source", "来源", "website file sources", "sources", "remove", "sources read together"],
      ["un documento", "a document", "文档", "file", "update sources file", "remove", "read file"],
      ["un ufficio", "an office", "科室", "office", "offices office", "offices office", "offices office together"],
      ["un utente", "a user", "用户", "colleague", "people role", "leaver", "people colleague"],
      ["un collega", "a colleague", "同事", "colleague", "people role", "leaver", "people colleague"],
      ["una risposta rapida", "a quick reply", "快捷回复", "quick", "quick", "quick", "quick"],
      ["un modello di IA", "an AI model", "模型", "model", "models model connection", "models model", "models model"],
      ["una serie di test", "a test set", "测试集", "test quality", "quality test test-results", "quality test", "quality test-results test"],
      ["un canale", "a channel", "渠道", "channel channel-setup channels", "channels channel-setup channel", "channels channel-off", "channels channel channel-setup"],
      ["una chiave API", "an API key", "API密钥", "api-keys model", "api-keys", "api-keys", "api-keys"],
      ["un'azione", "an action", "操作", "others", "others", "others", "others"],
    ];
    const ways = {
      it: [["vorrei creare", "come faccio a creare"], ["dove si può modificare", "come faccio a modificare"], ["vorrei eliminare", "come faccio a cancellare"], ["dove trovo", "come faccio a vedere"]],
      en: [["I want to create", "how can I add"], ["where can I change", "how can I edit"], ["I want to delete", "how can I remove"], ["where can I find", "how can I open"]],
      zh: [["我想创建", "怎么新建"], ["在哪里修改", "我想编辑"], ["我想删除", "怎么删掉"], ["在哪里看", "怎么打开"]],
    };
    const got = { clear: 0, offered: 0 };
    const other: string[] = [];
    for (const [i, lang] of (["it", "en", "zh"] as const).entries())
      for (const thing of things)
        for (const [verb, starts] of ways[lang].entries())
          for (const start of starts) {
            const question = `${start}${lang === "zh" ? "" : " "}${thing[i]}`;
            const right = (thing[3 + verb] as string).split(" ").map((key) => PARTS[guideLanguage(lang)].get(key)!);
            const { fit, hits, offered } = ask([question, "overview", "owner", "", lang]);
            const at = hits.slice(0, fit === "clear" ? 1 : offered).findIndex((h) => right.includes(h.section.id));
            if (at < 0) other.push(`${fit} ${question}`);
            else got[fit === "clear" ? "clear" : "offered"]++;
          }
    expect(other.filter((q) => q.startsWith("clear"))).toEqual([]);
    expect(other.length, other.join("; ")).toBeLessThanOrEqual(3);
    expect(got.clear).toBeGreaterThan(got.offered * 2);
    // Of a thing the console has no button for, not what the word means, nor what goes wrong with it.
    for (const q of ["come cambio ufficio?", "come attivo ufficio?", "come cambio richiesta?", "come modifico conversazione?", "come attivo conversazione?"]) {
      const { fit, hits, offered } = ask([q, "overview", "owner", ""]);
      const given = hits.slice(0, fit === "clear" ? 1 : offered).map((h) => h.section.id);
      for (const part of [PARTS.it.get("together")!, PARTS.it.get("words")!, "it/problemi-e-soluzioni"]) expect(given, q).not.toContain(part);
    }
    // Unless nothing else speaks of it.
    const only = ask(["come cambio Full immersion?", "overview", "owner", ""]);
    expect([only.fit === "none", only.hits[0]!.section.id]).toEqual([false, "it/problemi-e-soluzioni#non-mi-arrivano-le-notifiche"]);
  }, 90_000);

  it("put as an entry's own name after «how do I», are that entry", () => {
    for (const lang of ["it", "en"] as const) {
      const ways = { it: ["come faccio a", "come si fa a", "vorrei", "dobbiamo"], en: ["how do I", "how can we", "I want to", "how to"] }[lang];
      const tasks = guide.sections[lang].filter((s) => taskOf(s.id) && !STARTS_WITH_A_QUESTION.test(s.path.at(-1)!));
      expect(tasks.length).toBeGreaterThan(40);
      const other = tasks.flatMap((s) => ways.map((way) => ({ s, q: `${way} ${s.path.at(-1)!.replace(/^./, (c) => c.toLowerCase())}?` }))).filter(({ s, q }) => {
        const { fit, hits } = ask([q, "overview", "owner", "", lang]);
        return fit !== "clear" || hits[0]!.section.id !== s.id;
      });
      expect(other.map(({ q }) => q), lang).toEqual([]);
    }
  });

  it("that are not surely one thing, get the parts whose own words say it too", () => {
    const given = (question: string, page: string) => {
      const { fit, hits, offered } = ask([question, page, "admin", ""]);
      return { fit, parts: hits.slice(0, fit === "clear" ? 1 : offered).map((h) => h.section.id) };
    };
    // People's ways of asking say how to see what was read, the guide how to have it read again: the choice.
    const old = given("ha letto una pagina vecchia", "knowledge");
    expect(old.fit).toBe("near");
    for (const part of [partOfTask("update", "it"), "it/guida-amministratori#controllare-che-cosa-è-stato-letto"]) expect(old.parts).toContain(part);
    expect(given("a cosa serve il test", "evals")).toEqual({ fit: "clear", parts: ["it/guida-amministratori#test-di-qualità"] });
  });

  it("about a thing on the screen by the name it has there, are answered by the parts that speak of it", () => {
    const named = (lang: "it" | "en") => {
      const sections = guide.sections[lang].filter((s) => mayRead(lang, s, who("owner")));
      const names = new Set(sections.flatMap((s) => [...s.content.matchAll(/\*\*(\p{Lu}[^*\n→]{2,60})\*\*/gu)].map((m) => m[1]!)));
      return [...names].map((name) => ({ name, parts: sections.filter((s) => s.content.includes(`**${name}**`)).map((s) => s.id) })).filter((x) => x.parts.length <= 5);
    };
    for (const [lang, ways] of [["it", ["dove trovo", "a cosa serve il pulsante"]], ["en", ["where is", "what is"]]] as const) {
      const all = named(lang).map((x, i) => ({ ...x, q: `${ways[i % ways.length]} ${x.name}?` }));
      expect(all.length).toBeGreaterThan(500);
      const missed: string[] = [];
      const unsaid: string[] = [];
      for (const { q, parts, name } of all) {
        const { fit, hits, offered } = ask([q, "account", "owner", "", lang]);
        if (!hits.slice(0, fit === "clear" ? 1 : offered).some((h) => parts.includes(h.section.id))) missed.push(q);
        else if (fit === "clear" && hits[0]!.lead && !name.includes("…") && !hits[0]!.lead.includes(name)) unsaid.push(q);
      }
      // The rest are the names of a page or of a part, and what a way of asking says better.
      expect(missed.length / all.length, lang).toBeLessThan(0.04);
      // What is shown first says the name, as the screen writes it, but for one or two.
      expect(unsaid.length / all.length, `${lang}: ${unsaid.join(", ")}`).toBeLessThan(0.003);
    }
    const given = (...row: Asked) => {
      const { fit, hits, offered } = ask(row);
      return [fit, ...hits.slice(0, fit === "clear" ? 1 : offered).map((h) => h.section.id.split("#")[1])];
    };
    // One part explains it: the answer. A past conversation is a history too, so where it is may be either.
    expect(given("A cosa serve la Cronologia?", "assistants", "admin", "")).toEqual(["clear", "annullare-una-modifica"]);
    expect(given("Dove trovo la Cronologia?", "assistants", "admin", "")).toEqual(["near", "annullare-una-modifica", "trovare-e-leggere-una-conversazione"]);
    // Said in many parts: those that explain it, and the page open's.
    expect(given("What is the Resume button for?", "widgets", "admin", "", "en").slice(0, 2)).toEqual(["near", "pause-the-chat"]);
    expect(given("A cosa serve Modifica?", "assistants", "admin", "").slice(0, 2)).toEqual(["near", "modificare-un-assistente"]);
    expect(given("A cosa serve Prova?", "assistants", "admin", "").slice(0, 3)).toEqual(["near", "sostituire-una-chiave-provare-un-modello", "provare-una-modifica-prima-di-salvarla"]);
    // How something stands is said without a capital («non riuscita»); a word that is only stressed is no name by itself.
    expect(given("che cosa significa non riuscita", "knowledge", "admin", "")).toEqual(["clear", "una-fonte-non-si-aggiorna-o-mancano-delle-pagine"]);
    expect(given("what does failed mean", "knowledge", "admin", "", "en")).toEqual(["clear", "a-source-is-not-updating-or-misses-pages"]);
    expect(given("subito", "overview", "admin", "")[0]).toBe("near");
    // Of the parts that speak of it, those the role may read.
    expect(given("A cosa serve Invita?", "inbox", "agent", "")).toEqual(["clear", "primi-passi-dopo-linstallazione"]);
    expect(ask(["A cosa serve Configurazione rapida?", "inbox", "agent", ""])).toMatchObject({ fit: "near", others: null });
    // A name alone, or what to do with it, when it is surely one of the things people ask: that one.
    expect(given("whatsapp", "channels", "admin", "")).toEqual(["clear", "collegare-whatsapp-o-telegram"]);
    expect(given("Come cambio modello?", "overview", "admin", "")).toEqual(["clear", "collegare-un-modello-di-ia-come-chatgpt-o-claude"]);
  }, 90_000);

  it("of what to do with a thing its chapter explains, get first the chapter's lines that say it", () => {
    const first = (question: string, lang: "it" | "en") => ask([question, "overview", "owner", "", lang]).hits[0]!.lead;
    for (const [question, lang, says] of [
      ["come elimino un canale?", "it", "Per modificare un canale premi **Configura**"],
      ["come modifico un modello?", "it", "Per modificare un modello collegato premi **Modifica** (la matita)"],
      ["come elimino un ufficio?", "it", "Per modificare un ufficio premi **Modifica**"],
      ["how do I delete an API key?", "en", "To delete an API key, press **Revoke**"],
      ["how do I edit a test set?", "en", "To edit or delete a test set, press **Open**"],
    ] as const) expect(first(question, lang).startsWith(says), question).toBe(true);
    // The row whose name in bold holds most of the question; a name of one word of it is no sign.
    for (const [question, lang, says] of [
      ["come aggiungo dei link nella schermata iniziale?", "it", "**Link nella schermata iniziale**"],
      ["usa un codice di recupero", "it", "**Ha perso il telefono o la passkey**"],
      ["how do I add a language to the chat?", "en", "Press **+ Add a language**"],
      ["how do I see a source?", "en", "It holds the sources"],
    ] as const) expect(first(question, lang).startsWith(says), question).toBe(true);
    // Asked for what the heading names, its first lines.
    expect(first("orari degli operatori", "it").startsWith("Per modificare")).toBe(false);
    expect(first("a che cosa servono i canali?", "it").startsWith("In **Messaggistica**")).toBe(true);
  });

  it("offered by the help on one page, are answered by the same part when typed on another", () => {
    for (const s of STARTERS.filter((x) => x.page !== PROVIDER && x.page !== "*")) {
      for (const [lang, text] of Object.entries(s.text)) {
        const language = guideLanguage(lang);
        const parts = new Set(STARTERS.filter((x) => x.page !== PROVIDER && Object.values(x.text).includes(text)).map((x) => x.part[language]));
        const page = s.page === "account" ? "overview" : "account";
        // The same words of two pages' figures: of neither, elsewhere.
        expect(starterPart(text, page, language), `${text} on ${page}`).toBe(parts.size === 1 ? s.part[language] : null);
      }
    }
    // The provider's own are for its staff alone.
    expect(starterPart("Come sospendo un cliente?", "account", "it")).toBeNull();
  });

  it("in a word or two, mistyped or in the other language, are understood; an entry and its chapter are one answer", () => {
    const gives = (question: string, lang: "it" | "en" = "it") => {
      const { fit, hits } = ask([question, "overview", "admin", "", lang]);
      return `${fit} ${hits[0]?.section.id}`;
    };
    // The steps and the chapter that says more of them are both likely: together they are sure.
    expect(gives("sospendi")).toBe(`clear ${partOfTask("pause", "it")}`);
    expect(gives("e-mail to the office", "en")).toBe(`clear ${partOfTask("waiting", "en")}`);
    // A letter too few, two swapped, one too many, another one.
    for (const q of ["agiungere un colega", "aggiugnere un collega", "aggiungere un colllega", "aggiumgere un collega"]) expect(gives(q), q).toBe(`clear ${partOfTask("colleague", "it")}`);
    expect(gives("carciare un pdf")).toBe(`clear ${partOfTask("file", "it")}`);
    expect(gives("add coleague", "en")).toBe(`clear ${partOfTask("colleague", "en")}`);
    // Of the words a slip away, the most used one; a short word of something else («lago», «logo») stays itself.
    expect(gives("aggiorare il sito")).toBe(`clear ${partOfTask("update", "it")}`);
    expect(ask(["il lago è balneabile?", "overview", "admin", ""]).fit).toBe("none");
    // An Italian console asked in English, and the other way round.
    expect(gives("how do I upload a document")).toBe(`clear ${partOfTask("file", "it")}`);
    expect(gives("come aggiungo un collega", "en")).toBe(`clear ${partOfTask("colleague", "en")}`);
  });

  it("that are only a name, or where it is, open what has that name: a page as the menu calls it, or a heading", () => {
    const pages = new Set(HELP_PAGES.flatMap((p) => ["it", "en"].flatMap((l) => namesOf(p, l))));
    for (const lang of ["it", "en"] as const) {
      const titles = [...PARTS[lang].values()].map((id) => ({ id, title: guide.sections[lang].find((s) => s.id === id)!.path.at(-1) ?? "" })).filter((x) => x.title && !pages.has(x.title));
      const once = titles.filter((x) => titles.filter((y) => y.title === x.title).length === 1);
      expect(once.length).toBeGreaterThan(120);
      const other = once.filter(({ id, title }) => {
        const { fit, hits } = ask([title, "overview", "admin", "", lang]);
        // A chapter by itself, or the steps it says more of.
        const task = taskOf(hits[0]?.section.id ?? "");
        return fit !== "clear" || (hits[0]!.section.id !== id && `${lang}/${task?.chapter[lang]}` !== id);
      });
      expect(other, lang).toEqual([]);
    }
    const gives = (question: string, lang: "it" | "en" | "zh" = "it", role: Role = "admin") => {
      const { fit, hits, others } = ask([question, "overview", role, "", lang]);
      return others ? `not for the role: ${others.id}` : `${fit} ${hits[0]?.section.id}`;
    };
    for (const q of ["Impostazioni", "dove sono le impostazioni?", "vai alle impostazioni", "come si apre la pagina Impostazioni?"]) expect(gives(q), q).toBe("clear it/guida-amministratori#impostazioni");
    // By the name it had before too, and in Chinese by the menu's.
    for (const q of ["Canali", "dove trovo la messaggistica?"]) expect(gives(q), q).toBe("clear it/guida-amministratori#messaggistica");
    expect(gives("where are the settings", "en")).toBe("clear en/admin-guide#settings");
    expect(gives("知识库在哪里？", "zh")).toBe("clear en/admin-guide#knowledge");
    expect(gives("dov'è il registro delle attività?", "it", "agent")).toBe("not for the role: it/guida-amministratori#registro-delle-attività");
    // A chapter that one entry of «How to» is about gives its steps, one that several are about itself; a heading of two chapters, a choice.
    expect(gives("Leggere una conversazione")).toBe(`clear ${partOfTask("find", "it")}`);
    expect(gives("Gestire le persone")).toBe("clear it/guida-amministratori#gestire-le-persone");
    expect(gives("Prima di cominciare")).toMatch(/^near /);
    // More than its name: not what the page is for.
    for (const q of ["le conversazioni non funzionano", "chi può usare i widget?"]) expect(gives(q), q).not.toMatch(/^clear it\/guida-amministratori#(?:conversazioni|widget)$/);
  });

  it("told as a story that ends in who it was, are the log's; a greeting is nothing", () => {
    const gives = (question: string, lang: "it" | "en" = "it") => ask([question, "assistants", "admin", "", lang]).hits[0]?.section.id;
    for (const q of ["ieri hanno tolto una fonte, vorrei sapere chi è stato", "Il saluto è stato modificato: chi l'ha fatto?", "hanno cambiato i colori della chat e voglio capire chi"]) expect(gives(q), q).toBe(partOfTask("who", "it"));
    for (const q of ["a source was deleted this morning, who did it?", "Somebody edited the greeting and I need to find out who"]) expect(gives(q, "en"), q).toBe(partOfTask("who", "en"));
    // Who, but not who changed something.
    for (const q of ["un cittadino ha scritto e voglio sapere chi è", "chi è stato in ferie ad agosto?"]) expect(gives(q), q).not.toBe(partOfTask("who", "it"));
    for (const q of ["ciao, come va?", "buongiorno, come stai", "good morning, how are you?"]) expect(ask([q, "assistants", "admin", "", q.startsWith("good") ? "en" : "it"]), q).toMatchObject({ fit: "none", others: null });
  });
});

describe("words that make it another question", () => {
  const first = (question: string, page = "overview", role: Role = "admin", lang = "it") => {
    const { fit, hits } = ask([question, page, role, "", lang]);
    return fit === "clear" ? hits[0]!.section.id : fit;
  };

  it("who may do or see a thing: the roles, not how to do it", () => {
    for (const [q, lang] of [["chi può vedere le conversazioni", "it"], ["Chi può rispondere alle richieste?", "it"], ["vorrei sapere chi legge le conversazioni", "it"], ["chi può cambiare i colori della chat", "it"], ["who can see the conversations", "en"], ["谁可以看对话", "zh"]] as const)
      for (const role of ["admin", "agent"] as const) expect(first(q, "conversations", role, lang), q).toBe(partOfTask("roles", guideLanguage(lang)));
    // The part that says it by itself, whoever uses the chat, somebody to turn to, another matter.
    expect(first("chi può cancellare un assistente?")).toBe(partOfTask("delete", "it"));
    expect(first("chi vede le risposte rapide", "replies", "agent")).toBe(partOfTask("quick", "it"));
    for (const q of ["chi può usare la chat", "chi può aiutarmi", "chi può accedere al bonus affitti", "Come vedo una conversazione?"]) expect(first(q), q).not.toBe(partOfTask("roles", "it"));
  });

  it("out of hours, a slow computer, a limit, a video, another site: never surely what is asked with nearly the same words", () => {
    for (const [q, page, key] of [
      ["bloccare l'accesso fuori orario ai dipendenti", "team", "leaver"], ["bloccare l'accesso ai dipendenti nel weekend", "team", "leaver"],
      ["il pc è lento, chi chiamo?", "knowledge", "slow"], ["spendiamo troppo, voglio mettere un tetto", "overview", "cost"],
      ["mettere un video nella chat", "widgets", "chat-logo"], ["mettere la chat su facebook", "widgets", "embed"],
      ["mettere una scadenza a un documento", "knowledge", "file"], ["cambiare il titolo della richiesta", "inbox", "rename"], ["quanti anni hanno le persone che scrivono", "insights", "figures"],
    ] as const) expect(first(q, page), `${q}: ${key}`).toMatch(/^(?:near|none)$/);
    // Nor is what would take a colleague's access away offered for the first.
    expect(ask(["bloccare l'accesso fuori orario ai dipendenti", "team", "admin", ""]).hits.map((h) => h.section.id)).not.toContain(partOfTask("leaver", "it"));
    // Without them it is.
    for (const [q, page, key] of [["bloccare l'accesso a un collega andato via", "team", "leaver"], ["quanto spendiamo", "overview", "cost"], ["mettere il nostro logo nella chat", "widgets", "chat-logo"], ["mettere la chat sul sito", "widgets", "embed"], ["caricare un documento", "knowledge", "file"]] as const)
      expect(first(q, page), q).toBe(partOfTask(key, "it"));
    expect(ask(["le risposte sono lente anche da un altro computer", "overview", "admin", ""]).hits[0]!.section.id).toBe("it/problemi-e-soluzioni#risposte-lente");
    // One of the ways of asking itself is never held for another thing.
    for (const [q, lang, key] of [["togliere una persona dal team", "it", "leaver"], ["delete a person from the team", "en", "leaver"], ["深色模式的聊天", "zh", "style"]] as const)
      expect(findParts(guide, q, lang === "it" ? "it" : "en", { page: "overview", who: { can: (p) => ROLE_PERMISSIONS.admin.includes(p) } }).hits[0]?.section.id, q).toBe(partOfTask(key, lang === "it" ? "it" : "en"));
  });
});

describe("a time of the clock", () => {
  const find = (question: string, page: string, lang: "it" | "en" = "it") => findParts(guide, question, lang, { page, who: { can: (p) => ROLE_PERMISSIONS.admin.includes(p) } });

  it("is asked of an office, not of the console, but on the page of the hours", () => {
    for (const [question, lang] of [["a che ora apre l'ufficio", "it"], ["a che ora chiudiamo oggi", "it"], ["what time does the office close", "en"]] as const) expect(find(question, "inbox", lang), question).toMatchObject({ fit: "none", others: null });
    expect(find("a che ora chiudiamo oggi", "hours").hits[0]!.section.id).toBe(partOfTask("hours", "it"));
    expect(find("a che ora chiude la piscina", "hours").fit).toBe("none");
  });
});

describe("the ways of asking (data/help)", () => {
  const LANGS = ["it", "en", "zh"] as const;
  const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

  it("are written for each thing the help explains, in every language of the console, and for nothing else", () => {
    for (const lang of LANGS) {
      const phrases = phrasesOf(lang);
      const known = PARTS[guideLanguage(lang)];
      expect([...phrases.keys()].filter((k) => k !== NOT_ABOUT && !known.has(k)), lang).toEqual([]);
      for (const [key, part] of known) expect(phrases.get(key)?.length ?? 0, `${lang} ${key} ${part}`).toBeGreaterThanOrEqual(taskOf(part) ? 15 : 4);
      expect(phrases.get(NOT_ABOUT)!.length, lang).toBeGreaterThanOrEqual(100);
      for (const [key, list] of phrases) expect(list.map(plain).filter((q, i, all) => !q || all.indexOf(q) !== i), `${lang} ${key}`).toEqual([]);
      // The same words in two lists ask for either, and both are offered: only a few do, and never one of something else.
      const all = [...phrases.values()].flat().map(plain);
      const twice = all.filter((q, i) => all.indexOf(q) !== i);
      expect(twice.length, lang).toBeLessThanOrEqual(20);
      expect(phrases.get(NOT_ABOUT)!.map(plain).filter((q) => twice.includes(q)), lang).toEqual([]);
    }
  });

  it("name parts that the guide has", () => {
    for (const lang of ["it", "en"] as const) {
      const ids = new Set(guide.sections[lang].map((s) => s.id));
      expect([...PARTS[lang].values()].filter((id) => !ids.has(id))).toEqual([]);
    }
  });

  it("have none of the questions they are measured with", () => {
    const asked = new Set([...OURS, ...BY_OTHERS.flat()].filter((r) => plain(r[0]).split(" ").length > 3).map((r) => plain(r[0])));
    for (const lang of LANGS) expect([...phrasesOf(lang).values()].flat().filter((q) => asked.has(plain(q))), lang).toEqual([]);
  });

  it("say nothing of a question most of whose words are in none of them", () => {
    expect(measuresOf("xyzzy qwrtz plugh", "en")).toEqual([]);
    expect(askedFor("xyzzy qwrtz plugh", "en", "en")).toEqual([]);
    expect(askedFor("how xyzzy qwrtz plugh vrumf", "en", "en")).toEqual([]);
    expect(askedFor("", "it", "it")).toEqual([]);
  });

  it("of some words, are what they are written for word for word: adding one is enough to have it understood", () => {
    for (const lang of ["it", "en", "zh"] as const) {
      const guide = lang === "it" ? "it" : "en";
      const all = [...phrasesOf(lang).values()].flat();
      for (const [key, phrases] of phrasesOf(lang)) {
        const long = phrases.find((x) => all.indexOf(x) === all.lastIndexOf(x) && (lang === "zh" ? /^\p{Script=Han}{6,}$/u.test(x) : x.split(" ").length > 4))!;
        expect(askedFor(long, lang, guide).map((x) => [x.key, x.p]), long).toEqual([[key, 1]]);
      }
    }
    // In two lists, it asks for either, and says of no other question which.
    expect(askedFor("come cambio il logo?", "it", "it").map((x) => [x.key, x.p]).sort()).toEqual([["chat-logo", 0.5], ["logo", 0.5]]);
    // Two words may mean more than one thing.
    expect(askedFor("cambiare logo", "it", "it").length).toBeGreaterThan(1);
  });

  it("make together how likely each thing is, and what else speaks for one breaks a tie", () => {
    const likely = askedFor("cambiare i colori", "it", "it");
    expect(likely.reduce((x, y) => x + y.p, 0)).toBeCloseTo(1, 6);
    expect(likely.map((x) => x.p)).toEqual(likely.map((x) => x.p).sort((x, y) => y - x));
    const colors = partOfTask("colors", "it");
    const logo = partOfTask("logo", "it");
    const p = (part: string, more: (part: string) => number) => askedFor("cambiare i colori", "it", "it", more).find((x) => x.part === part)!.p;
    expect(p(logo, (x) => (x === logo ? 1 : 0))).toBeGreaterThan(p(logo, () => 0));
    expect(p(colors, (x) => (x === logo ? 1 : 0))).toBeLessThan(p(colors, () => 0));
  });
});
