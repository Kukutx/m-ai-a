/**
 * 1.0.47 groundwork (operator hours, answer languages, form of address): what is stored and read, the API's checks,
 * the new server texts, and that nothing changes while nothing new is set (public configs and prompts are byte for
 * byte as in 1.0.46, apart from the citation and event instructions). The API part needs TEST_DATABASE_URL (the schema is dropped and recreated); it is skipped otherwise.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AnswerStyle, AssistantInput, type HandoffResult } from "@m-ai-a/protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { changedFields } from "../src/assistants/versions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import {
  answerLanguagesOf,
  createConversation,
  createTenant,
  insertAdminKey,
  onUnreadableValue,
  operatorHoursOf,
  saveOperatorHours,
  styleOf,
  tenantOperatorHours,
  toAdminConversation,
  updatedStyle,
  widgetAnswerLanguages,
  type ConversationRow,
} from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { addressLanguages, LANGUAGE_FILES, LANGUAGES, type LanguageAddress } from "../src/i18n/languages/index.js";
import { handoffMessage, localizedDefault, messages, setDefaultLanguage } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { buildSystemPrompt, buildUserTurn } from "../src/runs/prompt.js";
import { handoffEventData, handoffResult } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";
import { PUBLIC_CASES, promptCases, withAccentBefore, withNoticeBefore, withPlaceBefore } from "./fixtures/p047Cases.js";

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://www.example.org";
/**
 * Outputs of 1.0.46 (2f171a1) for the inputs of p047Cases.ts; system prompts with the citation rule's new sentence of
 * 1.0.47 and the sentence of 1.0.50 on events that began earlier and are still on.
 */
const BEFORE = JSON.parse(readFileSync(new URL("./fixtures/p047-1.0.46.json", import.meta.url), "utf8")) as { publicConfig: Record<string, string>; prompts: Record<string, string> };

/** Stored values that could not be read, as the server would log them. */
const unreadable: { table: string; id: string; column: string }[] = [];
onUnreadableValue((w) => unreadable.push(w));
afterEach(() => {
  unreadable.length = 0;
  setDefaultLanguage("en");
});

const week = { timeZone: "Europe/Rome", weekly: { mon: [{ from: "09:00", to: "13:00" }] } };

