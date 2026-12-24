/**
 * Channels, 1.0.55 extras, against the simulator adapter on a real database: waiting for a person without a time limit,
 * a person's copy and erasure by chat command, options as buttons only where they fit, buttons taken off once pressed,
 * the provider's message asking the person to write again after the window, words sent with a photo, a photo or
 * document passed to the person handling the chat, and the assistant's form of address in a channel's lines.
 */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import type { SendResult } from "../src/channels/adapter.js";
import { adapterOf } from "../src/channels/adapters/index.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { ChannelService, isEraseWord, isExportWord, isStopWord, saysNo } from "../src/channels/core.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { LANGUAGES, messages, visitorLanguage, type Language } from "../src/i18n/messages.js";
import { forgetSector } from "../src/lib/sector.js";
import { erasuresKept } from "../src/channels/erasure.js";
import { enqueueJob } from "../src/knowledge/jobs.js";
import { purgeExpired } from "../src/lib/retention.js";
import { deriveKey } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const KEY = "test-secret-key-0123456789abcdefghijkl";
/** A former SECRET_KEY, still listed while rotating. */
const OLD = "former-secret-key-0123456789abcdefghij";
const EN = messages("en");
const T = EN.channel;
const FEATURES = { feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: false };
const TIMING = { quietMs: 250, batchMaxMs: 1200, refusedForMs: 800, retryBaseMs: 50, retryMaxMs: 200 };
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

