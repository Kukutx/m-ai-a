/**
 * The Messenger and Instagram adapters (and what they share with WhatsApp in meta.ts), without a database: the
 * signature and the handshake, recorded webhooks in Meta's documented formats (fixtures/channels/README.md links them),
 * and sending, typing, checking and fetching files against a local stand-in of the Graph API. Never the real service.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CHANNEL_FIELDS, EVIDENCE_TOPICS, type ChannelAdapter, type Connection, type InboundRequest } from "../src/channels/adapter.js";
import { adapterInfo } from "../src/channels/adapters/index.js";
import { INSTAGRAM_TEXT_BYTES, instagram } from "../src/channels/adapters/instagram.js";
import { composeForChannel } from "../src/channels/text.js";
import { messenger } from "../src/channels/adapters/messenger.js";
import { whatsapp } from "../src/channels/adapters/whatsapp.js";
import { graphFailure, META_MEDIA_HOSTS, MESSAGING_ERRORS } from "../src/channels/adapters/meta.js";
import { hostAllowed } from "../src/channels/hosts.js";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/channels/${name}`, import.meta.url)));
const sign = (secret: string, body: Uint8Array) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const post = (body: Uint8Array, headers: Record<string, string> = {}): InboundRequest => ({
  method: "POST",
  url: new URL("https://assistant.example.com/v1/channels/wgt_1/webhook"),
  headers: new Headers(headers),
  body,
});
const get = (query: string): InboundRequest => ({
  method: "GET",
  url: new URL(`https://assistant.example.com/v1/channels/wgt_1/webhook${query}`),
  headers: new Headers(),
  body: new Uint8Array(),
});
/** The adapters as the server lists them, with the settings every channel has (adapters/index.ts). */
const listed = (a: ChannelAdapter): ChannelAdapter => ({ ...a, fields: [...a.fields, ...CHANNEL_FIELDS] });

const PAGE = "310000000000001";
const IG = "17840000000000001";
const SECRET = "app-secret-0123456789";

interface Call {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown> | null;
}
type Reply = { status: number; body?: unknown; bytes?: Buffer; type?: string; headers?: Record<string, string> };

/** A Graph API stand-in: records each call; `script` answers the next calls that match instead of the default. */
function graphStandIn() {
  const calls: Call[] = [];
  const script: { match: (c: Call) => boolean; reply: Reply }[] = [];
  const answer = (c: Call): Reply => {
    if (c.path.startsWith("/files/photo.jpg")) return { status: 200, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), type: "image/jpeg" };
    if (c.path.startsWith("/files/gone")) return { status: 404, body: { error: "gone" } };
    if (c.path.startsWith("/files/moved")) return { status: 302, body: {}, headers: { location: "https://elsewhere.example.com/x" } };
    if (c.method === "POST" && c.path.endsWith("/messages")) {
      if (c.body?.sender_action) return { status: 200, body: { recipient_id: (c.body.recipient as { id: string }).id } };
      // Ids count the texts sent in this test (calls are cleared before each).
      const n = calls.filter((x) => x.method === "POST" && x.path.endsWith("/messages") && !x.body?.sender_action).length;
      return { status: 200, body: { recipient_id: (c.body?.recipient as { id: string } | undefined)?.id, message_id: `m_sent_${n}` } };
    }
    if (c.method === "GET" && c.path.startsWith(`/v24.0/${PAGE}?`)) return { status: 200, body: { name: "Example library", id: PAGE } };
    if (c.method === "GET" && c.path.startsWith("/v24.0/me?")) return { status: 200, body: { id: IG, username: "example_library" } };
    return { status: 404, body: { error: { message: "Unknown path", code: 100 } } };
  };
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const call: Call = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      calls.push(call);
      const i = script.findIndex((s) => s.match(call));
      const r = i >= 0 ? script.splice(i, 1)[0]!.reply : answer(call);
      res.writeHead(r.status, { "content-type": r.type ?? "application/json", ...r.headers }).end(r.bytes ?? JSON.stringify(r.body ?? {}));
    });
  });
  return {
    calls,
    script,
    start: () => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as AddressInfo).port))),
    close: () => server.close(),
  };
}

