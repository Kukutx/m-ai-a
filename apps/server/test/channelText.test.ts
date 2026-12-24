/**
 * Channels without a database: how answers read on each markup (direction rule 7), splitting, sources, stop words,
 * and the adapters' checks and parsing against recorded payloads in the providers' documented formats
 * (test/fixtures/channels/README.md links the formats).
 */
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EVIDENCE_TOPICS, requiredFor, type Connection, type InboundRequest } from "../src/channels/adapter.js";
import { ADAPTERS, adapterInfo } from "../src/channels/adapters/index.js";
import { simulator } from "../src/channels/adapters/simulator.js";
import { htmlToPlain, telegram, TELEGRAM_SECRET_HEADER } from "../src/channels/adapters/telegram.js";
import { whatsapp } from "../src/channels/adapters/whatsapp.js";
import { isExportWord, isStopWord, optionByWords } from "../src/channels/core.js";
import { messages } from "../src/i18n/messages.js";
import { composeForChannel, plainForMarkup, sourceLines, toChannelText } from "../src/channels/text.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/channels/${name}`, import.meta.url));
const conn = (settings: Connection["settings"], secrets: Record<string, string>): Connection => ({
  widgetId: "wgt_1",
  tenantId: "ten_1",
  settings,
  secrets,
  webhookUrl: "https://assistant.example.com/v1/channels/wgt_1/webhook",
  allowPrivate: false,
});
const post = (body: Uint8Array, headers: Record<string, string>): InboundRequest => ({
  method: "POST",
  url: new URL("https://assistant.example.com/v1/channels/wgt_1/webhook"),
  headers: new Headers(headers),
  body,
});
const sign = (secret: string, body: Uint8Array) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("channel text", () => {
  const md = "## Opening hours\n\n**Monday** to *Friday*, see [the page](https://example.com/hours?a=1&b=2) [1].\n\n- one\n- two\n\nUse `code` & <tags>.";

  it("writes Markdown in each channel's markup", () => {
    expect(toChannelText(md, "stars")).toBe(
      "*Opening hours*\n\n*Monday* to _Friday_, see the page (https://example.com/hours?a=1&b=2) [1].\n\n• one\n• two\n\nUse `code` & <tags>.",
    );
    expect(toChannelText(md, "html")).toBe(
      '<b>Opening hours</b>\n\n<b>Monday</b> to <i>Friday</i>, see <a href="https://example.com/hours?a=1&amp;b=2">the page</a> [1].\n\n• one\n• two\n\nUse <code>code</code> &amp; &lt;tags&gt;.',
    );
    expect(toChannelText(md, "plain")).toBe("Opening hours\n\nMonday to Friday, see the page (https://example.com/hours?a=1&b=2) [1].\n\n• one\n• two\n\nUse code & <tags>.");
  });

  it("escapes everything the HTML markup does not use, also inside links and code", () => {
    const out = toChannelText('A <script>alert("x")</script> & [x](https://example.com/?q="a"<b>) `<i>`', "html");
    expect(out).not.toMatch(/<script|<\/script|<i>(?!<)/i);
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("<code>&lt;i&gt;</code>");
    // Only the tags the converter writes, all closed.
    const tags = [...out.matchAll(/<\/?([a-z]+)[^>]*>/gi)].map((m) => m[1]);
    expect(new Set(tags)).toEqual(new Set(["code"]));
  });

  it("keeps underscores and stars inside addresses and words", () => {
    expect(toChannelText("See https://example.com/a_b_c and snake_case_name, 2*3*4.", "stars")).toBe("See https://example.com/a_b_c and snake_case_name, 2*3*4.");
    expect(toChannelText("A link to [mail](mailto:x@example.com) keeps its words.", "html")).toBe("A link to mail keeps its words.");
    // An address with parentheses is read whole: nothing of it is left after the words.
    expect(toChannelText("Use [this](javascript:alert(1)) now.", "html")).toBe("Use this now.");
    expect(toChannelText("See [Foo](https://en.wikipedia.org/wiki/Foo_(bar)).", "stars")).toBe("See Foo (https://en.wikipedia.org/wiki/Foo_(bar)).");
  });

  it("nests crossed bold and italic as Telegram's HTML needs, and reads HTML back as plain text", () => {
    expect(toChannelText("**bold _both** italic_", "html")).toBe("<b>bold <i>both</i></b><i> italic</i>");
    expect(toChannelText("_a **b_ c**", "html")).toBe("<i>a <b>b</b></i><b> c</b>");
    const nests = (html: string) => {
      const open: string[] = [];
      for (const m of html.matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
        if (!m[1]) open.push(m[2]!);
        else if (open.pop() !== m[2]) return false;
      }
      return open.length === 0;
    };
    for (const md of ["**a _b ~~c** d_ e~~", "_x **y_ z** and **q**", "~~s **t~~ u**"]) expect(nests(toChannelText(md, "html")), md).toBe(true);
    expect(htmlToPlain('<b>A</b> &amp; <i>b</i> &lt;c&gt; <a href="https://example.com/?a=1&amp;b=2">page</a>')).toBe("A & b <c> page (https://example.com/?a=1&b=2)");
    expect(htmlToPlain('<a href="https://example.com/"><b>bold</b> page</a> and <a href="https://example.com/">https://example.com/</a>')).toBe("bold page (https://example.com/) and https://example.com/");
    expect(htmlToPlain("&lt;script&gt;x&lt;/script&gt; 1 < 2")).toBe("<script>x</script> 1 < 2");
  });

  it("reads one sign inside the other, and leaves the stars that are none (1.0.59)", () => {
    for (const [from, stars, html] of [
      ["Serve ***subito*** la carta.", "Serve *_subito_* la carta.", "Serve <b><i>subito</i></b> la carta."],
      ["Serve **la carta *vera***.", "Serve *la carta _vera_*.", "Serve <b>la carta <i>vera</i></b>."],
      ["Serve **la *carta* nuova** e *la **mia** carta*.", "Serve *la _carta_ nuova* e _la *mia* carta_.", "Serve <b>la <i>carta</i> nuova</b> e <i>la <b>mia</b> carta</i>."],
      ["### Orari *estivi*", "*Orari _estivi_*", "<b>Orari <i>estivi</i></b>"],
    ]) {
      expect(toChannelText(from!, "stars")).toBe(stars);
      expect(toChannelText(from!, "html")).toBe(html);
      expect(toChannelText(from!, "plain")).not.toContain("*");
    }
    for (const same of ["22 €*, 30 €* e 40 €** (IVA inclusa).", "Campi (*) obbligatori, (*) anche qui.", "Con (**) no, con (**) nemmeno.", "Cerca *.pdf o *.docx.", "5 * 3 e 2*3 metri"])
      for (const markup of ["stars", "html", "plain"] as const) expect(toChannelText(same, markup)).toBe(same);
    expect(toChannelText('Vedi [la pagina](https://example.com/a "Titolo") e ![foto](https://example.com/b.png).', "stars")).toBe(
      "Vedi la pagina (https://example.com/a) e foto (https://example.com/b.png).",
    );
    const long = `${"**a *b ".repeat(3000)}\n${"*a ".repeat(3000)}`;
    const from = process.cpuUsage().user;
    toChannelText(long, "html");
    expect((process.cpuUsage().user - from) / 1000).toBeLessThan(2000);
  });

  it("turns a table with short dashes, or without bars at its sides, into lines too (1.0.59)", () => {
    const lines = "Orari:\n• Giorno: Lunedì · Ore: 9:00\n• Giorno: Martedì · Ore: 10:00";
    expect(toChannelText("Orari:\n| Giorno | Ore |\n| :-: | --- |\n| Lunedì | 9:00 |\n| Martedì | 10:00 |", "plain")).toBe(lines);
    expect(toChannelText("Orari:\nGiorno | Ore\n---|---\nLunedì | 9:00\nMartedì | 10:00", "plain")).toBe(lines);
    // No line of dashes: words with a bar in them.
    expect(toChannelText("Lunedì | Martedì\n- sempre", "plain")).toBe("Lunedì | Martedì\n• sempre");
  });

  it("turns tables into lines", () => {
    const table = "| Office | Hours |\n|---|---|\n| Registry | 9–12 |\n| Library | 14–18 |";
    expect(toChannelText(table, "plain")).toBe("• Office: Registry · Hours: 9–12\n• Office: Library · Hours: 14–18");
  });

  it("lists every cited page once, a link where the channel has them, the title alone without an address", () => {
    const cites = [
      { index: 2, title: "Library", url: "https://example.com/library" },
      { index: 1, title: "Registry & certificates", url: "https://example.com/registry" },
      { index: 3, title: "Leaflet", url: null },
      { index: 4, title: "Fourth", url: "https://example.com/4" },
      // A page cited twice is one row (citedAnswer numbers citations by page).
      { index: 1, title: "Registry & certificates", url: "https://example.com/registry" },
    ];
    expect(sourceLines(cites, "stars")).toEqual([
      "1. Registry & certificates: https://example.com/registry",
      "2. Library: https://example.com/library",
      "3. Leaflet",
      "4. Fourth: https://example.com/4",
    ]);
    expect(sourceLines(cites, "html")[0]).toBe('1. <a href="https://example.com/registry">Registry &amp; certificates</a>');
  });

  it("puts one answer in one message whenever it fits, and splits a longer one between paragraphs", () => {
    const conv = (x: string) => toChannelText(x, "plain");
    expect(composeForChannel([{ text: "Notice", convert: (x) => x }, { text: "Short answer.", convert: conv }], 4096)).toEqual(["Notice\n\nShort answer."]);
    const para = (c: string) => c.repeat(1500);
    const pieces = composeForChannel([{ text: `${para("a")}\n\n${para("b")}\n\n${para("c")}`, convert: conv }], 4096);
    expect(pieces).toEqual([`${para("a")}\n\n${para("b")}`, para("c")]);
    // A paragraph longer than the limit is cut at a sentence, never in the middle of a surrogate pair.
    const long = `${"Word ".repeat(1000)}😀😀😀. ${"Tail ".repeat(10)}`;
    const cut = composeForChannel([{ text: long, convert: conv }], 1000);
    for (const p of cut) {
      expect(p.length).toBeLessThanOrEqual(1000);
      expect(/[\ud800-\udbff]$/.test(p)).toBe(false);
    }
    expect(cut.join(" ").replace(/\s+/g, " ")).toBe(long.trim().replace(/\s+/g, " "));
  });

  it("splits Telegram text at 4096 with every piece's HTML whole", () => {
    const text = Array.from({ length: 30 }, (_, i) => `**Step ${i}** & <more> ${"x".repeat(200)}`).join("\n\n");
    const pieces = composeForChannel([{ text, convert: (x) => toChannelText(x, "html") }], 4096);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) {
      expect(p.length).toBeLessThanOrEqual(4096);
      expect((p.match(/<b>/g) ?? []).length).toBe((p.match(/<\/b>/g) ?? []).length);
      expect(p).not.toMatch(/<more>/);
    }
  });

  it("reads a whole message asking for nothing more as a stop, in any language, and nothing else", () => {
    for (const w of ["STOP", "stop.", " Stop! ", "退订", "Stopp"]) expect(isStopWord(w), w).toBe(true);
    // As people copy it from «write "STOP"», on another keyboard, or with a sign after it.
    for (const w of ["«STOP»", "\"Stop\"", "*STOP*", "/stop", "ＳＴＯＰ", "S\u200bTOP", "STOP 🛑", "STOP ❤️", "⚠️ stop ⚠️", "Stop ‼️", "👍🏽 stop", "arre\u0302t", "«退订»"]) expect(isStopWord(w), w).toBe(true);
    for (const w of ["«esporta»", "Esporta  i miei\ndati.", "/export"]) expect(isExportWord(w), w).toBe(true);
    for (const w of ["stop the noise", "please stop", "", null, "bus stop times?", "stop 1️⃣", "stop𠀋"]) expect(isStopWord(w), String(w)).toBe(false);
  });

  it("a long message is compared with the words of a request quickly", () => {
    const t = process.cpuUsage();
    expect(isStopWord(`stop${" ".repeat(80_000)}x`)).toBe(false);
    expect(isStopWord(`stop${".".repeat(80_000)}`)).toBe(true);
    expect(isExportWord(`stop${" ".repeat(80_000)}x`)).toBe(false);
    const used = process.cpuUsage(t);
    expect((used.user + used.system) / 1000).toBeLessThan(500);
  });

  it("picks the option whose words a person types, in the label's earlier wording too (1.0.55)", () => {
    const card = messages("it").handoffCard;
    const options = [{ label: card.yes }, { label: card.no }];
    expect(optionByWords(options, "sì, PARLARE con un operatore!")).toBe(options[0]);
    expect(optionByWords(options, "Sì, parla con un operatore")).toBe(options[0]);
    expect(optionByWords(options, "no continua con l'assistente")).toBe(options[1]);
    // An option stored before the change answers to the current words as well.
    const stored = [{ label: "Sì, parla con un operatore" }];
    expect(optionByWords(stored, card.yes)).toBe(stored[0]);
    // Other words pick nothing; other labels only by their own words.
    for (const t of ["Sì", "parla con un operatore", "", "!!"]) expect(optionByWords(options, t), t).toBeNull();
    expect(optionByWords([{ label: "Orari dell'anagrafe" }], "orari dell anagrafe")).toEqual({ label: "Orari dell'anagrafe" });
  });

  it("escapes a plain line for HTML only", () => {
    expect(plainForMarkup("A & B <c>", "html")).toBe("A &amp; B &lt;c&gt;");
    expect(plainForMarkup("A & B <c>", "stars")).toBe("A & B <c>");
  });
});

