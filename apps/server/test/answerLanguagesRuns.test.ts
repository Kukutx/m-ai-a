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
import { localizedDefault, messages } from "../src/i18n/messages.js";
import { withPageNames } from "../src/i18n/phrases.js";
import { publicTexts } from "../src/i18n/versions.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "../src/models/types.js";
import { suggestFollowUps } from "../src/runs/assist.js";
import { lostRunMessage, pausedRunMessage } from "../src/runs/executor.js";
import { buildSystemPrompt, buildUserTurn, withAnswerLanguage } from "../src/runs/prompt.js";
import { officialTextLines, spokenLanguage } from "../src/runs/runLanguage.js";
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
  it("writes the Italian texts visitors read in the polite form when the assistant uses it", () => {
    const lei = messages("it", "formal");
    const tu = messages("it");
    expect(lei.refusal).toBe("Mi dispiace, non posso aiutarla con questa richiesta.");
    expect(lei.failed.executor_lost).toBe("La risposta si è interrotta. Riprovi.");
    expect(lei.handoffCard.question).toBe("Vuole parlare con un operatore?");
    expect(lei.handoff).toContain("la sua richiesta");
    expect(localizedDefault(LANGUAGE_FILES.en.messages.guardrailRefusal, "it", "guardrailRefusal", "formal")).toBe(lei.guardrailRefusal);
    // The usual form, and the texts for the team, stay as they are.
    expect(messages("it", "informal")).toBe(tu);
    expect(lei.draftNeedsModel).toBe(tu.draftNeedsModel);
    // No familiar «tu» forms are left in what changes.
    const changed = Object.keys(LANGUAGE_FILES.it.address.formal!) as (keyof typeof lei)[];
    for (const key of changed) expect(JSON.stringify(lei[key]), key).not.toMatch(/\b(ti|tuo|tua|puoi|vuoi|prova|riprova|rivolgiti|parlane|fidi|chiama)\b/i);
  });

  it("ends a lost or paused run in the widget's answer language and the assistant's form of address", () => {
    const ended = { question: GERMAN, locale: "it-IT", default_locale: "it" };
    expect(lostRunMessage(ended)).toBe(LANGUAGE_FILES.de.messages.failed.executor_lost);
    expect(lostRunMessage({ ...ended, answer_languages: ["it"] })).toBe(LANGUAGE_FILES.it.messages.failed.executor_lost);
    expect(lostRunMessage({ ...ended, answer_languages: ["it"], address: "formal" })).toBe("La risposta si è interrotta. Riprovi.");
    expect(pausedRunMessage({ ...ended, answer_languages: ["it"], address: "formal" })).toBe("L'assistente è sospeso per il momento. Riprovi più tardi.");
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
  const converse = async (...questions: string[]) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `languages-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const out: { request: ChatRequest; answer: string; title: string | null }[] = [];
    for (const content of questions) {
      const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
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
    return { answers: out, noted: !!c!.language_note_at };
  };
  const lastTurn = (r: ChatRequest) => String(r.messages.at(-1)!.content);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "it" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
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
    expect(noted).toBe(true);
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
});