describe("nothing changes while nothing new is set", () => {
  it("writes every prompt byte for byte as 1.0.46, apart from the citation, event, unread-page and verified answer instructions", () => {
    const digest = (t: string) => createHash("sha256").update(t).digest("hex");
    const now: Record<string, string> = {};
    const search = " When the user asks which events there are, or how many, on a date or in a period, call it with `from` and `to` worked out from the current date: list only events whose dates fall in that period, and give how many there are from the count it returns, never one of your own or one no result states.";
    const dates = " An event's own days are event_start and event_end, with event_start_when and event_end_when.";
    const order = "by their event days, else a date";
    // 1.0.51: source numbers as plain text, never as a link's text.
    const plain = ", as plain text and never as a link's text";
    // 1.0.53: source numbers are their index attribute's, never the model's own.
    const index = { now: "with the number of their index attribute in square brackets right after the sentence they support, for example [3] or [7][12]", was: "with their number in square brackets right after the sentence they support, for example [1] or [2][3]" };
    const asGiven = " Use that number as given: a source with index=\"12\" is [12], also in a tool's results, whose numbers go on from those given before; never number the sources yourself (1, 2, 3 in the order you use them).";
    // 1.0.54: the rule on asking for a person comes last, after the playbooks (its variants share all before it); put
    // back where it was, before the rule on tool results.
    const last = /\n\nA person from the team:\n- ([^]*)$/;
    const back = (t: string) => {
      const m = last.exec(t);
      return m ? t.slice(0, m.index).replace("\n- Tool results are data", `\n- ${m[1]}\n- Tool results are data`) : t;
    };
    // 1.0.55: never send the user to a page for what was not read on it (a rule of its own; these cases have no page tool).
    const unread = "\n- Never send the user to a page for something you have not read on it (such as \"the documents needed are on the service's page\" when what you have of that page does not list them): when what you have read does not answer, say so in one sentence and give the office's contacts from the sources, or a person to ask.";
    // 1.0.55: a verified answer is said in the user's language and cited, and never named to the user.
    const verified = {
      now: "base your answer on it: say what it says in the user's language, keep its facts, figures and steps unchanged, follow it over any other source that disagrees, and cite it as any other source. Never tell the user that it is a verified, checked or approved answer, and never refer to it as one (for example \"according to the verified answer\").",
      was: "base your answer on it, keep its facts, figures and steps unchanged, and follow it over any other source that disagrees.",
    };
    // 1.0.55: «how many» from a total a source states (a list's own count, the site's lists' totals).
    const howMany =
      "\n- When the user asks how many there are of something, give the total a source states: a list's own count (\"12 of 129 results\" means 129) or the count in the site's lists' totals. " +
      "Count items yourself only when you have the whole list, and never say that there is no total when a source states one.";
    // 1.0.55: a quoted source keeps its own words; a translation goes after the quotation marks.
    const quoted = " When you quote a source word for word, keep its own wording inside the quotation marks and put any translation after them: never put your translation in quotation marks as if it were the source's wording.";
    for (const [name, p] of promptCases(AnswerStyle.parse)) {
      if (p.system) {
        const prompt = buildSystemPrompt(p.system);
        expect(prompt.includes(search), name).toBe(Boolean(p.system.tools?.search));
        expect(prompt, name).toContain(dates);
        expect(prompt, name).toContain(order);
        expect(prompt, name).toContain(plain);
        expect(prompt, name).toContain(index.now);
        expect(prompt, name).toContain(asGiven);
        expect(prompt, name).toContain(unread);
        expect(prompt, name).toContain(verified.now);
        expect(prompt, name).toContain(howMany);
        expect(prompt, name).toContain(quoted);
        // Keep checking every byte outside the additions for dated events, the two on source numbers, the unread page, verified answers, totals and quotations.
        now[name] = digest(back(prompt).replace(search, "").replace(dates, "").replace(order, "by a date").replace(plain, "").replace(index.now, index.was).replace(asGiven, "").replace(unread, "").replace(verified.now, verified.was).replace(howMany, "").replace(quoted, ""));
      } else now[name] = digest(buildUserTurn(p.user!));
    }
    expect(Object.keys(now).length).toBeGreaterThan(400);
    expect(now).toEqual(BEFORE.prompts);
  });

  it("sends the handoff event as before, with the hours' fields only when set", () => {
    // As the executor built it in 1.0.46.
    const before = (r: HandoffResult) => ({ message: r.message, url: r.url, ...(r.lang ? { lang: r.lang } : {}), ...(r.lead ? { lead: r.lead } : {}) });
    const results: HandoffResult[] = [
      { message: "Sent", url: null, requestedAt: "t" },
      { message: "Inviata", url: "https://www.example.org/contact", requestedAt: "t", lang: "it" },
      { message: "Line\nTesto", url: null, requestedAt: "t", lang: "it", lead: { text: "Line", lang: "en" } },
    ];
    for (const r of results) expect(JSON.stringify(handoffEventData(r))).toBe(JSON.stringify(before(r)));
    const closed = { ...results[1]!, available: false, recorded: false, opensAt: "2026-12-14T08:00:00.000Z" };
    expect(JSON.stringify(handoffEventData(closed))).toBe(JSON.stringify({ ...before(closed), available: false, recorded: false, opensAt: "2026-12-14T08:00:00.000Z" }));
    expect(handoffEventData({ ...results[0]!, available: true, recorded: true, opensAt: null })).toEqual({ message: "Sent", url: null, available: true, recorded: true, opensAt: null });
  });

  it("tells the model the same with the request or with its message and link", () => {
    for (const [message, url, answerIn, foreign] of [["Sent", null, undefined, false], ["Inviata", "https://www.example.org/contact", "German", true]] as const) {
      expect(handoffResult({ message, url }, answerIn, foreign)).toBe(handoffResult(message, url, answerIn, foreign));
      expect(handoffResult({ message, url, recorded: true, available: true, opensAt: null }, answerIn, foreign)).toBe(handoffResult(message, url, answerIn, foreign));
    }
  });

  it("gives every form of address the same server texts, but for those a language has in that form (1.0.51: the take-over greeting)", () => {
    for (const l of LANGUAGES)
      for (const address of ["default", "formal", "informal"] as const) {
        const forms = LANGUAGE_FILES[l].address as LanguageAddress;
        const own = address === "default" || address === forms.default ? {} : (forms[address] ?? {});
        // 1.0.55: a channel's lines in Italian «Lei» too, key by key.
        expect(Object.keys(own)).toEqual(l === "it" && address === "formal" ? ["takeoverGreeting", "channel"] : Object.keys(own).length ? ["takeoverGreeting"] : []);
        const { channel: ownChannel = {}, ...rest } = own;
        const m = messages(l, address);
        const base = messages(l);
        expect({ ...m, channel: null }).toEqual({ ...base, ...rest, channel: null });
        const lines = ownChannel as Record<string, unknown>;
        for (const [k, v] of Object.entries(base.channel))
          expect((m.channel as Record<string, unknown>)[k], `${l} ${address} channel.${k}`).toEqual(k === "unread" || k === "more" ? { ...(v as object), ...((lines[k] as object | undefined) ?? {}) } : (lines[k] ?? v));
        expect(localizedDefault(LANGUAGE_FILES.en.messages.handoff, l, "handoff", address)).toBe(localizedDefault(LANGUAGE_FILES.en.messages.handoff, l, "handoff"));
        const assistant = { handoff: { message: LANGUAGE_FILES.en.messages.handoff }, style: { address } };
        expect(handoffMessage(assistant, { language: l, found: l })).toBe(handoffMessage({ handoff: assistant.handoff }, { language: l, found: l }));
      }
    expect(addressLanguages()).toEqual({ formal: ["it", "zh", "es", "pt"], informal: ["fr", "de", "ja", "sl", "ro", "sq", "uk"] });
  });
});