describe("WhatsApp adapter", () => {
  const settings = { phoneNumberId: "106540352242922", verification: "signature", apiBaseUrl: "https://graph.facebook.com", apiVersion: "v24.0", messagesPath: "{version}/{phoneNumberId}/messages", authHeader: "Authorization", verifyHeader: "X-Webhook-Token" };
  const c = conn(settings, { accessToken: "token", appSecret: "app-secret", verifyToken: "verify-me" });

  it("accepts only calls signed with the app secret (X-Hub-Signature-256)", () => {
    const body = fixture("whatsapp-text.json");
    expect(whatsapp.verify(post(body, { "x-hub-signature-256": sign("app-secret", body) }), c)).toBe(true);
    expect(whatsapp.verify(post(body, { "x-hub-signature-256": sign("another-secret", body) }), c)).toBe(false);
    expect(whatsapp.verify(post(body, { "x-hub-signature-256": sign("app-secret", body).slice(0, 20) }), c)).toBe(false);
    expect(whatsapp.verify(post(body, {}), c)).toBe(false);
    // The body changed after signing.
    const changed = new TextEncoder().encode(new TextDecoder().decode(body).replace("color", "colour"));
    expect(whatsapp.verify(post(changed, { "x-hub-signature-256": sign("app-secret", body) }), c)).toBe(false);
    // Without an app secret nothing passes.
    expect(whatsapp.verify(post(body, { "x-hub-signature-256": sign("", body) }), conn(settings, { verifyToken: "verify-me" }))).toBe(false);
  });

  it("answers the first handshake only with the verify token", () => {
    const get = (q: string): InboundRequest => ({ method: "GET", url: new URL(`https://assistant.example.com/v1/channels/wgt_1/webhook?${q}`), headers: new Headers(), body: new Uint8Array() });
    expect(whatsapp.handshake!(get("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=1158201444"), c)).toEqual({ status: 200, body: "1158201444" });
    expect(whatsapp.handshake!(get("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"), c)).toEqual({ status: 403, body: "forbidden" });
  });

  it("parses texts, kinds it does not read, button replies; drops reactions, statuses and other numbers", () => {
    const parse = (f: string, cc = c) => whatsapp.parse(post(fixture(f), {}), cc).messages;
    expect(parse("whatsapp-text.json")).toEqual([
      { id: "wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=", address: "16505551234", name: "Sheena Nelson", kind: "text", text: "Does it come in another color?", sentAt: new Date(1749416383_000) },
    ]);
    // A photo: its caption as the words, and the media id to fetch it for a person of the team (1.0.55).
    expect(parse("whatsapp-image.json").map((m) => [m.kind, m.text, m.media])).toEqual([["image", "Black jacket", { ref: "1003383421387256", mime: "image/jpeg", name: null }]]);
    expect(parse("whatsapp-button-reply.json").map((m) => [m.kind, m.text])).toEqual([["choice", "c_opaque-choice-id"]]);
    expect(parse("whatsapp-reaction.json")).toEqual([]);
    expect(parse("whatsapp-status.json")).toEqual([]);
    expect(parse("whatsapp-text.json", conn({ ...settings, phoneNumberId: "999" }, c.secrets))).toEqual([]);
  });

  it("checks a gateway's calls by a header when set so", () => {
    const g = conn({ ...settings, verification: "header" }, { accessToken: "k", verifyToken: "verify-me" });
    const body = fixture("whatsapp-text.json");
    expect(whatsapp.verify(post(body, { "x-webhook-token": "verify-me" }), g)).toBe(true);
    expect(whatsapp.verify(post(body, { "x-webhook-token": "nope" }), g)).toBe(false);
    expect(requiredFor(whatsapp, { ...settings, verification: "header" })).toEqual(["verifyHeader"]);
    expect(requiredFor(whatsapp, settings)).toEqual(["appSecret"]);
    // Empty, the check is its default (the signature); a template asks for its language, an emptied one no more.
    expect(requiredFor(whatsapp, { ...settings, verification: null })).toEqual(["appSecret"]);
    expect(requiredFor(whatsapp, { ...settings, reopenTemplate: "riapri_chat" })).toEqual(["appSecret", "reopenLanguage"]);
    expect(requiredFor(whatsapp, { ...settings, reopenTemplate: " " })).toEqual(["appSecret"]);
  });
});

