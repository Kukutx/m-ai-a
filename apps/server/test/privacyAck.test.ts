/**
 * Acknowledgement of the privacy notice before the first question (1.0.43): the public config, the
 * refusal a text-only client reads, the acknowledgement recorded on the conversation, asking again.
 * Set TEST_DATABASE_URL (the schema is dropped and recreated). Skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ackParts, PRIVACY_ACK_TEXTS, WidgetInput } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ackGiven, ackNotice, ackText, privacyAckOf, requireAckBefore } from "../src/lib/privacyAck.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://www.example.org";
const NOTICE = "https://www.example.org/privacy";

describe("privacy acknowledgement texts", () => {
  it("splits links: [words] to the notice, [words](url) to another page, no brackets = all of it", () => {
    expect(ackParts("I have read the [privacy notice] and the [terms](https://x.example/t).")).toEqual([
      { text: "I have read the ", link: false, url: null },
      { text: "privacy notice", link: true, url: null },
      { text: " and the ", link: false, url: null },
      { text: "terms", link: true, url: "https://x.example/t" },
      { text: ".", link: false, url: null },
    ]);
    expect(ackParts("Read the notice")).toEqual([{ text: "Read the notice", link: true, url: null }]);
  });

  it("picks the widget's text in the visitor's language, then the built-in one, then the default language's", () => {
    const ack = { texts: { it: "Ho letto l'[informativa]. Se ho meno di 14 anni, uso l'assistente con un genitore.", pt: "Li o [aviso]" } };
    expect(ackText(ack, "it-IT", "it")).toBe(ack.texts.it);
    // By the locale's language, as every text per language: pt-BR and pt-PT read pt.
    expect(ackText(ack, "pt-br", "it")).toBe("Li o [aviso]");
    expect(ackText(ack, "pt_PT", "it")).toBe("Li o [aviso]");
    expect(ackText(ack, " PT ", "it")).toBe("Li o [aviso]");
    expect(ackText(ack, "zh-CN", "it")).toBe(PRIVACY_ACK_TEXTS.zh);
    // Own keys only.
    expect(ackText(ack, "constructor", "it")).toBe(ack.texts.it);
    // A language without a built-in text: the widget's own text in its default language.
    expect(ackText(ack, "nl", "it")).toBe(ack.texts.it);
    expect(ackText({ texts: {} }, "nl", null)).toBe(PRIVACY_ACK_TEXTS.en);
  });

  it("refuses an acknowledgement without a notice address, and links that are not web pages", () => {
    const base = { assistantId: "ast_1", name: "W" };
    expect(WidgetInput.safeParse({ ...base, theme: { privacyAck: { enabled: true } } }).success).toBe(false);
    expect(WidgetInput.safeParse({ ...base, theme: { privacyUrl: NOTICE, privacyAck: { enabled: true } } }).success).toBe(true);
    expect(WidgetInput.safeParse({ ...base, theme: { privacyAck: { enabled: false, texts: { en: "x" } } } }).success).toBe(true);
    expect(WidgetInput.safeParse({ ...base, theme: { privacyUrl: NOTICE, privacyAck: { enabled: true, texts: { en: "[x](javascript:alert(1))" } } } }).success).toBe(false);
    expect(WidgetInput.safeParse({ ...base, theme: { privacyUrl: NOTICE, privacyAck: { enabled: true, texts: { EN: "x" } } } }).success).toBe(false);
  });

  it("changes the version with the address or the visitor's text, and asks again after the days set", () => {
    const theme = (over: object) => ({ theme: { privacyUrl: NOTICE, privacyAck: { enabled: true, texts: {}, reaskDays: null, ...over } } }) as never;
    const v = privacyAckOf(theme({}))!.version;
    expect(privacyAckOf(theme({}))!.version).toBe(v);
    const english = (over: object) => ackNotice(privacyAckOf(theme(over))!, "en", null).version;
    expect(english({ texts: { en: "Read [it]" } })).not.toBe(english({}));
    expect(privacyAckOf({ theme: { privacyUrl: `${NOTICE}-2`, privacyAck: { enabled: true, texts: {}, reaskDays: null } } } as never)!.version).not.toBe(v);
    expect(privacyAckOf(theme({ enabled: false }))).toBeNull();
    expect(privacyAckOf({ theme: { privacyUrl: null, privacyAck: { enabled: true } } } as never)).toBeNull();
    const ack = privacyAckOf(theme({ reaskDays: 2 }))!;
    const day = 86_400_000;
    const v2 = ackNotice(ack, "it", null).version;
    expect(ackGiven({ privacy_ack_version: v2, privacy_ack_at: new Date(Date.now() - day) }, ack, "it")).toBe(true);
    expect(ackGiven({ privacy_ack_version: v2, privacy_ack_at: new Date(Date.now() - 3 * day) }, ack, "it")).toBe(false);
    expect(ackGiven({ privacy_ack_version: "old", privacy_ack_at: new Date() }, ack, "it")).toBe(false);
    expect(ackGiven({ privacy_ack_version: v2, privacy_ack_at: null }, ack, "it")).toBe(false);
  });
});

/**
 * The version a visitor acknowledges (1.0.50): only what that visitor is shown, their language's text and their notice
 * address. 1.0.49 hashed every text of every language into one version, so a text added for one language asked everybody
 * again; its acknowledgements still count where the visitor's notice is the same.
 */