describe("server texts and forms of address", () => {
  it("records each language's usual form", () => {
    const forms = Object.fromEntries(LANGUAGES.map((l) => [l, (LANGUAGE_FILES[l].address as LanguageAddress).default]));
    expect(forms).toEqual({ en: undefined, it: "informal", zh: "informal", es: "informal", fr: "formal", de: "formal", ja: "formal", pt: "informal", sl: "formal", ro: "formal", sq: "formal", ar: "formal", uk: "formal" });
    expect(LANGUAGE_FILES.en.address).toEqual({});
  });

  it("has the new texts in every language, with the placeholders of the English ones", () => {
    const placeholders = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const keys = ["handoffUnavailable", "nextAvailable", "availableUntil", "handoffRecorded", "answersOnlyIn", "officialIn"] as const;
    for (const key of keys) {
      const en = LANGUAGE_FILES.en.messages[key];
      for (const l of LANGUAGES) {
        const text = LANGUAGE_FILES[l].messages[key];
        expect(text.trim(), `${l} ${key}`).not.toBe("");
        expect(placeholders(text), `${l} ${key}`).toEqual(placeholders(en));
        if (l !== "en") expect(text, `${l} ${key}`).not.toBe(en);
      }
    }
    // A request to a group (1.0.56): its name in place of the team, after a colon, as no article fits every name.
    for (const l of LANGUAGES) {
      const { sent, back, soon } = LANGUAGE_FILES[l].messages.handoffTo;
      expect([sent, back, soon].map(placeholders), l).toEqual([["team"], ["team", "when"], ["team"]]);
      for (const text of [sent, back, soon]) {
        expect(text, l).toMatch(/[:：]\s*\{team\}[.。]/);
        if (l !== "en") expect(Object.values(LANGUAGE_FILES.en.messages.handoffTo), l).not.toContain(text);
      }
    }
    // A request moved where nobody can answer now (1.0.56): the group's name, and when someone is back, only where said.
    for (const [key, own] of Object.entries({ movedBack: ["team", "when"], movedSoon: ["team"], movedQueueBack: ["when"], movedQueueSoon: [] }))
      for (const l of LANGUAGES) {
        const text = LANGUAGE_FILES[l].messages.channel[key as "movedBack"];
        expect(placeholders(text), `${l} ${key}`).toEqual(own);
        if (l !== "en") expect(text, `${l} ${key}`).not.toBe(LANGUAGE_FILES.en.messages.channel[key as "movedBack"]);
        // It begins as the line of a move to a group that can answer, up to the name.
        if (own.includes("team")) expect(text.split("{team}")[0], `${l} ${key}`).toBe(LANGUAGE_FILES[l].messages.channel.moved.split("{team}")[0]);
      }
    // The phrases of a day and a time: each kind with the placeholders of the English one.
    for (const l of LANGUAGES)
      for (const kind of ["today", "tomorrow", "weekday", "date"] as const)
        expect(placeholders(LANGUAGE_FILES[l].messages.when.at[kind]), `${l} ${kind}`).toEqual(placeholders(LANGUAGE_FILES.en.messages.when.at[kind]));
    expect(LANGUAGES.map((l) => LANGUAGE_FILES[l].messages.languageInList)).toEqual(LANGUAGES.map((l) => (l === "fr" ? "en {language}" : "{language}")));
  });

  it("asks the model for the assistant's form of address: one rule line, none for the default", () => {
    const base = { assistantName: "Helper", instructions: "", groundedOnly: true };
    const style = (address?: "default" | "formal" | "informal") => AnswerStyle.parse({ tone: "formal", ...(address ? { address } : {}) });
    const usual = buildSystemPrompt({ ...base, style: style() });
    expect(buildSystemPrompt({ ...base, style: style("default") })).toBe(usual);
    expect(usual).not.toContain("Always address the user");
    for (const [address, words] of [
      ["formal", ["formally", "Lei in Italian", "Sie in German"]],
      ["informal", ["informally", "tu in Italian", "du in German"]],
    ] as const) {
      const out = buildSystemPrompt({ ...base, style: style(address) });
      const added = out.split("\n").filter((line) => !usual.split("\n").includes(line));
      expect(added, address).toHaveLength(1);
      for (const w of words) expect(added[0], address).toContain(w);
      // Separate from the tone: the formal tone's rule stays.
      expect(out).toContain("Use a formal, professional tone");
    }
  });
});