describe("Channel fields", () => {
  it("name, in every neededWith and onlyWith, another field of the same adapter and, with a value, one of its choices", () => {
    for (const a of ADAPTERS)
      for (const f of a.fields)
        for (const w of [f.neededWith, f.onlyWith]) {
          if (!w) continue;
          const other = a.fields.find((x) => x.name === w.field);
          expect(other, `${a.id}.${f.name}: ${w.field} is a field of ${a.id}`).toBeDefined();
          expect(w.field, `${a.id}.${f.name}: another field`).not.toBe(f.name);
          if (w.value !== undefined) expect(other?.options ?? [], `${a.id}.${f.name}: ${w.value} is a choice of ${w.field}`).toContain(w.value);
        }
  });
});

describe("Telegram adapter", () => {
  const c = conn({ apiBaseUrl: "https://api.telegram.org", groups: false, botUsername: "comune_example_bot", botId: "7000000001" }, { botToken: "123456:ABC", webhookSecret: "s3cret-token" });

  it("accepts only calls with the secret token of setWebhook", () => {
    const body = fixture("telegram-text.json");
    expect(telegram.verify(post(body, { [TELEGRAM_SECRET_HEADER]: "s3cret-token" }), c)).toBe(true);
    expect(telegram.verify(post(body, { [TELEGRAM_SECRET_HEADER]: "s3cret-tokeN" }), c)).toBe(false);
    // Part of the token, or the token with more after it, is not the token.
    expect(telegram.verify(post(body, { [TELEGRAM_SECRET_HEADER]: "s3cret" }), c)).toBe(false);
    expect(telegram.verify(post(body, { [TELEGRAM_SECRET_HEADER]: "s3cret-token-and-more" }), c)).toBe(false);
    expect(telegram.verify(post(body, {}), c)).toBe(false);
    expect(telegram.verify(post(body, { [TELEGRAM_SECRET_HEADER]: "" }), conn(c.settings, { botToken: "x" }))).toBe(false);
  });

  it("parses updates by update_id: text, /start, a voice note, a button (answered in the webhook's own answer)", () => {
    const parse = (f: string, cc = c) => telegram.parse(post(fixture(f), {}), cc);
    expect(parse("telegram-text.json").messages).toEqual([
      { id: "123456:849571001", address: "1111111111", name: "Ada Rossi", kind: "text", text: "Quali sono gli orari dell'anagrafe?", sentAt: new Date(1765190400_000), locale: "it" },
    ]);
    expect(parse("telegram-start.json").messages.map((m) => [m.kind, m.text])).toEqual([["start", null]]);
    expect(parse("telegram-voice.json").messages.map((m) => m.kind)).toEqual(["audio"]);
    const cb = parse("telegram-callback.json");
    expect(cb.messages.map((m) => [m.id, m.kind, m.text, m.address])).toEqual([["123456:849571003", "choice", "c_opaque-choice-id", "1111111111"]]);
    // Each bot counts its own update_ids: another bot's update with the same number is another message.
    expect(parse("telegram-text.json", conn(c.settings, { ...c.secrets, botToken: "654321:XYZ" })).messages[0]!.id).toBe("654321:849571001");
    expect(JSON.parse(cb.response!.body)).toEqual({ method: "answerCallbackQuery", callback_query_id: "4382bfdwdsb323b2d9" });
  });

  it("reads groups only when switched on, and then only messages to the bot", () => {
    expect(telegram.parse(post(fixture("telegram-group.json"), {}), c).messages).toEqual([]);
    const on = conn({ ...c.settings, groups: true }, c.secrets);
    const [m] = telegram.parse(post(fixture("telegram-group.json"), {}), on).messages;
    expect(m).toMatchObject({ address: "-1001234567890:2222222222", kind: "text", text: "when is the library open?" });
    const chatter = JSON.parse(fixture("telegram-group.json").toString()) as { message: { text: string } };
    chatter.message.text = "nice weather today";
    expect(telegram.parse(post(new TextEncoder().encode(JSON.stringify(chatter)), {}), on).messages).toEqual([]);
  });
});