describe("the version a visitor acknowledges", () => {
  /** 1.0.49's version of a widget with the address NOTICE and no text of its own (computed with 1.0.49's built-in texts). */
  const V1049 = "UFo5uaLExm_kOwgo";
  const widget = (texts: Record<string, string> = {}, versions: Record<string, object> = {}, url = NOTICE) =>
    privacyAckOf({ id: "wgt_1", default_locale: "it", texts: versions, theme: { privacyUrl: url, privacyAck: { enabled: true, texts, reaskDays: null } } } as never)!;
  const version = (ack: ReturnType<typeof widget>, locale: string) => ackNotice(ack, locale, "it").version;
  const given = (ack: ReturnType<typeof widget>, v: string, locale: string) => ackGiven({ privacy_ack_version: v, privacy_ack_at: new Date() }, ack, locale);

  it("changes for a visitor only with their own text or notice address", () => {
    const plain = widget();
    const visitors = ["it-IT", "en-GB", "sl-SI", "ar", "nl-NL"];
    const before = Object.fromEntries(visitors.map((l) => [l, version(plain, l)]));
    // Another language's own text: only its visitors are asked again.
    const french = widget({ fr: "J'ai lu la [politique de confidentialité] de la commune" });
    for (const l of visitors) expect(version(french, l), l).toBe(before[l]);
    expect(version(french, "fr-FR")).not.toBe(version(plain, "fr-FR"));
    // A built-in text added for another language: nobody else is asked again.
    const builtIn = PRIVACY_ACK_TEXTS as Record<string, string>;
    builtIn.nl = "Ik heb de [privacyverklaring] gelezen";
    try {
      const dutch = widget();
      for (const l of ["it-IT", "en-GB", "sl-SI", "ar"]) expect(version(dutch, l), l).toBe(before[l]);
      expect(version(dutch, "nl-NL")).not.toBe(before["nl-NL"]);
    } finally {
      delete builtIn.nl;
    }
    // A language's own notice address: only that language's visitors.
    const english = widget({}, { en: { privacyUrl: `${NOTICE}-en` } });
    expect(version(english, "en-GB")).not.toBe(before["en-GB"]);
    for (const l of ["it-IT", "sl-SI", "ar", "nl-NL"]) expect(version(english, l), l).toBe(before[l]);
    // Their own text, and the main address, ask again.
    expect(version(widget({ it: "Ho letto l'[informativa] del Comune" }), "it-IT")).not.toBe(before["it-IT"]);
    for (const l of visitors) expect(version(widget({}, {}, `${NOTICE}/v2`), l), l).not.toBe(before[l]);
    // Visitors shown the same notice share a version: the main language's is the config's.
    expect(version(plain, "it-IT")).toBe(plain.version);
    expect(version(plain, "nl-NL")).toBe(plain.version);
    expect(version(plain, "sl-SI")).not.toBe(plain.version);
  });

  it("still counts an acknowledgement given on 1.0.49 where the visitor's notice is the same, not where it changed", () => {
    const plain = widget();
    // Italian, English and the other languages 1.0.49 had texts for read the same text at the same address.
    for (const l of ["it-IT", "en-GB", "fr", "de", "es", "pt-BR", "zh", "ja", "nl-NL"]) expect(given(plain, V1049, l), l).toBe(true);
    // Slovenian, Romanian, Albanian, Arabic and Ukrainian visitors read the Italian text on 1.0.49: they are asked again.
    for (const l of ["sl-SI", "ro", "sq", "ar", "uk-UA"]) expect(given(plain, V1049, l), l).toBe(false);
    expect(given(plain, "UFo5uaLExm_kOwgX", "it-IT")).toBe(false);
    // A Slovenian visitor whose widget had its own Slovenian text then reads the same one now.
    const own = widget({ sl: "Prebral sem [obvestilo] občine" });
    for (const l of ["sl-SI", "it-IT", "en-GB"]) expect(given(own, "nWtbyIT5g25ORznm", l), l).toBe(true);
    for (const l of ["ro", "sq", "ar", "uk-UA"]) expect(given(own, "nWtbyIT5g25ORznm", l), l).toBe(false);
    // A Slovenian address of its own, not shown by 1.0.49 (no Slovenian chat then): Slovenian visitors are asked again.
    const slAddress = widget({}, { sl: { privacyUrl: `${NOTICE}-sl` } });
    expect(given(slAddress, V1049, "it-IT")).toBe(true);
    expect(given(slAddress, V1049, "sl-SI")).toBe(false);
    // Another 1.0.49 version (another address) never counts.
    expect(given(widget({}, {}, `${NOTICE}/v2`), V1049, "it-IT")).toBe(false);
  });

  it("asks again for 1.0.49's version where a new language's text is the same but its notice address came since", () => {
    // The widget's own Slovenian text, read on 1.0.49 too; a Slovenian address of its own, which 1.0.49 did not link.
    const slAddress = widget({ sl: "Prebral sem [obvestilo] občine" }, { sl: { privacyUrl: `${NOTICE}-sl` } });
    expect(given(slAddress, "nWtbyIT5g25ORznm", "sl-SI")).toBe(false);
    for (const l of ["it-IT", "en-GB"]) expect(given(slAddress, "nWtbyIT5g25ORznm", l), l).toBe(true);
    expect(slAddress.earlier?.languages).toContain("it");
    expect(slAddress.earlier?.languages).not.toContain("sl");
  });

  it("takes a 1.0.49 version before a search only where it still counts, and refuses with the visitor's notice", () => {
    const w = { id: "wgt_1", default_locale: "it", texts: {}, theme: { privacyUrl: NOTICE, privacyAck: { enabled: true, texts: {}, reaskDays: null, alsoBefore: ["search"] } } } as never;
    expect(() => requireAckBefore(w, "search", V1049, "it-IT")).not.toThrow();
    expect(() => requireAckBefore(w, "search", V1049, "en")).not.toThrow();
    let refused: { details?: { version: string; text: string } } | null = null;
    try {
      requireAckBefore(w, "search", V1049, "sl-SI");
    } catch (err) {
      refused = err as never;
    }
    expect(refused?.details?.text).toBe("Prebral/-a sem obvestilo o varstvu osebnih podatkov");
    expect(refused?.details?.version).toBe(version(widget(), "sl-SI"));
    expect(() => requireAckBefore(w, "search", refused!.details!.version, "sl-SI")).not.toThrow();
    // The Italian visitor's current version is not the Slovenian one.
    expect(() => requireAckBefore(w, "search", version(widget(), "it-IT"), "sl-SI")).toThrow();
  });
});