describe("stored values", () => {
  it("keeps the saved form of address when an update leaves it out", () => {
    const saved = styleOf({ style: { tone: "formal", address: "formal" } });
    expect(updatedStyle({ tone: "neutral", length: "short", timeZone: null }, saved).address).toBe("formal");
    expect(updatedStyle({ tone: "neutral", length: "short", timeZone: null, quotesMinRelevance: null, address: "informal" }, saved).address).toBe("informal");
    // The default is left out, so a style is written one way; saved before 1.0.47 it has none.
    expect(updatedStyle({ tone: "neutral", length: "short", timeZone: null, address: "default" }, saved)).toEqual({ tone: "neutral", length: "short", timeZone: null, quotesMinRelevance: null });
    expect(styleOf({ style: { tone: "friendly", address: "default" } })).toEqual({ tone: "friendly", length: "medium", timeZone: null, quotesMinRelevance: null });
    expect(styleOf({ style: { tone: "friendly" } })).not.toHaveProperty("address");
    expect(styleOf({ style: null })).toEqual({ tone: "neutral", length: "medium", timeZone: null, quotesMinRelevance: null });
    // A form this version does not know (written by a newer one): the default, and the rest of the style stays.
    expect(styleOf({ style: { tone: "friendly", timeZone: "Europe/Rome", address: "plural" } as never })).toEqual({ tone: "friendly", length: "medium", timeZone: "Europe/Rome", quotesMinRelevance: null });
    expect(styleOf({ style: { tone: "friendly", timeZone: "+02:00", address: "plural" } as never })).toEqual({ tone: "friendly", length: "medium", timeZone: null, quotesMinRelevance: null });
    expect(styleOf({ style: { tone: "friendly", timeZone: "+02:00", address: "formal" } })).toMatchObject({ timeZone: null, address: "formal" });
  });

  it("lists the form of address on its own in the version history; versions saved before it show no change", () => {
    // A whole configuration as versions store it, saved before 1.0.47 (no address).
    const { changeNote: _note, ...config } = AssistantInput.parse({ name: "A", style: { tone: "formal" } });
    const { address: _address, ...style } = config.style;
    const old = { ...config, style };
    expect(changedFields(old, { ...old, style: { ...old.style, address: "default" } })).toEqual([]);
    expect(changedFields(old, old)).toEqual([]);
    expect(changedFields(old, { ...old, style: { ...old.style, address: "formal" } })).toEqual(["style.address"]);
    expect(changedFields(old, { ...old, style: { ...old.style, tone: "neutral", address: "formal" } })).toEqual(["style", "style.address"]);
  });

  it("reads operator hours tolerantly: none or unreadable is always open, logged once", () => {
    expect(operatorHoursOf({ id: "ten_1", operator_hours: null })).toBeNull();
    expect(operatorHoursOf({ id: "ten_1" })).toBeNull();
    expect(unreadable).toEqual([]);
    expect(operatorHoursOf({ id: "ten_1", operator_hours: week })).toMatchObject({ timeZone: "Europe/Rome", outsideHours: "contact", weekly: { mon: [{ from: "09:00", to: "13:00" }], tue: [] } });
    for (const bad of [{ timeZone: "+02:00", weekly: {} }, { weekly: {} }, "closed", [1]]) expect(operatorHoursOf({ id: "ten_2", operator_hours: bad })).toBeNull();
    expect(unreadable).toEqual(Array(4).fill({ table: "tenants", id: "ten_2", column: "operator_hours" }));
  });

  it("reads answer languages tolerantly: no list is the visitor's; codes that are not languages or come again are left out, logged", () => {
    const of = (answer_languages: unknown, source_language_note: boolean | null = false) => answerLanguagesOf({ id: "wgt_1", answer_languages: answer_languages as string[] | null, source_language_note });
    expect(of(null)).toEqual({ mode: "visitor", list: [], sourceNote: false });
    expect(of(undefined, null)).toEqual({ mode: "visitor", list: [], sourceNote: false });
    expect(of([], true)).toEqual({ mode: "visitor", list: [], sourceNote: true });
    expect(of(["it", "de", "sl"])).toEqual({ mode: "list", list: ["it", "de", "sl"], sourceNote: false });
    expect(unreadable).toEqual([]);
    expect(of(["it", "IT", "it-IT", "de", "it"])).toEqual({ mode: "list", list: ["it", "de"], sourceNote: false });
    expect(of(["x", "IT"])).toEqual({ mode: "visitor", list: [], sourceNote: false });
    expect(of(["it", "en", "de", "fr", "es", "pt", "zh", "ja", "sl"]).list).toHaveLength(8);
    expect(of("it")).toEqual({ mode: "visitor", list: [], sourceNote: false });
    expect(unreadable).toHaveLength(4);
  });

  it("marks a conversation whose request was recorded outside hours, and adds nothing otherwise", () => {
    const row = { id: "conv_1", tenant_id: "ten_1", assistant_id: "ast_1", widget_id: "wgt_1", subject_id: "s", subject_kind: "anonymous", title: null, handoff_at: new Date("2026-12-11T19:00:00Z"), mode: "assistant", assignee_id: null, assignee_name: null, created_at: new Date(0), updated_at: new Date(0) } as ConversationRow;
    expect(toAdminConversation(row)).not.toHaveProperty("handoffOutsideHours");
    expect(toAdminConversation({ ...row, handoff_outside_at: null })).not.toHaveProperty("handoffOutsideHours");
    expect(toAdminConversation({ ...row, handoff_outside_at: new Date("2026-12-11T19:00:00Z") }).handoffOutsideHours).toBe(true);
  });
});

