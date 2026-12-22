/**
 * A widget's answer languages and an assistant's form of address in answers (1.0.47 settings, applied in 1.0.55):
 * what the model is told, the «I answer only in …» note once per conversation, the «Official text in …» line, the
 * server's own texts in the polite form, follow-ups, texts of runs that ended without their executor, the public
 * config's languages and a PDF's page in citations. Unit tests, then runs against Postgres (TEST_DATABASE_URL; the
 * schema is dropped and recreated) with a model that records what it is asked.
 */
import type { AnswerLanguages, Citation } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { pdfPageHeading } from "../src/knowledge/chunk.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { localizedDefault, messages, selfTranslatingTexts } from "../src/i18n/messages.js";
import { withPageNames } from "../src/i18n/phrases.js";
import { publicTexts } from "../src/i18n/versions.js";
import { createLogger } from "../src/lib/log.js";
import { piiPlaceholderIn } from "../src/lib/pii.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { suggestFollowUps } from "../src/runs/assist.js";
import { lostRunMessage, pausedRunMessage } from "../src/runs/executor.js";
import { buildSystemPrompt, buildUserTurn, withAnswerLanguage } from "../src/runs/prompt.js";
import { officialTextLines, spokenLanguage, withoutServerLines } from "../src/runs/runLanguage.js";
import { handoffResult, proposalResult } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";
const GERMAN = "Wann ist das Meldeamt am Montag geöffnet und welche Unterlagen brauche ich?";
const ITALIAN_PAGE =
  "L'Ufficio Anagrafe rilascia i certificati di residenza e la carta d'identità elettronica, su appuntamento. " +
  "Orari di apertura dello sportello: lunedì dalle 8:30 alle 12:30 e dalle 14:30 alle 16:30, martedì e giovedì dalle 8:30 alle 12:30.";
const list = (codes: string[], sourceNote = false): AnswerLanguages => ({ mode: "list", list: codes, sourceNote });
const visitor = (sourceNote = false): AnswerLanguages => ({ mode: "visitor", list: [], sourceNote });

describe("what the model is told (unit)", () => {
  const base = { assistantName: "Comune", instructions: "", groundedOnly: true };

  it("keeps the prompt of a widget in visitor mode as it was, and gives a list its own rule", () => {
    const before = buildSystemPrompt(base);
    expect(buildSystemPrompt({ ...base, languages: undefined })).toBe(before);
    expect(buildSystemPrompt({ ...base, languages: [] })).toBe(before);
    expect(before).toContain("Answer in the same language as the user's latest message");
    const one = buildSystemPrompt({ ...base, languages: ["Italian"] });
    expect(one).toContain("- Answer only in Italian, whatever language the user writes in.");
    expect(one).not.toContain("Answer in the same language as the user's latest message");
    expect(buildSystemPrompt({ ...base, languages: ["Italian", "German", "English"] })).toContain("- Answer only in Italian, German or English, never in another language");
    // The rest of the rules stays as it was.
    expect(one.replace(/^- Answer only in Italian[^\n]*\n/m, "")).toBe(before.replace(/^- Answer in the same language[^\n]*\n/m, ""));
  });

  it("says the chosen language after the question and after a tool's result, without calling it the question's", () => {
    const turn = (answerIn: Parameters<typeof buildUserTurn>[0]["answerIn"]) => buildUserTurn({ question: "Wo?" as never, sources: [], context: undefined, answerIn });
    expect(turn("German")).toMatch(/\(Answer in German, the language of the question\.\)$/);
    expect(turn({ chosen: "Italian" })).toMatch(/\n\(Answer in Italian\.\)$/);
    expect(withAnswerLanguage("found", { chosen: "Italian" })).toBe("found\n\n(Answer in Italian.)");
    expect(withAnswerLanguage("found", "German")).toBe("found\n\n(Answer in German, the language of the question.)");
    expect(proposalResult({ chosen: "Italian" })).toContain("answer only that, in Italian.");
    expect(proposalResult("German")).toContain("in German, the language of their question.");
    expect(handoffResult({ message: "Inviata", url: null }, { chosen: "Italian" })).not.toContain("the language of their question");
  });

  it("asks for follow-up questions in the chosen language", async () => {
    const asked: string[] = [];
    const models = { complete: async (_alias: string, p: { system: string }) => (asked.push(p.system), "Quali documenti servono?"), helperTimeouts: { suggestionsMs: 1000 } } as never;
    const sources = [{ index: 1, chunkId: "c", documentId: "d", title: "Anagrafe", url: null, heading: null, content: ITALIAN_PAGE }];
    await suggestFollowUps(models, { alias: "x", question: GERMAN, answer: "Lunedì 8:30 [1].", sources, language: "Italian" });
    await suggestFollowUps(models, { alias: "x", question: GERMAN, answer: "Montag 8:30 [1].", sources });
    expect(asked[0]).toContain("Write each in Italian, the language of the answer, from the visitor's point of view");
    expect(asked[1]).toContain("Write each in the same language as the visitor's question, from the visitor's point of view");
  });
});