describe.skipIf(!DB)("privacy acknowledgement over the public API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let widgetId = "";
  let theme: Record<string, unknown> = {};

  const req = (method: string, path: string, o: { token?: string; body?: unknown; admin?: boolean } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: SITE,
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.admin ? { authorization: `Bearer ${key}` } : {}),
        ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (r: Promise<Response>, status: number) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const setAck = async (privacyAck: unknown, privacyUrl: string | null = NOTICE) => {
    const w = await json(req("PATCH", `/v1/admin/widgets/${widgetId}`, { admin: true, body: { theme: { ...theme, privacyUrl, privacyAck } } }), 200);
    return w.theme;
  };
  const session = async (locale = "it-IT", anonymousId = "anon-privacy-abcdefghijklmnop") =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId, locale } }), 201)).token as string;
  const newConversation = async (token: string) => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
  const ask = (token: string, conv: string) => req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Come posso pagare la TARI?" } });
  const acknowledge = (token: string, conv: string, version: string) => req("POST", `/v1/conversations/${conv}/privacy-ack`, { token, body: { version } });
  /** Waits for a run to end, so the next question is not refused as one already in progress. */
  const settled = async (token: string, runId: string) => {
    for (let i = 0; i < 100; i++) {
      const r = await json(req("GET", `/v1/runs/${runId}`, { token }), 200);
      if (!["queued", "running"].includes(r.status)) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    const a = await json(req("POST", "/v1/admin/assistants", { admin: true, body: { name: "Assistant" } }), 201);
    const w = await json(req("POST", "/v1/admin/widgets", { admin: true, body: { assistantId: a.id, name: "Site", allowedOrigins: [SITE], defaultLocale: "it" } }), 201);
    widgetId = w.widget.id;
    theme = w.widget.theme;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is off by default: no acknowledgement in the config, questions go through as before", async () => {
    expect(theme.privacyAck).toBeUndefined();
    const cfg = await json(req("GET", `/v1/widgets/${widgetId}/config`), 200);
    expect(cfg.privacyAck).toBeNull();
    const token = await session();
    const conv = await newConversation(token);
    const run = await json(ask(token, conv), 202);
    await settled(token, run.run.id);
    expect((await json(acknowledge(token, conv, "anything"), 200))).toEqual({ required: false, version: null, acknowledgedAt: null });
    expect((await json(req("GET", `/v1/conversations/${conv}`, { token }), 200)).privacyAcknowledgedAt).toBeNull();
  });

  it("refuses a question until the notice is acknowledged, then records the time on the conversation", async () => {
    const saved = await setAck({ enabled: true });
    expect(saved.privacyAck).toEqual({ enabled: true, texts: {}, reaskDays: null });
    const cfg = await json(req("GET", `/v1/widgets/${widgetId}/config`), 200);
    expect(cfg.privacyAck).toMatchObject({ url: NOTICE, texts: {}, reaskDays: null, version: expect.stringMatching(/^[\w-]{16}$/) });

    const token = await session("it-IT");
    const conv = await newConversation(token);
    const refused = await json(ask(token, conv), 428);
    expect(refused.error.code).toBe("privacy_ack_required");
    // Everything a text-only client shows, in the session's language.
    expect(refused.error.details).toEqual({
      version: cfg.privacyAck.version,
      text: "Ho letto l'informativa privacy",
      markdown: `Ho letto l'[informativa privacy](${NOTICE})`,
      links: [{ label: "informativa privacy", url: NOTICE }],
      url: NOTICE,
      reaskDays: null,
    });
    // Nothing was stored for the refused question.
    expect((await json(req("GET", `/v1/conversations/${conv}/messages`, { token }), 200)).items).toEqual([]);

    // An old version is refused with the current text.
    expect((await json(acknowledge(token, conv, "stale-version"), 428)).error.details.version).toBe(cfg.privacyAck.version);
    const before = Date.now();
    const ok = await json(acknowledge(token, conv, cfg.privacyAck.version), 200);
    expect(ok).toMatchObject({ required: true, version: cfg.privacyAck.version });
    expect(Date.parse(ok.acknowledgedAt)).toBeGreaterThanOrEqual(before - 1000);
    // Acknowledging again keeps the first time.
    expect((await json(acknowledge(token, conv, cfg.privacyAck.version), 200)).acknowledgedAt).toBe(ok.acknowledgedAt);
    expect((await json(req("GET", `/v1/conversations/${conv}`, { token }), 200)).privacyAcknowledgedAt).toBe(ok.acknowledgedAt);
    const [row] = await sql<{ privacy_ack_version: string }[]>`SELECT privacy_ack_version FROM conversations WHERE id = ${conv}`;
    expect(row!.privacy_ack_version).toBe(cfg.privacyAck.version);
    const listed = await json(req("GET", `/v1/admin/conversations`, { admin: true }), 200);
    expect(listed.items.find((c: { id: string }) => c.id === conv).privacyAcknowledgedAt).toBe(ok.acknowledgedAt);

    const run = await json(ask(token, conv), 202);
    await settled(token, run.run.id);
    // Another conversation of the same visitor is asked too: the widget sends the acknowledgement it keeps.
    const other = await newConversation(token);
    expect((await json(ask(token, other), 428)).error.code).toBe("privacy_ack_required");

    // A data access request shows when, and which version of the notice, the person acknowledged in each conversation.
    const [owner] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${conv}`;
    const res = await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent(owner!.subject_id)}`, { admin: true });
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l.id === conv)).toMatchObject({ privacyAcknowledgedAt: ok.acknowledgedAt, privacyAckVersion: cfg.privacyAck.version });
    expect(lines.find((l) => l.id === other)).toMatchObject({ privacyAcknowledgedAt: null, privacyAckVersion: null });
  });

  it("asks again when the text or the notice address changes, in the visitor's language with every link", async () => {
    await setAck({ enabled: true });
    const token = await session("en-GB");
    const conv = await newConversation(token);
    const v1 = (await json(ask(token, conv), 428)).error.details.version;
    expect((await json(ask(token, conv), 428)).error.details.text).toBe("I have read the privacy notice");
    await json(acknowledge(token, conv, v1), 200);
    const run = await json(ask(token, conv), 202);
    await settled(token, run.run.id);

    const texts = { en: "I have read the [privacy notice] and the [terms of use](https://www.example.org/terms)." };
    await setAck({ enabled: true, texts });
    const changed = (await json(ask(token, conv), 428)).error.details;
    expect(changed.version).not.toBe(v1);
    expect(changed.links).toEqual([
      { label: "privacy notice", url: NOTICE },
      { label: "terms of use", url: "https://www.example.org/terms" },
    ]);
    expect(changed.markdown).toBe(`I have read the [privacy notice](${NOTICE}) and the [terms of use](https://www.example.org/terms).`);
    await json(acknowledge(token, conv, changed.version), 200);
    await settled(token, (await json(ask(token, conv), 202)).run.id);

    await setAck({ enabled: true, texts }, `${NOTICE}/v2`);
    const moved = (await json(ask(token, conv), 428)).error.details;
    expect(moved.version).not.toBe(changed.version);
    expect(moved.url).toBe(`${NOTICE}/v2`);
  });

  it("asks again after the days set, and records the new time", async () => {
    await setAck({ enabled: true, reaskDays: 30 });
    const token = await session();
    const conv = await newConversation(token);
    const v = (await json(ask(token, conv), 428)).error.details.version;
    const first = (await json(acknowledge(token, conv, v), 200)).acknowledgedAt;
    await settled(token, (await json(ask(token, conv), 202)).run.id);
    await sql`UPDATE conversations SET privacy_ack_at = now() - interval '31 days' WHERE id = ${conv}`;
    expect((await json(ask(token, conv), 428)).error.details.reaskDays).toBe(30);
    const again = (await json(acknowledge(token, conv, v), 200)).acknowledgedAt;
    expect(Date.parse(again)).toBeGreaterThan(Date.parse(first) - 1000);
    expect(Date.parse(again)).toBeGreaterThan(Date.now() - 60_000);
    await json(ask(token, conv), 202);
  });

  it("two tabs acknowledging at once keep the first time", async () => {
    await setAck({ enabled: true });
    const token = await session();
    const conv = await newConversation(token);
    const v = (await json(ask(token, conv), 428)).error.details.version;
    // Both requests read the conversation before either writes: the test holds its row until both wait for it.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = sql.begin(async (tx) => {
      await tx`SELECT 1 FROM conversations WHERE id = ${conv} FOR UPDATE`;
      held();
      await released;
    });
    await holding;
    const waiting = async (n: number) => {
      for (let i = 0; i < 300; i++) {
        const [r] = await sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (r!.n >= n) return;
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error(`fewer than ${n} requests wait for the conversation`);
    };
    const first = json(acknowledge(token, conv, v), 200);
    await waiting(1);
    await new Promise((ok) => setTimeout(ok, 30)); // the second one starts later: its time would differ
    const second = json(acknowledge(token, conv, v), 200);
    await waiting(2);
    release();
    await holder;
    const [a, b] = await Promise.all([first, second]);
    expect(b.acknowledgedAt).toBe(a.acknowledgedAt);
    expect((await json(req("GET", `/v1/conversations/${conv}`, { token }), 200)).privacyAcknowledgedAt).toBe(a.acknowledgedAt);
  });

  it("refuses to switch it on without the notice address, and switching it off lets questions through", async () => {
    const r = await req("PATCH", `/v1/admin/widgets/${widgetId}`, { admin: true, body: { theme: { ...theme, privacyUrl: null, privacyAck: { enabled: true } } } });
    expect(r.status).toBe(400);
    await setAck({ enabled: false });
    const token = await session();
    const conv = await newConversation(token);
    await json(ask(token, conv), 202);
  });

  it("links a language's own notice only where the chat offers that language, and asks nobody again for the others", async () => {
    await setAck({ enabled: true });
    const plain = (await json(req("GET", `/v1/widgets/${widgetId}/config`), 200)).privacyAck.version;
    const ITALIAN = `${NOTICE}-it-versione`;
    const patch = (body: object) => json(req("PATCH", `/v1/admin/widgets/${widgetId}`, { admin: true, body }), 200);
    const config = () => json(req("GET", `/v1/widgets/${widgetId}/config`), 200);
    const refusal = async (locale: string) => {
      const token = await session(locale);
      return (await json(ask(token, await newConversation(token)), 428)).error.details;
    };
    try {
      // An English widget offers its Italian version, and links its Italian notice for Italian visitors.
      await patch({ defaultLocale: "en", texts: { it: { subtitle: "Comune", privacyUrl: ITALIAN } } });
      expect((await config()).texts.it.privacyUrl).toBe(ITALIAN);
      expect((await refusal("it-IT")).url).toBe(ITALIAN);
      expect((await refusal("en-GB")).url).toBe(NOTICE);
      // Switched to Italian: its main texts are the Italian ones, so the version and its address are not shown.
      await patch({ defaultLocale: "it" });
      const cfg = await config();
      expect([cfg.texts.it, cfg.privacyAck.version]).toEqual([undefined, plain]);
      expect(await refusal("it-IT")).toMatchObject({ url: NOTICE, version: plain });
      // A version in a language the chat has no interface for is never shown: nobody is asked again for its address.
      await patch({ texts: { it: { subtitle: "Comune", privacyUrl: ITALIAN }, ru: { subtitle: "Мэрия", privacyUrl: `${NOTICE}-ru` } } });
      expect(await refusal("ru-RU")).toMatchObject({ url: NOTICE, version: plain });
    } finally {
      await patch({ defaultLocale: "it", texts: {} });
    }
  });

  it("asks a visitor again only when the notice they are shown changes, and gives a text-only client each one's version", async () => {
    await setAck({ enabled: true });
    const token = await session("it-IT", "anon-privacy-v150-italian-visitor");
    const conv = await newConversation(token);
    const v = (await json(ask(token, conv), 428)).error.details.version;
    await json(acknowledge(token, conv, v), 200);
    await settled(token, (await json(ask(token, conv), 202)).run.id);
    // A French text of the widget's own: the Italian visitor goes on without being asked again.
    await setAck({ enabled: true, texts: { fr: "J'ai lu la [politique de confidentialité] de la commune" } });
    await settled(token, (await json(ask(token, conv), 202)).run.id);
    // The config: the main notice's version (Italian, and every language without a notice of its own), then the others'.
    const cfg = (await json(req("GET", `/v1/widgets/${widgetId}/config`), 200)).privacyAck;
    expect(cfg.version).toBe(v);
    expect(cfg.versions.it).toBeUndefined();
    const fr = await session("fr-FR", "anon-privacy-v150-french-visitor");
    const french = (await json(ask(fr, await newConversation(fr)), 428)).error.details;
    expect(french.text).toBe("J'ai lu la politique de confidentialité de la commune");
    expect(cfg.versions.fr).toBe(french.version);
    // A text-only client: the refusal's version, acknowledged, lets the question through; the Italian one does not.
    const sl = await session("sl-SI", "anon-privacy-v150-slovenian-visitor");
    const slConv = await newConversation(sl);
    const slovenian = (await json(ask(sl, slConv), 428)).error.details;
    expect(slovenian.text).toBe("Prebral/-a sem obvestilo o varstvu osebnih podatkov");
    expect([slovenian.version === v, slovenian.version]).toEqual([false, cfg.versions.sl]);
    expect((await json(acknowledge(sl, slConv, v), 428)).error.details.version).toBe(slovenian.version);
    expect((await json(acknowledge(sl, slConv, slovenian.version), 200)).version).toBe(slovenian.version);
    await settled(sl, (await json(ask(sl, slConv), 202)).run.id);
  });

  it("counts an acknowledgement stored by 1.0.49 for Italian and English visitors, whose notice is the same, not for Slovenian ones", async () => {
    await setAck({ enabled: true });
    /** 1.0.49's version of this widget (the address NOTICE, no text of its own), as its conversations and browsers hold it. */
    const V1049 = "UFo5uaLExm_kOwgo";
    const cfg = (await json(req("GET", `/v1/widgets/${widgetId}/config`), 200)).privacyAck;
    const t = { it: await session("it-IT", "anon-privacy-v149-italian-visitor"), en: await session("en-GB", "anon-privacy-v149-english-visitor"), sl: await session("sl-SI", "anon-privacy-v149-slovenian-visitor") };
    const c = { it: await newConversation(t.it), en: await newConversation(t.en), sl: await newConversation(t.sl) };
    await sql`UPDATE conversations SET privacy_ack_version = ${V1049}, privacy_ack_at = now() - interval '2 days' WHERE id IN ${sql([c.it, c.en, c.sl])}`;
    await settled(t.it, (await json(ask(t.it, c.it), 202)).run.id);
    await settled(t.en, (await json(ask(t.en, c.en), 202)).run.id);
    // Slovenian visitors read the Italian text on 1.0.49: they read their own now, and are asked for it.
    const slovenian = (await json(ask(t.sl, c.sl), 428)).error.details;
    expect(slovenian.text).toBe("Prebral/-a sem obvestilo o varstvu osebnih podatkov");
    expect((await json(acknowledge(t.sl, c.sl, V1049), 428)).error.details.version).toBe(slovenian.version);
    const slStarted = await json(req("POST", "/v1/conversations", { token: t.sl, body: { privacyAckVersion: V1049 } }), 201);
    expect(slStarted.privacyAcknowledgedAt).toBeNull();
    // Browsers keep 1.0.49's version: the config says for which languages it still counts.
    expect(cfg.earlier.version).toBe(V1049);
    expect(cfg.earlier.languages).toEqual(expect.arrayContaining(["it", "en", "fr", "de", "es", "pt", "zh", "ja"]));
    for (const l of ["sl", "ro", "sq", "ar", "uk"]) expect(cfg.earlier.languages).not.toContain(l);
    // Sent by such a browser it is taken, and the conversation holds the current version.
    const fresh = await newConversation(t.it);
    expect((await json(acknowledge(t.it, fresh, V1049), 200)).version).toBe(cfg.version);
    const started = await json(req("POST", "/v1/conversations", { token: t.en, body: { privacyAckVersion: V1049 } }), 201);
    expect(started.privacyAcknowledgedAt).not.toBeNull();
    const rows = await sql<{ id: string; privacy_ack_version: string }[]>`SELECT id, privacy_ack_version FROM conversations WHERE id IN ${sql([fresh, started.id])}`;
    // The English visitor's current version is English's own (its built-in text differs from the main one).
    expect(Object.fromEntries(rows.map((r) => [r.id, r.privacy_ack_version]))).toEqual({ [fresh]: cfg.version, [started.id]: cfg.versions.en });
  });

  it("asks again after the days set a visitor whose conversation holds 1.0.49's version", async () => {
    await setAck({ enabled: true, reaskDays: 30 });
    const V1049 = "UFo5uaLExm_kOwgo";
    expect((await json(req("GET", `/v1/widgets/${widgetId}/config`), 200)).privacyAck.earlier.version).toBe(V1049);
    const token = await session("it-IT", "anon-privacy-v149-days-visitor");
    const recent = await newConversation(token);
    const old = await newConversation(token);
    await sql`UPDATE conversations SET privacy_ack_version = ${V1049}, privacy_ack_at = now() - interval '29 days' WHERE id = ${recent}`;
    await sql`UPDATE conversations SET privacy_ack_version = ${V1049}, privacy_ack_at = now() - interval '31 days' WHERE id = ${old}`;
    await settled(token, (await json(ask(token, recent), 202)).run.id);
    expect((await json(ask(token, old), 428)).error.details.reaskDays).toBe(30);
  });
});