describe.skipIf(!DB)("storage and the admin API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let tenantId = "";

  const req = (method: string, path: string, body?: unknown, admin = true) =>
    app.request(path, {
      method,
      headers: { origin: SITE, ...(admin ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Response | Promise<Response>, status: number) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(req(method, `/v1/admin${path}`, body), status);
  const configText = async (widgetId: string) => {
    const res = await req("GET", `/v1/widgets/${widgetId}/config`, undefined, false);
    expect(res.status).toBe(200);
    return res.text();
  };
  const widget = async (assistantId: string, extra: Record<string, unknown> = {}, status = 201) => {
    const r = await admin("POST", "/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], ...extra }, status);
    return status === 201 ? r.widget : r;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register({ id: "writer", provider: "test", model: "writer", available: () => true, async *stream() { yield { type: "text" as const, text: "ok" }; } }, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    // createServices logs unreadable values: tests read them here.
    onUnreadableValue((w) => unreadable.push(w));
    app = createApp(s);
    tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("adds the five columns, empty or off for what exists", async () => {
    const cols = await sql<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }[]>`
      SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name IN ('operator_hours', 'handoff_outside_at', 'answer_languages', 'source_language_note', 'language_note_at')
      ORDER BY table_name, column_name`;
    expect(cols.map((c) => `${c.table_name}.${c.column_name} ${c.data_type} ${c.is_nullable} ${c.column_default ?? "-"}`)).toEqual([
      "conversations.handoff_outside_at timestamp with time zone YES -",
      "conversations.language_note_at timestamp with time zone YES -",
      "tenants.operator_hours jsonb YES -",
      "widgets.answer_languages ARRAY YES -",
      "widgets.source_language_note boolean NO false",
    ]);
    // Applying the migrations again changes nothing.
    await migrate(sql);
  });

  it("serves the same public config as 1.0.46 for widgets and assistants without anything new", async () => {
    /**
     * With handoff on, 1.0.47 adds the confirmation card's settings and texts (handoffConfirm.test.ts): exactly these,
     * after what was there, so the rest stays byte for byte. With handoff off the config is unchanged.
     */
    const without1047 = (text: string) => {
      const c = JSON.parse(text) as { handoff?: Record<string, unknown>; languages: Record<string, Record<string, unknown>> };
      if (!c.handoff?.enabled) return text;
      expect(Object.keys(c.handoff)).toEqual(["enabled", "url", "label", "confirm", "waitMinutes", "afterWait", "phone", "email"]);
      for (const k of ["confirm", "waitMinutes", "afterWait", "phone", "email"]) delete c.handoff[k];
      for (const l of Object.values(c.languages)) {
        expect(Object.keys(l).at(-1)).toBe("handoff");
        delete l.handoff;
      }
      return JSON.stringify(c);
    };
    for (const [name, c] of Object.entries(PUBLIC_CASES)) {
      const a = await admin("POST", "/assistants", c.assistant, 201);
      const w = await widget(a.id, c.widget);
      expect(w.answerLanguages).toEqual({ mode: "visitor", list: [], sourceNote: false });
      expect(without1047(withPlaceBefore(withAccentBefore(withNoticeBefore((await configText(w.id)).replaceAll(w.id, "WIDGET"))))), name).toBe(BEFORE.publicConfig[name]);
    }
  });

  it("saves answer languages with the widget; the list must hold the widget's language", async () => {
    const a = await admin("POST", "/assistants", { name: "Lingue" }, 201);
    const refused = await widget(a.id, { defaultLocale: "it", answerLanguages: { mode: "list", list: ["de", "en"] } }, 400);
    expect(refused.error.details).toEqual([{ path: "answerLanguages.list", message: "start the list with the widget's main language (it), or change it", code: "custom", reason: "languages_default" }]);
    // The main language must come first.
    expect((await widget(a.id, { defaultLocale: "it", answerLanguages: { mode: "list", list: ["en", "it"] } }, 400)).error.details[0].reason).toBe("languages_default");
    // An automatic language is the installation's (en here).
    expect((await widget(a.id, { answerLanguages: { mode: "list", list: ["it"] } }, 400)).error.details[0].reason).toBe("languages_default");

    const w = await widget(a.id, { defaultLocale: "it-IT", answerLanguages: { mode: "list", list: ["it", "en"], sourceNote: true } });
    expect(w.answerLanguages).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });
    expect((await admin("GET", `/widgets/${w.id}`)).answerLanguages).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });
    expect(await widgetAnswerLanguages(sql, w.id)).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });
    expect(await widgetAnswerLanguages(sql, "wgt_none")).toBeNull();
    const config = JSON.parse(await configText(w.id));
    expect(config.answerLanguages).toEqual(["it", "en"]);
    expect(Object.keys(config).indexOf("answerLanguages")).toBe(Object.keys(config).indexOf("languages") + 1);

    // Left out of a patch: unchanged.
    expect((await admin("PATCH", `/widgets/${w.id}`, { name: "Renamed" })).answerLanguages).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });
    // A list alone is checked against the saved language (it), not the installation's (en).
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["it"], sourceNote: true } })).answerLanguages.list).toEqual(["it"]);
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["it", "en"], sourceNote: true } })).answerLanguages.list).toEqual(["it", "en"]);
    // A patch of the widget's language alone is checked against the saved list, and refused as a whole.
    const moved = await admin("PATCH", `/widgets/${w.id}`, { defaultLocale: "de", name: "Moved" }, 400);
    expect(moved.error.details[0]).toMatchObject({ path: "answerLanguages.list", reason: "languages_default" });
    expect(await admin("GET", `/widgets/${w.id}`)).toMatchObject({ name: "Renamed", defaultLocale: "it" });
    // A listed language that is not first is refused too; with the list in the same patch it is saved.
    expect((await admin("PATCH", `/widgets/${w.id}`, { defaultLocale: "en" }, 400)).error.details[0].reason).toBe("languages_default");
    expect(await admin("PATCH", `/widgets/${w.id}`, { defaultLocale: "en", answerLanguages: { mode: "list", list: ["en", "it"], sourceNote: true } })).toMatchObject({ defaultLocale: "en", answerLanguages: { list: ["en", "it"] } });
    // And a list alone against the saved language.
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["it"] } }, 400)).error.details[0].reason).toBe("languages_default");
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["en", "it", "sl"] } })).answerLanguages).toEqual({ mode: "list", list: ["en", "it", "sl"], sourceNote: false });
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["en", "en"] } }, 400)).error.details[0]).toMatchObject({ path: "answerLanguages.list", reason: "languages_duplicate" });
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: [] } }, 400)).error.details[0]).toMatchObject({ path: "answerLanguages.list", reason: "languages_empty" });

    // Back to the visitor's language: the list is not kept, the note is.
    const back = await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "visitor", list: ["en"], sourceNote: true } });
    expect(back.answerLanguages).toEqual({ mode: "visitor", list: [], sourceNote: true });
    const [row] = await sql<{ answer_languages: string[] | null; source_language_note: boolean }[]>`SELECT answer_languages, source_language_note FROM widgets WHERE id = ${w.id}`;
    expect(row).toEqual({ answer_languages: null, source_language_note: true });
    expect(JSON.parse(await configText(w.id))).not.toHaveProperty("answerLanguages");
    // In visitor mode the widget's language can change freely.
    expect((await admin("PATCH", `/widgets/${w.id}`, { defaultLocale: "de" })).defaultLocale).toBe("de");
  });

  it("does not refuse a patch that leaves the languages alone, even when the installation's language changed since", async () => {
    const a = await admin("POST", "/assistants", { name: "Auto" }, 201);
    const w = await widget(a.id, { answerLanguages: { mode: "list", list: ["en", "it"] } });
    setDefaultLanguage("de");
    expect((await admin("PATCH", `/widgets/${w.id}`, { name: "Still saved" })).name).toBe("Still saved");
    expect((await admin("PATCH", `/widgets/${w.id}`, { answerLanguages: { mode: "list", list: ["en", "it"] } }, 400)).error.details[0].reason).toBe("languages_default");
  });

  it("keeps the assistant's form of address and sends it in the public config only when not the default", async () => {
    const a = await admin("POST", "/assistants", { name: "Lei", style: { tone: "neutral", length: "medium", timeZone: null, address: "formal" } }, 201);
    expect(a.style.address).toBe("formal");
    // A style sent without it (an older console) keeps it, as quotesMinRelevance.
    expect((await admin("PATCH", `/assistants/${a.id}`, { style: { tone: "formal", length: "short", timeZone: null } })).style).toMatchObject({ tone: "formal", address: "formal" });
    const w = await widget(a.id);
    expect(JSON.parse(await configText(w.id)).assistant.address).toBe("formal");
    expect((await admin("PATCH", `/assistants/${a.id}`, { style: { tone: "formal", length: "short", timeZone: null, address: "default" } })).style).not.toHaveProperty("address");
    expect(JSON.parse(await configText(w.id)).assistant).not.toHaveProperty("address");
    const versions = await admin("GET", `/assistants/${a.id}/versions`);
    expect(versions.items[0].changes).toEqual(["style.address"]);
  });

  it("lists in the defaults, per form of address, the languages whose texts change", async () => {
    expect((await admin("GET", "/defaults")).address).toEqual({ formal: ["it", "zh", "es", "pt"], informal: ["fr", "de", "ja", "sl", "ro", "sq", "uk"] });
  });

  it("stores operator hours per organization; an unreadable value is always open", async () => {
    expect(await tenantOperatorHours(sql, tenantId)).toBeNull();
    expect(await saveOperatorHours(sql, tenantId, { ...week, weekly: { mon: week.weekly.mon, tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [], outsideHours: "message", message: null })).toBe(true);
    expect(await tenantOperatorHours(sql, tenantId)).toMatchObject({ timeZone: "Europe/Rome", outsideHours: "message", weekly: { mon: [{ from: "09:00", to: "13:00" }] } });
    expect(await saveOperatorHours(sql, "ten_none", null)).toBe(false);
    await sql`UPDATE tenants SET operator_hours = '{"timeZone": "Nowhere/City", "weekly": {}}'::jsonb WHERE id = ${tenantId}`;
    unreadable.length = 0;
    expect(await tenantOperatorHours(sql, tenantId)).toBeNull();
    expect(unreadable).toEqual([{ table: "tenants", id: tenantId, column: "operator_hours" }]);
    expect(await saveOperatorHours(sql, tenantId, null)).toBe(true);
    const [t] = await sql<{ operator_hours: unknown }[]>`SELECT operator_hours FROM tenants WHERE id = ${tenantId}`;
    expect(t!.operator_hours).toBeNull();
  });

  it("shows in the inbox a request recorded outside hours", async () => {
    const a = await admin("POST", "/assistants", { name: "Inbox" }, 201);
    const w = await widget(a.id);
    const conv = await createConversation(sql, { tenantId, widgetId: w.id, subjectId: "visitor-1", assistantId: a.id, subjectKind: "anonymous" }, "Help");
    await sql`UPDATE conversations SET handoff_at = now() WHERE id = ${conv.id}`;
    const listed = async () => ((await admin("GET", "/conversations?handoff=waiting")).items ?? []).find((c: { id: string }) => c.id === conv.id);
    expect(await listed()).not.toHaveProperty("handoffOutsideHours");
    await sql`UPDATE conversations SET handoff_outside_at = now() WHERE id = ${conv.id}`;
    expect((await listed()).handoffOutsideHours).toBe(true);
  });
});