const graph = graphStandIn();
let base = "";
beforeAll(async () => {
  base = `http://127.0.0.1:${await graph.start()}`;
});
afterAll(() => graph.close());
beforeEach(() => {
  graph.calls.length = 0;
  graph.script.length = 0;
});

const messengerConn = (over: Partial<Connection> = {}): Connection => ({
  widgetId: "wgt_1",
  tenantId: "ten_1",
  settings: { pageId: PAGE, apiBaseUrl: base, apiVersion: "v24.0", typing: true },
  secrets: { pageAccessToken: "PAGE-TOKEN", appSecret: SECRET, verifyToken: "verify-me" },
  webhookUrl: "https://assistant.example.com/v1/channels/wgt_1/webhook",
  allowPrivate: true,
  hosts: null,
  ...over,
});
const instagramConn = (over: Partial<Connection> = {}): Connection => ({
  widgetId: "wgt_2",
  tenantId: "ten_1",
  settings: { accountId: IG, apiBaseUrl: base, apiVersion: "v24.0", messagesPath: "me/messages", typing: true },
  secrets: { accessToken: "IG-TOKEN", appSecret: SECRET, verifyToken: "verify-me" },
  webhookUrl: "https://assistant.example.com/v1/channels/wgt_2/webhook",
  allowPrivate: true,
  hosts: null,
  ...over,
});
const sends = () => graph.calls.filter((c) => c.method === "POST");

describe.each([
  ["messenger", messenger, messengerConn],
  ["instagram", instagram, instagramConn],
] as const)("%s: calls from Meta", (_name, adapter, connOf) => {
  const body = fixture(adapter === messenger ? "messenger-text.json" : "instagram-text.json");

  it("takes only a call signed with the app secret over its raw body", () => {
    const conn = connOf();
    expect(adapter.verify(post(body, { "x-hub-signature-256": sign(SECRET, body) }), conn)).toBe(true);
    expect(adapter.verify(post(body, { "x-hub-signature-256": sign("another-secret", body) }), conn)).toBe(false);
    expect(adapter.verify(post(body, {}), conn)).toBe(false);
    expect(adapter.verify(post(body, { "x-hub-signature-256": sign(SECRET, body).slice(0, 20) }), conn)).toBe(false);
    // The body changed after it was signed.
    const changed = new TextEncoder().encode(new TextDecoder().decode(body).replace(/"timestamp": (\d)/, '"timestamp": 9'));
    expect(changed).not.toEqual(body);
    expect(adapter.verify(post(changed, { "x-hub-signature-256": sign(SECRET, body) }), conn)).toBe(false);
    // No app secret saved: nothing passes, not even a signature made with an empty key.
    expect(adapter.verify(post(body, { "x-hub-signature-256": sign("", body) }), connOf({ secrets: { pageAccessToken: "T", accessToken: "T" } }))).toBe(false);
  });

  it("answers Meta's first handshake only with the verify token", () => {
    const conn = connOf();
    expect(adapter.handshake!(get("?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345"), conn)).toEqual({ status: 200, body: "12345" });
    expect(adapter.handshake!(get("?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345"), conn)).toEqual({ status: 403, body: "forbidden" });
    expect(adapter.handshake!(get("?hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=1"), conn)?.status).toBe(403);
    expect(adapter.handshake!(get(""), conn)).toBeNull();
  });

  it("reads nothing from a body that is not Meta's, or of another kind of object", () => {
    const conn = connOf();
    for (const junk of ["", "not json", "[]", "null", '{"object":"page"}', '{"entry":[{"id":"1","messaging":[{}]}]}']) {
      expect(adapter.parse(post(new TextEncoder().encode(junk)), conn).messages).toEqual([]);
    }
    const other = fixture(adapter === messenger ? "instagram-text.json" : "messenger-text.json");
    expect(adapter.parse(post(other), conn).messages).toEqual([]);
  });
});