/** Answers «Answer to: <question>» and records every request; `first` runs before it answers (it may wait). */
class EchoModel implements ChatModel {
  readonly provider = "test";
  readonly model = "echo";
  constructor(readonly id = "echo") {}
  requests: ChatRequest[] = [];
  first: ((question: string) => Promise<void>) | null = null;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    await this.first?.(req.question);
    yield { type: "text", text: `Answer to: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

/** A no that names the deletion, after other words: what it is said in, and the words. */
const DONT: [Language, string][] = [
  ["en", "Please don\u2019t delete"],
  ["en", "Wait, don't delete"],
  ["it", "Per favore non cancellare"],
  ["it", "Aspetta, non cancellare"],
  ["es", "Por favor, no borrar"],
  ["pt", "Por favor não apague"],
  ["fr", "S'il vous plaît ne supprimez pas"],
  ["ro", "Vă rog nu ștergeți"],
  ["sl", "Prosim ne brišite"],
  ["sq", "Ju lutem mos fshini"],
  ["uk", "Будь ласка, не видаляйте"],
  ["ar", "من فضلك لا تحذف"],
  ["zh", "请不要删除"],
  ["zh", "先别删"],
  ["ja", "お願いします、消さないで"],
];
/** The opposite: words of a deletion that is wanted, one plain «delete everything» in each language among them. */
const DO: [Language, string][] = [
  ["de", "Bitte alles löschen"],
  ["ja", "消してください"],
  ["zh", "请删除"],
  ["es", "Por favor, borrar todo"],
  ["en", "I cannot delete it myself, please do"],
  ["it", "Cancella tutto"],
  ["en", "Delete everything"],
  ["de", "Alles löschen"],
  ["fr", "Supprimez tout"],
  ["es", "Borra todo"],
  ["pt", "Apague tudo"],
  ["ro", "Șterge tot"],
  ["sl", "Izbriši vse"],
  ["sq", "Fshi gjithçka"],
  ["uk", "Видаліть усе"],
  ["ja", "全部削除してください"],
  ["zh", "全部删除"],
  ["ar", "احذف كل شيء"],
];

/** What people write after a Yes, for it or against it, in many languages: none of it is read to decide what cannot be undone. */
const AFTER_YES = [
  ...DONT.map(([, text]) => text),
  ...DO.map(([, text]) => text),
  "Please don't. Delete only the last message",
  "Wait, don't! Delete it another day",
  "Bitte nicht! Löschen Sie nur die letzte Nachricht",
  "Please don't",
  "Wait, no!",
  "Please, no",
  "Bitte nicht",
  "Halt, nein!",
  "Per favore, no",
  "Aspetta, no!",
  "Attendez, non !",
  "Espera, ¡no!",
  "Espere, não!",
  "You don't need to delete them",
  "I'd rather you didn't delete it",
  "Thanks, there is no need to delete anything",
  "You shouldn't delete them",
  "Grazie, non serve cancellare",
  "Non è necessario eliminare i dati",
  "Non c'è bisogno di cancellare niente",
  "Non procedete con la cancellazione",
  "Löschen Sie bitte gar nichts",
  "Löschen Sie die Daten auf keinen Fall",
  "Sie brauchen nichts zu löschen",
  "Bitte nicht die Daten löschen",
  "Je ne veux pas que mes données soient supprimées",
  "Je ne souhaite pas que mes messages soient effacés",
  "Attendez, ne supprimez absolument rien",
  "Ce n'est pas la peine de supprimer",
  "Gracias, no hace falta borrar nada",
  "Por favor, no es necesario eliminarlos",
  "Espera, no los borréis",
  "Obrigado, não precisa apagar",
  "Espere, não é preciso apagar nada",
  "Vă rog, nu vreau ca datele mele să fie șterse",
  "Mulțumesc, nu este nevoie să ștergeți",
  "Prosim, ne želim, da se moji podatki izbrišejo",
  "Hvala, ni treba brisati",
  "Ju lutem, nuk dua që të dhënat e mia të fshihen",
  "Faleminderit, nuk ka nevojë t'i fshini",
  "Дякую, не варто нічого видаляти",
  "Будь ласка, не хочу, щоб мої дані видалили",
  "انتظر ولا تحذف بياناتي",
  "أرجو ألا تحذفوا بياناتي",
  "من فضلك لا أريدكم أن تحذفوا شيئا",
  "استنى ماتحذفهاش",
  "やっぱり削除したくありません",
  "消して欲しくありません",
  "データの削除は必要ありません",
  "削除を取り消してください",
  "等一下，不要把我的资料删除",
  "請不要把我的資料刪除",
  "先別把它們刪掉",
  "Non li voglio\nCancellate tutto",
  "I do not want them\nDelete everything",
  "Ich will sie nicht\nLöschen Sie alles",
  "我不要这些数据\n全部删除",
  "Non li voglio cancellate tutto",
  "Tenerli? no eliminate tutto",
  "I don't want you to have my data delete it",
  "Never contact me delete everything",
  "There is no quit button so delete it all",
  "Löschen Sie alles kein Kontakt mehr",
  "Ich möchte keinen Kontakt löschen Sie alles",
  "Supprimez tout pas de problème",
  "Je n'en veux pas supprimez tout",
  "Je ne reviendrai jamais supprimez tout",
  "Ya no los quiero borra todo",
  "Gracias ya no quiero nada borra todo",
  "Esse número não é meu apague tudo",
  "Datele nu mai vreau ștergeți tot",
  "Podatkov ne želim izbrišite vse",
  "S'dua fshini gjithçka",
  "Мені це не треба видаліть усе",
  "我不想让你们有我的数据 全部删除",
  "我不要这些数据 全部删除",
  "特别想删除",
  "无用数据全部删除",
  "全部削除、不要です",
  "Ich brauche sie nicht, bitte, löschen Sie alles",
  "Je n'en veux pas, s'il vous plaît, supprimez tout",
  "Ya no los quiero, no, por favor, borra todo",
  "لا أريد بياناتي عندكم، احذف كل شيء",
  "لا أريدها احذفها كلها",
];

describe("a no to the question whether to erase", () => {
  /** In each language: what is a no, and what is not. */
  const SAID: Record<Language, [no: string[], other: string[]]> = {
    it: [["No", "no grazie", "No, grazie!", "Non cancellare", "Non cancellate, grazie"], ["Grazie", "Non serve altro, grazie", "Quando aprite?", "Normale"]],
    en: [["No", "No, thank you.", "nope", "Don\u2019t delete"], ["Thanks", "Nothing else, thank you", "When is the office open?", "Now", "Don\u2019t worry, thank you", "Do it, thanks"]],
    de: [["Nein", "Nein danke", "Nicht löschen!", "Bitte nicht löschen", "Bitte nicht löschen, danke"], ["Danke", "Nichts weiter, danke", "Wann haben Sie geöffnet?", "Bitte", "Bitte löschen, danke", "Nicht nötig, danke"]],
    fr: [["Non", "Non merci", "Ne supprimez pas", "Ne pas supprimer, merci"], ["Merci", "Rien d'autre, merci", "Quand ouvrez-vous ?", "Ne vous inquiétez pas, merci"]],
    es: [["No", "No, gracias", "¡No!", "No borres", "No borre nada", "No eliminar"], ["Gracias", "Nada más, gracias", "¿Cuándo abren?", "Nos vemos, gracias"]],
    pt: [["Não", "nao obrigado", "Na\u0303o", "Não apagar", "Não apague, obrigado"], ["Obrigado", "Mais nada, obrigado", "Quando abrem?"]],
    ro: [["Nu", "Nu, mulțumesc", "Nu șterge", "Nu ștergeți", "Nu le șterge"], ["Mulțumesc", "Altceva nimic, mulțumesc", "Când deschideți?", "Numai bine"]],
    sl: [["Ne", "Ne, hvala", "Ne briši", "Ne izbriši", "Ne brišite, hvala"], ["Hvala", "Nič drugega, hvala", "Kdaj odprete?", "Nekaj"]],
    sq: [["Jo", "Jo, faleminderit", "Mos i fshi", "Mos i fshini, faleminderit"], ["Faleminderit", "Asgjë tjetër, faleminderit", "Kur hapni?", "Mos u shqetësoni, faleminderit"]],
    uk: [["Ні", "Ні, дякую", "Не видаляйте"], ["Дякую", "Нічого більше, дякую", "Коли ви відчинені?", "Не хвилюйтеся, дякую"]],
    ja: [["いいえ", "いいえ、結構です", "いいえ結構です", "削除しないで", "消さないで", "消さないでください"], ["ありがとう", "他にはありません", "何時に開きますか？", "消してください", "削除してください"]],
    zh: [["不", "不要", "不用了，谢谢", "别删"], ["谢谢", "没有别的了，谢谢", "几点开门？", "不客气"]],
    ar: [["لا", "لا شكرا", "لا، شكرا", "لا تحذف", "لا تحذفها، شكرا"], ["شكرا", "هذا كل شيء، شكرا", "متى تفتحون؟", "لاحقا"]],
  };
  it.each(LANGUAGES)("%s", (lang) => {
    const { eraseYes, eraseNo } = messages(lang).channel.more;
    const [no, other] = SAID[lang];
    for (const text of [eraseNo, ...no]) expect(saysNo(text, lang), text).toEqual({ more: false });
    for (const text of [eraseYes, ...other, "", "2", "OK"]) expect(saysNo(text, lang), text).toBeNull();
    // Alone it is a no whatever language the chat is thought to be in.
    for (const l of LANGUAGES) expect(saysNo(no[0]!, l), l).toEqual({ more: false });
  });
  it("counts anywhere in the message when it names the deletion, whatever language the chat is thought to be in", () => {
    for (const [, text] of DONT) for (const l of LANGUAGES) expect(saysNo(text, l), `${text} (${l})`).toEqual({ more: false });
    for (const [, text] of DO) for (const l of LANGUAGES) expect(saysNo(text, l), `${text} (${l})`).toBeNull();
    // Written without accents or apostrophes; and with a question of its own.
    for (const text of ["please dont delete", "va rog nu stergeti", "por favor nao apague", "I don\u2019t want to delete them"]) expect(saysNo(text, "de"), text).toEqual({ more: false });
    expect(saysNo("Wait, don't delete: when is the office open?", "en")).toEqual({ more: true });
    // Every wording of every language's list.
    for (const l of LANGUAGES) for (const w of messages(l).channel.more.dontErase) expect(saysNo(`OK, ${w}!`, "en"), `${w} (${l})`).toEqual({ more: false });
  });
  it("is no part of a command or of the option that erases, in any language", () => {
    for (const l of LANGUAGES) {
      const { stopWords, more } = messages(l).channel;
      for (const text of [...stopWords, ...more.exportWords, ...more.eraseWords, more.eraseYes]) for (const chat of LANGUAGES) expect(saysNo(text, chat), `${text} (${l}, in ${chat})`).toBeNull();
      for (const text of [...more.noWords, ...more.dontErase]) expect([isStopWord(text), isExportWord(text), isEraseWord(text)], text).toEqual([false, false, false]);
    }
  });
  it("is also a sentence that begins with it, where no and not are one word", () => {
    const thanks: Partial<Record<Language, string>> = {
      es: "No necesito nada más, gracias",
      pt: "Não preciso de mais nada, obrigado",
      ro: "Nu mai am nevoie de nimic, mulțumesc",
      sl: "Ne potrebujem nič drugega, hvala",
      ar: "لا أحتاج شيئا آخر، شكرا",
    };
    for (const [lang, text] of Object.entries(thanks)) expect(saysNo(text, lang as Language), text).not.toBeNull();
  });
  it("tells when it says something else too", () => {
    expect(saysNo("No, quando aprite?", "it")).toEqual({ more: true });
    expect(saysNo("No, vorrei solo sapere a che ora aprite domani", "it")).toEqual({ more: true });
    expect(saysNo("No?", "it")).toEqual({ more: false });
  });
});

describe.skipIf(!DB)("channels: 1.0.55 extras (postgres, simulator)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  const model = new EchoModel();
  /** A model that fails on one question: its own alias, so its failures do not pause the other. */
  const flaky = Object.assign(new EchoModel("flaky"), {
    first: async (question: string) => {
      if (question === "This one fails") throw new ModelError("down", "x", false);
    },
  });
  let seq = 0;

  const admin = async (method: string, path: string, body?: unknown, status?: number) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  type W = { id: string; secret: string };
  const play = (w: W, msgs: Record<string, unknown>[]) => {
    const raw = JSON.stringify({ messages: msgs });
    return app.request(`/v1/channels/${w.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": sign(w.secret, raw) }, body: raw });
  };
  const msg = (from: string, text: string | null, extra: Record<string, unknown> = {}) => ({ id: `x${++seq}-${Date.now()}`, from, text, ...extra });
  const sent = (w: W, address: string) => simulatorLog.sent(w.id).filter((x) => x.address === address);
  const sentTo = (w: W, address: string) => sent(w, address).map((x) => x.text);
  const optionsOf = (w: W, address: string) => sent(w, address).at(-1)?.choices ?? [];
  const pickOption = (w: W, address: string, label: string) => {
    const c = optionsOf(w, address).find((x) => x.label === label);
    if (!c) throw new Error(`no option "${label}" in ${JSON.stringify(optionsOf(w, address))}`);
    return play(w, [msg(address, c.id, { kind: "choice" })]);
  };
  const threadOf = async (w: W, address: string) =>
    (await sql<{ id: string; conversation_id: string | null; opted_out_at: Date | null }[]>`SELECT id, conversation_id, opted_out_at FROM channel_threads WHERE widget_id = ${w.id} AND address = ${address}`)[0];

  /** A channel widget on the simulator, switched on. */
  async function channelWidget(name: string, settings: Record<string, unknown> = {}, features: Partial<typeof FEATURES> = {}, opts: { assistant?: string; locale?: string; theme?: Record<string, unknown> } = {}): Promise<W> {
    const w = await admin("POST", "/widgets", { kind: "channel", assistantId: opts.assistant ?? assistantId, name, defaultLocale: opts.locale ?? "en", theme: { privacyUrl: "https://example.com/privacy", ...opts.theme }, features: { ...FEATURES, ...features } }, 201);
    await admin("PUT", `/widgets/${w.widget.id}/channel`, { provider: "simulator", settings: { markup: "stars", ...settings } }, 200);
    await admin("POST", `/widgets/${w.widget.id}/resume`, undefined, 200);
    return { id: w.widget.id as string, secret: (await admin("POST", `/widgets/${w.widget.id}/channel/reveal`, undefined, 200)).generated.secret as string };
  }

  /** One webhook for `subject.erased`, made once: each erasure then queues one delivery. */
  let erasedHook: Promise<unknown> | undefined;
  const hookErased = () => (erasedHook ??= admin("POST", "/webhooks", { url: "https://hooks.example/erased", events: ["subject.erased"] }, 201));
  type Erased = { subjectId: string; by: string; deletedConversations: number; conversationIds: string[]; deletedMemories: number; deletedChannelThreads?: number };
  const erasedEvents = async (subjectId: string) =>
    (await sql<{ payload: { body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'event' = 'subject.erased' ORDER BY created_at, id`)
      .map((j) => ({ body: j.payload.body, ...(JSON.parse(j.payload.body) as { type: string; data: Erased }) }))
      .filter((e) => e.data.subjectId === subjectId);
  const eventOf = async (subjectId: string) => {
    const events = await erasedEvents(subjectId);
    expect(events).toHaveLength(1);
    return events[0]!;
  };

  /** Ask for a person and say yes: the request waits for the team. */
  async function askPerson(w: W, address: string) {
    await play(w, [msg(address, "I want to talk to a person")]);
    await waitFor(() => sentTo(w, address).length === 1, 10_000, "offer");
    await pickOption(w, address, EN.handoffCard.yes);
    await waitFor(() => sentTo(w, address).length === 2, 10_000, "request");
    return (await threadOf(w, address))!;
  }

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: KEY, SECRET_KEY_PREVIOUS: OLD, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    models.register(model, ["standard"]);
    models.register(flaky, ["flaky"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: TIMING });
    const tenantId = await createTenant(sql, "Office");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Help", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
    assistantId = a.id;
  });

  afterAll(async () => {
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("waits for a person with no time limit where the channel queues requests, and says the answer comes in the chat", async () => {
    const limit = await channelWidget("Limit desk");
    const tl = await askPerson(limit, "+391001");
    // Today's behaviour by default: the wait has its limit.
    expect(await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${tl.conversation_id}`).toHaveLength(1);
    expect(sentTo(limit, "+391001")[1]).not.toContain(T.more.queued);

    const queue = await channelWidget("Queue desk", { handoffWait: "queue" });
    const tq = await askPerson(queue, "+391002");
    expect(sentTo(queue, "+391002")[1]).toContain(T.more.queued);
    // No limit: nothing ends the wait but a person, or the person cancelling.
    expect(await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${tq.conversation_id}`).toHaveLength(0);
    const [c] = await sql`SELECT handoff_at, handoff_resolved_at FROM conversations WHERE id = ${tq.conversation_id}`;
    expect(c!.handoff_at).not.toBeNull();
    expect(c!.handoff_resolved_at).toBeNull();
  });

  it("says who answers in the organization's wording: «the office» for a public administration (1.0.55)", async () => {
    const pub = messages("en", undefined, "public").channel.more.queued;
    expect(pub).not.toBe(T.more.queued);
    const [{ id: tenantId }] = await sql<{ id: string }[]>`SELECT tenant_id AS id FROM assistants WHERE id = ${assistantId}`;
    await sql`UPDATE tenants SET sector = 'public' WHERE id = ${tenantId}`;
    forgetSector(tenantId);
    try {
      const queue = await channelWidget("Public queue desk", { handoffWait: "queue" });
      await askPerson(queue, "+391003");
      expect(sentTo(queue, "+391003")[1]).toContain(pub);
    } finally {
      await sql`UPDATE tenants SET sector = 'general' WHERE id = ${tenantId}`;
      forgetSector(tenantId);
    }
  });

  it("sends a person's copy of their conversation on «export», erases it after a yes, and keeps it after a no", async () => {
    const w = await channelWidget("Data desk", { dataCommands: true });
    const first = msg("+391010", "When is the office open?", { sentAt: new Date().toISOString() });
    await play(w, [first]);
    await waitFor(() => sentTo(w, "+391010").length === 1, 10_000, "answer");
    // Another person on the same channel: nothing of theirs is in the first one's copy.
    await play(w, [msg("+391012", "My tax code is on file")]);
    await waitFor(() => sentTo(w, "+391012").length === 1, 10_000, "other person's answer");
    const asked = model.requests.length;

    await play(w, [msg("+391010", "Export")]);
    const copy = await waitFor(() => sentTo(w, "+391010").length >= 2 && sentTo(w, "+391010").slice(1).join("\n"), 10_000, "copy");
    expect(copy).toContain(T.more.exportHeader.replace("{days}", "30").replace("{count}", "2"));
    expect(copy).toContain("When is the office open?");
    expect(copy).toContain("Answer to: When is the office open?");
    expect(copy).not.toContain("tax code");
    // A command, not a question.
    expect(model.requests.length).toBe(asked);
    // One copy a day by default: a second ask gets that line, not another copy.
    const copies = sentTo(w, "+391010").length;
    await play(w, [msg("+391010", "export")]);
    await waitFor(() => sentTo(w, "+391010").length === copies + 1, 10_000, "limit line");
    expect(sentTo(w, "+391010").at(-1)).toBe(T.more.exportLimit);

    const before = sentTo(w, "+391010").length;
    await play(w, [msg("+391010", "delete my data!")]);
    await waitFor(() => sentTo(w, "+391010").length === before + 1, 10_000, "confirmation");
    expect(sentTo(w, "+391010").at(-1)).toBe(T.more.eraseConfirm);
    expect(optionsOf(w, "+391010").map((c) => c.label)).toEqual([T.more.eraseYes, T.more.eraseNo]);
    await pickOption(w, "+391010", T.more.eraseNo);
    await waitFor(() => sentTo(w, "+391010").length === before + 2, 10_000, "kept");
    expect(sentTo(w, "+391010").at(-1)).toBe(T.more.eraseKept);
    const t = (await threadOf(w, "+391010"))!;
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${t.conversation_id}`).toHaveLength(1);

    await play(w, [msg("+391010", "delete my data")]);
    await waitFor(() => sentTo(w, "+391010").length === before + 3, 10_000, "confirmation again");
    const yes = optionsOf(w, "+391010").find((c) => c.label === T.more.eraseYes)!;
    // The open inboxes are told that the conversation is gone (runs/events.ts).
    const gone: string[] = [];
    const deaf = s.bus.onConversationsGone((g) => gone.push(g.id));
    await play(w, [msg("+391010", yes.id, { kind: "choice" })]);
    await waitFor(() => sentTo(w, "+391010").at(-1) === T.more.erased, 10_000, "erased line");
    await waitFor(async () => (await sql`SELECT 1 FROM channel_threads WHERE id = ${t.id}`).length === 0, 10_000, "thread gone");
    expect(await sql`SELECT 1 FROM conversations WHERE subject_id = ${`channel:${t.id}`}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${t.id}`).toHaveLength(0);
    await waitFor(() => gone.length > 0, 10_000, "the inboxes told");
    deaf();
    expect(gone).toEqual([t.conversation_id]);
    const [audit] = await sql<{ action: string; actor_name: string }[]>`SELECT action, actor_name FROM audit_log WHERE target_id = ${`channel:${t.id}`}`;
    expect(audit).toMatchObject({ action: "subjects.erase", actor_name: "channels" });
    expect(model.requests.length).toBe(asked);

    // A second tap on Yes, and the provider repeating the first message: neither brings the person back.
    const erasedLines = sentTo(w, "+391010").length;
    await play(w, [msg("+391010", yes.id, { kind: "choice" })]);
    await play(w, [first]);
    await sleep(800);
    expect(await threadOf(w, "+391010")).toBeUndefined();
    expect(await sql`SELECT 1 FROM messages WHERE content = 'When is the office open?'`).toHaveLength(0);
    expect(sentTo(w, "+391010")).toHaveLength(erasedLines);
    expect(model.requests.length).toBe(asked);
    // Writing again afterwards starts afresh.
    await play(w, [msg("+391010", "Hello again")]);
    await waitFor(() => sentTo(w, "+391010").length > erasedLines, 10_000, "a fresh start");
    expect((await threadOf(w, "+391010"))!.id).not.toBe(t.id);

    // Off by default: the same words are a question.
    const off = await channelWidget("No commands desk");
    await play(off, [msg("+391011", "export")]);
    await waitFor(() => sentTo(off, "+391011").length === 1, 10_000, "answer");
    expect(sentTo(off, "+391011")[0]).toContain("Answer to: export");
    // A connection saved before the setting existed (no value): off too.
    await sql`UPDATE channel_connections SET settings = settings - 'dataCommands' WHERE widget_id = ${off.id}`;
    await play(off, [msg("+391011", "export my data")]);
    await waitFor(() => sentTo(off, "+391011").length === 2, 10_000, "second answer");
    expect(sentTo(off, "+391011")[1]).toContain("Answer to: export my data");
  }, 60_000);

  it("never brings an erased person back: a press arriving during the erasure, or one answering no option, starts nothing", async () => {
    const w = await channelWidget("Erase race desk", { dataCommands: true });
    await play(w, [msg("+391060", "When is the office open?")]);
    await waitFor(() => sentTo(w, "+391060").length === 1, 10_000, "answer");
    await play(w, [msg("+391060", "delete my data")]);
    await waitFor(() => sentTo(w, "+391060").length === 2, 10_000, "confirmation");
    const yes = optionsOf(w, "+391060").find((c) => c.label === T.more.eraseYes)!;
    const t = (await threadOf(w, "+391060"))!;
    // An erasure in progress (as eraseData: the address held, the thread deleted, not yet committed) when a second tap
    // on Yes arrives: the tap waits for it and then finds no thread.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const holding = new Promise<void>((r) => (ready = r));
    const erasing = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`channel:${w.id}\n+391060`}, 0))`;
      await tx`DELETE FROM channel_threads WHERE id = ${t.id}`;
      ready();
      await held;
    });
    await holding;
    const tap = play(w, [msg("+391060", yes.id, { kind: "choice" })]);
    await sleep(400);
    release();
    await erasing;
    await tap;
    await sleep(600);
    expect(await threadOf(w, "+391060")).toBeUndefined();

    // A press that answers no option of the chat, after a day of silence: no new conversation is made for it.
    await play(w, [msg("+391061", "Hello")]);
    await waitFor(() => sentTo(w, "+391061").length === 1, 10_000, "answer");
    const t2 = (await threadOf(w, "+391061"))!;
    await sql`UPDATE messages SET created_at = now() - interval '2 days' WHERE conversation_id = ${t2.conversation_id}`;
    await play(w, [msg("+391061", "no-such-option", { kind: "choice" })]);
    await sleep(800);
    expect(await sql`SELECT id FROM conversations WHERE subject_id = ${`channel:${t2.id}`}`).toHaveLength(1);
    expect((await threadOf(w, "+391061"))!.conversation_id).toBe(t2.conversation_id);
  }, 60_000);

  it("keeps a person erased however they were erased: under a former key, by an operator, the address held until each erasure is done", async () => {
    const w = await channelWidget("Erasure desk", { dataCommands: true });
    const hashUnder = (secret: string, address: string) => createHmac("sha256", deriveKey(secret, "channel-erasure")).update(`${w.id}\n${address}`).digest("hex");
    const erasedWith = async (address: string) =>
      (await sql<{ address_hash: string }[]>`SELECT address_hash FROM channel_erasures WHERE widget_id = ${w.id} AND address_hash = ANY(${[KEY, OLD].map((k) => hashUnder(k, address))})`).map((r) => r.address_hash);
    /** The address held as by another writer, until released. */
    const hold = async (address: string) => {
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let ready!: () => void;
      const holding = new Promise<void>((r) => (ready = r));
      const done = sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`channel:${w.id}\n${address}`}, 0))`;
        ready();
        await released;
      });
      await holding;
      return async () => {
        release();
        await done;
      };
    };
    const someoneWaits = () => waitFor(async () => (await sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`).length > 0, 5_000, "a writer waiting for the address");

    // Erased before SECRET_KEY was rotated (its record kept under the former key): what they sent before, delivered
    // again, is still dropped.
    const before = msg("+391070", "When is the office open?", { sentAt: new Date(Date.now() - 60_000).toISOString() });
    await play(w, [before]);
    await waitFor(() => sentTo(w, "+391070").length === 1, 10_000, "answer");
    await sql`DELETE FROM channel_threads WHERE id = ${(await threadOf(w, "+391070"))!.id}`;
    await sql`INSERT INTO channel_erasures (tenant_id, widget_id, address_hash) SELECT tenant_id, id, ${hashUnder(OLD, "+391070")} FROM widgets WHERE id = ${w.id}`;
    await play(w, [before]);
    await sleep(600);
    expect(await threadOf(w, "+391070")).toBeUndefined();
    expect(sentTo(w, "+391070")).toHaveLength(1);

    // The person's own erasure waits for their address and keeps it held until done; its record is under the current key.
    await play(w, [msg("+391071", "When is the office open?")]);
    await waitFor(() => sentTo(w, "+391071").length === 1, 10_000, "answer");
    await play(w, [msg("+391071", "delete my data")]);
    await waitFor(() => sentTo(w, "+391071").length === 2, 10_000, "confirmation");
    const yes = optionsOf(w, "+391071").find((c) => c.label === T.more.eraseYes)!;
    const t1 = (await threadOf(w, "+391071"))!;
    let release = await hold("+391071");
    // The Yes stored as the webhook stores it (not through it: storing waits for the address too), then worked on.
    await sql`
      INSERT INTO channel_inbound (id, tenant_id, widget_id, thread_id, provider_message_id, kind, text, sent_at)
      SELECT ${`cin_t${++seq}`}, tenant_id, widget_id, id, ${`x${seq}`}, 'choice', ${yes.id}, now() FROM channel_threads WHERE id = ${t1.id}`;
    s.channels!.wake(t1.id);
    await someoneWaits();
    expect(await threadOf(w, "+391071")).toBeDefined();
    await release();
    await waitFor(async () => !(await threadOf(w, "+391071")), 10_000, "erased");
    expect(await erasedWith("+391071")).toEqual([hashUnder(KEY, "+391071")]);

    // A number change, the same.
    await play(w, [msg("+391072", "Hello")]);
    await waitFor(() => sentTo(w, "+391072").length === 1, 10_000, "answer");
    release = await hold("+391072");
    const moving = play(w, [msg("+391072", null, { kind: "moved" })]);
    await someoneWaits();
    expect(await threadOf(w, "+391072")).toBeDefined();
    await release();
    await moving;
    await waitFor(async () => !(await threadOf(w, "+391072")), 10_000, "thread ended");
    expect(await erasedWith("+391072")).toEqual([hashUnder(KEY, "+391072")]);

    // An operator's erasure (the console's button): the same, and what the person sent before, delivered again, is dropped.
    const said = msg("+391073", "When is the office open?", { sentAt: new Date().toISOString() });
    await play(w, [said]);
    await waitFor(() => sentTo(w, "+391073").length === 1, 10_000, "answer");
    const t3 = (await threadOf(w, "+391073"))!;
    release = await hold("+391073");
    const erasing = admin("DELETE", `/subjects/${encodeURIComponent(`channel:${t3.id}`)}`, undefined, 200);
    await someoneWaits();
    expect(await threadOf(w, "+391073")).toBeDefined();
    await release();
    expect(await erasing).toMatchObject({ deletedConversations: 1, deletedChannelThreads: 1 });
    expect(await erasedWith("+391073")).toEqual([hashUnder(KEY, "+391073")]);
    await play(w, [said]);
    await sleep(600);
    expect(await threadOf(w, "+391073")).toBeUndefined();
    expect(sentTo(w, "+391073")).toHaveLength(1);
  }, 60_000);

  it("tells webhooks whose data was erased, by the person or by an admin, with no content and no address", async () => {
    await hookErased();
    const w = await channelWidget("Erased hook desk", { dataCommands: true });

    // By the person, with the chat command.
    await play(w, [msg("+391080", "When is the office open?")]);
    await waitFor(() => sentTo(w, "+391080").length === 1, 10_000, "answer");
    const t = (await threadOf(w, "+391080"))!;
    // A reply as earlier versions recorded it.
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes)
      SELECT 'aud_old_reply', tenant_id, 'user', 'conversations.reply', 'POST', '/v1/admin/conversations/:id/reply', 'conversations', id, 201, '{"content":"your tax code"}'::jsonb FROM conversations WHERE id = ${t.conversation_id}`;
    await play(w, [msg("+391080", "delete my data")]);
    await waitFor(() => sentTo(w, "+391080").length === 2, 10_000, "confirmation");
    await pickOption(w, "+391080", T.more.eraseYes);
    await waitFor(() => sentTo(w, "+391080").at(-1) === T.more.erased, 10_000, "erased line");
    const mine = await eventOf(`channel:${t.id}`);
    expect(mine.type).toBe("subject.erased");
    expect(mine.data).toEqual({ subjectId: `channel:${t.id}`, by: "person", deletedConversations: 1, conversationIds: [t.conversation_id], deletedMemories: 0, deletedChannelThreads: 1 });
    expect(mine.body).not.toContain("391080");
    expect(mine.body).not.toContain("office");
    expect(await sql`SELECT changes FROM audit_log WHERE id = 'aud_old_reply'`).toEqual([{ changes: { content: "[redacted]" } }]);

    // By an admin (the console's button): a channel person, then a visitor of the website with nothing left.
    await play(w, [msg("+391081", "When is the office open?")]);
    await waitFor(() => sentTo(w, "+391081").length === 1, 10_000, "answer");
    const t2 = (await threadOf(w, "+391081"))!;
    await admin("DELETE", `/subjects/${encodeURIComponent(`channel:${t2.id}`)}`, undefined, 200);
    const theirs = await eventOf(`channel:${t2.id}`);
    expect(theirs.data).toEqual({ subjectId: `channel:${t2.id}`, by: "admin", deletedConversations: 1, conversationIds: [t2.conversation_id], deletedMemories: 0, deletedChannelThreads: 1 });
    expect(theirs.body).not.toContain("391081");
    await admin("DELETE", `/subjects/${encodeURIComponent("user:someone-1")}`, undefined, 200);
    expect((await eventOf("user:someone-1")).data).toEqual({ subjectId: "user:someone-1", by: "admin", deletedConversations: 0, conversationIds: [], deletedMemories: 0 });
  }, 60_000);

  it("drops the deliveries waiting or being sent that carry an erased person's data, and no other", async () => {
    await hookErased();
    const w = await channelWidget("Waiting deliveries desk", { dataCommands: true });
    const [{ tenant_id: tenant }] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM widgets WHERE id = ${w.id}`;
    const person = async (address: string) => {
      await play(w, [msg(address, "When is the office open?")]);
      await waitFor(() => sentTo(w, address).length === 1, 10_000, "answer");
      return (await threadOf(w, address))!;
    };
    const [a, b, other] = [await person("+391084"), await person("+391085"), await person("+391086")];
    const queued = (event: string, data: Record<string, unknown>, org = tenant) =>
      enqueueJob(sql, org, "deliver_webhook", { webhookId: "wh_test", eventId: `evt_t${++seq}`, event, body: JSON.stringify({ type: event, timestamp: new Date().toISOString(), data }) });
    /** A delivery of an earlier event that failed once and waits for its retry (the receiver answered 503). */
    const waiting = async (event: string, data: Record<string, unknown>, org = tenant) => {
      const id = await queued(event, data, org);
      await sql`UPDATE jobs SET attempts = 1, last_error = 'HTTP 503 Service Unavailable', run_after = now() + interval '8 minutes' WHERE id = ${id}`;
      return id;
    };
    /** A delivery being sent right now (claimed by the job runner). */
    const sending = async (event: string, data: Record<string, unknown>) => {
      const id = await queued(event, data);
      await sql`UPDATE jobs SET status = 'running', attempts = 2, locked_at = now(), locked_by = 'test' WHERE id = ${id}`;
      return id;
    };
    const elsewhere = await createTenant(sql, "Another office");
    const subjectOf = (t: { id: string }) => ({ id: `channel:${t.id}`, kind: "anonymous", name: null });
    // Each names the person in one way only: by a conversation's id, by its `conversation`, or by the subject.
    const jobs = {
      aFeedback: await waiting("feedback.submitted", { conversationId: a.conversation_id, messageId: "msg_1", rating: -1, comment: "my tax code" }),
      aSubject: await waiting("message.completed", { subject: subjectOf(a), answer: "an answer" }),
      bExpired: await waiting("handoff.expired", { conversation: { id: b.conversation_id }, reason: "timeout" }),
      bSending: await sending("message.received", { conversationId: b.conversation_id, message: { content: "my address" }, subject: subjectOf(b) }),
      userOne: await waiting("message.completed", { subject: { id: "user:1", kind: "user", name: "A user" }, answer: "an answer" }),
      otherMessage: await waiting("message.received", { conversationId: other.conversation_id, message: { content: "hello" }, subject: subjectOf(other) }),
      // Another organization's user with the same id: not the one erased here.
      otherOrgUserOne: await waiting("message.completed", { subject: { id: "user:1", kind: "user", name: "Someone else" }, answer: "an answer" }, elsewhere),
    };
    // By the person.
    await play(w, [msg("+391084", "delete my data")]);
    await waitFor(() => sentTo(w, "+391084").length === 2, 10_000, "confirmation");
    await pickOption(w, "+391084", T.more.eraseYes);
    await waitFor(() => sentTo(w, "+391084").at(-1) === T.more.erased, 10_000, "erased line");
    // By an admin.
    await admin("DELETE", `/subjects/${encodeURIComponent(`channel:${b.id}`)}`, undefined, 200);
    await admin("DELETE", `/subjects/${encodeURIComponent("user:1")}`, undefined, 200);
    const left = (await sql<{ id: string }[]>`SELECT id FROM jobs WHERE id = ANY(${Object.values(jobs)}) ORDER BY id`).map((r) => r.id);
    expect(left).toEqual([jobs.otherMessage, jobs.otherOrgUserOne].sort());
    await eventOf(`channel:${a.id}`);
    await eventOf(`channel:${b.id}`);
  }, 60_000);

  it("names at most 1,000 conversations, with the full count", async () => {
    await hookErased();
    const w = await channelWidget("Many conversations desk");
    const [{ tenant_id: tenant }] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM widgets WHERE id = ${w.id}`;
    await sql`
      INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind)
      SELECT 'cnv_many_' || g, ${tenant}, ${assistantId}, ${w.id}, 'user:many-1', 'user' FROM generate_series(1, 1001) g`;
    expect(await admin("DELETE", `/subjects/${encodeURIComponent("user:many-1")}`, undefined, 200)).toMatchObject({ deletedConversations: 1001 });
    const { data } = await eventOf("user:many-1");
    expect(data.deletedConversations).toBe(1001);
    expect(data.conversationIds).toHaveLength(1000);
    expect(new Set(data.conversationIds).size).toBe(1000);
    expect(data.conversationIds.every((id) => id.startsWith("cnv_many_"))).toBe(true);
  });

  it("tells nobody of an erasure that fails at its end: nothing is erased and no event is sent", async () => {
    await hookErased();
    const w = await channelWidget("Failed erasure desk", { dataCommands: true });
    // Checked when the transaction commits, after every statement of the erasure: these two people cannot be erased.
    await sql.unsafe(`
      CREATE OR REPLACE FUNCTION test_refuse_erasure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.address IN ('+391090', '+391091') THEN RAISE EXCEPTION 'refused for the test'; END IF; RETURN NULL; END $$;
      CREATE CONSTRAINT TRIGGER test_refuse_erasure AFTER DELETE ON channel_threads DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_refuse_erasure();`);
    try {
      // By an admin.
      await play(w, [msg("+391090", "When is the office open?")]);
      await waitFor(() => sentTo(w, "+391090").length === 1, 10_000, "answer");
      const t = (await threadOf(w, "+391090"))!;
      await admin("DELETE", `/subjects/${encodeURIComponent(`channel:${t.id}`)}`, undefined, 500);
      expect(await threadOf(w, "+391090")).toBeDefined();
      expect(await erasedEvents(`channel:${t.id}`)).toEqual([]);

      // By the person.
      await play(w, [msg("+391091", "When is the office open?")]);
      await waitFor(() => sentTo(w, "+391091").length === 1, 10_000, "answer");
      const t2 = (await threadOf(w, "+391091"))!;
      await play(w, [msg("+391091", "delete my data")]);
      await waitFor(() => sentTo(w, "+391091").length === 2, 10_000, "confirmation");
      await pickOption(w, "+391091", T.more.eraseYes);
      await sleep(2000);
      expect(await threadOf(w, "+391091")).toBeDefined();
      expect(sentTo(w, "+391091")).not.toContain(T.more.erased);
      expect(await erasedEvents(`channel:${t2.id}`)).toEqual([]);
    } finally {
      await sql.unsafe("DROP TRIGGER IF EXISTS test_refuse_erasure ON channel_threads; DROP FUNCTION IF EXISTS test_refuse_erasure();");
    }
  }, 60_000);

  it("tells a key rotation how long its erasure records still need the former key", async () => {
    const w = await channelWidget("Rotation desk");
    const before = await erasuresKept(sql);
    // A record past its 8 days does not count; the newest one sets the date.
    await sql`INSERT INTO channel_erasures (tenant_id, widget_id, address_hash, erased_at) SELECT tenant_id, id, 'old', now() - interval '9 days' FROM widgets WHERE id = ${w.id}`;
    expect((await erasuresKept(sql)).count).toBe(before.count);
    const [{ at }] = await sql<{ at: Date }[]>`INSERT INTO channel_erasures (tenant_id, widget_id, address_hash) SELECT tenant_id, id, 'new' FROM widgets WHERE id = ${w.id} RETURNING erased_at AS at`;
    const kept = await erasuresKept(sql);
    expect(kept.count).toBe(before.count + 1);
    expect(kept.until!.getTime()).toBe(at.getTime() + 8 * 86_400_000);
  });

  it("copies only the last 30 days, the most recent lines within its byte limit", async () => {
    const w = await channelWidget("Copy limits desk", { dataCommands: true, exportsPerDay: 2 });
    await play(w, [msg("+391050", "First question")]);
    await waitFor(() => sentTo(w, "+391050").length === 1, 10_000, "answer");
    const t = (await threadOf(w, "+391050"))!;
    const [{ tenant_id }] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM conversations WHERE id = ${t.conversation_id}`;
    // The thread began 60 days ago; a message of 31 days ago (outside the window), then 40 of 1 KB each in the last hour.
    await sql`UPDATE channel_threads SET created_at = now() - interval '60 days' WHERE id = ${t.id}`;
    await sql`
      INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, created_at)
      VALUES (${`msg_old_${t.id}`}, ${tenant_id}, ${t.conversation_id}, 'user', 'A question from long ago', 'complete', now() - interval '31 days')`;
    await play(w, [msg("+391050", "export")]);
    const first = await waitFor(() => sentTo(w, "+391050").length >= 2 && sentTo(w, "+391050").slice(1).join("\n"), 10_000, "first copy");
    expect(first).toContain("First question");
    expect(first).not.toContain("A question from long ago");
    const before = sentTo(w, "+391050").length;
    for (let n = 0; n < 40; n++) {
      await sql`
        INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, created_at)
        VALUES (${`msg_kb_${t.id}_${n}`}, ${tenant_id}, ${t.conversation_id}, 'user', ${`Line ${n} ${"x".repeat(1000)}`}, 'complete', now() - make_interval(mins => ${50 - n}))`;
    }
    await play(w, [msg("+391050", "export")]);
    await waitFor(() => sentTo(w, "+391050").slice(before).join("\n").includes(T.more.exportRecent.split("{count}")[0]), 10_000, "copy");
    const copy = sentTo(w, "+391050").slice(before).join("\n");
    expect(copy).not.toContain("A question from long ago");
    // The newest lines are there, the oldest of the 40 are not: at most 16,000 bytes of lines.
    expect(copy).toContain("Line 39 ");
    expect(copy).not.toContain("Line 0 ");
    const shown = (copy.match(/Line \d+ /g) ?? []).length;
    expect(shown).toBeGreaterThan(10);
    expect(shown).toBeLessThan(17);
    // With the first question and its answer, the newest of all.
    expect(copy).toContain(T.more.exportRecent.replace("{count}", String(shown + 2)));
  }, 60_000);

  it("says that nothing was deleted and asks again when an erase confirmation is old, another question came after it or something else was written with it", async () => {
    const w = await channelWidget("Erase twice desk", { dataCommands: true });
    await play(w, [msg("+391030", "When is the office open?")]);
    await waitFor(() => sentTo(w, "+391030").length === 1, 10_000, "answer");
    await play(w, [msg("+391030", "delete my data")]);
    await waitFor(() => sentTo(w, "+391030").length === 2, 10_000, "confirmation");
    const oldYes = optionsOf(w, "+391030").find((c) => c.label === T.more.eraseYes)!;
    // Another question with options came since: the old Yes erases nothing, says so, and they are asked again.
    await play(w, [msg("+391030", "I want to talk to a person")]);
    await waitFor(() => sentTo(w, "+391030").length === 3, 10_000, "offer");
    await play(w, [msg("+391030", oldYes.id, { kind: "choice" })]);
    await waitFor(() => sentTo(w, "+391030").length === 5, 10_000, "asked again");
    expect(sentTo(w, "+391030").slice(3)).toEqual(ASKED_AGAIN);
    const t = (await threadOf(w, "+391030"))!;
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${t.conversation_id}`).toHaveLength(1);
    // Asked more than 10 minutes ago: asked again too.
    await sql`
      UPDATE channel_outbound SET choices = (
        SELECT jsonb_agg(CASE WHEN c->'action'->>'type' = 'erase' THEN jsonb_set(c, '{action,at}', to_jsonb((extract(epoch from now()) * 1000 - 11 * 60000)::bigint)) ELSE c END)
        FROM jsonb_array_elements(choices) c)
      WHERE thread_id = ${t.id} AND choices::text LIKE '%"erase"%'`;
    await pickOption(w, "+391030", T.more.eraseYes);
    await waitFor(() => sentTo(w, "+391030").length === 7, 10_000, "asked again after the limit");
    expect(sentTo(w, "+391030").slice(5)).toEqual(ASKED_AGAIN);
    expect(await threadOf(w, "+391030")).toBeDefined();
    // A message sent right after a recent Yes, in the same call: it is answered, and the person asked again. A Yes erases.
    const yes = optionsOf(w, "+391030").find((c) => c.label === T.more.eraseYes)!;
    await play(w, [msg("+391030", yes.id, { kind: "choice" }), msg("+391030", "One more question")]);
    await waitFor(() => sentTo(w, "+391030").length === 10, 10_000, "an answer, and asked again");
    expect(sentTo(w, "+391030").slice(7)).toEqual([T.more.eraseKept, "Answer to: One more question", T.more.eraseConfirm]);
    expect((await threadOf(w, "+391030"))!.id).toBe(t.id);
    await pickOption(w, "+391030", T.more.eraseYes);
    await waitFor(() => sentTo(w, "+391030").length === 11, 10_000, "erased line");
    expect(sentTo(w, "+391030")[10]).toBe(T.more.erased);
    expect(await threadOf(w, "+391030")).toBeUndefined();
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${t.conversation_id}`).toHaveLength(0);
  }, 60_000);

  it("keeps a person's data to their own private chat: a group is refused, a confirmation after the switch-off erases nothing, a new provider or number starts afresh", async () => {
    const w = await channelWidget("Private data desk", { dataCommands: true });
    // A group chat: no copy and no question there, one line saying to write privately.
    await play(w, [msg("group7:+391020", "export")]);
    await waitFor(() => sentTo(w, "group7:+391020").length === 1, 10_000, "private only");
    expect(sentTo(w, "group7:+391020")[0]).toBe(T.more.privateOnly);
    await play(w, [msg("group7:+391020", "delete my data")]);
    await waitFor(() => sentTo(w, "group7:+391020").length === 2, 10_000, "private only again");
    expect(sentTo(w, "group7:+391020")[1]).toBe(T.more.privateOnly);
    expect(optionsOf(w, "group7:+391020")).toEqual([]);

    // Asked to erase, then the setting goes off: Yes erases nothing.
    const before = msg("+391021", "When is the office open?", { sentAt: new Date().toISOString() });
    await play(w, [before]);
    await waitFor(() => sentTo(w, "+391021").length === 1, 10_000, "answer");
    await play(w, [msg("+391021", "delete my data")]);
    await waitFor(() => sentTo(w, "+391021").length === 2, 10_000, "confirmation");
    await admin("PUT", `/widgets/${w.id}/channel`, { provider: "simulator", settings: { markup: "stars", dataCommands: false } }, 200);
    await pickOption(w, "+391021", T.more.eraseYes);
    await sleep(800);
    const kept = (await threadOf(w, "+391021"))!;
    expect(kept).toBeDefined();
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${kept.conversation_id}`).toHaveLength(1);
    expect(sentTo(w, "+391021")).not.toContain(T.more.erased);

    // The person moved to another number: the old number's thread ends (its conversation stays).
    await play(w, [msg("+391021", null, { kind: "moved" })]);
    await waitFor(async () => !(await threadOf(w, "+391021")), 10_000, "thread ended");
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${kept.conversation_id}`).toHaveLength(1);
    // What the old number sent, delivered again, is not answered again.
    const lines = sentTo(w, "+391021").length;
    await play(w, [before]);
    await sleep(600);
    expect(await threadOf(w, "+391021")).toBeUndefined();
    expect(sentTo(w, "+391021")).toHaveLength(lines);

    // Another provider: the old one's people are not this one's; their threads end, their conversations stay.
    await play(w, [msg("+391022", "Hello")]);
    await waitFor(() => sentTo(w, "+391022").length === 1, 10_000, "answer");
    const old = (await threadOf(w, "+391022"))!;
    await admin("POST", `/widgets/${w.id}/pause`, { mode: "notice" }, 200);
    await admin("PUT", `/widgets/${w.id}/channel`, { provider: "messenger", settings: { pageId: "100200300" }, secrets: { pageAccessToken: "PAGE-TOKEN", appSecret: "APP-SECRET" } }, 200);
    expect(await sql`SELECT 1 FROM channel_threads WHERE widget_id = ${w.id}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${old.conversation_id}`).toHaveLength(1);
  }, 60_000);

  it("shows options as buttons only when every label fits, else numbered; a number picks only numbered options", async () => {
    // Buttons of at most 5 characters: the offer's labels are longer.
    const w = await channelWidget("Short buttons", { buttonLabelMax: 5 });
    await play(w, [msg("+391020", "I want to talk to a person")]);
    await waitFor(() => sentTo(w, "+391020").length === 1, 10_000, "offer");
    const [offer] = sent(w, "+391020");
    expect(offer!.choices).toEqual([]);
    expect(offer!.text).toContain(`1. ${EN.handoffCard.yes}\n2. ${EN.handoffCard.no}`);
    expect(offer!.text).toContain(T.chooseNumber);
    await play(w, [msg("+391020", "1")]);
    await waitFor(() => sentTo(w, "+391020").length === 2, 10_000, "request");
    expect(sentTo(w, "+391020")[1]).toContain("A person will write to you here.");

    // As buttons, a number typed is a question, not a pick.
    const b = await channelWidget("Buttons");
    await play(b, [msg("+391021", "I want to talk to a person")]);
    await waitFor(() => sentTo(b, "+391021").length === 1, 10_000, "offer");
    expect(optionsOf(b, "+391021").map((c) => c.label)).toEqual([EN.handoffCard.yes, EN.handoffCard.no]);
    await play(b, [msg("+391021", "1")]);
    await waitFor(() => sentTo(b, "+391021").length === 2, 10_000, "answer");
    expect(sentTo(b, "+391021")[1]).toContain("Answer to: 1");
  });

  it("takes the buttons off a message once one of them is pressed", async () => {
    const w = await channelWidget("Clear desk");
    await play(w, [msg("+391030", "I want to talk to a person")]);
    await waitFor(() => sentTo(w, "+391030").length === 1, 10_000, "offer");
    // The provider's id of the message with the buttons, once its send is recorded.
    const offerRow = await waitFor(async () => {
      const [r] = await sql<{ provider_message_id: string | null }[]>`
        SELECT o.provider_message_id FROM channel_outbound o JOIN channel_threads t ON t.id = o.thread_id WHERE t.widget_id = ${w.id} AND o.kind = 'offer'`;
      return r?.provider_message_id ? r : null;
    }, 10_000, "the offer's id");
    await pickOption(w, "+391030", EN.handoffCard.no);
    await waitFor(() => simulatorLog.cleared(w.id).length === 1, 10_000, "buttons cleared");
    expect(simulatorLog.cleared(w.id)).toEqual([offerRow!.provider_message_id]);
  });

  it("asks the person to write again once per closed window, tries again when it fails for now, and its button releases what was kept", async () => {
    const w = await channelWidget("Reopen desk", { reopen: true });
    const t = await askPerson(w, "+391040");
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
    // The first try fails for now: it is tried again.
    simulatorLog.failNext(w.id, { ok: false, retry: true, error: "HTTP 503" });
    await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
    await waitFor(() => simulatorLog.reopened(w.id).length === 1, 10_000, "asked to write again");
    const rowsOf = async (id: string) => [...(await sql<{ kind: string; state: string; attempts: number }[]>`SELECT kind, state, attempts FROM channel_outbound WHERE thread_id = ${id} AND kind = 'reopen'`)];
    const rows = () => rowsOf(t.id);
    await waitFor(async () => (await rows())[0]?.state === "sent", 10_000, "reopen sent");
    expect(await rows()).toEqual([{ kind: "reopen", state: "sent", attempts: 2 }]);
    // Another reply in the same closed window: no second paid message.
    await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "And the receipt too.", displayName: "Marco" }, 201);
    await sleep(600);
    expect(simulatorLog.reopened(w.id)).toHaveLength(1);
    expect(sentTo(w, "+391040")).toHaveLength(2);

    // The template's button: the kept replies go, and nothing is asked.
    const asked = model.requests.length;
    await play(w, [msg("+391040", null, { kind: "reopen" })]);
    await waitFor(() => sentTo(w, "+391040").length === 5, 10_000, "kept replies");
    expect(sentTo(w, "+391040").slice(2)).toEqual([T.joined.replace("{name}", "Marco"), "Marco: Your document is ready.", "Marco: And the receipt too."]);
    await sleep(600);
    // Nothing more: the press is neither a question nor a message the channel does not read.
    expect(sentTo(w, "+391040")).toHaveLength(5);
    expect(model.requests.length).toBe(asked);

    // Off (the default): the reply waits, and nothing is sent.
    const off = await channelWidget("No reopen desk");
    const t2 = await askPerson(off, "+391041");
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t2.id}`;
    await admin("POST", `/conversations/${t2.conversation_id}/reply`, { content: "Ready.", displayName: "Marco" }, 201);
    await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t2.id} AND kind = 'reply' AND state = 'kept'`).length === 1, 10_000, "kept");
    await sleep(300);
    expect(simulatorLog.reopened(off.id)).toEqual([]);

    // No answer from the provider (a timeout): it may have sent it, and each one is billed, so it is not tried again.
    const once = await channelWidget("Reopen once desk", { reopen: true });
    const t3 = await askPerson(once, "+391042");
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t3.id}`;
    simulatorLog.failNext(once.id, { ok: false, retry: true, unanswered: true, error: "timeout" });
    await admin("POST", `/conversations/${t3.conversation_id}/reply`, { content: "Ready.", displayName: "Marco" }, 201);
    await waitFor(async () => (await rowsOf(t3.id))[0]?.state === "failed", 10_000, "failed once");
    expect(await rowsOf(t3.id)).toEqual([{ kind: "reopen", state: "failed", attempts: 1 }]);
    // Silent for longer than a kept reply waits (CHANNEL_KEPT_DAYS): no paid message.
    const t4 = await askPerson(once, "+391043");
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '30 days' WHERE id = ${t4.id}`;
    await admin("POST", `/conversations/${t4.conversation_id}/reply`, { content: "Ready.", displayName: "Marco" }, 201);
    await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t4.id} AND kind = 'reply' AND state = 'kept'`).length === 1, 10_000, "kept");
    await sleep(300);
    expect(await rowsOf(t4.id)).toEqual([]);
  }, 90_000);

  describe("the person writes while a pass already has the chat: what was kept for their next message goes", () => {
    /** The messages arrive (and `also` happens) once a pass has read the chat, with when the person last wrote, and not yet what waits. */
    const during = async (w: W, threadId: string, msgs: Record<string, unknown>[], also?: () => Promise<unknown>) => {
      const channels = s.channels as unknown as { context(t: { id: string }): Promise<unknown> };
      const context = channels.context;
      await s.channels!.idle();
      let read!: () => void;
      const begun = new Promise<void>((ok) => (read = ok));
      let go!: () => void;
      const stored = new Promise<void>((ok) => (go = ok));
      const spy = vi.spyOn(channels, "context").mockImplementation(async (t) => {
        if (t.id === threadId) {
          read();
          await stored;
        }
        return context.call(channels, t);
      });
      try {
        s.channels!.wake(threadId);
        await begun;
        expect((await play(w, msgs)).status).toBe(200);
        await also?.();
      } finally {
        go();
        spy.mockRestore();
      }
      await s.channels!.idle();
    };
    /** Asked for a person, then silent for longer than the reply window. */
    const silent = async (w: W, address: string) => {
      const t = await askPerson(w, address);
      await s.channels!.idle();
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
      return { id: t.id, conv: t.conversation_id!, texts: () => sentTo(w, address).slice(2) };
    };
    /** What has not been sent, in order. */
    const left = async (id: string) => (await sql<{ kind: string; state: string }[]>`SELECT kind, state FROM channel_outbound WHERE thread_id = ${id} AND state <> 'sent' ORDER BY seq`).map((r) => `${r.kind} ${r.state}`);
    const joined = T.joined.replace("{name}", "Marco");
    /** Sent more than a day ago: the provider could not deliver it before. */
    const late = (address: string) => msg(address, "Any news?", { sentAt: new Date(Date.now() - 24.5 * 3600_000).toISOString() });
    /** A colleague's reply, kept: its two texts. */
    const reply = async (t: { id: string; conv: string }) => {
      await admin("POST", `/conversations/${t.conv}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
      await waitFor(async () => (await left(t.id)).slice(0, 2).join() === "note kept,reply kept", 10_000, "kept");
    };
    const both = [joined, "Marco: Your document is ready."];

    it("that a colleague took the request; kept when only a message a day old has come", async () => {
      const w = await channelWidget("Kept lines desk");
      const t = await silent(w, "+391090");
      await during(w, t.id, [late("+391090")], () => admin("POST", `/conversations/${t.conv}/assign`, { displayName: "Marco" }, 200));
      expect(t.texts()).toEqual([]);
      expect(await left(t.id)).toEqual(["note kept"]);
      await during(w, t.id, [msg("+391090", "Hello?")]);
      expect(t.texts()).toEqual([joined]);
      expect(await left(t.id)).toEqual([]);
    });

    it("a colleague's reply; not for a message a day old, unless a new one comes with it", async () => {
      const w = await channelWidget("Kept replies desk");
      const t = await silent(w, "+391091");
      await reply(t);
      await during(w, t.id, [late("+391091")]);
      expect(t.texts()).toEqual([]);
      expect(await left(t.id)).toEqual(["note kept", "reply kept"]);
      await during(w, t.id, [late("+391091"), msg("+391091", "Hello?")]);
      expect(t.texts()).toEqual(both);
      expect(await left(t.id)).toEqual([]);
    });

    it("the reply they were asked to write again for, once they press the button", async () => {
      const w = await channelWidget("Kept replies desk, asked", { reopen: true });
      const t = await silent(w, "+391092");
      await reply(t);
      await waitFor(() => simulatorLog.reopened(w.id).length === 1, 10_000, "asked to write again");
      await during(w, t.id, [msg("+391092", null, { kind: "reopen" })]);
      expect(t.texts()).toEqual(both);
      expect(await left(t.id)).toEqual([]);
      expect(simulatorLog.reopened(w.id)).toHaveLength(1);
    });

    it("and the request to write again that had not gone yet is withdrawn", async () => {
      const w = await channelWidget("Kept replies desk, not asked", { reopen: true });
      const t = await silent(w, "+391093");
      simulatorLog.failNext(w.id, { ok: false, retry: true, error: "HTTP 503", retryAfterMs: 600_000 });
      await reply(t);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'reopen' AND attempts = 1`).length === 1, 10_000, "tried");
      await s.channels!.idle();
      await sql`UPDATE channel_outbound SET next_attempt_at = now() WHERE thread_id = ${t.id} AND kind = 'reopen'`;
      await during(w, t.id, [msg("+391093", "Hello?")]);
      expect(simulatorLog.reopened(w.id)).toEqual([]);
      expect(t.texts()).toEqual(both);
      expect(await left(t.id)).toEqual(["reopen cancelled"]);
    });

    it("nothing is kept from someone who wrote today when a message a day old comes", async () => {
      const w = await channelWidget("Open window desk");
      const t = await askPerson(w, "+391094");
      await during(w, t.id, [late("+391094")], () => admin("POST", `/conversations/${t.conversation_id}/assign`, { displayName: "Marco" }, 200));
      expect(sentTo(w, "+391094").slice(2)).toEqual([joined]);
      expect(await left(t.id)).toEqual([]);
    });

    it("the reply, once they press another option of the chat", async () => {
      const w = await channelWidget("Kept replies desk, pressed");
      const t = await silent(w, "+391095");
      await reply(t);
      const [offer] = await sql<{ choices: { id: string }[] }[]>`SELECT choices FROM channel_outbound WHERE thread_id = ${t.id} AND jsonb_typeof(choices) = 'array' ORDER BY seq LIMIT 1`;
      await during(w, t.id, [msg("+391095", offer!.choices[1]!.id, { kind: "choice" })]);
      expect(t.texts().slice(0, 2)).toEqual(both);
    });

    it("the reply before the assistant's answer, once the conversation is the assistant's again", async () => {
      const w = await channelWidget("Kept replies desk, handed back");
      const t = await silent(w, "+391096");
      await reply(t);
      await admin("POST", `/conversations/${t.conv}/release`, { resolve: true }, 200);
      await during(w, t.id, [msg("+391096", "What does the permit cost?")]);
      await waitFor(() => t.texts().length >= 4, 10_000, "the answer");
      // A text is marked as sent once the provider has answered.
      await s.channels!.idle();
      expect(t.texts()).toEqual([...both, T.closed, "Answer to: What does the permit cost?"]);
      expect(await left(t.id)).toEqual([]);
    });

    /** The messages arrive once, just before a pass over the chat reaches `step`: it has read what waits already. */
    const before = async (step: "collect" | "pace", w: W, threadId: string, msgs: Record<string, unknown>[], start: () => Promise<unknown>) => {
      const channels = s.channels as unknown as Record<typeof step, (ctx: { t: { id: string } }, ...rest: unknown[]) => Promise<unknown>>;
      const real = channels[step];
      let reached = false;
      const spy = vi.spyOn(channels, step).mockImplementation(async (ctx, ...rest) => {
        if (!reached && ctx.t.id === threadId) {
          reached = true;
          expect((await play(w, msgs)).status).toBe(200);
        }
        return real.call(channels, ctx, ...rest);
      });
      try {
        await start();
        await waitFor(() => reached, 10_000, step);
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
    };

    for (const [step, address] of [["collect", "+391097"], ["pace", "+391098"]] as const)
      it(`and nobody who has just written is asked to write again (${step})`, async () => {
        const w = await channelWidget(`Just written desk, ${step}`, { reopen: true });
        const t = await silent(w, address);
        await before(step, w, t.id, [msg(address, "Any news?")], () => admin("POST", `/conversations/${t.conv}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201));
        await waitFor(() => t.texts().length >= 2, 10_000, "the reply");
        await s.channels!.idle();
        expect(simulatorLog.reopened(w.id)).toEqual([]);
        expect(t.texts()).toEqual(both);
        expect((await left(t.id)).filter((x) => x !== "reopen cancelled")).toEqual([]);
      });

    it("the line of a move that waits to be tried again says what is true when it goes", async () => {
      const day = [{ from: "00:00", to: "24:00" }];
      const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      const closed = (days: number) => ({ name: "Tax", description: "", contacts: null, memberIds: [], hours: { timeZone: "UTC", weekly: {}, exceptions: [{ date: date(days), ranges: [{ from: "09:00", to: "10:00" }] }] } });
      const w = await channelWidget("Moved desk");
      const t = await askPerson(w, "+391099");
      await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }, outsideHours: "contact" } }, 200);
      const team = (await admin("POST", "/teams", closed(3), 201)).id as string;
      try {
        const texts = () => sentTo(w, "+391099").slice(2);
        await s.channels!.idle();
        // It could not go for now, and the reply window closed since.
        simulatorLog.failNext(w.id, { ok: false, retry: true, error: "HTTP 503", retryAfterMs: 600_000 });
        await admin("POST", `/conversations/${t.conversation_id}/transfer`, { teamId: team }, 200);
        const row = async () => (await sql<{ text: string; attempts: number }[]>`SELECT text, attempts FROM channel_outbound WHERE thread_id = ${t.id} AND source LIKE 'moved:%'`)[0];
        await waitFor(async () => (await row())?.attempts === 1, 10_000, "tried");
        await s.channels!.idle();
        const old = (await row())!.text;
        await admin("PUT", `/teams/${team}`, closed(5), 200);
        await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
        await sql`UPDATE channel_outbound SET next_attempt_at = now() WHERE thread_id = ${t.id} AND state = 'waiting'`;
        await before("collect", w, t.id, [msg("+391099", null, { kind: "sticker" })], async () => s.channels!.wake(t.id));
        await waitFor(() => texts().length >= 1, 10_000, "the line");
        expect(texts()[0]).toContain("Your request has been passed to: Tax.");
        expect(texts()[0]).not.toBe(old);
      } finally {
        await admin("PUT", "/operator-hours", { hours: null }, 200);
        await admin("DELETE", `/teams/${team}`, undefined, 204);
      }
    });
  });

  it("keeps the request to write again while the organization is suspended, and sends it once after the reactivation", async () => {
    const w = await channelWidget("Reopen paused desk", { reopen: true });
    const status = (value: "active" | "suspended") => sql`UPDATE tenants SET status = ${value} WHERE id = (SELECT tenant_id FROM widgets WHERE id = ${w.id})`;
    const rowsOf = async (id: string) => [...(await sql<{ state: string; attempts: number }[]>`SELECT state, attempts FROM channel_outbound WHERE thread_id = ${id} AND kind = 'reopen'`)];
    const channels = s.channels as unknown as { pace(ctx: { t: { id: string } }): Promise<void> };
    /** A reply kept after the window closed, the suspension saved while the pass that asks waits its turn to send. */
    const suspendedWhilePacing = async (address: string) => {
      const t = await askPerson(w, address);
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
      const pace = channels.pace;
      let paced = 0;
      const spy = vi.spyOn(channels, "pace").mockImplementation(async (ctx) => {
        await pace.call(channels, ctx);
        if (ctx.t.id !== t.id) return;
        await status("suspended");
        paced++;
      });
      try {
        await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
        await waitFor(() => paced > 0, 10_000, "the pass to wait its turn");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
      return t.id;
    };
    try {
      const first = await suspendedWhilePacing("+391045");
      // Nothing goes out in its name: the request waits, untried, also through a sweep.
      expect(simulatorLog.reopened(w.id)).toEqual([]);
      expect(await rowsOf(first)).toEqual([{ state: "waiting", attempts: 0 }]);
      await s.channels!.sweep();
      await s.channels!.idle();
      expect(simulatorLog.reopened(w.id)).toEqual([]);
      // Reactivated: it goes once, and the reply stays kept for the person's next message.
      await status("active");
      await s.channels!.sweep();
      await waitFor(async () => (await rowsOf(first))[0]?.state === "sent", 10_000, "reopen sent");
      expect(simulatorLog.reopened(w.id)).toEqual(["+391045"]);
      expect(await rowsOf(first)).toEqual([{ state: "sent", attempts: 1 }]);
      expect(sentTo(w, "+391045")).toHaveLength(2);

      // Reactivated once the person has been silent for longer than a kept reply waits (CHANNEL_KEPT_DAYS): withdrawn.
      const second = await suspendedWhilePacing("+391046");
      expect(await rowsOf(second)).toEqual([{ state: "waiting", attempts: 0 }]);
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '30 days' WHERE id = ${second}`;
      await status("active");
      await s.channels!.sweep();
      await waitFor(async () => (await rowsOf(second))[0]?.state !== "waiting", 10_000, "reopen withdrawn");
      expect(await rowsOf(second)).toEqual([{ state: "cancelled", attempts: 0 }]);
      expect(simulatorLog.reopened(w.id)).toEqual(["+391045"]);
    } finally {
      await status("active");
    }
  }, 90_000);

  it("leaves a text as sent when another pass sent it while this one's try was failing", async () => {
    const w = await channelWidget("Two passes desk", { reopen: true });
    const adapter = adapterOf("simulator") as unknown as Record<"send" | "reopen", (...args: unknown[]) => Promise<SendResult>>;
    const other = anotherProcess();
    const warn = vi.spyOn(s.log, "warn");
    const complaints = () => warn.mock.calls.filter((c) => c.some((x) => typeof x === "string" && x.includes("could not be sent")));
    const rowsOf = async (id: string, reopen: boolean) => [
      ...(await sql<{ kind: string; state: string; attempts: number; error: string | null }[]>`
        SELECT kind, state, attempts, error FROM channel_outbound WHERE thread_id = ${id} AND kind NOT IN ('offer', 'handoff') AND (kind = 'reopen') = ${reopen} ORDER BY seq`),
    ];
    /** This pass's first call to the provider: the lease runs out, the other pass sends everything, then the call fails. */
    const lateFailure = async (method: "send" | "reopen", address: string, failure: SendResult) => {
      const t = await askPerson(w, address);
      if (method === "reopen") await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
      const real = adapter[method];
      let first = true;
      let took: boolean | null = null;
      const spy = vi.spyOn(adapter, method).mockImplementation(async (...args) => {
        const to = typeof args[1] === "string" ? args[1] : (args[1] as { address: string }).address;
        if (to !== address || !first) return real(...args);
        first = false;
        await sql`UPDATE channel_threads SET lease_until = now() - interval '1 second' WHERE id = ${t.id}`;
        took = await other.pass(t.id);
        return failure;
      });
      try {
        await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
        await waitFor(() => took !== null, 10_000, "the other pass");
        await s.channels!.idle();
        // Past a wait to try again, had there been one.
        await sleep(400);
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
      expect(took).toBe(true);
      return t.id;
    };
    const failures: SendResult[] = [
      { ok: false, retry: false, error: "HTTP 400" },
      { ok: false, retry: true, error: "HTTP 503" },
      { ok: false, retry: false, optedOut: true, error: "HTTP 403" },
    ];
    try {
      for (const [i, failure] of failures.entries()) {
        const address = `+39104${7 + i}`;
        const id = await lateFailure("send", address, failure);
        const why = JSON.stringify(failure);
        expect(await rowsOf(id, false), why).toEqual([
          { kind: "note", state: "sent", attempts: 1, error: null },
          { kind: "reply", state: "sent", attempts: 1, error: null },
        ]);
        expect(sentTo(w, address).slice(2), why).toEqual([T.joined.replace("{name}", "Marco"), "Marco: Your document is ready."]);
      }
      for (const [i, failure] of failures.slice(0, 2).entries()) {
        const address = `+39105${i + 1}`;
        const id = await lateFailure("reopen", address, failure);
        const why = JSON.stringify(failure);
        expect(await rowsOf(id, true), why).toEqual([{ kind: "reopen", state: "sent", attempts: 1, error: null }]);
        expect(simulatorLog.reopened(w.id).filter((a) => a === address), why).toHaveLength(1);
      }
      // Nothing failed, so nothing says so.
      expect(complaints()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  }, 90_000);

  /** Another server process: it takes a chat over once the lease of the pass that holds it has run out. */
  const anotherProcess = () => new ChannelService(s) as unknown as { pass(threadId: string): Promise<boolean> };
  /** The parts of the service these tests step into: a pass's own picture of the chat is `ctx.t`. */
  type Step = "pace" | "eraseData" | "queue" | "collect" | "send" | "pick" | "act" | "keptLine" | "askAgain" | "putAgain" | "askErase" | "forgetAgain";
  type Inside = Record<Step, (ctx: { t: { id: string; last_in_at: Date | null } }, ...rest: unknown[]) => Promise<unknown>>;
  const leaseOut = (threadId: string) => sql`UPDATE channel_threads SET lease_until = now() - interval '1 second' WHERE id = ${threadId}`;
  const closeWindow = (threadId: string) => sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${threadId}`;
  /** The chat as another pass holds it for the next minute. */
  const takenOver = (threadId: string) => sql`UPDATE channel_threads SET lease_token = ${randomUUID()}, lease_until = now() + interval '1 minute' WHERE id = ${threadId}`;
  const ago = (seconds: number, now = Date.now()) => ({ sentAt: new Date(now - seconds * 1000).toISOString() });
  /** After a Yes that erased nothing, with nothing else to answer: said, and asked again. */
  const ASKED_AGAIN = [T.more.eraseKept, T.more.eraseConfirm];
  const questionIn = (language: Language) => messages(language).channel.more.eraseConfirm;
  const conversationsOf = async (threadId: string) => (await sql`SELECT 1 FROM conversations WHERE subject_id = ${`channel:${threadId}`}`).length;
  const erasuresOf = async (threadId: string) => (await sql`SELECT 1 FROM audit_log WHERE action = 'subjects.erase' AND target_id = ${`channel:${threadId}`}`).length;
  /** A person who wrote once and asks to be erased: their chat, and the two options of the question. */
  const askToErase = async (w: W, address: string) => {
    await play(w, [msg(address, "When is the office open?")]);
    await waitFor(() => sentTo(w, address).length === 1, 10_000, "answer");
    await play(w, [msg(address, "delete my data")]);
    await waitFor(() => sentTo(w, address).length === 2, 10_000, "confirmation");
    const id = (label: string) => optionsOf(w, address).find((c) => c.label === label)!.id;
    return { t: (await threadOf(w, address))!, yes: id(T.more.eraseYes), no: id(T.more.eraseNo) };
  };
  const outgoing = async (threadId: string) => [
    ...(await sql<{ kind: string; state: string; error: string | null }[]>`
      SELECT kind, state, error FROM channel_outbound WHERE thread_id = ${threadId} AND kind IN ('note', 'reply', 'reopen') ORDER BY seq`),
  ];

  it("sends a text and a request to write again once, from the pass that holds the chat after the wait for its turn", async () => {
    const w = await channelWidget("One pass desk", { reopen: true });
    const channels = s.channels as unknown as Inside;
    const other = anotherProcess();
    /** The wait for this pass's first send in the chat outlives its lease; `meanwhile` is what happens then. */
    const longWait = async (address: string, closed: boolean, meanwhile: (threadId: string) => Promise<unknown>) => {
      const t = await askPerson(w, address);
      if (closed) await closeWindow(t.id);
      const pace = channels.pace;
      let waited = 0;
      const spy = vi.spyOn(channels, "pace").mockImplementation(async (ctx) => {
        await pace.call(channels, ctx);
        if (ctx.t.id !== t.id || waited++) return;
        await leaseOut(t.id);
        await meanwhile(t.id);
      });
      try {
        await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
        await waitFor(() => waited > 0, 10_000, "the wait for its turn");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
      return t.id;
    };
    const texts = [T.joined.replace("{name}", "Marco"), "Marco: Your document is ready."];

    // Another pass took the chat and sent what waited: this one sends nothing.
    const text = await longWait("+391055", false, (id) => other.pass(id));
    expect(sentTo(w, "+391055").slice(2)).toEqual(texts);
    expect((await outgoing(text)).map((o) => o.state)).toEqual(["sent", "sent"]);
    await longWait("+391056", true, (id) => other.pass(id));
    expect(simulatorLog.reopened(w.id)).toEqual(["+391056"]);

    // Nobody took it: this pass sends, with a lease that covers the send.
    const adapter = adapterOf("simulator") as unknown as Record<"send" | "reopen", (...args: unknown[]) => Promise<SendResult>>;
    const covered: boolean[] = [];
    const spies = (["send", "reopen"] as const).map((method) => {
      const real = adapter[method];
      return vi.spyOn(adapter, method).mockImplementation(async (...args) => {
        const to = typeof args[1] === "string" ? args[1] : (args[1] as { address: string }).address;
        if (to === "+391057" || to === "+391058") {
          const [r] = await sql<{ ok: boolean }[]>`SELECT lease_until > now() + interval '30 seconds' AS ok FROM channel_threads WHERE widget_id = ${w.id} AND address = ${to}`;
          // The person's request for the team was sent before the wait: only what follows it counts.
          covered.push(r!.ok);
        }
        return real(...args);
      });
    });
    try {
      await longWait("+391057", false, async () => (covered.length = 0));
      expect(sentTo(w, "+391057").slice(2)).toEqual(texts);
      expect(covered).toEqual([true, true]);
      await longWait("+391058", true, async () => (covered.length = 0));
      expect(simulatorLog.reopened(w.id)).toEqual(["+391056", "+391058"]);
      expect(covered).toEqual([true]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }, 90_000);

  it("asks the person to write again only while a reply is kept for them, and asks for the next one kept", async () => {
    const w = await channelWidget("Reply withdrawn desk", { reopen: true });
    const channels = s.channels as unknown as Inside;
    const status = (value: "active" | "suspended") => sql`UPDATE tenants SET status = ${value} WHERE id = (SELECT tenant_id FROM widgets WHERE id = ${w.id})`;
    const t = await askPerson(w, "+391059");
    await closeWindow(t.id);
    const reply = (content: string) => admin("POST", `/conversations/${t.conversation_id}/reply`, { content, displayName: "Marco" }, 201);
    const withdrawReply = async () => {
      const [kept] = await sql<{ id: string }[]>`SELECT id FROM channel_outbound WHERE thread_id = ${t.id} AND state = 'kept' AND kind = 'reply'`;
      await admin("POST", `/conversations/${t.conversation_id}/channel/outgoing/${kept!.id}/cancel`, undefined, 200);
    };
    const requests = async () => (await outgoing(t.id)).filter((o) => o.kind === "reopen").map((o) => o.state);
    /** `then` runs in the wait for the request's turn. */
    const inTheWait = async (content: string, then: () => Promise<unknown>) => {
      const pace = channels.pace;
      let waited = 0;
      const spy = vi.spyOn(channels, "pace").mockImplementation(async (ctx) => {
        await pace.call(channels, ctx);
        if (ctx.t.id !== t.id) return;
        await then();
        waited++;
      });
      try {
        await reply(content);
        await waitFor(() => waited > 0, 10_000, "the wait for its turn");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
    };
    try {
      // The request waits for the reactivation; the reply it was for is withdrawn before it goes.
      await inTheWait("Your document is ready.", () => status("suspended"));
      expect(await requests()).toEqual(["waiting"]);
      await status("active");
      await withdrawReply();
      await s.channels!.sweep();
      await waitFor(async () => !(await requests()).includes("waiting"), 10_000, "the request withdrawn");
      expect(await requests()).toEqual(["cancelled"]);
      // Withdrawn while the request waits its turn: the same.
      await inTheWait("Come on Monday.", withdrawReply);
      expect(await requests()).toEqual(["cancelled", "cancelled"]);
      expect(simulatorLog.reopened(w.id)).toEqual([]);
      // The next reply kept in the same closed window is asked for, once.
      await reply("Come on Tuesday.");
      await waitFor(async () => (await requests()).includes("sent"), 10_000, "asked to write again");
      await reply("And bring a document.");
      await sleep(600);
      await s.channels!.idle();
      expect(await requests()).toEqual(["cancelled", "cancelled", "sent"]);
      expect(simulatorLog.reopened(w.id)).toEqual(["+391059"]);
    } finally {
      await status("active");
    }
  }, 90_000);

  it("leaves the chat as the pass that took it over has it", async () => {
    const w = await channelWidget("Taken over desk", { reopen: true });
    const channels = s.channels as unknown as Inside;
    const adapter = adapterOf("simulator") as unknown as Record<"send", (...args: unknown[]) => Promise<SendResult>>;
    const other = anotherProcess();
    /**
     * This pass sends the first of two texts, and its reply window closes meanwhile, as it knows the chat; the person
     * wrote again, and the pass that took the chat over sent the first text and tries the second one again in a minute.
     * Then the provider answers this one.
     */
    const lateAnswer = async (address: string, answer: SendResult) => {
      const t = await askPerson(w, address);
      let known: { last_in_at: Date | null } | undefined;
      const pace = channels.pace;
      const paced = vi.spyOn(channels, "pace").mockImplementation(async (ctx) => {
        await pace.call(channels, ctx);
        if (ctx.t.id === t.id) known = ctx.t;
      });
      const real = adapter.send;
      let calls = 0;
      let took: boolean | null = null;
      const sending = vi.spyOn(adapter, "send").mockImplementation(async (...args) => {
        if ((args[1] as { address: string }).address !== address) return real(...args);
        calls++;
        if (calls === 2) return real(...args);
        if (calls > 2) return { ok: false, retry: true, retryAfterMs: 60_000, error: "HTTP 429" };
        await leaseOut(t.id);
        took = await other.pass(t.id);
        known!.last_in_at = new Date(Date.now() - 25 * 3600_000);
        return answer;
      });
      try {
        await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
        await waitFor(() => took !== null, 10_000, "the other pass");
        await s.channels!.idle();
      } finally {
        sending.mockRestore();
        paced.mockRestore();
      }
      const why = JSON.stringify(answer);
      expect(took, why).toBe(true);
      expect(calls, why).toBe(3);
      expect(await outgoing(t.id), why).toEqual([
        { kind: "note", state: "sent", error: null },
        { kind: "reply", state: "waiting", error: "HTTP 429" },
      ]);
      expect((await threadOf(w, address))!.opted_out_at, why).toBeNull();
    };
    await lateAnswer("+391064", { ok: false, retry: true, error: "HTTP 503" });
    await lateAnswer("+391065", { ok: false, retry: false, error: "HTTP 400" });
    await lateAnswer("+391066", { ok: false, retry: false, optedOut: true, error: "HTTP 403" });
    await lateAnswer("+391067", { ok: false, retry: false, windowClosed: true, error: "HTTP 400" });
    await lateAnswer("+391068", { ok: true, id: "late" });
    expect(simulatorLog.reopened(w.id)).toEqual([]);

    // The request to write again: the person who got it from the other pass is not taken for one who wants no more.
    const t = await askPerson(w, "+391069");
    await closeWindow(t.id);
    const reopener = adapter as unknown as Record<"reopen", (...args: unknown[]) => Promise<SendResult>>;
    const real = reopener.reopen;
    let took: boolean | null = null;
    const spy = vi.spyOn(reopener, "reopen").mockImplementation(async (...args) => {
      if (took !== null) return real(...args);
      took = false;
      await leaseOut(t.id);
      took = await other.pass(t.id);
      return { ok: false, retry: false, optedOut: true, error: "HTTP 403" };
    });
    try {
      await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
      await waitFor(() => took === true, 10_000, "the other pass");
      await s.channels!.idle();
    } finally {
      spy.mockRestore();
    }
    expect(simulatorLog.reopened(w.id)).toEqual(["+391069"]);
    expect((await threadOf(w, "+391069"))!.opted_out_at).toBeNull();
    expect((await outgoing(t.id)).map((o) => `${o.kind} ${o.state}`)).toEqual(["note kept", "reply kept", "reopen sent"]);
  }, 90_000);

  it("leaves a chat another pass took over as that pass has it: a STOP, a photo passed on, a request to write again", async () => {
    const w = await channelWidget("Handed on desk", { reopen: true }, { attachmentsToPerson: true });
    const channels = s.channels as unknown as Inside;
    const other = anotherProcess();
    const warn = vi.spyOn(s.log, "warn");
    const reply = (t: { conversation_id: string | null }, content: string) => admin("POST", `/conversations/${t.conversation_id}/reply`, { content, displayName: "Marco" }, 201);
    /** `then` happens once, before a pass writes a line (queue), follows the conversation (collect) or sends what waits (send). */
    const before = async (step: "queue" | "collect" | "send", threadId: string, start: () => Promise<unknown>, then: (ctx: Parameters<Inside["collect"]>[0]) => Promise<unknown>, ready: () => Promise<boolean> = async () => true) => {
      const real = channels[step];
      let reached = false;
      const spy = vi.spyOn(channels, step).mockImplementation(async (...args) => {
        if (args[0].t.id === threadId && !reached && (await ready())) {
          reached = true;
          await then(args[0]);
        }
        return real.apply(channels, args);
      });
      try {
        await start();
        await waitFor(() => reached, 10_000, "the pass");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
    };
    const replied = (t: { conversation_id: string | null }) => async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND author_name = 'Marco'`).length > 0;
    /** The person writes STOP, and the pass that takes the chat over handles it. */
    const stopElsewhere = async (address: string, threadId: string) => {
      await play(w, [msg(address, "STOP")]);
      await leaseOut(threadId);
      expect(await other.pass(threadId)).toBe(true);
    };
    /** Whoever wrote STOP stays so, and gets nothing of what the team writes next. */
    const expectStopped = async (address: string, t: { id: string; conversation_id: string | null }) => {
      expect((await threadOf(w, address))!.opted_out_at).not.toBeNull();
      const had = sentTo(w, address);
      expect(had.at(-1)).toBe(T.stopped);
      await reply(t, "One more thing.");
      const last = () => sql<{ state: string; error: string | null }[]>`SELECT state, error FROM channel_outbound WHERE thread_id = ${t.id} AND text LIKE '%One more thing.'`;
      await waitFor(async () => (await last()).some((o) => o.state !== "waiting"), 10_000, "the reply handled");
      expect(await last()).toEqual([{ state: "failed", error: "opted_out" }]);
      expect(sentTo(w, address)).toEqual(had);
    };

    const stop = await askPerson(w, "+391120");
    await before("collect", stop.id, () => reply(stop, "Your document is ready."), () => stopElsewhere("+391120", stop.id), replied(stop));
    await expectStopped("+391120", stop);

    // Read by a pass that loses the chat before it is saved, a STOP waits for the pass that has the chat.
    const unsaved = await askPerson(w, "+391125");
    const waiting = () => sql<{ state: string }[]>`SELECT state FROM channel_inbound WHERE thread_id = ${unsaved.id} AND text = 'STOP'`;
    await before("queue", unsaved.id, () => play(w, [msg("+391125", "STOP")]), () => takenOver(unsaved.id), async () => (await waiting()).length > 0);
    expect((await threadOf(w, "+391125"))!.opted_out_at).toBeNull();
    expect([...(await waiting())]).toEqual([{ state: "waiting" }]);
    await leaseOut(unsaved.id);
    s.channels!.wake(unsaved.id);
    await waitFor(async () => !!(await threadOf(w, "+391125"))!.opted_out_at, 10_000, "the STOP saved");
    await s.channels!.idle();
    await expectStopped("+391125", unsaved);
    expect(sentTo(w, "+391125").filter((line) => line === T.stopped)).toHaveLength(1);

    // While this pass fetches a photo for the person of the team.
    const photo = await askPerson(w, "+391121");
    await reply(photo, "Send me the document.");
    await waitFor(() => sentTo(w, "+391121").length === 4, 10_000, "the person's reply");
    const adapter = adapterOf("simulator") as unknown as Record<"fetchMedia" | "reopen", (...args: unknown[]) => Promise<unknown>>;
    const covered: boolean[] = [];
    const fetching = vi.spyOn(adapter, "fetchMedia").mockImplementation(async () => {
      const [lease] = await sql<{ ok: boolean }[]>`SELECT lease_until > now() + interval '61 seconds' AS ok FROM channel_threads WHERE id = ${photo.id}`;
      covered.push(lease!.ok);
      if (covered.length === 1) await stopElsewhere("+391121", photo.id);
      return { data: PNG, mime: "image/png" };
    });
    try {
      await play(w, [msg("+391121", "Here it is", { kind: "image", media: { ref: "photo-3", mime: "image/png" } })]);
      await waitFor(() => covered.length === 2, 10_000, "both passes fetching it");
      await s.channels!.idle();
    } finally {
      fetching.mockRestore();
    }
    // The chat stays a pass's for as long as the file may take, and the file reaches the team once.
    expect(covered).toEqual([true, true]);
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${photo.conversation_id} AND content = 'Here it is'`).toHaveLength(1);
    await expectStopped("+391121", photo);

    // Fetched by the pass that took the chat over, while this pass's own try ends in an error.
    const failing = await askPerson(w, "+391126");
    await reply(failing, "Send me the document.");
    await waitFor(() => sentTo(w, "+391126").length === 4, 10_000, "the person's reply");
    let tries = 0;
    const breaking = vi.spyOn(adapter, "fetchMedia").mockImplementation(async () => {
      if (++tries > 1) return { data: PNG, mime: "image/png" };
      await leaseOut(failing.id);
      expect(await other.pass(failing.id)).toBe(true);
      throw new Error("the connection was reset");
    });
    try {
      await play(w, [msg("+391126", "Here is the form", { kind: "image", media: { ref: "photo-4", mime: "image/png" } })]);
      await waitFor(() => tries === 2, 10_000, "both passes fetching it");
      await s.channels!.idle();
    } finally {
      breaking.mockRestore();
    }
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${failing.conversation_id} AND content = 'Here is the form'`).toHaveLength(1);
    expect(sentTo(w, "+391126")).toHaveLength(4);
    // With the chat still its own, the pass says that the file was not received, and the words reach the team.
    const broken = vi.spyOn(adapter, "fetchMedia").mockRejectedValue(new Error("the connection was reset"));
    try {
      await play(w, [msg("+391126", "And the second page", { kind: "image", media: { ref: "photo-5", mime: "image/png" } })]);
      await waitFor(() => sentTo(w, "+391126").length > 4, 10_000, "the line about the file");
      await s.channels!.idle();
    } finally {
      broken.mockRestore();
    }
    expect(sentTo(w, "+391126").slice(4)).toEqual([T.more.mediaFailed]);
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${failing.conversation_id} AND content = 'And the second page'`).toHaveLength(1);

    // A save writes its own fields only: here, how far the conversation was followed.
    const own = await askPerson(w, "+391122");
    await before("collect", own.id, () => reply(own, "Your document is ready."), () => sql`UPDATE channel_threads SET opted_out_at = now() WHERE id = ${own.id}`, replied(own));
    expect((await threadOf(w, "+391122"))!.opted_out_at).not.toBeNull();

    // A request to write again that waits for its next try, seen by a pass for which the person has just written.
    const ask = await askPerson(w, "+391123");
    await closeWindow(ask.id);
    const reopening = vi.spyOn(adapter, "reopen").mockImplementation(async () => ({ ok: false, retry: true, retryAfterMs: 60_000, error: "HTTP 429" }));
    try {
      await reply(ask, "Your document is ready.");
      await waitFor(async () => (await outgoing(ask.id)).some((o) => o.kind === "reopen" && o.error === "HTTP 429"), 10_000, "the first try");
      await s.channels!.idle();
      const had = await outgoing(ask.id);
      await before(
        "send",
        ask.id,
        async () => s.channels!.wake(ask.id),
        async (ctx) => {
          ctx.t.last_in_at = new Date();
          await takenOver(ask.id);
        },
      );
      expect(await outgoing(ask.id)).toEqual(had);
    } finally {
      reopening.mockRestore();
    }

    // A question it asks when the chat is no longer its own: answered by the pass that has it, with no word of a failure.
    const address = "+391124";
    await play(w, [msg(address, "When is the office open?")]);
    await waitFor(() => sentTo(w, address).length === 1, 10_000, "the first answer");
    await s.channels!.idle();
    const asked = (await threadOf(w, address))!;
    await sql`UPDATE channel_threads SET ask_refused_since = now() WHERE id = ${asked.id}`;
    const { pick } = channels;
    const { timing } = s.channels!;
    let lost = false;
    const picking = vi.spyOn(channels, "pick").mockImplementation(async (...args) => {
      if (args[0].t.id === asked.id && !lost) {
        lost = true;
        await takenOver(asked.id);
      }
      return pick.apply(channels, args);
    });
    s.channels!.timing = { ...timing, quietMs: 0 };
    try {
      await play(w, [msg(address, "And on Saturday?")]);
      await waitFor(() => lost, 10_000, "the pass");
      await s.channels!.idle();
    } finally {
      picking.mockRestore();
      s.channels!.timing = timing;
    }
    await waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${asked.conversation_id} AND role = 'assistant' AND status = 'complete'`).length === 2, 10_000, "the second answer");
    // Whichever pass takes the chat next.
    await leaseOut(asked.id);
    await waitFor(() => sentTo(w, address).length >= 2, 10_000, "the second answer sent");
    await s.channels!.idle();
    expect(sentTo(w, address).slice(1)).toEqual([expect.stringContaining("Answer to: And on Saturday?")]);
    // Losing a chat is no failure of the pass.
    expect(warn.mock.calls.filter((c) => c.includes("channel thread pass failed"))).toEqual([]);
    warn.mockRestore();
  }, 120_000);

  it("erases a person and confirms it once, from the pass that holds the chat", async () => {
    await hookErased();
    const w = await channelWidget("Erase once desk", { dataCommands: true });
    const channels = s.channels as unknown as Inside;
    const other = anotherProcess();
    const { t } = await askToErase(w, "+391063");
    const erase = channels.eraseData;
    let took: boolean | null = null;
    const spy = vi.spyOn(channels, "eraseData").mockImplementation(async (...args) => {
      await leaseOut(t.id);
      took = await other.pass(t.id);
      return erase.apply(channels, args);
    });
    try {
      await pickOption(w, "+391063", T.more.eraseYes);
      await waitFor(() => took !== null, 10_000, "the other pass");
      await s.channels!.idle();
    } finally {
      spy.mockRestore();
    }
    expect(took).toBe(true);
    expect(await threadOf(w, "+391063")).toBeUndefined();
    expect(sentTo(w, "+391063").slice(2)).toEqual([T.more.erased]);
    expect(await erasuresOf(t.id)).toBe(1);
    expect((await eventOf(`channel:${t.id}`)).data.deletedConversations).toBe(1);
  }, 60_000);

  it("never loses a confirmed erasure: a pass that ends half way or loses the chat leaves it to the next one", async () => {
    await hookErased();
    const w = await channelWidget("Erase for sure desk", { dataCommands: true });
    const channels = s.channels as unknown as Inside;
    const erase = channels.eraseData;
    /** The person presses Yes; `first` stands for what becomes of the pass that takes it up. */
    const pressYes = async (address: string, first: (...args: Parameters<Inside["eraseData"]>) => Promise<unknown>) => {
      const { t } = await askToErase(w, address);
      let taken = false;
      const spy = vi.spyOn(channels, "eraseData").mockImplementation(async (...args) => {
        if (taken) return erase.apply(channels, args);
        taken = true;
        return first(...args);
      });
      await pickOption(w, address, T.more.eraseYes);
      await waitFor(() => taken, 10_000, "the erasure to start");
      return { t, spy };
    };
    const erasedOnce = async (address: string, t: { id: string }) => {
      expect(await threadOf(w, address)).toBeUndefined();
      expect(await conversationsOf(t.id)).toBe(0);
      expect(sentTo(w, address).slice(2)).toEqual([T.more.erased]);
      expect(await erasuresOf(t.id)).toBe(1);
      expect((await eventOf(`channel:${t.id}`)).data.deletedConversations).toBe(1);
    };

    // Its process ends before anything is erased, and never gives the chat back. Pressed nine minutes after the
    // question, taken up again two minutes later: still the Yes that was given in time.
    let end!: () => void;
    const ended = new Promise<void>((r) => (end = r));
    const dead = await pressYes("+391100", async () => {
      await ended;
      throw new Error("the process ended");
    });
    try {
      await sql`UPDATE channel_inbound SET created_at = now() - interval '2 minutes' WHERE thread_id = ${dead.t.id} AND state = 'waiting'`;
      await sql`
        UPDATE channel_outbound SET choices = (
          SELECT jsonb_agg(CASE WHEN c->'action'->>'type' = 'erase' THEN jsonb_set(c, '{action,at}', to_jsonb((extract(epoch from now()) * 1000 - 11 * 60000)::bigint)) ELSE c END)
          FROM jsonb_array_elements(choices) c)
        WHERE thread_id = ${dead.t.id} AND choices::text LIKE '%"erase"%'`;
      const other = anotherProcess();
      expect(await other.pass(dead.t.id)).toBe(false);
      expect(await conversationsOf(dead.t.id)).toBe(1);
      await leaseOut(dead.t.id);
      expect(await other.pass(dead.t.id)).toBe(true);
      await erasedOnce("+391100", dead.t);
    } finally {
      end();
      await s.channels!.idle();
      dead.spy.mockRestore();
    }
    await erasedOnce("+391100", dead.t);

    // Another process takes the chat before anything is erased: this pass leaves the Yes waiting. That process ends
    // without doing it, and the next pass does.
    const lost = await pressYes("+391101", async (...args) => {
      await sql`UPDATE channel_threads SET lease_token = ${randomUUID()}, lease_until = now() + interval '1 minute' WHERE id = ${args[0].t.id}`;
      return erase.apply(channels, args);
    });
    try {
      await s.channels!.idle();
      expect(await conversationsOf(lost.t.id)).toBe(1);
      expect(sentTo(w, "+391101")).toHaveLength(2);
      expect(await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${lost.t.id} AND state = 'waiting'`).toHaveLength(1);
      await leaseOut(lost.t.id);
      await s.channels!.sweep();
      await waitFor(() => sentTo(w, "+391101").length === 3, 10_000, "erased line");
      await s.channels!.idle();
      await erasedOnce("+391101", lost.t);
    } finally {
      lost.spy.mockRestore();
    }

    // The thread ends before anything is erased (the person moved to another number): the conversations go all the same.
    const moved = await pressYes("+391102", async (...args) => {
      await sql`DELETE FROM channel_threads WHERE id = ${args[0].t.id}`;
      return erase.apply(channels, args);
    });
    try {
      await s.channels!.idle();
      await erasedOnce("+391102", moved.t);
    } finally {
      moved.spy.mockRestore();
    }
  }, 90_000);

  it("takes the person's last word on an erasure: a No after the Yes keeps everything, a Yes after the No erases", async () => {
    const w = await channelWidget("Last word desk", { dataCommands: true });
    const channels = s.channels as unknown as Inside;
    const press = (address: string, id: string, extra: Record<string, unknown> = {}) => msg(address, id, { kind: "choice", ...extra });
    /** The lines sent since the question, once there are `n`. */
    const since = async (address: string, n: number) => {
      await waitFor(() => sentTo(w, address).length >= 2 + n, 10_000, "the answer to their choice");
      await s.channels!.idle();
      return sentTo(w, address).slice(2);
    };
    const expectKept = async (address: string, t: { id: string }) => {
      expect(await since(address, 1)).toEqual([T.more.eraseKept]);
      expect((await threadOf(w, address))?.id).toBe(t.id);
      expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([1, 0]);
    };
    /** `then` happens once a pass has read the Yes and is about to erase. */
    const beforeErasing = async (sending: Record<string, unknown>[], then: () => Promise<unknown>) => {
      const erase = channels.eraseData;
      let reached = false;
      const spy = vi.spyOn(channels, "eraseData").mockImplementation(async (...args) => {
        if (!reached) await then();
        reached = true;
        return erase.apply(channels, args);
      });
      try {
        await play(w, sending);
        await waitFor(() => reached, 10_000, "the pass to take the Yes");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
    };

    // Both wait for the same pass: the No pressed, or typed.
    const pressed = await askToErase(w, "+391110");
    await play(w, [press("+391110", pressed.yes), press("+391110", pressed.no)]);
    await expectKept("+391110", pressed.t);
    const typed = await askToErase(w, "+391111");
    await play(w, [press("+391111", typed.yes), msg("+391111", T.more.eraseNo)]);
    await expectKept("+391111", typed.t);
    // The No arrives when the pass has already read the Yes.
    const meanwhile = await askToErase(w, "+391112");
    await beforeErasing([press("+391112", meanwhile.yes)], () => play(w, [press("+391112", meanwhile.no)]));
    await expectKept("+391112", meanwhile.t);
    // Where a press has the time it arrived (Telegram), that time does not say that the No came before the Yes.
    const untimed = await askToErase(w, "+391116");
    const adapter = adapterOf("simulator") as unknown as { pressesUntimed?: boolean };
    adapter.pressesUntimed = true;
    try {
      await beforeErasing([msg("+391116", T.more.eraseYes)], () => play(w, [press("+391116", untimed.no, ago(60))]));
    } finally {
      delete adapter.pressesUntimed;
    }
    await expectKept("+391116", untimed.t);
    // The thread ends (the person moved to another number) with both read.
    const warn = vi.spyOn(s.log, "warn");
    const ended = await askToErase(w, "+391113");
    await beforeErasing([press("+391113", ended.yes), press("+391113", ended.no)], () => sql`DELETE FROM channel_threads WHERE id = ${ended.t.id}`);
    expect([await conversationsOf(ended.t.id), await erasuresOf(ended.t.id)]).toEqual([1, 0]);
    expect(warn.mock.calls.filter((c) => c.includes("channel thread pass failed"))).toEqual([]);
    warn.mockRestore();

    // The Yes is the last word, and the only one answered (the line for the No goes with the chat): also when the No,
    // given before it, is delivered after it.
    const after = await askToErase(w, "+391114");
    await play(w, [press("+391114", after.no, ago(2)), press("+391114", after.yes, ago(1))]);
    expect(await since("+391114", 1)).toEqual([T.more.erased]);
    const delayed = await askToErase(w, "+391115");
    await beforeErasing([press("+391115", delayed.yes)], () => play(w, [press("+391115", delayed.no, ago(60))]));
    expect(await since("+391115", 1)).toEqual([T.more.erased]);
    // A No once everything is erased changes nothing, and starts nothing.
    await play(w, [press("+391114", after.no)]);
    await sleep(600);
    await s.channels!.idle();
    expect(sentTo(w, "+391114")).toHaveLength(3);
    for (const [address, { t }] of [["+391114", after], ["+391115", delayed]] as const) {
      expect(await threadOf(w, address)).toBeUndefined();
      expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([0, 1]);
    }
  }, 90_000);

  it("keeps a person's data while a No may be their last word: in their own words, on an older question, next to a press with no time of its own", async () => {
    const w = await channelWidget("In doubt desk", { dataCommands: true });
    const press = (address: string, id: string, extra: Record<string, unknown> = {}) => msg(address, id, { kind: "choice", ...extra });
    /** The lines sent after the first `from`, once there are `n`. */
    const lines = async (address: string, n: number, from = 2) => {
      await waitFor(() => sentTo(w, address).length >= from + n, 10_000, `${n} lines to ${address}`);
      await s.channels!.idle();
      return sentTo(w, address).slice(from);
    };
    const kept = async (t: { id: string }) => expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([1, 0]);
    const erased = async (t: { id: string }) => expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([0, 1]);

    const adapter = adapterOf("simulator") as unknown as { pressesUntimed?: boolean };
    // Not asked as well, with the moment of quiet after it over: also with a line of the server's own (about a photo)
    // since the question. Certainly after the Yes, it is their answer; where that is not certain (a press with no time of
    // its own, whichever is read first; the same instant), they are asked again.
    const { timing } = s.channels!;
    for (const [address, photo, no, untimed] of [["+391130", false, 1, false], ["+391145", true, 1, false], ["+391146", true, 3, true], ["+391152", false, 1, true], ["+391153", false, 2, false]] as const) {
      const { t, yes } = await askToErase(w, address);
      s.channels!.timing = { ...timing, quietMs: 0 };
      if (untimed) adapter.pressesUntimed = true;
      try {
        const now = Date.now();
        await play(w, [...(photo ? [msg(address, null, { kind: "image", ...ago(4, now) })] : []), press(address, yes, ago(2, now)), msg(address, "No thanks", ago(no, now))]);
        const told = no === 1 && !untimed ? [T.more.eraseKept] : ASKED_AGAIN;
        expect(await lines(address, told.length + (photo ? 1 : 0)), address).toEqual([...(photo ? [T.unread.image] : []), ...told]);
      } finally {
        s.channels!.timing = timing;
        delete adapter.pressesUntimed;
      }
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = 'No thanks'`, address).toHaveLength(0);
      await kept(t);
    }
    // Pressed twice, it is told once.
    const twice = await askToErase(w, "+391147");
    await play(w, [press("+391147", twice.yes, ago(3)), press("+391147", twice.no, ago(2)), press("+391147", twice.no, ago(1))]);
    expect(await lines("+391147", 1)).toEqual([T.more.eraseKept]);
    await kept(twice.t);
    // A question with it is answered too.
    const asking = await askToErase(w, "+391131");
    await play(w, [press("+391131", asking.yes, ago(2)), msg("+391131", "No, when is the office open?", ago(1))]);
    expect(await lines("+391131", 3)).toEqual([T.more.eraseKept, "Answer to: No, when is the office open?", T.more.eraseConfirm]);
    await kept(asking.t);
    // Whatever stands around it, with the moment of quiet over: told once, asked once.
    const hours = "No, and what are your hours?";
    for (const [address, order, told] of [
      ["+391148", ["no"], [T.more.eraseKept, `Answer to: ${hours}`]],
      ["+391149", ["yes", "no"], [T.more.eraseKept, `Answer to: ${hours}`, T.more.eraseConfirm]],
      ["+391150", ["no", "yes"], [T.more.eraseKept, `Answer to: ${hours}`, T.more.eraseConfirm]],
      ["+391151", ["photo", "no", "yes"], [T.more.captionOnly, T.more.eraseKept, `Answer to: ${hours}`, T.more.eraseConfirm]],
    ] as const) {
      const { t, yes } = await askToErase(w, address);
      const said = { photo: () => msg(address, null, { kind: "image", ...ago(3) }), no: () => msg(address, hours, ago(2)), yes: () => press(address, yes, ago(order[0] === "yes" ? 3 : 1)) };
      s.channels!.timing = { ...timing, quietMs: 0 };
      adapter.pressesUntimed = true;
      try {
        await play(w, order.map((x) => said[x]()));
        expect(await lines(address, told.length), order.join()).toEqual(told);
      } finally {
        s.channels!.timing = timing;
        delete adapter.pressesUntimed;
      }
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = ${hours}`, order.join()).toHaveLength(1);
      await kept(t);
    }
    // Also with no Yes: the question is answered, and not passed to the assistant.
    const alone = await askToErase(w, "+391132");
    await play(w, [msg("+391132", "Nope!")]);
    expect(await lines("+391132", 1)).toEqual([T.more.eraseKept]);
    await play(w, [msg("+391132", "delete my data")]);
    await lines("+391132", 2);
    await play(w, [msg("+391132", "No, I only wanted to know when the office is open")]);
    expect(await lines("+391132", 2, 4)).toEqual([T.more.eraseKept, expect.stringContaining("Answer to: No, I only wanted to know when the office is open")]);
    await kept(alone.t);
    // What is not a No is a doubt as well: answered, and they are asked again, in the language they have just written in.
    for (const [address, words, language] of [["+391133", "Thanks", "en"], ["+391134", "Nothing else, thank you", "en"], ["+391141", "Bitte löschen, danke", "de"], ["+391142", "消してください", "ja"]] as const) {
      const { t, yes } = await askToErase(w, address);
      await play(w, [press(address, yes, ago(2)), msg(address, words, ago(1))]);
      expect(await lines(address, 3)).toEqual([T.more.eraseKept, `Answer to: ${words}`, questionIn(language)]);
      await kept(t);
    }

    // A no in another language than the chat's, which begins as the last two.
    for (const [address, words] of [["+391143", "Bitte nicht löschen"], ["+391144", "消さないで"]] as const) {
      const { t, yes } = await askToErase(w, address);
      await play(w, [press(address, yes, ago(2)), msg(address, words, ago(1))]);
      expect(await lines(address, 1)).toEqual([T.more.eraseKept]);
      await kept(t);
    }
    // After the No, the command again: they are asked, whether the No was pressed or typed.
    for (const [address, typed] of [["+391154", false], ["+391155", true]] as const) {
      const { t, yes, no } = await askToErase(w, address);
      await play(w, [press(address, yes, ago(3)), typed ? msg(address, "No thanks", ago(2)) : press(address, no, ago(2)), msg(address, "delete my data", ago(1))]);
      expect(await lines(address, 2), address).toEqual(ASKED_AGAIN);
      await kept(t);
    }
    // The command between them does not make the No any less the last word.
    const between = await askToErase(w, "+391156");
    await play(w, [press("+391156", between.yes, ago(3)), msg("+391156", "delete my data", ago(2)), press("+391156", between.no, ago(1))]);
    expect(await lines("+391156", 1)).toEqual([T.more.eraseKept]);
    await kept(between.t);

    // Given in the same instant, as far as the provider's clock tells.
    const same = await askToErase(w, "+391135");
    const at = ago(1);
    await play(w, [press("+391135", same.no, at), press("+391135", same.yes, at)]);
    expect(await lines("+391135", 1)).toEqual([T.more.eraseKept]);
    await kept(same.t);
    // The No of an older question.
    const older = await askToErase(w, "+391136");
    await play(w, [msg("+391136", "delete my data")]);
    await lines("+391136", 1);
    const yes = optionsOf(w, "+391136").find((c) => c.label === T.more.eraseYes)!.id;
    await play(w, [press("+391136", yes, ago(2)), press("+391136", older.no, ago(1))]);
    expect(await lines("+391136", 1, 3)).toEqual([T.more.eraseKept]);
    await kept(older.t);
    // The No had its answer when a Yes given before it is delivered: asked again, a Yes erases.
    const late = await askToErase(w, "+391137");
    const now = Date.now();
    await play(w, [press("+391137", late.no, ago(2, now))]);
    await lines("+391137", 1);
    await play(w, [press("+391137", late.yes, ago(3, now))]);
    expect(await lines("+391137", 3)).toEqual([T.more.eraseKept, ...ASKED_AGAIN]);
    await kept(late.t);
    // A press can only follow its question, whatever the provider's clock says.
    await play(w, [press("+391137", optionsOf(w, "+391137").find((c) => c.label === T.more.eraseYes)!.id, ago(60, now))]);
    expect(await lines("+391137", 4)).toEqual([T.more.eraseKept, ...ASKED_AGAIN, T.more.erased]);
    await erased(late.t);

    // Where a press has the time it arrived (Telegram), a typed No sent before that may still have followed it.
    adapter.pressesUntimed = true;
    try {
      const both = await askToErase(w, "+391138");
      await play(w, [msg("+391138", "No", ago(60)), press("+391138", both.yes)]);
      expect(await lines("+391138", 2)).toEqual(ASKED_AGAIN);
      await kept(both.t);
      const { t, yes: first } = await askToErase(w, "+391139");
      await play(w, [msg("+391139", "No", ago(60))]);
      await lines("+391139", 1);
      await play(w, [press("+391139", first)]);
      expect(await lines("+391139", 3)).toEqual([T.more.eraseKept, ...ASKED_AGAIN]);
      await kept(t);
      // What came before the new question does not count for its Yes.
      await pickOption(w, "+391139", T.more.eraseYes);
      expect((await lines("+391139", 4)).at(-1)).toBe(T.more.erased);
      await erased(t);
    } finally {
      delete adapter.pressesUntimed;
    }
  }, 120_000);

  describe("something else next to a Yes to an erasure is a doubt: the data stay and the person is asked again", () => {
    const press = (address: string, id: string, extra: Record<string, unknown> = {}) => msg(address, id, { kind: "choice", ...extra });
    /** The lines sent since the question, once there are `n`. */
    const lines = async (w: W, address: string, n: number) => {
      await waitFor(() => sentTo(w, address).length >= 2 + n, 10_000, `${n} lines to ${address}`);
      await s.channels!.idle();
      return sentTo(w, address).slice(2);
    };
    const kept = async (t: { id: string }, what?: string) => expect([await conversationsOf(t.id), await erasuresOf(t.id)], what).toEqual([1, 0]);
    const erased = async (t: { id: string }, what?: string) => expect([await conversationsOf(t.id), await erasuresOf(t.id)], what).toEqual([0, 1]);
    /** `then` happens once a pass has read the Yes and is about to erase. */
    const beforeErasing = async (w: W, sending: Record<string, unknown>[], then: () => Promise<unknown>) => {
      const channels = s.channels as unknown as Inside;
      const erase = channels.eraseData;
      let reached = false;
      const spy = vi.spyOn(channels, "eraseData").mockImplementation(async (...args) => {
        if (!reached) await then();
        reached = true;
        return erase.apply(channels, args);
      });
      try {
        await play(w, sending);
        await waitFor(() => reached, 10_000, "the pass to take the Yes");
        await s.channels!.idle();
      } finally {
        spy.mockRestore();
      }
    };

    it("whatever they write, for it or against it, in any language", async () => {
      const w = await channelWidget("Second thoughts desk", { dataCommands: true });
      const one = async (text: string, i: number) => {
        const address = `+3912${100 + i}`;
        const { t, yes } = await askToErase(w, address);
        await play(w, [press(address, yes, ago(2)), msg(address, text, ago(1))]);
        // Only a no: their answer. Whatever else: answered, and they are asked again.
        const only = saysNo(text, "en")?.more === false;
        const { language } = visitorLanguage([text, "When is the office open?"], null, "en");
        expect(await lines(w, address, only ? 1 : 3), text).toEqual(only ? [T.more.eraseKept] : [T.more.eraseKept, expect.any(String), questionIn(language)]);
        await kept(t, text);
      };
      // A few chats at a time.
      for (let i = 0; i < AFTER_YES.length; i += 8) await Promise.all(AFTER_YES.slice(i, i + 8).map((text, k) => one(text, i + k)));
    }, 180_000);

    it("whatever they send or press", async () => {
      const w = await channelWidget("Something sent desk", { dataCommands: true });
      const cases: [string, Record<string, unknown>, unknown[]][] = [
        ["a photo", { kind: "image" }, [T.unread.image]],
        ["a voice message", { kind: "audio" }, [T.unread.audio]],
        ["a start", { kind: "start" }, ["Hi! How can I help you today?"]],
        ["a press on no option of the chat", { kind: "choice", text: "no-such-option" }, []],
        ["the word for a copy", { text: "export my data" }, [expect.stringContaining("When is the office open?")]],
      ];
      for (const [i, [what, sending, then]] of cases.entries()) {
        const address = `+39126${i}`;
        const { t, yes } = await askToErase(w, address);
        await play(w, [press(address, yes, ago(2)), msg(address, null, { ...sending, ...ago(1) })]);
        expect(await lines(w, address, 2 + then.length), what).toEqual([T.more.eraseKept, ...then, T.more.eraseConfirm]);
        await kept(t, what);
      }
      // After a STOP nothing more goes to them: its own line says it.
      const stop = await askToErase(w, "+391265");
      await play(w, [press("+391265", stop.yes, ago(2)), msg("+391265", "Stop!", ago(1))]);
      expect(await lines(w, "+391265", 1)).toEqual([`${T.more.eraseKept}\n\n${T.stopped}`]);
      await kept(stop.t);
      // It arrives when the pass has already read the Yes.
      const meanwhile = await askToErase(w, "+391266");
      await beforeErasing(w, [press("+391266", meanwhile.yes)], () => play(w, [msg("+391266", "One more thing")]));
      expect(await lines(w, "+391266", 3)).toEqual([T.more.eraseKept, "Answer to: One more thing", T.more.eraseConfirm]);
      await kept(meanwhile.t);
    }, 90_000);

    it("not a Yes given again: it erases once, and nothing starts afresh", async () => {
      const w = await channelWidget("Yes twice desk", { dataCommands: true });
      const cases: [string, (address: string, yes: string) => Record<string, unknown>[]][] = [
        ["pressed twice", (a, yes) => [press(a, yes, ago(2)), press(a, yes, ago(1))]],
        ["pressed, then typed", (a, yes) => [press(a, yes, ago(2)), msg(a, T.more.eraseYes, ago(1))]],
        ["pressed, then the command", (a, yes) => [press(a, yes, ago(2)), msg(a, "Delete my data", ago(1))]],
        ["the last word", (a, yes) => [press(a, yes, ago(3)), msg(a, "Wait", ago(2)), press(a, yes, ago(1))]],
        ["after something they wrote", (a, yes) => [msg(a, "All right", ago(2)), press(a, yes, ago(1))]],
      ];
      for (const [i, [what, sending]] of cases.entries()) {
        const address = `+39127${i}`;
        const { t, yes } = await askToErase(w, address);
        await play(w, sending(address, yes));
        expect(await lines(w, address, 1), what).toEqual([T.more.erased]);
        await sleep(400);
        await s.channels!.idle();
        expect([sentTo(w, address).length, await threadOf(w, address)], what).toEqual([3, undefined]);
        await erased(t, what);
      }
    }, 90_000);

    it("also minutes later, when both waited for the server: the question is answered, and the new Yes erases", async () => {
      const w = await channelWidget("Backlog desk", { dataCommands: true });
      const { t, yes } = await askToErase(w, "+391280");
      await play(w, [press("+391280", yes, ago(300)), msg("+391280", "What does the permit cost?", ago(60))]);
      expect(await lines(w, "+391280", 3)).toEqual([T.more.eraseKept, "Answer to: What does the permit cost?", T.more.eraseConfirm]);
      await kept(t);
      await pickOption(w, "+391280", T.more.eraseYes);
      expect((await lines(w, "+391280", 4))[3]).toBe(T.more.erased);
      await erased(t);
    }, 60_000);

    it("a Yes typed before the question was put is no answer to it", async () => {
      const w = await channelWidget("Early yes desk", { dataCommands: true });
      await play(w, [msg("+391281", "When is the office open?")]);
      await waitFor(() => sentTo(w, "+391281").length === 1, 10_000, "answer");
      const t = (await threadOf(w, "+391281"))!;
      await play(w, [msg("+391281", "delete my data", ago(2)), msg("+391281", T.more.eraseYes, ago(1))]);
      expect(await lines(w, "+391281", 1)).toEqual([expect.stringContaining(`Answer to: ${T.more.eraseYes}`)]);
      expect(sentTo(w, "+391281")[1]).toBe(T.more.eraseConfirm);
      await kept(t);
      await play(w, [press("+391281", sent(w, "+391281")[1]!.choices[0]!.id)]);
      expect((await lines(w, "+391281", 2))[1]).toBe(T.more.erased);
      await erased(t);
    }, 60_000);

    it("with everything erased by an operator meanwhile, what they wrote starts afresh", async () => {
      const w = await channelWidget("Erased meanwhile desk", { dataCommands: true });
      const { t, yes } = await askToErase(w, "+391282");
      await beforeErasing(w, [press("+391282", yes, ago(2)), msg("+391282", "One more question", ago(1))], () => admin("DELETE", `/subjects/channel:${t.id}`, undefined, 200));
      expect(await lines(w, "+391282", 1)).toEqual([expect.stringContaining("Answer to: One more question")]);
      expect((await threadOf(w, "+391282"))!.id).not.toBe(t.id);
      expect(await conversationsOf(t.id)).toBe(0);
    }, 60_000);
  });

  describe("after a Yes that erased nothing, the question comes again as the last message, once", () => {
    const press = (address: string, id: string, extra: Record<string, unknown> = {}) => msg(address, id, { kind: "choice", ...extra });
    /** The lines sent after the first `from`, once there are `n` and no pass is at work. */
    const lines = async (w: W, address: string, n: number, from = 2) => {
      await waitFor(() => sentTo(w, address).length >= from + n, 10_000, `${n} lines to ${address}`);
      await s.channels!.idle();
      return sentTo(w, address).slice(from);
    };
    const stillThere = async (t: { id: string }) => expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([1, 0]);
    /** Whether the question is still to come (waiting, never kept: nobody withdraws it, and it does not expire on its own). */
    const owed = async (t: { id: string }) => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'again' AND state = 'waiting'`).length;
    /** The question is the last message, with its options, and its Yes erases. */
    const lastYesErases = async (w: W, address: string, t: { id: string }) => {
      const n = sentTo(w, address).length;
      expect(await owed(t)).toBe(0);
      expect(optionsOf(w, address).map((c) => c.label)).toEqual([T.more.eraseYes, T.more.eraseNo]);
      await pickOption(w, address, T.more.eraseYes);
      expect(await lines(w, address, 1, n)).toEqual([T.more.erased]);
      expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([0, 1]);
    };
    /** Yes, then `text`, whose answer waits for `go`: they have been told that nothing was deleted, and not asked again yet. */
    const answering = async (w: W, address: string, text: string) => {
      const asked = await askToErase(w, address);
      let go!: () => void;
      const gate = new Promise<void>((ok) => (go = ok));
      model.first = (question) => (question === text ? gate : Promise.resolve());
      await play(w, [press(address, asked.yes, ago(2)), msg(address, text, ago(1))]);
      await waitFor(() => model.requests.some((r) => r.question === text), 10_000, "the answer to start");
      expect(await lines(w, address, 1)).toEqual([T.more.eraseKept]);
      expect(await owed(asked.t)).toBe(1);
      return { ...asked, go };
    };
    /** A Yes and a photo; `meanwhile` starts while the question is being put, inside its transaction, which goes on 300 ms later. */
    const asItIsPut = async <R>(w: W, address: string, t: { id: string }, yes: string, meanwhile: () => Promise<R>): Promise<R> => {
      await s.channels!.idle();
      const channels = s.channels as unknown as Inside;
      const real = channels.forgetAgain;
      let started: Promise<R> | null = null;
      const spy = vi.spyOn(channels, "forgetAgain").mockImplementation(async (...args) => {
        const done = await real.apply(channels, args);
        if (!started && args[0].t.id === t.id) {
          started = meanwhile();
          await sleep(300);
        }
        return done;
      });
      try {
        await play(w, [press(address, yes, ago(2)), msg(address, null, { kind: "image", ...ago(1) })]);
        await waitFor(() => started !== null, 10_000, "the question being put");
        return await started!;
      } finally {
        spy.mockRestore();
      }
    };
    /** Deleted by an operator: the answer's status. */
    const removed = async (path: string) => (await app.request(`/v1/admin/${path}`, { method: "DELETE", headers: { authorization: `Bearer ${adminKey}` } })).status;
    afterEach(() => {
      model.first = null;
    });

    it("after an answer that offers a person; where options are numbered, a number answers the offer", async () => {
      for (const [address, buttons] of [["+391300", 3], ["+391301", 0]] as const) {
        const w = await channelWidget(`Offer and question desk, ${buttons}`, { dataCommands: true });
        const { t, yes } = await askToErase(w, address);
        if (!buttons) await admin("PUT", `/widgets/${w.id}/channel`, { provider: "simulator", settings: { markup: "stars", dataCommands: true, buttons } }, 200);
        await play(w, [press(address, yes, ago(2)), msg(address, "I want to talk to a person", ago(1))]);
        const [first, offer, question] = await lines(w, address, 3);
        expect([first, offer]).toEqual([T.more.eraseKept, expect.stringContaining(EN.handoffCard.question)]);
        if (buttons) {
          expect(question).toBe(T.more.eraseConfirm);
          await lastYesErases(w, address, t);
        } else {
          expect(question).toBe(`${T.more.eraseConfirm}\n\n1. ${T.more.eraseYes}\n2. ${T.more.eraseNo}\n\n${T.chooseNumber}`);
          await play(w, [msg(address, "1")]);
          expect((await lines(w, address, 4))[3]).toContain("A person will write to you here.");
          await stillThere(t);
        }
      }
    }, 60_000);

    it("after a greeting with its suggested questions", async () => {
      const a = await admin("POST", "/assistants", { name: "Greeter", greeting: "Hi! How can I help?", suggestions: ["Opening hours", "Book an appointment"], followUps: false, queryRewrite: false }, 201);
      const w = await channelWidget("Greeting and question desk", { dataCommands: true }, {}, { assistant: a.id });
      const { t, yes } = await askToErase(w, "+391302");
      await play(w, [press("+391302", yes, ago(2)), msg("+391302", null, { kind: "start", ...ago(1) })]);
      expect(await lines(w, "+391302", 3)).toEqual([T.more.eraseKept, "Hi! How can I help?", T.more.eraseConfirm]);
      await lastYesErases(w, "+391302", t);
      // The greeting came after the question: the Yes is an old one, and they read why they are asked again.
      const next = await askToErase(w, "+391303");
      await play(w, [msg("+391303", null, { kind: "start" })]);
      await lines(w, "+391303", 1);
      await play(w, [press("+391303", next.yes)]);
      expect(await lines(w, "+391303", 3)).toEqual(["Hi! How can I help?", ...ASKED_AGAIN]);
      await stillThere(next.t);
      await lastYesErases(w, "+391303", next.t);
      // A no after an old Yes is their answer too.
      const no = await askToErase(w, "+391304");
      await play(w, [msg("+391304", null, { kind: "start" })]);
      await lines(w, "+391304", 1);
      await play(w, [press("+391304", no.yes, ago(2)), msg("+391304", "No thanks", ago(1))]);
      expect(await lines(w, "+391304", 2)).toEqual(["Hi! How can I help?", T.more.eraseKept]);
      await stillThere(no.t);
    }, 60_000);

    it("after the answers to all they wrote meanwhile", async () => {
      const w = await channelWidget("Answers and question desk", { dataCommands: true });
      const { t, go } = await answering(w, "+391305", "A slow question");
      // The Inbox shows the question once it is put.
      const texts = async () => (await admin("GET", `/conversations/${t.conversation_id}/channel`, undefined, 200)) as { waiting: number; items: { text: string }[] };
      expect((await texts()).waiting).toBe(0);
      expect((await texts()).items.slice(2).map((x) => x.text)).toEqual([T.more.eraseKept]);
      await play(w, [msg("+391305", "Another question")]);
      await s.channels!.idle();
      go();
      expect(await lines(w, "+391305", 4)).toEqual([T.more.eraseKept, "Answer to: A slow question", "Answer to: Another question", T.more.eraseConfirm]);
      await stillThere(t);
      await lastYesErases(w, "+391305", t);
    }, 60_000);

    it("also when the answer fails or is refused", async () => {
      const a = await admin("POST", "/assistants", { name: "Flaky", modelAlias: "flaky", followUps: false, queryRewrite: false }, 201);
      const w = await channelWidget("Failed answer desk", { dataCommands: true }, {}, { assistant: a.id });
      const failing = await askToErase(w, "+391306");
      await play(w, [press("+391306", failing.yes, ago(2)), msg("+391306", "This one fails", ago(1))]);
      const [first, , question] = await lines(w, "+391306", 3);
      expect([first, question]).toEqual(ASKED_AGAIN);
      expect(await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${failing.t.id} AND kind = 'failed'`).toHaveLength(1);
      await lastYesErases(w, "+391306", failing.t);

      const busy = await channelWidget("Refused answer desk", { dataCommands: true });
      const refused = await askToErase(busy, "+391307");
      const original = s.executor.reserve.bind(s.executor);
      s.executor.reserve = () => "busy";
      try {
        await play(busy, [press("+391307", refused.yes, ago(2)), msg("+391307", "Anyone?", ago(1))]);
        expect(await lines(busy, "+391307", 3)).toEqual([T.more.eraseKept, T.busy, T.more.eraseConfirm]);
      } finally {
        s.executor.reserve = original;
      }
      await lastYesErases(busy, "+391307", refused.t);
    }, 60_000);

    it("right after the line while a person of the team has the chat", async () => {
      const w = await channelWidget("Person and question desk", { dataCommands: true });
      const { t, yes } = await askToErase(w, "+391308");
      await admin("POST", `/conversations/${t.conversation_id}/assign`, { displayName: "Marco" }, 200);
      await lines(w, "+391308", 1);
      await play(w, [press("+391308", yes, ago(2)), msg("+391308", "Wait, one thing first", ago(1))]);
      expect(await lines(w, "+391308", 2, 3)).toEqual(ASKED_AGAIN);
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = 'Wait, one thing first'`).toHaveLength(1);
      await lastYesErases(w, "+391308", t);
    }, 60_000);

    it("from a later pass when one ends between the line and the question, and not twice when it ends right after it", async () => {
      const w = await channelWidget("Stopped in between desk", { dataCommands: true });
      for (const [address, step] of [["+391309", "putAgain"], ["+391310", "forgetAgain"]] as const) {
        const { t, yes } = await askToErase(w, address);
        await s.channels!.idle();
        const spy = vi.spyOn(s.channels as unknown as Inside, step).mockRejectedValue(new Error("the process ended"));
        await play(w, [press(address, yes, ago(2)), msg(address, null, { kind: "image", ...ago(1) })]);
        // The photo's line waits a moment for words: the pass that sends it is the one that would put the question.
        await waitFor(async () => !(await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${t.id} AND state = 'waiting'`).length, 10_000, "the photo read");
        await waitFor(() => spy.mock.calls.length >= 1, 10_000, "the pass to end");
        await s.channels!.idle();
        spy.mockRestore();
        expect(await owed(t), step).toBe(1);
        // Found by the sweep, which every process runs.
        await s.channels!.sweep();
        expect(await lines(w, address, 3), step).toEqual([T.more.eraseKept, T.unread.image, T.more.eraseConfirm]);
        await s.channels!.sweep();
        await s.channels!.idle();
        expect(sentTo(w, address), step).toHaveLength(5);
        await lastYesErases(w, address, t);
      }
    }, 60_000);

    it("not once they said no, asked anew, or wrote STOP before it came", async () => {
      const w = await channelWidget("No longer asked desk", { dataCommands: true });
      const cases: [string, (address: string, no: string) => Record<string, unknown>, string, string[]][] = [
        ["a no in their own words", (a) => msg(a, "No thanks"), T.more.eraseKept, []],
        ["a no with something else", (a) => msg(a, "No, and what are your hours?"), T.more.eraseKept, ["Answer to: No, and what are your hours?"]],
        ["the No of the question they had", (a, no) => press(a, no), T.more.eraseKept, []],
        ["the command again", (a) => msg(a, "delete my data"), T.more.eraseConfirm, []],
      ];
      for (const [i, [what, sending, told, answers]] of cases.entries()) {
        const address = `+39132${i}`;
        const { t, no, go } = await answering(w, address, `Slow question ${i}`);
        await play(w, [sending(address, no)]);
        expect(await lines(w, address, 2), what).toEqual([T.more.eraseKept, told]);
        expect(await owed(t), what).toBe(0);
        go();
        await lines(w, address, 3 + answers.length);
        // Whatever they write next is answered, and that is all.
        await play(w, [msg(address, "And on Saturday?")]);
        expect(await lines(w, address, 4 + answers.length), what).toEqual([T.more.eraseKept, told, `Answer to: Slow question ${i}`, ...answers, "Answer to: And on Saturday?"]);
        await stillThere(t);
      }
      const { t, go } = await answering(w, "+391325", "Slow before STOP");
      await play(w, [msg("+391325", "STOP")]);
      expect(await lines(w, "+391325", 2)).toEqual([T.more.eraseKept, T.stopped]);
      expect(await owed(t)).toBe(0);
      go();
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'answer' AND state = 'failed'`).length === 1, 10_000, "the answer not sent");
      await play(w, [msg("+391325", "And on Saturday?")]);
      expect(await lines(w, "+391325", 3)).toEqual([T.more.eraseKept, T.stopped, "Answer to: And on Saturday?"]);
      await stillThere(t);
    }, 90_000);

    it("not after a STOP with something else right after it, nor to a person who blocked the channel", async () => {
      const w = await channelWidget("Stopped and back desk", { dataCommands: true });
      const back = await answering(w, "+391326", "Slow before STOP and hello");
      await play(w, [msg("+391326", "STOP", ago(1)), msg("+391326", "Hello there")]);
      expect(await lines(w, "+391326", 2)).toEqual([T.more.eraseKept, T.stopped]);
      expect([await owed(back.t), (await threadOf(w, "+391326"))!.opted_out_at]).toEqual([0, null]);
      back.go();
      expect(await lines(w, "+391326", 4)).toEqual([T.more.eraseKept, T.stopped, "Answer to: Slow before STOP and hello", "Answer to: Hello there"]);
      await stillThere(back.t);
      // All three at once.
      const { t, yes } = await askToErase(w, "+391327");
      await play(w, [press("+391327", yes, ago(3)), msg("+391327", "STOP", ago(2)), msg("+391327", "Hello there", ago(1))]);
      expect(await lines(w, "+391327", 3)).toEqual([T.more.eraseKept, `${T.more.eraseKept}\n\n${T.stopped}`, "Answer to: Hello there"]);
      expect(await owed(t)).toBe(0);
      await stillThere(t);
      // The provider says that the person wants no more, of the line about a photo.
      const blocked = await answering(w, "+391328", "Slow and blocked");
      simulatorLog.failNext(w.id, { ok: false, retry: false, optedOut: true, error: "HTTP 403: blocked" });
      await play(w, [msg("+391328", null, { kind: "image" })]);
      await waitFor(async () => (await threadOf(w, "+391328"))!.opted_out_at, 10_000, "the block saved");
      await s.channels!.idle();
      expect(await owed(blocked.t)).toBe(1);
      blocked.go();
      await waitFor(async () => (await owed(blocked.t)) === 0, 10_000, "given up");
      await s.channels!.idle();
      expect(await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${blocked.t.id} AND source LIKE 'again:%'`).toHaveLength(0);
      await stillThere(blocked.t);
    }, 90_000);

    it("says that nothing was deleted with the line of a STOP, when the line about it could not go before", async () => {
      const w = await channelWidget("Line not gone desk", { dataCommands: true });
      for (const [address, failure] of [
        ["+391329", { ok: false, retry: true, retryAfterMs: 600_000, error: "HTTP 503" }],
        ["+391378", { ok: false, retry: false, windowClosed: true, error: "outside the window" }],
      ] as const) {
        const { t, yes } = await askToErase(w, address);
        await s.channels!.idle();
        simulatorLog.failNext(w.id, failure);
        await play(w, [press(address, yes, ago(2)), msg(address, null, { kind: "image", ...ago(1) })]);
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND source LIKE 'kept:%' AND error = ${failure.error}`).length === 1, 10_000, "the line not gone");
        await s.channels!.idle();
        expect(sentTo(w, address), address).toHaveLength(2);
        await play(w, [msg(address, "STOP")]);
        expect(await lines(w, address, 1), address).toEqual([`${T.more.eraseKept}\n\n${T.stopped}`]);
        await stillThere(t);
      }
    }, 60_000);

    it("a no to the answer they have just read goes to the assistant, and the question still comes", async () => {
      const w = await channelWidget("For my son desk", { dataCommands: true });
      for (const [i, no] of ["No, for my son", "No, it is for my son, who lives in another town and starts school in September", "No?"].entries()) {
        const address = `+39133${i}`;
        const [one, two] = [`First of ${i}`, `Second of ${i}`];
        const { t, go } = await answering(w, address, one);
        let go2!: () => void;
        const gate = new Promise<void>((ok) => (go2 = ok));
        const first = model.first!;
        model.first = (question) => (question === two ? gate : first(question));
        await play(w, [msg(address, two)]);
        await s.channels!.idle();
        go();
        await waitFor(() => model.requests.some((r) => r.question === two), 10_000, "the second answer to start");
        expect(await lines(w, address, 2), no).toEqual([T.more.eraseKept, `Answer to: ${one}`]);
        await play(w, [msg(address, no)]);
        await s.channels!.idle();
        expect(await owed(t), no).toBe(1);
        go2();
        expect(await lines(w, address, 5), no).toEqual([T.more.eraseKept, `Answer to: ${one}`, `Answer to: ${two}`, `Answer to: ${no}`, T.more.eraseConfirm]);
        // The team reads it too.
        expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = ${no}`, no).toHaveLength(1);
        await stillThere(t);
        await lastYesErases(w, address, t);
      }
    }, 90_000);

    it("also after a server of 1.0.56 sent, kept or gave up the one to come", async () => {
      const w = await channelWidget("Two versions desk", { dataCommands: true });
      for (const [i, state] of ["sent", "failed", "kept"].entries()) {
        const address = `+39134${i}`;
        const slow = `Slow of ${i}`;
        const { t, yes, go } = await answering(w, address, slow);
        await sql`UPDATE channel_outbound SET state = ${state} WHERE thread_id = ${t.id} AND kind = 'again'`;
        if (state === "kept") {
          // Theirs again once they write.
          await play(w, [msg(address, "And on Saturday?")]);
          await s.channels!.idle();
          go();
          expect(await lines(w, address, 4), state).toEqual([T.more.eraseKept, `Answer to: ${slow}`, "Answer to: And on Saturday?", T.more.eraseConfirm]);
        } else {
          go();
          expect(await lines(w, address, 2), state).toEqual([T.more.eraseKept, `Answer to: ${slow}`]);
          await play(w, [press(address, yes, ago(0.2)), msg(address, "One more thing")]);
          expect(await lines(w, address, 5), state).toEqual([T.more.eraseKept, `Answer to: ${slow}`, T.more.eraseKept, "Answer to: One more thing", T.more.eraseConfirm]);
        }
        await stillThere(t);
        await lastYesErases(w, address, t);
      }
    }, 90_000);

    it("from the server that has the chat: one that held it too long neither brings the question back nor withdraws a newer one", async () => {
      const w = await channelWidget("Two servers desk", { dataCommands: true });
      const channels = s.channels as unknown as Inside;
      const other = anotherProcess() as ReturnType<typeof anotherProcess> & { timing: object };
      other.timing = { ...other.timing, ...TIMING };
      const pass = async (id: string) => expect(await other.pass(id)).toBe(true);
      /** An option of the question the other server put. */
      const option = (address: string, label: string) => optionsOf(w, address).find((c) => c.label === label)!.id;
      const { eraseKept: kept, eraseConfirm: question } = T.more;
      const photo = T.unread.image;
      type Chat = { address: string; id: string; no: string };
      // What the other server does meanwhile, and all the person reads: held up before the question to come is written,
      // or as it is put.
      const cases: [string, (chat: Chat) => Promise<unknown>, string[], string[]?][] = [
        ["puts the question", ({ id }) => pass(id), [kept, photo, question]],
        ["takes a No to it", async ({ address, id }) => {
          await pass(id);
          await play(w, [press(address, option(address, T.more.eraseNo))]);
          await pass(id);
        }, [kept, photo, question, kept]],
        ["gets a new doubt", async ({ address, id }) => {
          await pass(id);
          await play(w, [press(address, option(address, T.more.eraseYes), ago(0.2)), msg(address, "One more thing")]);
          await pass(id);
          expect(await owed({ id })).toBe(1);
        }, [kept, photo, question, kept, "Answer to: One more thing", question]],
        ["takes a No before it", async ({ address, id, no }) => {
          await play(w, [press(address, no)]);
          await pass(id);
        }, [kept, photo], [kept, photo, kept]],
        ["has done nothing yet", ({ id }) => takenOver(id), [kept, photo, question]],
      ];
      for (const [k, step] of (["keptLine", "forgetAgain"] as const).entries()) {
        for (const [i, [what, meanwhile, written, put = written]] of cases.entries()) {
          const address = `+39135${k}${i}`;
          const all = k ? put : written;
          const { t, yes, no } = await askToErase(w, address);
          await s.channels!.idle();
          const real = channels[step];
          let held = false;
          const spy = vi.spyOn(channels, step).mockImplementation(async (...args) => {
            const now = !held && args[0].t.id === t.id;
            if (now) held = true;
            const long = async () => {
              await leaseOut(t.id);
              // Long enough for the photo's line, which waits a moment for words.
              await sleep(TIMING.quietMs + 50);
              await meanwhile({ address, id: t.id, no });
            };
            if (now && step === "forgetAgain") await long();
            const done = await real.apply(channels, args);
            if (now && step === "keptLine") await long();
            return done;
          });
          try {
            await play(w, [press(address, yes, ago(2)), msg(address, null, { kind: "image", ...ago(1) })]);
            await waitFor(() => held, 10_000, "the pass held up");
            await s.channels!.idle();
            if (what === "has done nothing yet") {
              // Held up as the question is put, a pass before it has sent the line; the photo's waited for words.
              expect(sentTo(w, address).slice(2), step).toEqual(k ? [kept] : []);
              await leaseOut(t.id);
              s.channels!.wake(t.id);
            }
            expect(await lines(w, address, all.length), `${step}, ${what}`).toEqual(all);
            // Whatever it left is found by the next passes.
            await s.channels!.sweep();
            await sleep(1200);
            await s.channels!.idle();
            expect(sentTo(w, address).slice(2), `${step}, ${what}`).toEqual(all);
          } finally {
            spy.mockRestore();
          }
          expect(await owed(t), `${step}, ${what}`).toBe(0);
          await stillThere(t);
          if (all.at(-1) === question) await lastYesErases(w, address, t);
        }
      }
    }, 180_000);

    describe("whatever comes before the next pass, when one ended", () => {
      const STOPS: [string, Step, "before" | "after"][] = [
        ["after the line", "keptLine", "after"],
        ["with the question to come written", "askAgain", "after"],
        ["with the Yes done", "act", "after"],
        ["with the answer taken, before the question", "putAgain", "before"],
        ["as the question was put", "forgetAgain", "before"],
        ["with the question put, before it was sent", "askErase", "after"],
      ];
      it.each(STOPS)("%s", async (_, step, at) => {
        const n = STOPS.findIndex(([, x]) => x === step);
        const w = await channelWidget(`Ended desk, ${n}`, { dataCommands: true });
        const channels = s.channels as unknown as Inside;
        const permit = "What does the permit cost?";
        for (const [i, next] of (["a message", "a No", "a second Yes"] as const).entries()) {
          const address = `+39136${n}${i}`;
          const { t, yes, no } = await askToErase(w, address);
          await s.channels!.idle();
          const real = channels[step];
          let ended = false;
          // Before a step: no pass gets further until the next message is there (the end of an answer wakes the chat twice).
          const spy = vi.spyOn(channels, step).mockImplementation(async (...args) => {
            const now =
              (!ended || at === "before") && args[0].t.id === t.id && (step !== "putAgain" || (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'answer'`).length === 2);
            if (now) ended = true;
            if (now && at === "before") throw new Error("the process ended");
            const done = await real.apply(channels, args);
            if (now) throw new Error("the process ended");
            return done;
          });
          try {
            await play(w, [press(address, yes, ago(2)), msg(address, permit, ago(1))]);
            await waitFor(() => ended, 10_000, "the pass to end");
            await s.channels!.idle();
            await play(w, [next === "a message" ? msg(address, "One more thing") : press(address, next === "a No" ? no : yes)]);
          } finally {
            spy.mockRestore();
          }
          const { eraseKept: kept, eraseConfirm: question, erased } = T.more;
          const answer = `Answer to: ${permit}`;
          const more = "Answer to: One more thing";
          const expected = {
            // Waiting together, both are one question; after a question that is put, it is answered as any other.
            "a message": n < 3 ? [kept, `${answer}\nOne more thing`, question] : n < 5 ? [kept, answer, more, question] : [kept, answer, question, more],
            "a No": n < 2 ? [kept, answer] : n === 2 ? [kept, kept, answer] : n < 5 ? [kept, answer, kept] : [kept, answer, question, kept],
            // Their last word to the question they had, unless a newer one is there.
            "a second Yes": n < 3 ? [erased] : n < 5 ? [kept, erased] : [kept, answer, question, kept, question],
          }[next];
          expect(await lines(w, address, expected.length), next).toEqual(expected);
          await s.channels!.sweep();
          await s.channels!.idle();
          expect(sentTo(w, address).slice(2), next).toEqual(expected);
          expect(await owed(t), next).toBe(0);
          if (expected.at(-1) === erased) {
            expect([await conversationsOf(t.id), await erasuresOf(t.id), await threadOf(w, address)], next).toEqual([0, 1, undefined]);
            continue;
          }
          await stillThere(t);
          if (expected.at(-1) === question) await lastYesErases(w, address, t);
        }
      }, 90_000);
    });

    it("once when a person of the team takes the chat and leaves it; never on an address that moved, or erased by an operator", async () => {
      const w = await channelWidget("Meanwhile desk", { dataCommands: true });
      const team = await answering(w, "+391370", "Slow, then Marco");
      await admin("POST", `/conversations/${team.t.conversation_id}/assign`, { displayName: "Marco" }, 200);
      team.go();
      const asked = () => sent(w, "+391370").slice(2).filter((x) => x.text === T.more.eraseConfirm);
      await waitFor(() => asked().length === 1, 10_000, "the question");
      await admin("POST", `/conversations/${team.t.conversation_id}/release`, { resolve: true }, 200);
      await s.channels!.idle();
      await s.channels!.sweep();
      await s.channels!.idle();
      expect([asked().length, await owed(team.t)]).toEqual([1, 0]);
      await stillThere(team.t);
      await play(w, [press("+391370", asked()[0]!.choices[0]!.id)]);
      await waitFor(() => sentTo(w, "+391370").at(-1) === T.more.erased, 10_000, "erased line");

      const moved = await answering(w, "+391371", "Slow, then moved");
      await play(w, [msg("+391371", null, { kind: "moved" })]);
      const gone = await answering(w, "+391372", "Slow, then erased");
      await admin("DELETE", `/subjects/channel:${gone.t.id}`, undefined, 200);
      moved.go();
      gone.go();
      await s.channels!.sweep();
      await sleep(600);
      await s.channels!.idle();
      for (const address of ["+391371", "+391372"]) {
        expect(await threadOf(w, address), address).toBeUndefined();
        expect(sentTo(w, address).slice(2), address).toEqual([T.more.eraseKept]);
      }
      expect(await conversationsOf(gone.t.id)).toBe(0);
    }, 90_000);

    it("and while it waits for the reply window the minute sweep leaves the chat alone, until a pass can do something (1.0.59)", async () => {
      const w = await channelWidget("Waiting question desk", { dataCommands: true });
      const channels = s.channels as unknown as { context(t: { id: string }): Promise<unknown> };
      const looked = vi.spyOn(channels, "context");
      /** Whether a sweep has a pass look at the chat. */
      const swept = async (id: string) => {
        await s.channels!.idle();
        looked.mockClear();
        await s.channels!.sweep();
        await s.channels!.idle();
        return looked.mock.calls.some(([t]) => t.id === id);
      };
      try {
        // Nothing to do: not even with an answer sent and everything told.
        await play(w, [msg("+391390", "When is the office open?")]);
        await waitFor(() => sentTo(w, "+391390").length === 1, 10_000, "answer");
        expect(await swept((await threadOf(w, "+391390"))!.id)).toBe(false);

        const { t, go } = await answering(w, "+391391", "Slow until the window closes");
        await closeWindow(t.id);
        go();
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'answer' AND state = 'kept'`).length === 1, 10_000, "the answer kept");
        // A reply kept is looked at: a request to write again may be due.
        expect(await swept(t.id)).toBe(true);
        // Withdrawn by the team, so that only the question is left.
        await sql`UPDATE channel_outbound SET state = 'cancelled' WHERE thread_id = ${t.id} AND state = 'kept'`;
        expect(await owed(t)).toBe(1);
        expect(await swept(t.id)).toBe(false);

        // With the commands switched off, and for a person silent for too long, it is forgotten.
        const settings = (on: boolean) => sql`UPDATE channel_connections SET settings = settings || ${sql.json({ dataCommands: on })} WHERE widget_id = ${w.id}`;
        await settings(false);
        expect(await swept(t.id)).toBe(true);
        expect(await owed(t)).toBe(0);
        await settings(true);
        const other = await answering(w, "+391392", "Slow until the window closes again");
        await closeWindow(other.t.id);
        other.go();
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${other.t.id} AND kind = 'answer' AND state = 'kept'`).length === 1, 10_000, "the answer kept");
        await sql`UPDATE channel_outbound SET state = 'cancelled' WHERE thread_id = ${other.t.id} AND state = 'kept'`;
        expect(await swept(other.t.id)).toBe(false);
        expect(await owed(other.t)).toBe(1);
        await sql`UPDATE channel_threads SET last_in_at = now() - interval '8 days' WHERE id = ${other.t.id}`;
        expect(await swept(other.t.id)).toBe(true);
        expect(await owed(other.t)).toBe(0);

        // Within the window the sweep finds it, and it comes.
        const open = await answering(w, "+391394", "Slow until the window opens");
        await closeWindow(open.t.id);
        open.go();
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${open.t.id} AND kind = 'answer' AND state = 'kept'`).length === 1, 10_000, "the answer kept");
        await sql`UPDATE channel_outbound SET state = 'cancelled' WHERE thread_id = ${open.t.id} AND state = 'kept'`;
        expect(await swept(open.t.id)).toBe(false);
        await sql`UPDATE channel_threads SET last_in_at = now() WHERE id = ${open.t.id}`;
        expect(await swept(open.t.id)).toBe(true);
        expect(sentTo(w, "+391394").at(-1)).toBe(T.more.eraseConfirm);
        // So it does when they write again after the window had closed.
        const back = await answering(w, "+391393", "Slow until they are back");
        await closeWindow(back.t.id);
        back.go();
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${back.t.id} AND kind = 'answer' AND state = 'kept'`).length === 1, 10_000, "the answer kept");
        await play(w, [msg("+391393", "Hello again")]);
        expect(await lines(w, "+391393", 4)).toEqual([T.more.eraseKept, "Answer to: Slow until they are back", "Answer to: Hello again", T.more.eraseConfirm]);
        await lastYesErases(w, "+391393", back.t);
      } finally {
        looked.mockRestore();
      }
    }, 60_000);

    it("to a Yes typed after a photo whose line still waits for their words (1.0.59)", async () => {
      const w = await channelWidget("Photo waits desk", { dataCommands: true });
      const { t } = await askToErase(w, "+391395");
      const pressed = await askToErase(w, "+391396");
      await s.channels!.stop();
      s.channels!.start({ timing: { ...TIMING, quietMs: 60_000, batchMaxMs: 120_000 } });
      try {
        // Pressed, it can only be the answer to the question, and the photo came before it.
        for (const [address, { id }, also, said, left] of [
          ["+391395", t, msg("+391395", T.more.eraseYes), [T.unread.image, ...ASKED_AGAIN], [1, 0]],
          ["+391396", pressed.t, press("+391396", pressed.yes), [T.more.erased], [0, 1]],
        ] as const) {
          await play(w, [msg(address, null, { kind: "image" })]);
          await s.channels!.idle();
          expect(await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${id} AND state = 'waiting'`).toHaveLength(1);
          expect(sentTo(w, address)).toHaveLength(2);
          await play(w, [also]);
          expect(await lines(w, address, said.length), address).toEqual(said);
          expect([await conversationsOf(id), await erasuresOf(id)]).toEqual(left);
        }
      } finally {
        await s.channels!.stop();
        s.channels!.start({ timing: TIMING });
      }
      await lastYesErases(w, "+391395", t);
    }, 60_000);

    it("beside an operator who deletes the conversation or erases the person as it is put: neither ends the other", async () => {
      const w = await channelWidget("Operator meanwhile desk", { dataCommands: true });
      for (const [address, erased] of [["+391375", false], ["+391376", true]] as const) {
        const { t, yes } = await askToErase(w, address);
        const status = await asItIsPut(w, address, t, yes, () => removed(erased ? `subjects/channel:${t.id}` : `conversations/${t.conversation_id}`));
        expect(status, address).toBe(erased ? 200 : 204);
        await s.channels!.idle();
        const told = sentTo(w, address);
        await s.channels!.sweep();
        await sleep(1200);
        await s.channels!.idle();
        const after = sentTo(w, address);
        expect(after.slice(2).filter((x) => x === T.more.eraseConfirm).length, address).toBeLessThanOrEqual(1);
        expect([await conversationsOf(t.id), await owed(t)], address).toEqual([0, 0]);
        if (!erased) continue;
        expect(after).toEqual(told);
        expect(await threadOf(w, address)).toBeUndefined();
      }
    }, 60_000);

    it("beside an operator who deletes the channel's assistant or the channel as it is put: everything goes, at the first request", async () => {
      for (const [address, what] of [["+391379", "assistants"], ["+391440", "widgets"]] as const) {
        const a = await admin("POST", "/assistants", { name: `Deleted meanwhile, ${what}`, followUps: false, queryRewrite: false }, 201);
        const w = await channelWidget(`Deleted with its chats desk, ${what}`, { dataCommands: true }, {}, { assistant: a.id });
        const { t, yes } = await askToErase(w, address);
        expect(await asItIsPut(w, address, t, yes, () => removed(`${what}/${what === "assistants" ? a.id : w.id}`)), what).toBe(204);
        await s.channels!.idle();
        expect([await conversationsOf(t.id), (await sql`SELECT 1 FROM channel_threads WHERE id = ${t.id}`).length, (await sql`SELECT 1 FROM widgets WHERE id = ${w.id}`).length], what).toEqual([0, 0, 0]);
      }
    }, 60_000);

    it("not after a No that another server takes as it is put: it stands before the answer to the No", async () => {
      const w = await channelWidget("No meanwhile desk", { dataCommands: true });
      const other = anotherProcess();
      const { t, yes, no } = await askToErase(w, "+391377");
      await asItIsPut(w, "+391377", t, yes, async () => {
        await leaseOut(t.id);
        await play(w, [press("+391377", no)]);
        while (!(await other.pass(t.id))) await sleep(50);
      });
      const all = [T.more.eraseKept, T.unread.image, T.more.eraseConfirm, T.more.eraseKept];
      expect(await lines(w, "+391377", 4)).toEqual(all);
      await s.channels!.sweep();
      await sleep(1200);
      await s.channels!.idle();
      expect(sentTo(w, "+391377").slice(2)).toEqual(all);
      expect(await owed(t)).toBe(0);
      await stillThere(t);
    }, 60_000);

    it("also with the conversation deleted meanwhile, by a person of the team or by its retention: a Yes erases what is left", async () => {
      const w = await channelWidget("Deleted meanwhile desk", { dataCommands: true });
      for (const [i, how] of ["deleted", "retention"].entries()) {
        const address = `+39138${i}`;
        const { t, go } = await answering(w, address, `Slow, then ${how}`);
        if (how === "deleted") await admin("DELETE", `/conversations/${t.conversation_id}`, undefined, 204);
        else {
          await sql`UPDATE conversations SET updated_at = now() - interval '400 days' WHERE id = ${t.conversation_id}`;
          expect(await purgeExpired(sql, 365)).toBeGreaterThan(0);
        }
        expect(await conversationsOf(t.id), how).toBe(0);
        go();
        await s.channels!.sweep();
        expect(await lines(w, address, 2), how).toEqual(ASKED_AGAIN);
        await lastYesErases(w, address, t);
        expect(await threadOf(w, address), how).toBeUndefined();
      }
    }, 60_000);

    it("once, however many times they press Yes before it comes", async () => {
      const w = await channelWidget("Pressed again desk", { dataCommands: true });
      const adapter = adapterOf("simulator") as unknown as { pressesUntimed?: boolean };
      adapter.pressesUntimed = true;
      try {
        const { t, yes, go } = await answering(w, "+391311", "A slow one");
        await play(w, [press("+391311", yes)]);
        expect(await lines(w, "+391311", 2)).toEqual([T.more.eraseKept, T.more.eraseKept]);
        go();
        expect(await lines(w, "+391311", 4)).toEqual([T.more.eraseKept, T.more.eraseKept, "Answer to: A slow one", T.more.eraseConfirm]);
        await lastYesErases(w, "+391311", t);
      } finally {
        delete adapter.pressesUntimed;
      }
    }, 60_000);

    it("to a Yes typed after the line that a voice message or a photo is not read, each time that line goes (1.0.58)", async () => {
      const buttons = await channelWidget("Typed after a voice message desk", { dataCommands: true });
      const numbered = await channelWidget("Typed after a voice message desk, numbered", { dataCommands: true, buttons: 0 });
      const question = expect.stringContaining(T.more.eraseConfirm);
      for (const [w, address, kind, yes] of [
        [buttons, "+391401", "audio", T.more.eraseYes],
        [buttons, "+391402", "image", T.more.eraseYes],
        [numbered, "+391403", "audio", "1"],
        [numbered, "+391404", "image", T.more.eraseYes],
      ] as const) {
        await play(w, [msg(address, "delete my data")]);
        expect(await lines(w, address, 1, 0), address).toEqual([question]);
        const t = (await threadOf(w, address))!;
        for (const time of ["the first", "the second"]) {
          const from = sentTo(w, address).length;
          await play(w, [msg(address, null, { kind })]);
          expect(await lines(w, address, 1, from), `${address}, ${time}`).toEqual([T.unread[kind]]);
          await play(w, [msg(address, yes)]);
          expect(await lines(w, address, 3, from), `${address}, ${time}`).toEqual([T.unread[kind], T.more.eraseKept, question]);
          await stillThere(t);
        }
        // A no after the line is their answer; a Yes typed right after the question erases.
        const from = sentTo(w, address).length;
        await play(w, [msg(address, null, { kind })]);
        await lines(w, address, 1, from);
        await play(w, [msg(address, "No thanks")]);
        expect(await lines(w, address, 2, from), address).toEqual([T.unread[kind], T.more.eraseKept]);
        expect(await owed(t)).toBe(0);
        await play(w, [msg(address, "delete my data")]);
        await lines(w, address, 3, from);
        await stillThere(t);
        // The option itself, pressed, erases also after the line.
        const press = kind === "audio" ? optionsOf(w, address).find((c) => c.label === T.more.eraseYes) : undefined;
        if (press) {
          await play(w, [msg(address, null, { kind })]);
          await lines(w, address, 4, from);
        }
        await play(w, [press ? msg(address, press.id, { kind: "choice" }) : msg(address, yes)]);
        expect((await lines(w, address, press ? 5 : 4, from)).at(-1), address).toBe(T.more.erased);
        expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([0, 1]);
      }
    }, 90_000);

    it("to a Yes typed in one go with a photo, before or after it, also with words that are answered (1.0.58)", async () => {
      const w = await channelWidget("Photo and typed yes desk", { dataCommands: true });
      // Sent a few milliseconds apart, all after the question was put: older ones would be a doubt anyway.
      const photo = (address: string, ms: number) => msg(address, null, { kind: "image", ...ago(ms / 1000) });
      const yes = (address: string, ms: number) => msg(address, T.more.eraseYes, ago(ms / 1000));
      for (const [address, sending, then] of [
        ["+391411", (a: string) => [photo(a, 40), yes(a, 20)], [T.unread.image, ...ASKED_AGAIN]],
        ["+391412", (a: string) => [yes(a, 40), photo(a, 20)], [T.more.eraseKept, T.unread.image, T.more.eraseConfirm]],
        // The line about the photo is stored although their words get an answer: without it this Yes would erase.
        ["+391413", (a: string) => [photo(a, 60), msg(a, "What does the permit cost?", ago(0.04)), yes(a, 20)], [T.more.captionOnly, T.more.eraseKept, "Answer to: What does the permit cost?", T.more.eraseConfirm]],
        // A command is no such words.
        ["+391414", (a: string) => [photo(a, 40), msg(a, "delete my data", ago(0.02))], [T.unread.image, T.more.eraseConfirm]],
        ["+391415", (a: string) => [photo(a, 60), msg(a, "export", ago(0.04)), msg(a, "delete my data", ago(0.02))], [T.unread.image, expect.stringContaining("When is the office open?"), T.more.eraseConfirm]],
      ] as const) {
        const { t } = await askToErase(w, address);
        await sleep(100);
        await play(w, sending(address));
        expect(await lines(w, address, then.length), address).toEqual(then);
        await stillThere(t);
        await lastYesErases(w, address, t);
      }
    }, 60_000);

    it("to a Yes typed after such a line that did not go, of another conversation, or about a file that could not be received (1.0.58)", async () => {
      const w = await channelWidget("Any line desk", { dataCommands: true }, { attachmentsToPerson: true });
      const typed = (address: string) => play(w, [msg(address, T.more.eraseYes)]);
      // Not delivered: the person may still have seen it.
      const failed = await askToErase(w, "+391421");
      await s.channels!.idle();
      simulatorLog.failNext(w.id, { ok: false, retry: false, error: "HTTP 400" });
      await play(w, [msg("+391421", null, { kind: "audio" })]);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${failed.t.id} AND kind = 'unread' AND state = 'failed'`).length === 1, 10_000, "the line not gone");
      await typed("+391421");
      expect(await lines(w, "+391421", 2)).toEqual(ASKED_AGAIN);
      await stillThere(failed.t);
      await lastYesErases(w, "+391421", failed.t);

      // The question was put at the end of a conversation; the voice message starts the next one.
      const day = await askToErase(w, "+391422");
      await s.channels!.idle();
      await sql`UPDATE messages SET created_at = created_at - interval '25 hours' WHERE conversation_id = ${day.t.conversation_id}`;
      await play(w, [msg("+391422", null, { kind: "audio" })]);
      expect(await lines(w, "+391422", 1)).toEqual([T.unread.audio]);
      expect((await threadOf(w, "+391422"))!.conversation_id).not.toBe(day.t.conversation_id);
      await typed("+391422");
      expect(await lines(w, "+391422", 3)).toEqual([T.unread.audio, ...ASKED_AGAIN]);
      expect([await conversationsOf(day.t.id), await erasuresOf(day.t.id)]).toEqual([2, 0]);
      await lastYesErases(w, "+391422", day.t);

      // A person has the chat, and the file they sent is gone at the provider.
      const file = await askToErase(w, "+391423");
      await admin("POST", `/conversations/${file.t.conversation_id}/assign`, { displayName: "Marco" }, 200);
      await lines(w, "+391423", 1);
      await play(w, [msg("+391423", "delete my data")]);
      expect(await lines(w, "+391423", 1, 3)).toEqual([T.more.eraseConfirm]);
      await play(w, [msg("+391423", null, { kind: "file", media: { ref: "gone-too", mime: "application/pdf", name: "form.pdf" } })]);
      expect(await lines(w, "+391423", 1, 4)).toEqual([T.more.mediaFailed]);
      await typed("+391423");
      expect(await lines(w, "+391423", 2, 5)).toEqual(ASKED_AGAIN);
      await stillThere(file.t);
      await lastYesErases(w, "+391423", file.t);
    }, 60_000);

    it("not once they said no to the line that nothing was deleted, with a voice message between (1.0.58)", async () => {
      const w = await channelWidget("No after a voice message desk", { dataCommands: true });
      const { t, go } = await answering(w, "+391431", "Slow before a voice message");
      await play(w, [msg("+391431", null, { kind: "audio" })]);
      expect(await lines(w, "+391431", 2)).toEqual([T.more.eraseKept, T.more.captionOnly]);
      await play(w, [msg("+391431", "No thanks")]);
      const all = [T.more.eraseKept, T.more.captionOnly, T.more.eraseKept];
      expect(await lines(w, "+391431", 3)).toEqual(all);
      expect(await owed(t)).toBe(0);
      go();
      expect(await lines(w, "+391431", 4)).toEqual([...all, "Answer to: Slow before a voice message"]);
      await s.channels!.sweep();
      await s.channels!.idle();
      expect(sentTo(w, "+391431").slice(2)).toEqual([...all, "Answer to: Slow before a voice message"]);
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = 'No thanks'`).toHaveLength(0);
      await stillThere(t);
    }, 60_000);

    it("not with the commands switched off, nor to a person silent for as long as a text is kept", async () => {
      const w = await channelWidget("Question given up desk", { dataCommands: true });
      const silent = await answering(w, "+391312", "Slow, then silent");
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '8 days' WHERE id = ${silent.t.id}`;
      s.channels!.wake(silent.t.id);
      await waitFor(async () => (await owed(silent.t)) === 0, 10_000, "given up");
      silent.go();
      await s.channels!.idle();
      const off = await answering(w, "+391313", "Slow, then off");
      await admin("PUT", `/widgets/${w.id}/channel`, { provider: "simulator", settings: { markup: "stars", dataCommands: false } }, 200);
      off.go();
      expect(await lines(w, "+391313", 2)).toEqual([T.more.eraseKept, "Answer to: Slow, then off"]);
      expect(await owed(off.t)).toBe(0);
    }, 60_000);

    it("after what they write next, when the reply window closed before it came", async () => {
      const w = await channelWidget("Window and question desk", { dataCommands: true });
      const { t, go } = await answering(w, "+391314", "Slow until tomorrow");
      await closeWindow(t.id);
      go();
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t.id} AND kind = 'answer' AND state = 'kept'`).length === 1, 10_000, "the answer kept");
      await s.channels!.idle();
      expect(await owed(t)).toBe(1);
      await play(w, [msg("+391314", "Hello again")]);
      expect(await lines(w, "+391314", 4)).toEqual([T.more.eraseKept, "Answer to: Slow until tomorrow", "Answer to: Hello again", T.more.eraseConfirm]);
      await lastYesErases(w, "+391314", t);

      // The provider says so of the line itself, once all they wrote was read.
      const closed = await askToErase(w, "+391318");
      let go2!: () => void;
      const gate = new Promise<void>((ok) => (go2 = ok));
      model.first = () => gate;
      simulatorLog.failNext(w.id, { ok: false, retry: false, windowClosed: true, error: "outside the window" });
      const timing = s.channels!.timing;
      s.channels!.timing = { ...timing, quietMs: 0 };
      try {
        await play(w, [press("+391318", closed.yes, ago(2)), msg("+391318", "Slow as well", ago(1))]);
        await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${closed.t.id} AND source LIKE 'kept:%' AND state = 'kept'`).length === 1, 10_000, "the line kept");
        await waitFor(() => model.requests.some((r) => r.question === "Slow as well"), 10_000, "the answer to start");
        await s.channels!.idle();
      } finally {
        s.channels!.timing = timing;
      }
      expect(await lines(w, "+391318", 0)).toEqual([]);
      expect(await owed(closed.t)).toBe(1);
      // Another look at the chat keeps what comes after that line, and not the question still to come.
      s.channels!.wake(closed.t.id);
      await s.channels!.idle();
      expect(await lines(w, "+391318", 0)).toEqual([]);
      expect(await owed(closed.t)).toBe(1);
      await play(w, [msg("+391318", "Hello again")]);
      expect(await lines(w, "+391318", 1)).toEqual([T.more.eraseKept]);
      go2();
      expect(await lines(w, "+391318", 4)).toEqual([T.more.eraseKept, "Answer to: Slow as well", "Answer to: Hello again", T.more.eraseConfirm]);
      await lastYesErases(w, "+391318", closed.t);
    }, 60_000);

    it("after the privacy notice they are asked to acknowledge, and at once when that was asked before", async () => {
      const w = await channelWidget("Notice and question desk", { dataCommands: true }, {}, { theme: { privacyAck: { enabled: true } } });
      // The first words are the command: the notice comes with what they write next.
      await play(w, [msg("+391315", "delete my data")]);
      await waitFor(() => sentTo(w, "+391315").length === 1, 10_000, "confirmation");
      const t = (await threadOf(w, "+391315"))!;
      await play(w, [press("+391315", optionsOf(w, "+391315")[0]!.id, ago(2)), msg("+391315", "What does the permit cost?", ago(1))]);
      expect(await lines(w, "+391315", 2, 1)).toEqual([T.more.eraseKept, expect.stringContaining(T.ackRequired)]);
      expect(await owed(t)).toBe(1);
      await play(w, [press("+391315", optionsOf(w, "+391315")[0]!.id)]);
      expect((await lines(w, "+391315", 4, 1)).slice(2)).toEqual([expect.stringContaining("Answer to: What does the permit cost?"), T.more.eraseConfirm]);
      await lastYesErases(w, "+391315", t);
      // Asked before the question: nothing more comes for what they write now.
      const { t: other, yes } = await askToErase(w, "+391316");
      expect(sentTo(w, "+391316")[0]).toContain(T.ackRequired);
      await play(w, [press("+391316", yes, ago(2)), msg("+391316", "What does the permit cost?", ago(1))]);
      expect(await lines(w, "+391316", 2)).toEqual(ASKED_AGAIN);
      await stillThere(other);
      await lastYesErases(w, "+391316", other);
    }, 60_000);

    it("and is not answered by a Yes typed before they wrote something else and delivered late", async () => {
      const w = await channelWidget("Late yes desk", { dataCommands: true });
      /** Asked days ago, by the provider's times: only what they write from here on can come after the late Yes. */
      const askedBefore = async (address: string) => {
        const asked = await askToErase(w, address);
        await sql`UPDATE channel_inbound SET sent_at = sent_at - interval '3 days' WHERE thread_id = ${asked.t.id}`;
        return asked;
      };
      const { t, yes } = await askedBefore("+391317");
      const now = Date.now();
      await play(w, [press("+391317", yes, ago(30, now)), msg("+391317", "One question first", ago(20, now))]);
      expect(await lines(w, "+391317", 3)).toEqual([T.more.eraseKept, "Answer to: One question first", T.more.eraseConfirm]);
      await play(w, [msg("+391317", T.more.eraseYes, ago(40, now))]);
      expect((await lines(w, "+391317", 5)).slice(3)).toEqual(ASKED_AGAIN);
      await stillThere(t);
      // Typed now, it is their last word.
      await play(w, [msg("+391317", T.more.eraseYes)]);
      expect((await lines(w, "+391317", 6))[5]).toBe(T.more.erased);
      expect([await conversationsOf(t.id), await erasuresOf(t.id)]).toEqual([0, 1]);

      // Hours late; in the same second as what they wrote; and by a provider's clock ahead of the server's.
      const hour = 3600;
      for (const [i, [first, wrote, typed]] of ([[2 * hour + 10, 2 * hour - 10, 2 * hour], [23 * hour + 10, 23 * hour - 10, 23 * hour], [30, 20, 20], [-580, -600, -590]] as const).entries()) {
        const address = `+39139${i}`;
        const late = await askedBefore(address);
        const from = Date.now();
        await play(w, [press(address, late.yes, ago(first, from)), msg(address, "One question first", ago(wrote, from))]);
        expect(await lines(w, address, 3), address).toEqual([T.more.eraseKept, "Answer to: One question first", T.more.eraseConfirm]);
        await play(w, [msg(address, T.more.eraseYes, ago(typed, from))]);
        expect((await lines(w, address, 5)).slice(3), address).toEqual(ASKED_AGAIN);
        await stillThere(late.t);
      }
    }, 90_000);
  });

  it("answers the words sent with a photo, and says that the photo itself is not opened", async () => {
    const w = await channelWidget("Caption desk");
    await play(w, [msg("+391050", "Is this the right form?", { kind: "image" })]);
    await waitFor(() => sentTo(w, "+391050").length === 2, 10_000, "line and answer");
    expect(sentTo(w, "+391050")[0]).toBe(T.more.captionOnly);
    expect(sentTo(w, "+391050")[1]).toContain("Answer to: Is this the right form?");
    // A photo with no words after the answer: the usual line, or nothing would answer it (1.0.58).
    await play(w, [msg("+391050", null, { kind: "image" })]);
    await waitFor(() => sentTo(w, "+391050").length === 3, 10_000, "the usual line");
    expect(sentTo(w, "+391050")[2]).toBe(T.unread.image);
  });

  it("passes a photo, with its words, to the person handling the chat, and says what can be sent when it cannot be taken", async () => {
    const w = await channelWidget("Files desk", {}, { attachmentsToPerson: true });
    const t = await askPerson(w, "+391060");
    await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Send me the document.", displayName: "Giulia" }, 201);
    await waitFor(() => sentTo(w, "+391060").length === 4, 10_000, "person's reply");
    simulatorLog.putMedia("photo-1", PNG, "image/png");
    await play(w, [msg("+391060", "Here it is", { kind: "image", media: { ref: "photo-1", mime: "image/png" } })]);
    const [posted] = await waitFor(
      async () => {
        const r = await sql<{ content: string; files: string }[]>`
          SELECT m.content, (SELECT count(*) FROM attachments a WHERE a.message_id = m.id)::text AS files
          FROM messages m WHERE m.conversation_id = ${t.conversation_id} AND m.role = 'user' AND m.content = 'Here it is'`;
        return r.length && r;
      },
      10_000,
      "the photo posted",
    );
    expect(posted).toEqual({ content: "Here it is", files: "1" });
    // Nothing said back to the person: the file reached the team.
    expect(sentTo(w, "+391060")).toHaveLength(4);

    // Gone at the provider: one line on what can be sent, and the words still reach the person.
    await play(w, [msg("+391060", "And the second page", { kind: "file", media: { ref: "gone", mime: "application/pdf", name: "page2.pdf" } })]);
    await waitFor(() => sentTo(w, "+391060").length === 5, 10_000, "failed line");
    expect(sentTo(w, "+391060")[4]).toBe(T.more.mediaFailed);
    await waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = 'And the second page'`).length === 1, 10_000, "words posted");

    // That line is about one file: another right after it, which the provider gives no way to fetch, has its own (1.0.58).
    await play(w, [msg("+391060", null, { kind: "file" })]);
    await waitFor(() => sentTo(w, "+391060").length === 6, 10_000, "the line of the other file");
    expect(sentTo(w, "+391060")[5]).toBe(T.unread.file);

    // Files to a person off: the photo is not fetched; its words still reach the person.
    const off = await channelWidget("No files desk");
    const t2 = await askPerson(off, "+391061");
    await admin("POST", `/conversations/${t2.conversation_id}/reply`, { content: "Hello.", displayName: "Giulia" }, 201);
    await waitFor(() => sentTo(off, "+391061").length === 4, 10_000, "person's reply");
    simulatorLog.putMedia("photo-2", PNG, "image/png");
    await play(off, [msg("+391061", "My photo", { kind: "image", media: { ref: "photo-2", mime: "image/png" } })]);
    await waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${t2.conversation_id} AND content = 'My photo'`).length === 1, 10_000, "words posted");
    expect(await sql`SELECT 1 FROM attachments WHERE conversation_id = ${t2.conversation_id}`).toHaveLength(0);
  }, 60_000);
  it("says that written words are answered only where the assistant answers: not while a person has the chat, nor while the channel is off (1.0.58)", async () => {
    simulatorLog.putMedia("photo-3", PNG, "image/png");
    for (const [address, toPerson] of [["+391451", false], ["+391452", true]] as const) {
      const w = await channelWidget(`Person and words desk, ${toPerson}`, {}, { attachmentsToPerson: toPerson });
      const { conversation_id } = await askPerson(w, address);
      const reply = (content: string) => admin("POST", `/conversations/${conversation_id}/reply`, { content, displayName: "Giulia" }, 201);
      const got = async (n: number) => {
        await waitFor(() => sentTo(w, address).length >= n, 10_000, `${n} texts to ${address}`);
        await s.channels!.idle();
        return sentTo(w, address);
      };
      const posted = (content: string) =>
        waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${conversation_id} AND content = ${content}`).length === 1, 10_000, `«${content}» posted`);
      await reply("Send me the form.");
      const before = await got(4);
      await play(w, [msg(address, null, { kind: "audio", ...ago(2) }), msg(address, "Here is the form", { kind: "image", media: { ref: "photo-3", mime: "image/png" }, ...ago(1) })]);
      await posted("Here is the form");
      // Taken, the photo has no line: it is with the person.
      const first = [...before, T.unread.audio, ...(toPerson ? [] : [T.unread.image])];
      expect(await got(first.length), address).toEqual(first);
      await reply("And the other page?");
      await got(first.length + 1);
      await play(w, [msg(address, null, { kind: "image", ...ago(2) }), msg(address, "Is this the page?", ago(1))]);
      await posted("Is this the page?");
      expect(await got(first.length + 2), address).toEqual([...first, "Giulia: And the other page?", T.unread.image]);
    }
    const off = await channelWidget("Off and words desk");
    await admin("POST", `/widgets/${off.id}/pause`, { mode: "notice" }, 200);
    await play(off, [msg("+391453", "Is this the form?", { kind: "image" })]);
    await waitFor(() => sentTo(off, "+391453").length >= 2, 10_000, "the line and the notice");
    await s.channels!.idle();
    expect(sentTo(off, "+391453")).toEqual([T.unread.image, EN.paused]);
  }, 60_000);

  it("writes a channel's lines in the assistant's form of address (the Italian «Lei»), the usual form by default", async () => {
    const IT = messages("it");
    const LEI = messages("it", "formal");
    // Only the lines that change; the rest are the language's usual ones.
    expect(LEI.channel.unread.audio).not.toBe(IT.channel.unread.audio);
    expect(LEI.channel.more.menu).toBe(IT.channel.more.menu);
    expect(LEI.channel.stopWords).toEqual(IT.channel.stopWords);
    const formal = await admin("POST", "/assistants", { name: "Formale", disclaimer: "Assistente IA: le risposte possono essere sbagliate.", style: { address: "formal" }, handoff: { enabled: true, message: "Un operatore le scriverà qui.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
    const lei = await channelWidget("Lei desk", {}, {}, { assistant: formal.id, locale: "it" });
    await play(lei, [msg("+391070", null, { kind: "audio" })]);
    await waitFor(() => sentTo(lei, "+391070").length === 1, 10_000, "unread line");
    expect(sentTo(lei, "+391070")[0]).toBe(LEI.channel.unread.audio);
    await play(lei, [msg("+391070", "stop")]);
    await waitFor(() => sentTo(lei, "+391070").length === 2, 10_000, "stopped line");
    expect(sentTo(lei, "+391070")[1]).toBe(LEI.channel.stopped);

    const tu = await channelWidget("Tu desk", {}, {}, { locale: "it" });
    await play(tu, [msg("+391071", null, { kind: "audio" })]);
    await waitFor(() => sentTo(tu, "+391071").length === 1, 10_000, "unread line");
    expect(sentTo(tu, "+391071")[0]).toBe(IT.channel.unread.audio);
  });
});