describe("simulator adapter", () => {
  it("accepts only calls signed with its secret", () => {
    const c = conn({}, { secret: "sim" });
    const body = new TextEncoder().encode(JSON.stringify({ messages: [{ id: "1", from: "+390000", text: "hi" }] }));
    expect(simulator.verify(post(body, { "x-simulator-signature": sign("sim", body) }), c)).toBe(true);
    expect(simulator.verify(post(body, { "x-simulator-signature": sign("other", body) }), c)).toBe(false);
    expect(simulator.verify(post(body, { "x-simulator-signature": sign("", body) }), conn({}, {}))).toBe(false);
  });
});

describe("adapter manifests", () => {
  it("each has a test record covering every topic, a reason with each entry", () => {
    for (const a of ADAPTERS) {
      expect(a.evidence.map((e) => e.capability).sort(), a.id).toEqual([...EVIDENCE_TOPICS].sort());
      for (const e of a.evidence) expect(e.note.trim().length, `${a.id}: ${e.capability}`).toBeGreaterThan(10);
    }
    // Nothing is claimed as tried on a real account before it was.
    expect(ADAPTERS.flatMap((a) => a.evidence).filter((e) => e.kind === "real_account")).toEqual([]);
    // Only the simulator works without a public https address (the readiness check's not_https).
    expect(ADAPTERS.filter((a) => a.local).map((a) => a.id)).toEqual(["simulator"]);
  });

  it("declares its fields for one form: unique names, secrets write-only, options with every choice", () => {
    for (const a of ADAPTERS) {
      const info = adapterInfo(a);
      expect(new Set(info.fields.map((f) => f.name)).size, a.id).toBe(info.fields.length);
      for (const f of info.fields) {
        if (f.kind === "choice") expect(f.options?.length, `${a.id}.${f.name}`).toBeGreaterThan(0);
        if (f.kind === "secret") expect(f.default, `${a.id}.${f.name}`).toBeNull();
        if (f.helpUrl) expect(f.helpUrl).toMatch(/^https:\/\//);
        // Where a secret travels names url fields; only url fields name their provider's hosts.
        for (const u of f.sentTo ?? []) expect(info.fields.find((x) => x.name === u)?.kind, `${a.id}.${f.name}`).toBe("url");
        if (f.hosts) expect(f.kind, `${a.id}.${f.name}`).toBe("url");
      }
      // "typing…" only where the adapter can send it.
      if (info.capabilities.typing) expect(typeof a.typing, a.id).toBe("function");
    }
  });
});