describe("messenger: what a person sends", () => {
  const conn = messengerConn();
  const parse = (name: string) => messenger.parse(post(fixture(name)), conn).messages;

  it("reads words, quick replies and postbacks", () => {
    expect(parse("messenger-text.json")).toEqual([
      { id: "m_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", address: "7100000000000001", name: null, kind: "text", text: "When is the library open?", sentAt: new Date(1766300000000) },
    ]);
    expect(parse("messenger-quick-reply.json")).toMatchObject([{ id: "m_QuickReply000000000000000000000001", kind: "choice", text: "c_AbCdEfGhIjKl" }]);
    expect(parse("messenger-postback.json")).toMatchObject([{ id: "m_Postback00000000000000000000000001", kind: "choice", text: "c_MnOpQrStUvWx" }]);
  });

  it("makes each attachment a message, a photo and a document with their address to fetch", () => {
    const m = parse("messenger-image.json");
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ id: "m_Image000000000000000000000000000001", kind: "image", text: null });
    expect(m[0]!.media?.ref).toMatch(/^https:\/\/scontent\.xx\.fbcdn\.net\//);
    expect(m[1]).toMatchObject({ id: "m_Image000000000000000000000000000001#2", kind: "file" });
    expect(m[1]!.media?.ref).toMatch(/^https:\/\/cdn\.fbsbx\.com\//);
  });

  it("leaves out the Page's own messages, reads, deliveries and other Pages' messages", () => {
    expect(parse("messenger-echo.json")).toEqual([]);
  });

  it("takes no echo and nothing the Page sent or that was sent to another account, whatever else the event says", () => {
    const event = (sender: string, recipient: string, message: Record<string, unknown>) =>
      new TextEncoder().encode(JSON.stringify({ object: "page", entry: [{ id: PAGE, time: 1, messaging: [{ sender: { id: sender }, recipient: { id: recipient }, timestamp: 1766300000000, message }] }] }));
    const read = (b: Uint8Array) => messenger.parse(post(b), conn).messages;
    expect(read(event("7100000000000001", PAGE, { mid: "m_1", text: "echo", is_echo: true }))).toEqual([]);
    expect(read(event("7100000000000001", PAGE, { mid: "m_2", text: "gone", is_deleted: true }))).toEqual([]);
    expect(read(event(PAGE, "7100000000000001", { mid: "m_3", text: "from the Page" }))).toEqual([]);
    // A message the account writes to itself (Instagram's self messaging) is not a person's question.
    expect(read(event(PAGE, PAGE, { mid: "m_6", text: "to itself" }))).toEqual([]);
    expect(read(event("7100000000000001", "310000000000099", { mid: "m_4", text: "to another Page" }))).toEqual([]);
    expect(read(event("7100000000000001", PAGE, { mid: "m_5", text: "a question" }))).toMatchObject([{ id: "m_5", kind: "text" }]);
  });

  it("does not take a sticker, audio or video as a file to fetch", () => {
    const body = JSON.parse(new TextDecoder().decode(fixture("messenger-image.json"))) as { entry: { messaging: { message: { attachments: { type: string }[] } }[] }[] };
    const atts = body.entry[0]!.messaging[0]!.message.attachments;
    atts[0]!.type = "sticker";
    atts[1]!.type = "audio";
    const m = messenger.parse(post(new TextEncoder().encode(JSON.stringify(body))), conn).messages;
    expect(m.map((x) => [x.kind, x.media])).toEqual([
      ["sticker", undefined],
      ["audio", undefined],
    ]);
  });
});