describe("texts in the language and form of address (unit)", () => {
  it("keeps a team's own text in another form of address as the team wrote it, in every language", () => {
    // Lei rewrites of the built-in defaults, as a public office may have saved them.
    const handoff = "Ho inoltrato la sua richiesta a un operatore. Le risponderemo il prima possibile.";
    const refusal = "Mi dispiace, non posso aiutarla con questa richiesta. Posso esserle utile in altro modo?";
    for (const language of ["it", "de", "en"])
      for (const address of ["default", "formal", "informal"] as const) {
        expect(localizedDefault(handoff, language, "handoff", address), `${language} ${address}`).toBe(handoff);
        expect(localizedDefault(refusal, language, "guardrailRefusal", address), `${language} ${address}`).toBe(refusal);
      }
    expect(selfTranslatingTexts("handoff")).not.toContain(handoff);
    expect(selfTranslatingTexts("guardrailRefusal")).not.toContain(refusal);
    // A default that shipped still reaches each visitor in their language.
    expect(localizedDefault(LANGUAGE_FILES.en.messages.handoff, "it", "handoff", "formal")).toBe(LANGUAGE_FILES.it.messages.handoff);
    // The Italian texts visitors read are one text for both forms of address; only the take-over greeting has its own.
    // The channel lines still have a polite layer of their own, removed in a follow-up: compared without them for now.
    const { takeoverGreeting: lei, channel: _formalChannel, ...formal } = messages("it", "formal");
    const { takeoverGreeting: tu, channel: _usualChannel, ...usual } = messages("it");
    expect(formal).toEqual(usual);
    expect(lei).not.toBe(tu);
  });

  it("appends texts to an answer that address nobody, so they fit either form of address", () => {
    const second: Record<string, RegExp> = {
      de: /\b(Sie|Ihnen|Ihre?|du|dich|dir|dein\w*|Formulieren)\b/,
      fr: /\b(vous|votre|vos|tu|te|ton|ta|tes|essayez|contactez)\b/i,
      ro: /\b(vă|dumneavoastră|încercați|adresați|puteți|poți|te)\b/i,
      es: /\b(puedes|prueba|contacta|tu|te|usted|le)\b/i,
      pt: /\b(você|tente|entre|seu|sua|pode ler)\b/i,
      sl: /\b(vam|vas|vaju|preberete|poskusite|obrnite)\b/i,
      sq: /(t'ju|\bju\b|provoni|lexoni|drejtojuni)/i,
      ar: /يمكنك|إليك|لديك/,
      uk: /(Спробуйте|зверніться|\sвам\s|\sвас\s)/,
      it: /\b(ti|tuo|tua|tuoi|puoi|vuoi|prova|riprova|rivolgiti|provi|riprovi|si rivolga|scrivi|chiedi|invia)\b/i,
    };
    for (const [l, words] of Object.entries(second)) {
      const m = LANGUAGE_FILES[l as keyof typeof LANGUAGE_FILES].messages;
      for (const key of ["refusal", "extractiveNothing", "lawNotRead", "lawNotReadLink"] as const) expect(m[key], `${l} ${key}`).not.toMatch(words);
      // A public administration's wording of the same texts (sector, 1.0.55) too.
      const own = LANGUAGE_FILES[l as keyof typeof LANGUAGE_FILES].publicSector.extractiveNothing;
      if (own) expect(own, `${l} publicSector.extractiveNothing`).not.toMatch(words);
    }
    // Italian (1.0.55): every text visitors read addresses nobody, whatever the form of address; the take-over greeting is
    // written by the person, in the team's form.
    const it = LANGUAGE_FILES.it.messages;
    const visitors = { ...it, takeoverGreeting: "", filesOnly: "", draftPlaceholder: "", draftNeedsModel: "", draftNoVisitor: "", draftNothingNew: "" };
    const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
    for (const [key, value] of Object.entries(visitors)) if (!key.startsWith("draft")) for (const text of strings(value)) expect(text, `it ${key}`).not.toMatch(second.it!);
    for (const text of strings(LANGUAGE_FILES.it.publicSector)) expect(text, "it publicSector").not.toMatch(second.it!);
  });

  it("catches placeholders a model translated, short and owned, and leaves ordinary words alone", () => {
    const caught: [string, string][] = [
      ["[Telefon]", "[phone]"], ["[Handy]", "[phone]"], ["[Ihre E-Mail-Adresse]", "[email]"], ["[Ihre Telefonnummer]", "[phone]"],
      ["[votre adresse e-mail]", "[email]"], ["[courriel]", "[email]"], ["[correo]", "[email]"], ["[su correo electrónico]", "[email]"],
      ["[móvil]", "[phone]"], ["[tu teléfono]", "[phone]"], ["[seu telefone]", "[phone]"], ["[telemóvel]", "[phone]"],
      ["[手机号]", "[phone]"], ["[电话]", "[phone]"], ["[手机]", "[phone]"], ["[邮箱]", "[email]"], ["[您的电话号码]", "[phone]"], ["[电子邮件地址]", "[email]"],
    ];
    for (const [value, hit] of caught) expect(piiPlaceholderIn({ to: value }), value).toBe(hit);
    for (const value of ["[Su consulta]", "[Ihr Antrag]", "[Ton avis]", "[Mail merge]", "[T-Mobile]", "[portable charger]", "[电话会议]", "[手机银行]", "[Telefono Azzurro]", "[tonnage]", "[Susan]"])
      expect(piiPlaceholderIn({ to: value }), value).toBeNull();
  });

  it("takes a label before the detail itself for a label, and a label alone for a placeholder", () => {
    for (const value of ["【电话】010-12345678", "【手机】13812345678", "【邮箱】info@example.org", "【電話】03-1234-5678", "【電話番号】03-1234-5678", "【联系电话】0471-123456", "[Telefon] +49 30 1234567", "[email]: info@example.org", "【电话】0612 3456", "[Telefono] 06 - 1234 - 5678", "【电话】0471 - 997111", "[phone]: 06   1234   5678", "[phone]: (+39) 06 1234 5678"])
      expect(piiPlaceholderIn({ contact: value }), value).toBeNull();
    for (const [value, hit] of [["【电话】", "[phone]"], ["[Telefon]", "[phone]"], ["[邮箱] 请联系", "[email]"], ["Chiamare [telefono] entro le 12", "[phone]"], ["[phone] 12", "[phone]"], ["【电话】06 1234", "[phone]"], ["【电话】0612 345", "[phone]"], ["Richiamare [phone] 22/12/2026", "[phone]"], ["[phone] 2026-12-22 10.30", "[phone]"], ["[phone]: [phone]", "[phone]"]] as const)
      expect(piiPlaceholderIn({ contact: value }), value).toBe(hit);
  });

  it("ends a lost or paused run in the widget's answer language", () => {
    const ended = { question: GERMAN, locale: "it-IT", default_locale: "it" };
    expect(lostRunMessage(ended)).toBe(LANGUAGE_FILES.de.messages.failed.executor_lost);
    expect(lostRunMessage({ ...ended, answer_languages: ["it"] })).toBe(LANGUAGE_FILES.it.messages.failed.executor_lost);
    expect(lostRunMessage({ ...ended, answer_languages: ["it"], address: "formal" })).toBe(LANGUAGE_FILES.it.messages.failed.executor_lost);
    expect(pausedRunMessage({ ...ended, answer_languages: ["it"], address: "formal" })).toBe(LANGUAGE_FILES.it.messages.paused);
  });

  it("reads an earlier answer back to the model without the lines the server added to it", () => {
    const answer = "Lo sportello apre lunedì alle 8:30 [1].";
    expect(withoutServerLines(`_Ich antworte nur auf Italienisch._\n\n${answer}`)).toBe(answer);
    expect(withoutServerLines(`${answer}\n\n_Testo ufficiale in tedesco: [2]_\n\n_Testo ufficiale in inglese: [3][4]_`)).toBe(answer);
    expect(withoutServerLines(`_我只用意大利语回答。_\n\n${answer}\n\n_[2]的官方原文为德语。_`)).toBe(answer);
    // The model's own italics stay.
    expect(withoutServerLines(`_Nota bene:_ ${answer}`)).toBe(`_Nota bene:_ ${answer}`);
    expect(withoutServerLines(`${answer}\n\n_Aggiornato a marzo._`)).toBe(`${answer}\n\n_Aggiornato a marzo._`);
  });

  it("gives texts outside an answer (handoff, draft) in a listed language", () => {
    expect(spokenLanguage(null, [GERMAN], ["it-IT", "it"])).toEqual({ language: "de", found: "de" });
    expect(spokenLanguage(visitor(), [GERMAN], ["it-IT", "it"])).toEqual({ language: "de", found: "de" });
    expect(spokenLanguage(list(["it"]), [GERMAN], ["it-IT", "it"])).toEqual({ language: "it", found: "it" });
    expect(spokenLanguage(list(["it", "de"]), [GERMAN], ["it-IT", "it"])).toEqual({ language: "de", found: "de" });
  });

  it("names a PDF's page in the visitor's language in citation titles and quoted headings", () => {
    const page = pdfPageHeading(4);
    expect(withPageNames(`Regolamento › ${page}`, "it")).toBe("Regolamento › Pagina 4");
    expect(withPageNames(`Regolamento › ${page} · example.org`, "de")).toBe("Regolamento › Seite 4 · example.org");
    expect(withPageNames(page, "zh")).toBe("第4页");
    expect(withPageNames(`Regolamento › ${page}`, "en")).toBe(`Regolamento › ${page}`);
    // Only a part of its own: words that merely contain it stay.
    expect(withPageNames("Page 4 of the guide › Fees", "it")).toBe("Page 4 of the guide › Fees");
    for (const code of Object.keys(LANGUAGE_FILES) as (keyof typeof LANGUAGE_FILES)[]) expect(LANGUAGE_FILES[code].messages.pdfPage, code).toContain("{n}");
  });

  it("names the language of cited passages in another language, only with the setting on", () => {
    const passages = [
      { index: 1, chunkId: "a", documentId: "doc_it", title: "Anagrafe", url: null, heading: null, content: ITALIAN_PAGE },
      { index: 2, chunkId: "b", documentId: "doc_de", title: "Meldeamt", url: null, heading: null, content: "Das Meldeamt ist am Montag von 8:30 bis 12:30 Uhr geöffnet. Bitte bringen Sie Ihren Ausweis mit." },
    ] satisfies SourcePassage[];
    const citations = passages.map((s) => ({ index: s.index, documentId: s.documentId, title: s.title, url: null, snippet: s.content.slice(0, 80) })) satisfies Citation[];
    expect(officialTextLines(visitor(false), { citations, passages, answerCode: "de", language: "de" })).toBe("");
    expect(officialTextLines(visitor(true), { citations, passages, answerCode: "de", language: "de" })).toBe("\n\n_Offizieller Text auf Italienisch: [1]_");
    expect(officialTextLines(list(["it"], true), { citations, passages, answerCode: "it", language: "it" })).toBe("\n\n_Testo ufficiale in tedesco: [2]_");
    expect(officialTextLines(visitor(true), { citations: [], passages, answerCode: "de", language: "de" })).toBe("");
  });

  it("offers in the public config only the listed languages", () => {
    const input = (answerLanguages: string[] | null) => ({
      assistant: { main: { name: "A", greeting: "Ciao", suggestions: [], placeholder: null, disclaimer: null, handoffLabel: null }, texts: { en: { greeting: "Hi" }, de: { greeting: "Hallo" } }, mainLanguage: "it" },
      widget: { defaultLocale: "it", texts: {}, answerLanguages },
      defaultLanguage: "it" as const,
    });
    expect(Object.keys(publicTexts(input(null)).languages).sort()).toEqual(["de", "en", "it"]);
    expect(Object.keys(publicTexts(input(["it", "en"])).languages).sort()).toEqual(["en", "it"]);
    expect(Object.keys(publicTexts(input(["it"])).texts)).toEqual([]);
  });
});

class Recorder implements ChatModel {
  readonly id = "recorder";
  readonly provider = "test";
  readonly model = "recorder";
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    yield { type: "text", text: req.sources.length ? "Lo sportello apre lunedì alle 8:30 [1]." : "Non lo so." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("answer languages and form of address in runs (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  let widgetId: string;
  const model = new Recorder();

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** One conversation, each question answered in turn: what the model was asked and the stored answer, per question. */
  const converse = (...questions: string[]) => talk(widgetId, questions);
  const talk = async (widgetId: string, questions: string[]) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `languages-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const out: { request: ChatRequest; answer: string; title: string | null }[] = [];
    const runs: string[] = [];
    for (const content of questions) {
      const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
      runs.push(r.run.id as string);
      for (const end = Date.now() + 60_000; Date.now() < end; ) {
        const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
        if (run.status !== "queued" && run.status !== "running") break;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      const [m] = await sql<{ content: string; citations: { title: string }[] }[]>`
        SELECT content, citations FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' ORDER BY created_at DESC LIMIT 1`;
      out.push({ request: model.requests.at(-1)!, answer: m!.content, title: m!.citations?.[0]?.title ?? null });
    }
    const [c] = await sql<{ language_note_at: Date | null }[]>`SELECT language_note_at FROM conversations WHERE id = ${conv}`;
    return { answers: out, noted: !!c!.language_note_at, token, conv, runs };
  };
  const lastTurn = (r: ChatRequest) => String(r.messages.at(-1)!.content);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "it" });
    // The recorder, and the quotes of the sources (no model) for an assistant set to them.
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: [], quotes: ["extractive"] } });
    models.register(model, ["recorder"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const sourceId = (await admin("POST", "/sources", { name: "Comune", type: "manual" }, 201)).id;
    await admin("PUT", `/sources/${sourceId}/documents`, { title: "Ufficio Anagrafe - Meldeamt", url: `${ORIGIN}/anagrafe`, content: `${ITALIAN_PAGE} Meldeamt Montag Unterlagen. Registry office Monday.` }, 200);
    assistantId = (
      await admin(
        "POST",
        "/assistants",
        { name: "Comune", modelAlias: "recorder", sourceIds: [sourceId], followUps: false, queryRewrite: false, agenticSearch: false, guardrails: { moderation: false, promptInjection: false } },
        201,
      )
    ).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Comune", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("answers in the visitor's language by default, as before, with no note", async () => {
    const { answers, noted } = await converse(GERMAN);
    const r = answers[0]!.request;
    expect(r.system).toContain("Answer in the same language as the user's latest message");
    expect(r.system).not.toContain("Answer only in");
    expect(lastTurn(r)).toMatch(/\(Answer in German, the language of the question\.\)$/);
    expect(r.language).toBe("de");
    expect(r.address).toBeUndefined();
    expect(answers[0]!.answer).toBe("Lo sportello apre lunedì alle 8:30 [1].");
    expect(noted).toBe(false);
  });

  it("names the official text's language under an answer when the widget asks for it", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: visitor(true) }, 200);
    const { answers } = await converse(GERMAN);
    expect(answers[0]!.answer).toBe("Lo sportello apre lunedì alle 8:30 [1].\n\n_Offizieller Text auf Italienisch: [1]_");
  });

  it("answers only in the listed language, saying so once per conversation in the visitor's language", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: list(["it"]) }, 200);
    const { answers, noted } = await converse(GERMAN, "Und am Dienstag, wann ist das Meldeamt geöffnet?");
    const [first, second] = answers;
    expect(first!.request.system).toContain("- Answer only in Italian, whatever language the user writes in.");
    expect(first!.request.system).not.toContain("Answer in the same language as the user's latest message");
    expect(lastTurn(first!.request)).toMatch(/\n\(Answer in Italian\.\)$/);
    // The server's own texts (quotes, failures) in the listed language.
    expect(first!.request.language).toBe("it");
    expect(first!.answer).toBe("_Ich antworte nur auf Italienisch._\n\nLo sportello apre lunedì alle 8:30 [1].");
    expect(second!.answer).toBe("Lo sportello apre lunedì alle 8:30 [1].");
    expect(lastTurn(second!.request)).toMatch(/\n\(Answer in Italian\.\)$/);
    // The model reads its earlier answer without the note.
    expect(JSON.stringify(second!.request.messages)).not.toContain("Ich antworte nur");
    expect(noted).toBe(true);
    // The stored answer says it is written in the listed language, not in the question's.
    const langs = await sql<{ lang: string | null }[]>`SELECT ml.lang FROM message_languages ml JOIN messages m ON m.id = ml.message_id WHERE m.content LIKE ${"_Ich antworte nur%"}`;
    expect(langs.map((r) => r.lang)).toEqual(["it"]);
    // A question in a listed language gets no note.
    const it = await converse("Quando apre lo sportello dell'anagrafe il lunedì?");
    expect(it.answers[0]!.answer).toBe("Lo sportello apre lunedì alle 8:30 [1].");
    expect(it.noted).toBe(false);
  });

  it("answers in a listed language the visitor writes in, naming the official text's language", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: { ...list(["it", "en"]), sourceNote: true } }, 200);
    const en = await converse("When does the registry office open on Monday?");
    const r = en.answers[0]!.request;
    expect(r.system).toContain("- Answer only in Italian or English, never in another language");
    expect(lastTurn(r)).toMatch(/\n\(Answer in English\.\)$/);
    expect(r.language).toBe("en");
    expect(en.answers[0]!.answer).toBe("Lo sportello apre lunedì alle 8:30 [1].\n\n_Official text in Italian: [1]_");
    expect(en.noted).toBe(false);
    // Outside the list: the main language, with the note in the visitor's language.
    const de = await converse(GERMAN);
    expect(lastTurn(de.answers[0]!.request)).toMatch(/\n\(Answer in Italian\.\)$/);
    expect(de.answers[0]!.answer).toMatch(/^_Ich antworte nur auf Italienisch und Englisch\._\n\nLo sportello apre lunedì alle 8:30 \[1\]\.$/);
    expect(de.noted).toBe(true);
  });

  it("brings the form of address saved in the console to the model and to the server's texts", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: visitor() }, 200);
    await admin("PATCH", `/assistants/${assistantId}`, { style: { address: "formal" } }, 200);
    expect((await admin("GET", `/assistants/${assistantId}`)).style.address).toBe("formal");
    const { answers } = await converse("Quando apre lo sportello dell'anagrafe il lunedì?");
    const r = answers[0]!.request;
    expect(r.system).toContain("Always address the user formally where the language has a polite form (for example Lei in Italian");
    expect(r.address).toBe("formal");
    // The public config's card asks in the same form.
    const config = await json(req("GET", `/v1/widgets/${widgetId}/config`));
    expect(config.assistant.address).toBe("formal");
    await admin("PATCH", `/assistants/${assistantId}`, { style: { address: "informal" } }, 200);
    const again = await converse("Quando apre lo sportello dell'anagrafe il lunedì?");
    expect(again.answers[0]!.request.system).toContain("Always address the user informally");
    await admin("PATCH", `/assistants/${assistantId}`, { style: { address: "default" } }, 200);
    const usual = await converse("Quando apre lo sportello dell'anagrafe il lunedì?");
    expect(usual.answers[0]!.request.system).not.toMatch(/address the user (in)?formally/);
  });
  it("names a PDF's page in the answer's language in the stored citations", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: list(["it"]) }, 200);
    await sql`UPDATE chunks SET heading = ${pdfPageHeading(4)}`;
    try {
      const { answers } = await converse(GERMAN);
      expect(answers[0]!.title).toBe("Ufficio Anagrafe - Meldeamt › Pagina 4");
    } finally {
      await sql`UPDATE chunks SET heading = NULL`;
    }
  });

  it("gives the handoff text and the operator's draft in the listed language", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: list(["it"]) }, 200);
    await admin("PATCH", `/assistants/${assistantId}`, { handoff: { enabled: true, message: LANGUAGE_FILES.en.messages.handoff, url: null, label: null } }, 200);
    try {
      const { token, conv } = await converse(GERMAN);
      const handoff = await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: {} }), 200);
      expect(handoff.message).toBe(LANGUAGE_FILES.it.messages.handoff);
      const asked = model.requests.length;
      await admin("POST", `/conversations/${conv}/draft`, undefined, 200);
      expect(model.requests.length).toBeGreaterThan(asked);
      expect(model.requests.at(-1)!.system).toContain("in the first person, in Italian, as plain text");
      // The draft reads the AI's answer without the note the server put before it (stored with it).
      expect(JSON.stringify(model.requests.at(-1)!.messages)).toContain("Lo sportello apre");
      expect(JSON.stringify(model.requests.at(-1)!)).not.toContain("Ich antworte nur");
      const [stored] = await sql<{ content: string }[]>`SELECT content FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' AND author_name IS NULL ORDER BY created_at LIMIT 1`;
      expect(stored!.content).toContain("Ich antworte nur");
      // The person who takes over greets the visitor in the same language.
      await admin("POST", `/conversations/${conv}/assign`, { displayName: "Marco" }, 200);
      const [greeting] = await sql<{ content: string }[]>`SELECT content FROM messages WHERE conversation_id = ${conv} AND author_name = 'Marco' ORDER BY created_at DESC LIMIT 1`;
      expect(greeting!.content).toBe(LANGUAGE_FILES.it.messages.takeoverGreeting.replace("{operator}", "Marco"));
      // In the visitor's language without a list.
      await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: visitor() }, 200);
      const de = await converse(GERMAN);
      expect((await json(req("POST", `/v1/conversations/${de.conv}/handoff`, { token: de.token, body: {} }), 200)).message).toBe(LANGUAGE_FILES.de.messages.handoff);
    } finally {
      await admin("PATCH", `/assistants/${assistantId}`, { handoff: { enabled: false, message: LANGUAGE_FILES.en.messages.handoff, url: null, label: null } }, 200);
    }
  });

  it("adds neither the note nor the official-text line to quotes of the sources", async () => {
    const quotes = (await admin("POST", "/assistants", { name: "Citazioni", modelAlias: "quotes", sourceIds: (await admin("GET", `/assistants/${assistantId}`)).sourceIds }, 201)).id;
    const w = (await admin("POST", "/widgets", { assistantId: quotes, name: "Citazioni", allowedOrigins: [ORIGIN], defaultLocale: "en", answerLanguages: list(["en"], true) }, 201)).widget.id as string;
    const r = await talk(w, [GERMAN]);
    expect(r.answers[0]!.answer).toContain("Orari di apertura dello sportello");
    expect(r.answers[0]!.answer).not.toMatch(/Official text|I answer only|Ich antworte/);
    expect(r.noted).toBe(false);
  });

  it("ends a run that lost its final event in the widget's listed language", async () => {
    await admin("PATCH", `/widgets/${widgetId}`, { answerLanguages: list(["it"]) }, 200);
    const { token, runs } = await converse(GERMAN);
    const runId = runs[0]!;
    // As if the executor died between storing the run's end and its final event.
    await sql`DELETE FROM run_events WHERE run_id = ${runId} AND type = 'run.completed'`;
    await sql`UPDATE runs SET status = 'failed', finished_at = now() - interval '30 seconds' WHERE id = ${runId}`;
    const res = await req("GET", `/v1/runs/${runId}/events`, { token });
    const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { type: string; data: { message?: string } });
    expect(events.at(-1)).toMatchObject({ type: "run.failed", data: { message: LANGUAGE_FILES.it.messages.failed.executor_lost } });
  });
});