describe("instagram: what a person sends", () => {
  const conn = instagramConn();
  const parse = (name: string) => instagram.parse(post(fixture(name)), conn).messages;

  it("reads words, quick replies, photos and postbacks; leaves out echoes and deleted messages", () => {
    expect(parse("instagram-text.json")).toMatchObject([{ address: "1250000000000001", kind: "text", text: "Quando apre la biblioteca?", name: null }]);
    expect(parse("instagram-quick-reply.json")).toMatchObject([{ kind: "choice", text: "c_AbCdEfGhIjKl", sentAt: new Date(1502905976377) }]);
    const [photo] = parse("instagram-image.json");
    expect(photo).toMatchObject({ kind: "image", media: { ref: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1000000000000001&signature=example", mime: null } });
    // The echo and the deleted message are not questions; a message Meta cannot show is an unread kind (one polite line).
    expect(parse("instagram-echo-deleted.json")).toMatchObject([
      { id: "aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOlVuc3VwcG9ydGVkMDAx", kind: "other", text: null },
      { id: "aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOlBvc3RiYWNrMDAwMDAx", kind: "choice", text: "c_MnOpQrStUvWx" },
    ]);
  });

  it("reads only the account the channel names", () => {
    expect(instagram.parse(post(fixture("instagram-text.json")), instagramConn({ settings: { accountId: "17840000000000099" } })).messages).toEqual([]);
  });
});

describe("sending, against a stand-in of the Graph API", () => {
  const choices = [
    { id: "c_yes", label: "Yes" },
    { id: "c_long", label: "Talk to the registry office now" },
  ];

  it("messenger: to the Page's messages with a Bearer token, options as quick replies cut at 20 characters", async () => {
    const r = await messenger.send(messengerConn(), { address: "7100000000000001", text: "Do you want to talk to a person?", choices }, AbortSignal.timeout(5000));
    expect(r).toEqual({ ok: true, id: "m_sent_1" });
    const [call] = sends();
    expect(call!.path).toBe(`/v24.0/${PAGE}/messages`);
    expect(call!.headers.authorization).toBe("Bearer PAGE-TOKEN");
    expect(call!.path).not.toContain("access_token");
    expect(call!.body).toEqual({
      recipient: { id: "7100000000000001" },
      messaging_type: "RESPONSE",
      message: {
        text: "Do you want to talk to a person?",
        quick_replies: [
          { content_type: "text", title: "Yes", payload: "c_yes" },
          { content_type: "text", title: "Talk to the registry", payload: "c_long" },
        ],
      },
    });
  });

  it("instagram: to me/messages, no messaging_type, no options when none", async () => {
    const r = await instagram.send(instagramConn(), { address: "1250000000000001", text: "Apre alle 9." }, AbortSignal.timeout(5000));
    expect(r.ok).toBe(true);
    const [call] = sends();
    expect(call!.path).toBe("/v24.0/me/messages");
    expect(call!.headers.authorization).toBe("Bearer IG-TOKEN");
    expect(call!.body).toEqual({ recipient: { id: "1250000000000001" }, message: { text: "Apre alle 9." } });
  });

  it("instagram: texts are split by the core to 1,000 bytes as well as characters, never inside a character", () => {
    const caps = instagram.capabilities({ settings: {} });
    expect(caps).toMatchObject({ maxText: INSTAGRAM_TEXT_BYTES, maxTextBytes: INSTAGRAM_TEXT_BYTES });
    const plain = (x: string) => x;
    const text = "图书馆开放时间。".repeat(70); // 560 characters, 1,680 bytes
    const pieces = composeForChannel([{ text, convert: plain }], caps.maxText, caps.maxTextBytes!);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((p) => Buffer.byteLength(p, "utf8") <= 1000)).toBe(true);
    expect(pieces.join("")).toBe(text);
    // Without the byte limit, the same text is one message of 560 characters (what Instagram refuses).
    expect(composeForChannel([{ text, convert: plain }], caps.maxText)).toHaveLength(1);
    expect(composeForChannel([{ text: "😀".repeat(30), convert: plain }], 1000, 10).every((p) => p === "😀😀")).toBe(true);
  });

  it.each([
    ["the reply window closed (Messenger)", 400, { message: "(#10) This message is sent outside of allowed window.", code: 10, error_subcode: 2018278 }, { windowClosed: true, retry: false }],
    ["the reply window closed (Instagram)", 400, { message: "This message is sent outside of allowed window.", code: 10, error_subcode: 2534022 }, { windowClosed: true, retry: false }],
    ["a rate limit", 400, { message: "Calls to this api have exceeded the rate limit.", code: 613 }, { retry: true }],
    ["an application limit", 400, { message: "Application request limit reached", code: 4 }, { retry: true }],
    ["a temporary error Meta marks", 400, { message: "Please retry", code: 1200, is_transient: true }, { retry: true }],
    ["the service failing", 503, { message: "Service unavailable", code: 2 }, { retry: true }],
    ["the person unreachable", 400, { message: "This person isn't available right now.", code: 551, error_subcode: 1545041 }, { optedOut: true, retry: false }],
    ["the person not available", 400, { message: "Message Not Sent: This person isn't available right now.", code: 200, error_subcode: 1545041 }, { optedOut: true, retry: false }],
    ["a bad parameter", 400, { message: "(#100) No matching user found", code: 100, error_subcode: 2018001 }, { retry: false }],
    ["a token refused", 401, { message: "Invalid OAuth access token.", code: 190 }, { retry: false }],
  ] as const)("maps %s", async (_what, status, error, expected) => {
    graph.script.push({ match: (c) => c.method === "POST", reply: { status, body: { error } } });
    const r = await messenger.send(messengerConn(), { address: "7100000000000001", text: "Hello" }, AbortSignal.timeout(5000));
    expect(r).toMatchObject({ ok: false, ...expected });
    if (!r.ok) {
      expect(r.error).toContain(`HTTP ${status} (${error.code}`);
      if (!("windowClosed" in expected)) expect(r.windowClosed).toBeFalsy();
      if (!("optedOut" in expected)) expect(r.optedOut).toBeFalsy();
    }
  });

  it("keeps a token out of the error the console shows", () => {
    const r = graphFailure({ status: 400, json: { error: { message: `Bad token EAAB${"x".repeat(60)}`, code: 190 } }, text: "", headers: {} }, MESSAGING_ERRORS);
    expect(r.error).toContain("[token]");
    expect(r.error).not.toContain("xxxxxxxxxx");
  });

  it("refuses to send without a token, and says why", async () => {
    expect(await messenger.send(messengerConn({ secrets: { appSecret: SECRET } }), { address: "7", text: "x" }, AbortSignal.timeout(5000))).toMatchObject({ ok: false, retry: false });
    expect(await instagram.send(instagramConn({ secrets: { appSecret: SECRET } }), { address: "7", text: "x" }, AbortSignal.timeout(5000))).toMatchObject({ ok: false, retry: false });
    expect(sends()).toHaveLength(0);
  });
});

describe("typing, checking and the account", () => {
  it("shows the typing sign with sender_action alone", async () => {
    await messenger.typing!(messengerConn(), "7100000000000001", AbortSignal.timeout(5000));
    await instagram.typing!(instagramConn(), "1250000000000001", AbortSignal.timeout(5000));
    expect(sends().map((c) => [c.path, c.body, c.headers.authorization])).toEqual([
      [`/v24.0/${PAGE}/messages`, { recipient: { id: "7100000000000001" }, sender_action: "typing_on" }, "Bearer PAGE-TOKEN"],
      ["/v24.0/me/messages", { recipient: { id: "1250000000000001" }, sender_action: "typing_on" }, "Bearer IG-TOKEN"],
    ]);
    expect(messenger.capabilities(messengerConn()).typing).toBe(true);
    expect(messenger.capabilities(messengerConn({ settings: { pageId: PAGE, typing: false } })).typing).toBe(false);
  });

  it("checks the saved token at the provider", async () => {
    expect(await messenger.check!(messengerConn(), AbortSignal.timeout(5000))).toEqual({ ok: true, code: null, detail: "Example library" });
    expect(await instagram.check!(instagramConn(), AbortSignal.timeout(5000))).toEqual({ ok: true, code: null, detail: "@example_library" });
    graph.script.push({ match: (c) => c.method === "GET", reply: { status: 400, body: { error: { message: "Invalid OAuth access token.", code: 190 } } } });
    expect(await messenger.check!(messengerConn(), AbortSignal.timeout(5000))).toMatchObject({ ok: false, code: "refused" });
    expect(await messenger.check!(messengerConn({ secrets: {} }), AbortSignal.timeout(5000))).toMatchObject({ ok: false, code: "missing_fields" });
    expect(graph.calls.filter((c) => c.method === "GET").every((c) => !c.path.includes("access_token"))).toBe(true);
  });

  it("names the account the token acts as", () => {
    expect(messenger.account!(messengerConn())).toBe(PAGE);
    expect(instagram.account!(instagramConn())).toBe(IG);
  });
});

describe("files a person sends", () => {
  it.each([
    ["messenger", messenger, messengerConn],
    ["instagram", instagram, instagramConn],
  ] as const)("%s: fetched without the token; gone is null; a redirect is not followed", async (_n, adapter, connOf) => {
    const conn = connOf();
    const got = await adapter.fetchMedia!(conn, { ref: `${base}/files/photo.jpg?sig=1`, mime: null, name: null }, 1024, AbortSignal.timeout(5000));
    expect(got).toEqual({ data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), mime: "image/jpeg" });
    expect(graph.calls.at(-1)!.headers.authorization).toBeUndefined();
    expect(await adapter.fetchMedia!(conn, { ref: `${base}/files/gone`, mime: null, name: null }, 1024, AbortSignal.timeout(5000))).toBeNull();
    await expect(adapter.fetchMedia!(conn, { ref: `${base}/files/moved`, mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow(/redirect/);
    // Larger than the limit: refused.
    await expect(adapter.fetchMedia!(conn, { ref: `${base}/files/photo.jpg`, mime: null, name: null }, 4, AbortSignal.timeout(5000))).rejects.toThrow();
    // Not an address: nothing fetched.
    expect(await adapter.fetchMedia!(conn, { ref: "1003383421387256", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).toBeNull();
  });

  it("in production, only from Meta's own file hosts", async () => {
    const prod = messengerConn({ allowPrivate: false, hosts: ["graph.facebook.com"] });
    await expect(messenger.fetchMedia!(prod, { ref: "https://files.example.com/photo.jpg", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow(/not one this server calls/);
    await expect(messenger.fetchMedia!(prod, { ref: `${base}/files/photo.jpg`, mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow(/not one this server calls/);
    const hosts = ["graph.facebook.com", ...META_MEDIA_HOSTS];
    expect(hostAllowed("https://scontent.xx.fbcdn.net/v/t1/photo.jpg", hosts)).toBe(true);
    expect(hostAllowed("https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1", hosts)).toBe(true);
    expect(hostAllowed("https://scontent-mxp1-1.cdninstagram.com/v/photo.jpg", hosts)).toBe(true);
    expect(hostAllowed("https://fbcdn.net.example.com/photo.jpg", hosts)).toBe(false);
    expect(hostAllowed("https://evilfbcdn.net/photo.jpg", hosts)).toBe(false);
    expect(hostAllowed("http://scontent.xx.fbcdn.net/photo.jpg", hosts)).toBe(false);
    expect(hostAllowed("https://scontent.xx.fbcdn.net:8443/photo.jpg", hosts)).toBe(false);
  });
});

const PHONE = "106540352242922";
const whatsappConn = (settings: Record<string, string | number | boolean | null> = {}): Connection => ({
  widgetId: "wgt_3",
  tenantId: "ten_1",
  settings: { phoneNumberId: PHONE, apiBaseUrl: base, apiVersion: "v24.0", messagesPath: "{version}/{phoneNumberId}/messages", authHeader: "Authorization", verification: "signature", typing: true, reopenTemplate: null, reopenLanguage: null, ...settings },
  secrets: { accessToken: "WA-TOKEN", appSecret: SECRET, verifyToken: "verify-me" },
  webhookUrl: "https://assistant.example.com/v1/channels/wgt_3/webhook",
  allowPrivate: true,
  hosts: null,
});

describe("whatsapp: buttons, lists, typing, the template and files", () => {
  const two = [
    { id: "c_yes", label: "Yes" },
    { id: "c_no", label: "No" },
  ];
  const four = ["Registry", "Taxes", "Schools", "Waste collection"].map((label, i) => ({ id: `c_${i}`, label }));

  it("sends up to 3 short options as reply buttons, more or with a long text as a list opened by the menu's label", async () => {
    const conn = whatsappConn();
    expect(whatsapp.capabilities(conn)).toMatchObject({ buttons: 10, buttonLabelMax: 24, reopen: false, typing: true, media: true });
    await whatsapp.send(conn, { address: "393331234567", text: "Talk to a person?", choices: two, menu: "Opzioni" }, AbortSignal.timeout(5000));
    expect(sends()[0]!.path).toBe(`/v24.0/${PHONE}/messages`);
    expect(sends()[0]!.headers.authorization).toBe("Bearer WA-TOKEN");
    expect(sends()[0]!.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "393331234567",
      type: "interactive",
      interactive: { type: "button", body: { text: "Talk to a person?" }, action: { buttons: [{ type: "reply", reply: { id: "c_yes", title: "Yes" } }, { type: "reply", reply: { id: "c_no", title: "No" } }] } },
    });
    await whatsapp.send(conn, { address: "393331234567", text: "Which office?", choices: four, menu: "Opzioni" }, AbortSignal.timeout(5000));
    expect(sends()[1]!.body!.interactive).toEqual({
      type: "list",
      body: { text: "Which office?" },
      action: { button: "Opzioni", sections: [{ title: "Opzioni", rows: four.map((c) => ({ id: c.id, title: c.label })) }] },
    });
    // Two options under a text longer than a message with buttons takes (1,024): a list.
    await whatsapp.send(conn, { address: "393331234567", text: "x".repeat(1100), choices: two, menu: "Opzioni" }, AbortSignal.timeout(5000));
    expect((sends()[2]!.body!.interactive as { type: string }).type).toBe("list");
    // No options: plain text, no link preview.
    await whatsapp.send(conn, { address: "393331234567", text: "Open at 9." }, AbortSignal.timeout(5000));
    expect(sends()[3]!.body).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "393331234567", type: "text", text: { preview_url: false, body: "Open at 9." } });
  });

  it("shows typing against the person's message, and none without one", async () => {
    await whatsapp.typing!(whatsappConn(), "393331234567", AbortSignal.timeout(5000), null);
    expect(sends()).toHaveLength(0);
    await whatsapp.typing!(whatsappConn(), "393331234567", AbortSignal.timeout(5000), "wamid.IN1");
    expect(sends()[0]!.body).toEqual({ messaging_product: "whatsapp", status: "read", message_id: "wamid.IN1", typing_indicator: { type: "text" } });
  });

  it("asks to write again with the template named, in its language; none named: nothing to send", async () => {
    expect(whatsapp.capabilities(whatsappConn({ reopenTemplate: "risposta_pronta", reopenLanguage: "it" })).reopen).toBe(true);
    const r = await whatsapp.reopen!(whatsappConn({ reopenTemplate: "risposta_pronta", reopenLanguage: "it" }), "393331234567", AbortSignal.timeout(5000));
    expect(r.ok).toBe(true);
    expect(sends()[0]!.body).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "393331234567", type: "template", template: { name: "risposta_pronta", language: { code: "it" } } });
    expect(await whatsapp.reopen!(whatsappConn(), "393331234567", AbortSignal.timeout(5000))).toMatchObject({ ok: false, retry: false });
    expect(sends()).toHaveLength(1);
  });

  it("reads the template's quick-reply button as the person writing again, with nothing to ask", () => {
    const body = new TextEncoder().encode(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PHONE }, contacts: [{ wa_id: "393331234567", profile: { name: "Ada" } }], messages: [{ from: "393331234567", id: "wamid.BTN1", timestamp: "1766300000", type: "button", button: { payload: "Leggi la risposta", text: "Leggi la risposta" } }] } }] }],
      }),
    );
    const parsed = whatsapp.parse(post(body), whatsappConn());
    expect(parsed.messages).toEqual([expect.objectContaining({ id: "wamid.BTN1", address: "393331234567", kind: "reopen", text: "Leggi la risposta" })]);
  });

  it("reads a change of number as the end of the old number's thread", () => {
    const body = new TextEncoder().encode(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PHONE }, messages: [{ from: "393331234567", id: "wamid.SYS1", timestamp: "1766300000", type: "system", system: { body: "changed", wa_id: "393339999999", type: "user_changed_number" } }] } }] }],
      }),
    );
    expect(whatsapp.parse(post(body), whatsappConn()).messages).toEqual([expect.objectContaining({ id: "wamid.SYS1", address: "393331234567", kind: "moved" })]);
  });

  it("fetches a file by its media id, with the token, from the address Meta gives", async () => {
    graph.script.push({ match: (c) => c.method === "GET" && c.path.startsWith("/v24.0/1003383421387256"), reply: { status: 200, body: { url: `${base}/files/photo.jpg?wa=1`, mime_type: "image/jpeg", file_size: 7 } } });
    const got = await whatsapp.fetchMedia!(whatsappConn(), { ref: "1003383421387256", mime: "image/jpeg", name: null }, 1024, AbortSignal.timeout(5000));
    expect(got).toEqual({ data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), mime: "image/jpeg" });
    expect(graph.calls.map((c) => [c.method, c.path.split("?")[0], c.headers.authorization])).toEqual([
      ["GET", "/v24.0/1003383421387256", "Bearer WA-TOKEN"],
      ["GET", "/files/photo.jpg", "Bearer WA-TOKEN"],
    ]);
    // Larger than the limit, by the size Meta gives: not downloaded.
    graph.calls.length = 0;
    graph.script.push({ match: (c) => c.method === "GET" && c.path.startsWith("/v24.0/1003383421387257"), reply: { status: 200, body: { url: `${base}/files/photo.jpg`, mime_type: "image/jpeg", file_size: 50_000_000 } } });
    await expect(whatsapp.fetchMedia!(whatsappConn(), { ref: "1003383421387257", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow();
    expect(graph.calls.filter((c) => c.path.startsWith("/files/"))).toHaveLength(0);
    // Gone at Meta: null.
    expect(await whatsapp.fetchMedia!(whatsappConn(), { ref: "1003383421387258", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).toBeNull();
  });

  it("sends the token only to the provider's own host: a file elsewhere (Meta's hosts behind a partner) is not fetched", async () => {
    // The saved address is a partner's gateway (here the stand-in); its lookup names a file on Meta's host.
    graph.script.push({ match: (c) => c.method === "GET" && c.path.startsWith("/v24.0/1003383421387259"), reply: { status: 200, body: { url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", mime_type: "image/jpeg", file_size: 7 } } });
    await expect(whatsapp.fetchMedia!(whatsappConn({ authHeader: "D360-API-KEY" }), { ref: "1003383421387259", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow(/not one this server calls/);
    // Another host than the saved address: refused the same way, outside production too (hosts: null).
    graph.script.push({ match: (c) => c.method === "GET" && c.path.startsWith("/v24.0/1003383421387260"), reply: { status: 200, body: { url: "http://127.0.0.2:9/files/photo.jpg", mime_type: "image/jpeg", file_size: 7 } } });
    await expect(whatsapp.fetchMedia!(whatsappConn(), { ref: "1003383421387260", mime: null, name: null }, 1024, AbortSignal.timeout(5000))).rejects.toThrow(/not one this server calls/);
    expect(whatsapp.fields.find((f) => f.name === "accessToken")?.sentTo).toEqual(["apiBaseUrl"]);
  });
});

describe("manifests", () => {
  it.each([messenger, instagram].map(listed))("$id: a test record for every topic, one form, nothing claimed as tried on a real account", (a) => {
    expect(a.evidence.map((e) => e.capability).sort()).toEqual([...EVIDENCE_TOPICS].sort());
    for (const e of a.evidence) expect(e.note.trim().length, e.capability).toBeGreaterThan(10);
    expect(a.evidence.filter((e) => e.kind === "real_account")).toEqual([]);
    expect(a.local).toBeFalsy();
    const info = adapterInfo(a);
    expect(new Set(info.fields.map((f) => f.name)).size).toBe(info.fields.length);
    for (const f of info.fields) {
      if (f.kind === "choice") expect(f.options?.length, f.name).toBeGreaterThan(0);
      if (f.kind === "secret") expect(f.default, f.name).toBeNull();
      if (f.helpUrl) expect(f.helpUrl).toMatch(/^https:\/\//);
      for (const u of f.sentTo ?? []) expect(info.fields.find((x) => x.name === u)?.kind, f.name).toBe("url");
      if (f.hosts) expect(f.kind, f.name).toBe("url");
    }
    // The app secret and the verify token never travel to the provider.
    expect(info.fields.find((f) => f.name === "appSecret")?.sentTo).toEqual([]);
    expect(info.fields.find((f) => f.name === "verifyToken")?.sentTo).toEqual([]);
    expect(info.capabilities).toMatchObject({ buttons: 13, buttonLabelMax: 20, replyWindowHours: 24, markup: "plain", media: true, reopen: false, register: false, typing: true });
    expect(typeof a.typing).toBe("function");
    expect(typeof a.fetchMedia).toBe("function");
    expect(a.reopen).toBeUndefined();
  });
});
