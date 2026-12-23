/**
 * Alerts to the people who answer requests (1.0.55): a new request for a person, and a visitor's new message in a
 * request a person handles, on each computer where that person turned alerts on, also while the console is closed
 * (Web Push through the browser's own push service). Off until a person turns them on, per computer.
 *
 * 1.0.58, among colleagues: a request passed to a person (`passed`), and to those who may answer it when that person has
 * not opened it in the reminder time (`unopened`); one that left the person who had it, moved or taken over by somebody
 * else (`taken`); a note that names a colleague (`mention`).
 *
 * What an alert says: what happened («New request», «New message in a request»), the request's number and the site's or
 * channel's name, never a visitor's or a colleague's words (a notification can show on a locked or shared screen), and
 * which request it opens. The words travel encrypted
 * to the browser (RFC 8291): the push service sees when an alert goes to which computer, its size and an opaque tag
 * per request and computer, never the words or the request.
 *
 * Who gets one: alertRecipients. Which computers: those whose console sign-in still lasts (a row of
 * operator_push_devices goes with its sign-in: signing out, the sign-in ending, the person removed). Each alert is a
 * job of the queue, sent by one instance; a computer the push service no longer knows (404, 410) is forgotten, and an
 * alert older than a few minutes is dropped. What this server cannot read, saved under a SECRET_KEY it does not have, is
 * kept: a rotation half done, or an instance still on the former key, forgets no computer.
 */
import { createECDH, createHmac, ECDH } from "node:crypto";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { assignmentOf, INBOX_WAITING, requestColumns, type ConversationRow, type RequestColumns } from "../db/store.js";
import { enqueueJob, held, NotThisServer, type JobRow } from "../knowledge/jobs.js";
import { guardedFetch } from "../knowledge/safeFetch.js";
import { retryAfterMs } from "../channels/adapters/http.js";
import { eligible, eligibleUsers, nobodyInGroup } from "./eligible.js";
import { decrypt, encrypt, isCurrent } from "../lib/crypto.js";
import { isUnreadable } from "../lib/storedSecrets.js";
import { isoOrNull } from "../lib/time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const KINDS = ["request", "message", "passed", "unopened", "taken", "mention"] as const;
export type AlertKind = (typeof KINDS)[number];

export interface AlertConversation {
  id: string;
  tenant_id: string;
  widget_id: string;
  mode: string;
  assignee_id: string | null;
  /** The group the request is in (1.0.55); null or absent: the general queue. */
  team_id?: string | null;
}

/**
 * The console users an alert about `conv` goes to: those who may answer it today. A request nobody handles yet: every
 * enabled person whose role may answer and who works on its site (all sites, or a limit that includes it); in a group
 * (1.0.55), only the group's members among them, or all of them when none of its members may answer it (a group with
 * no members, or none left who may). A request a person handles: that person alone, while they still may. One an API
 * key handles (a helpdesk bridge): nobody here. Who may: eligible.ts, the rule the presence and the office e-mail share.
 */
export async function alertRecipients(sql: Tx, conv: AlertConversation): Promise<string[]> {
  if (conv.mode === "human") return conv.assignee_id ? eligibleUsers(sql, conv, { user: conv.assignee_id }) : [];
  const team = conv.team_id ?? null;
  const members = team ? await eligibleUsers(sql, conv, { team }) : [];
  return members.length ? members : eligibleUsers(sql, conv);
}

type Fragment = import("postgres").PendingQuery<import("postgres").Row[]>;

/**
 * alertRecipients' rule for a request nobody handles yet, as a condition on the console user `u` and the request `c`
 * (its tenant_id, widget_id and team_id): for a query that must leave out, before its limit, what nobody may be told
 * of (inbox/reminders.ts).
 */
export const alertedOf = (sql: Tx): Fragment =>
  sql`${eligible(sql, "u", sql`c.widget_id`)}
    AND (c.team_id IS NULL
      OR u.id IN (SELECT m.user_id FROM team_members m WHERE m.tenant_id = c.tenant_id AND m.team_id = c.team_id)
      OR ${nobodyInGroup(sql)})` as Fragment;

/**
 * Queues the alert about a conversation: a new request, or one handed back to the Inbox's waiting list, or a visitor's
 * message to the person handling it. A request's alert names its place in the list (`entry`, the conversation's
 * assignment as queued): taken, handed back again or closed before it goes, it is not sent. `except`: the person who
 * handed it back. A message's alert names when the message was written (`messageAt`): a person whose console has shown
 * it to them by the time the alert goes is not told (their read position, inbox/reminders.ts), and which message it is
 * (`messageId`), as the inbox's stream names it to the console (AlertPayload.event). `to`: who had the request (`taken`);
 * `from`: who passed it (`unopened`); `noteId`: the note (`mention`). `afterSeconds`: when it is due, not now. Nothing is
 * queued for an organization where nobody turned alerts on. Never throws: an alert that cannot be queued must not fail the visitor's
 * request.
 */
export async function queueOperatorAlert(
  sql: Tx,
  conv: Pick<AlertConversation, "id" | "tenant_id">,
  kind: AlertKind,
  log: Pick<Logger, "warn">,
  extra: { entry?: string; except?: string; messageAt?: string; messageId?: string; to?: string; from?: string; noteId?: string } = {},
  afterSeconds = 0,
): Promise<void> {
  try {
    const [any] = await sql`SELECT 1 FROM operator_push_devices WHERE tenant_id = ${conv.tenant_id} LIMIT 1`;
    if (!any) return;
    await enqueueJob(sql as Sql, conv.tenant_id, "operator_alert", { kind, conversationId: conv.id, at: new Date(Date.now() + afterSeconds * 1000).toISOString(), ...extra }, { afterSeconds });
  } catch (err) {
    log.warn({ err }, "operator alert not queued");
  }
}

// ------------------------------------------------------------------ the server's key pair (VAPID)

export interface KeyPair {
  publicKey: string;
  privateKey: string;
}

export interface PushKeys extends KeyPair {
  subject: string;
  /** The pairs used before this one that this server reads: a computer is reached with the pair it registered with. */
  earlier?: readonly KeyPair[];
}

type PushConfig = Pick<Config, "WEB_PUSH" | "WEB_PUSH_PUBLIC_KEY" | "WEB_PUSH_PRIVATE_KEY" | "WEB_PUSH_SUBJECT" | "PUBLIC_BASE_URL" | "MAIL_FROM">;

/** Who to contact about this server, for the push services: the setting, else the server's https address, else the mail sender. */
export function pushSubject(cfg: PushConfig): string {
  if (cfg.WEB_PUSH_SUBJECT) return cfg.WEB_PUSH_SUBJECT;
  if (cfg.PUBLIC_BASE_URL.startsWith("https://")) return new URL(cfg.PUBLIC_BASE_URL).origin;
  const mail = cfg.MAIL_FROM ? /<([^<>]+)>$/.exec(cfg.MAIL_FROM)?.[1] ?? cfg.MAIL_FROM : null;
  return `mailto:${mail ?? "alerts@example.invalid"}`;
}

const KEYS_SETTING = "web-push";
/** Pairs kept besides the one in use: each is one more SECRET_KEY the pair in use could not be read with. */
const EARLIER_PAIRS = 5;

/**
 * The key pair: from the configuration, else the one kept in the database, its private half encrypted with SECRET_KEY.
 * Only read: null with WEB_PUSH off, and while none is kept or the one kept cannot be read (another SECRET_KEY).
 * `make`: made when none is kept, and another used when it cannot be read (makePushKeys), at start-up and when a computer
 * registers, never on a read. `toSend`: for an alert's job, which goes back to the queue for another server
 * (NotThisServer), and says why in the log, when the pair kept cannot be read, instead of ending as if it had told
 * somebody. Read each time, as another instance may have changed it.
 * Never logged.
 */
export async function pushKeys(deps: { sql: Sql; cfg: PushConfig; key: Buffer; log: Pick<Logger, "warn"> }, opts: { make?: boolean; toSend?: boolean } = {}): Promise<PushKeys | null> {
  const { cfg } = deps;
  if (!cfg.WEB_PUSH) return null;
  const subject = pushSubject(cfg);
  if (cfg.WEB_PUSH_PUBLIC_KEY && cfg.WEB_PUSH_PRIVATE_KEY) {
    // Two halves of different pairs (one changed alone): no push at all, rather than alerts the push services refuse
    // and computers forgotten for it; said once in the log (the keys never).
    if (!samePair(cfg.WEB_PUSH_PUBLIC_KEY, cfg.WEB_PUSH_PRIVATE_KEY)) {
      if (!pairWarned) deps.log.warn({}, "WEB_PUSH_PUBLIC_KEY is not the public key of WEB_PUSH_PRIVATE_KEY: alerts by push are off until the pair is set right");
      pairWarned = true;
      return null;
    }
    return { publicKey: cfg.WEB_PUSH_PUBLIC_KEY, privateKey: cfg.WEB_PUSH_PRIVATE_KEY, subject };
  }
  const kept = opts.make ? await makePushKeys(deps) : await readKeys(deps.sql);
  const pair = openPair(deps.key, kept);
  if (!pair && kept?.privateKey && opts.toSend) {
    deps.log.warn({}, "operator alerts not sent: this server's SECRET_KEY does not read the key pair in use. Give every instance the same SECRET_KEY, with the former one in SECRET_KEY_PREVIOUS while it changes");
    throw new NotThisServer("the key pair of operator alerts cannot be read with this server's SECRET_KEY");
  }
  return pair && { ...pair, subject, earlier: (kept?.earlier ?? []).flatMap((p) => openPair(deps.key, p) ?? []) };
}

let pairWarned = false;
/** Whether the public key is the one of the private key (P-256, base64url, as WEB_PUSH_* hold them). */
export function samePair(publicKey: string, privateKey: string): boolean {
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(privateKey, "base64url"));
    return ecdh.getPublicKey().equals(Buffer.from(publicKey, "base64url"));
  } catch {
    return false;
  }
}

/** The kept pair in use, and those used before it (the newest first), each private half encrypted. */
type KeptKeys = Partial<KeyPair> & { earlier?: KeyPair[] };
const readKeys = async (sql: Tx, lock = false): Promise<KeptKeys | null> =>
  (await sql<{ value: KeptKeys }[]>`SELECT value FROM instance_settings WHERE key = ${KEYS_SETTING} ${lock ? sql`FOR UPDATE` : sql``}`)[0]?.value ?? null;
function openPair(key: Buffer, v: Partial<KeyPair> | null | undefined): KeyPair | null {
  if (!v?.publicKey || !v.privateKey) return null;
  try {
    return { publicKey: v.publicKey, privateKey: decrypt(key, v.privateKey) };
  } catch {
    return null;
  }
}

/**
 * Makes the pair when none is kept. One kept under another SECRET_KEY (a backup restored elsewhere, a rotation half
 * done) is set aside, not lost, and an earlier one this key reads is used again, else a new one. The computers registered
 * with the one set aside stay: they are reached again once its key is in SECRET_KEY_PREVIOUS or back as SECRET_KEY, and
 * each person's console registers its computer with the pair in use when it is next opened. Said in the log.
 */
async function makePushKeys(deps: { sql: Sql; key: Buffer; log: Pick<Logger, "warn"> }): Promise<KeptKeys> {
  const { sql, key } = deps;
  const made = (): KeyPair => {
    const pair = generateVAPIDKeys();
    return { publicKey: pair.publicKey, privateKey: encrypt(key, pair.privateKey) };
  };
  let stored = await readKeys(sql);
  if (!stored) {
    // Two instances starting together: the first pair written is everyone's.
    await sql`INSERT INTO instance_settings (key, value) VALUES (${KEYS_SETTING}, ${sql.json({ ...made() })}) ON CONFLICT (key) DO NOTHING`;
    stored = await readKeys(sql);
  }
  if (stored && openPair(key, stored)) return stored;
  // One instance at a time: those starting together all end with what the first one wrote.
  const { value, changed } = await sql.begin(async (tx) => {
    const now = (await readKeys(tx, true)) ?? {};
    if (openPair(key, now)) return { value: now, changed: false };
    const before = now.earlier ?? [];
    const back = before.find((p) => openPair(key, p));
    const aside = now.publicKey && now.privateKey ? [{ publicKey: now.publicKey, privateKey: now.privateKey }] : [];
    const next: KeptKeys = { ...(back ?? made()), earlier: [...aside, ...before.filter((p) => p !== back)].slice(0, EARLIER_PAIRS) };
    await tx`
      INSERT INTO instance_settings (key, value) VALUES (${KEYS_SETTING}, ${tx.json(next as never)})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`;
    return { value: next, changed: true };
  });
  if (changed)
    deps.log.warn(
      "the key pair of operator alerts could not be read with this SECRET_KEY: another one is used now. The computers registered with it are kept, and reached again " +
        "once the key it was saved under is in SECRET_KEY_PREVIOUS; otherwise each registers again when its person opens the console",
    );
  return value;
}

/**
 * With the secrets' rotation (ops/rotateSecrets.ts, which every rotation runs): the computers' push addresses and the
 * kept private keys (the pair in use and those before it) encrypted again with the current SECRET_KEY, all of them or
 * none. Values no configured key reads are left as they are.
 */
export async function rotateAlertSecrets(sql: Sql, key: Buffer, opts: { dryRun?: boolean } = {}): Promise<{ table: string; column: string; total: number; rotated: number; unreadable: number }[]> {
  const devices = { table: "operator_push_devices", column: "subscription", total: 0, rotated: 0, unreadable: 0 };
  const pairs = { table: "instance_settings", column: `value (${KEYS_SETTING})`, total: 0, rotated: 0, unreadable: 0 };
  /** The value under the current key, counted in `report`; as it was when it is already, or when no key reads it. */
  const again = (value: string, report: typeof devices): string => {
    report.total++;
    if (isCurrent(key, value)) return value;
    try {
      const next = encrypt(key, decrypt(key, value));
      report.rotated++;
      return next;
    } catch {
      report.unreadable++;
      return value;
    }
  };
  await sql.begin(async (tx) => {
    const kept = await readKeys(tx, true);
    if (kept) {
      const renew = <P extends Partial<KeyPair>>(p: P): P => (p.privateKey ? { ...p, privateKey: again(p.privateKey, pairs) } : p);
      const next = { ...renew(kept), ...(kept.earlier ? { earlier: kept.earlier.map(renew) } : {}) };
      if (pairs.rotated && !opts.dryRun) await tx`UPDATE instance_settings SET value = ${tx.json(next as never)}, updated_at = now() WHERE key = ${KEYS_SETTING}`;
    }
    // In id order, as a registration takes them: no deadlock with one.
    for (const r of await tx<{ id: string; subscription: string }[]>`SELECT id, subscription FROM operator_push_devices ORDER BY id FOR UPDATE`) {
      const v = again(r.subscription, devices);
      if (v !== r.subscription && !opts.dryRun) await tx`UPDATE operator_push_devices SET subscription = ${v} WHERE id = ${r.id}`;
    }
  });
  return [devices, pairs];
}

// ------------------------------------------------------------------ where alerts may go

/** The browsers' own push services: Chrome and others on Google's, Edge on Windows', Firefox, Safari. */
export const PUSH_SERVICE_HOSTS = ["fcm.googleapis.com", "*.notify.windows.com", "updates.push.services.mozilla.com", "*.push.apple.com"];

/**
 * Whether a browser's push address is one this server sends to. In production only https:// on the default port to a
 * browser's push service or a host of WEB_PUSH_HOSTS (`host:port` for another port), with no user or password in it:
 * the address comes from a browser, and the server must not be made to call anything else. Outside production any
 * http(s) address is taken (tests, a local push service).
 */
export function pushEndpointAllowed(endpoint: string, cfg: Pick<Config, "NODE_ENV" | "WEB_PUSH_HOSTS">): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (cfg.NODE_ENV !== "production") return u.protocol === "https:" || u.protocol === "http:";
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (u.port === "") {
    const names = [...PUSH_SERVICE_HOSTS, ...cfg.WEB_PUSH_HOSTS.filter((h) => !h.includes(":"))];
    if (names.some((n) => (n.startsWith("*.") ? host.endsWith(n.slice(1)) && host.length > n.length - 1 : host === n))) return true;
  }
  return cfg.WEB_PUSH_HOSTS.includes(u.host.toLowerCase());
}

// ------------------------------------------------------------------ sending

/** A browser's subscription, as PushSubscription.toJSON() gives it. */
export interface BrowserSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Whether a browser's keys can encrypt a push (RFC 8291): `p256dh` a point of P-256, uncompressed, and `auth` 16 bytes. */
export function usableKeys(keys: BrowserSubscription["keys"]): boolean {
  const point = Buffer.from(keys.p256dh, "base64url");
  if (point.length !== 65 || point[0] !== 4 || Buffer.from(keys.auth, "base64url").length !== 16) return false;
  try {
    ECDH.convertKey(point, "prime256v1");
    return true;
  } catch {
    return false;
  }
}

/** What a notification shows, in the console's three languages: the title by kind (`waiting`: a reminder's, for a request that came long ago); the request's number and the site's name are the body. */
const WORDS = {
  en: { request: "New request", waiting: "Request still waiting", message: "New message in a request", passed: "A colleague passed you a request", unopened: "A request passed to a colleague is not open yet", taken: "A request is no longer assigned to you", mention: "A colleague mentioned you in a note", test: "Test notification", testBody: "Alerts reach this device." },
  it: { request: "Nuova richiesta", waiting: "Richiesta ancora in attesa", message: "Nuovo messaggio in una richiesta", passed: "Un collega ti ha passato una richiesta", unopened: "Una richiesta passata a un collega non è ancora stata aperta", taken: "Una richiesta non è più in carico a te", mention: "Un collega ti ha menzionato in una nota", test: "Notifica di prova", testBody: "Gli avvisi arrivano su questo dispositivo." },
  zh: { request: "新的请求", waiting: "请求仍在等待", message: "请求中有新消息", passed: "同事把一个请求转给了你", unopened: "转给同事的请求尚未打开", taken: "一个请求不再由你处理", mention: "同事在备注中提到了你", test: "测试通知", testBody: "提醒会显示在这台设备上。" },
} as const;
export type AlertLanguage = keyof typeof WORDS;
export const alertLanguage = (lang: string | null | undefined): AlertLanguage => (lang && lang in WORDS ? (lang as AlertLanguage) : "en");

/** A request's number as each language writes it (1.0.58). */
const NUMBER: Record<AlertLanguage, (n: number) => string> = { en: (n) => `#${n}`, it: (n) => `n. ${n}`, zh: (n) => `#${n}` };

/** The notification an alert carries (the payload the browser's worker shows), with no visitor text. */
export interface AlertPayload {
  v: 1;
  kind: AlertKind | "test";
  title: string;
  body: string;
  /** The request it opens; empty for a test. */
  conversationId: string;
  /** The Inbox view it opens in. */
  view: "waiting" | "mine" | "active";
  /**
   * What it is about, as the console's open tabs name it too (static/admin/lib/waiting.js): still on screen, it is
   * replaced without a second sound. Absent for a test, and for an alert queued before 1.0.56.
   */
  event?: string;
  /** The person it is for, as the console names them there (organization:user): several may use one browser. */
  who?: string;
}

/** The words of a reminder about a request that is no longer new. */
export const stillWaiting = (language: AlertLanguage): string => WORDS[language].waiting;

/**
 * What brought a request to its team, as an alert's `event`: its group, handled as `assignment` says, and when the team
 * was last told of it (asked, asked again after a while, moved), so that moved away and back it is another one.
 */
export const requestEvent = (c: { id: string; team_id?: string | null; handoff_notified_at?: Date | null }, assignment: string): string =>
  `request:${c.id}:${c.team_id ?? ""}:${assignment}:${isoOrNull(c.handoff_notified_at ?? null) ?? ""}`;

export function alertPayload(kind: AlertKind | "test", language: AlertLanguage, site: string, conversationId = "", event?: string, number?: number | null, held = false): AlertPayload {
  const w = WORDS[language];
  if (kind === "test") return { v: 1, kind, title: w.test, body: w.testBody, conversationId: "", view: "waiting" };
  const body = number ? `${NUMBER[language](number)} · ${site}` : site;
  const view = kind === "message" || kind === "passed" ? "mine" : held ? "active" : "waiting";
  return { v: 1, kind, title: w[kind], body, conversationId, view, ...(event ? { event } : {}) };
}

/** What the push service answered: its status, with how long it asks to be left alone (Retry-After) when it does. */
export type PushAnswer = number | { status: number; retryAfterMs?: number | undefined };
/** The time given went by without an answer. */
const NO_ANSWER = 0;
/** It failed at once: the push could not be prepared, its address not reached, or it led elsewhere (no redirect is followed). It costs the other computers no time, and counts as an outage: it may be this server without a way out. */
const FAILED = -1;
/** Sends one notification and gives the push service's answer, or NO_ANSWER after `timeoutMs`, or FAILED. */
export type PushSender = (subscription: BrowserSubscription, payload: AlertPayload, keys: PushKeys, timeoutMs: number) => Promise<PushAnswer>;

/** How long one push service may take to answer for one computer. */
const SEND_TIMEOUT_MS = 5_000;
/** How long after its start an alert is still sent, whatever its computers and their push services. */
const ALERT_TIME_MS = 20_000;
/** How long an alert's job waits for the push services: the next alerts wait for it. What is not over then goes on by itself. */
const JOB_WAIT_MS = 1_000;
/** How long a push service that outlasted JOB_WAIT_MS, or gave no answer, counts as slow: no job waits for it meanwhile. */
const SLOW_MS = 60_000;
/** Sends to one push service that may wait for its answer at once; more wait for one to end. */
const MOST_WAITING = 64;

/** What this process knows of a push service, by its host. */
interface ServiceState {
  /** When an alert last took it. */
  usedAt: number;
  slowUntil: number;
  /** Sends that wait for its answer now. */
  waiting: number;
  /** The computers it asked not to send to for a while (Retry-After), by id, until when: its limit may be one computer's. */
  resting: Map<string, number>;
  /** When a failure was last counted for a computer, by id. */
  failed: Map<string, number>;
}
const pushServices = new Map<string, ServiceState>();
function stateOf(services: Map<string, ServiceState>, host: string): ServiceState {
  const now = Date.now();
  for (const [h, s] of services) {
    for (const [id, until] of s.resting) if (until < now) s.resting.delete(id);
    for (const [id, at] of s.failed) if (at + FAILURE_GAP_MS < now) s.failed.delete(id);
    // Not one an alert has just taken: what happens to that alert is kept here.
    if (!s.waiting && !s.resting.size && !s.failed.size && Math.max(s.usedAt + SLOW_MS, s.slowUntil) < now) services.delete(h);
  }
  const state = services.get(host) ?? { usedAt: now, slowUntil: 0, waiting: 0, resting: new Map(), failed: new Map() };
  state.usedAt = now;
  services.set(host, state);
  return state;
}
const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/**
 * Sends one notification: encrypted for the browser (aes128gcm), signed with the server's pair, kept by the push
 * service for 5 minutes at most (an alert later than that helps nobody), one per request at a time (`Topic`, an
 * opaque tag keyed by the computer's own secret, so the push service cannot tell the request nor match it across
 * computers). No redirect is followed; nothing of the address or the answer is logged.
 */
export const pushSender = (allowPrivate: boolean): PushSender => {
  // The same address checks as the server's other outgoing calls (private networks refused unless allowed), at connect time.
  const fetchGuarded = guardedFetch(allowPrivate);
  return (subscription, payload, keys, timeoutMs) => sendPush(subscription, payload, keys, timeoutMs, fetchGuarded);
};

/** `Topic` (RFC 8030: at most 32 characters of base64url): the same for one request on one computer, opaque to the push service. */
export const alertTopic = (subscription: BrowserSubscription, conversationId: string): string =>
  createHmac("sha256", subscription.keys.auth).update(conversationId).digest("base64url").slice(0, 32);

async function sendPush(subscription: BrowserSubscription, payload: AlertPayload, keys: PushKeys, timeoutMs: number, fetchGuarded: typeof fetch): Promise<PushAnswer> {
  let details: ReturnType<typeof generateRequestDetails>;
  try {
    details = generateRequestDetails(subscription, JSON.stringify(payload), {
      vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 300,
      urgency: "high",
      ...(payload.conversationId ? { topic: alertTopic(subscription, payload.conversationId) } : {}),
    });
  } catch {
    return FAILED;
  }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetchGuarded(details.endpoint, {
      method: "POST",
      redirect: "error",
      headers: details.headers as Record<string, string>,
      body: details.body ? new Uint8Array(details.body) : null,
      signal,
    });
    await res.body?.cancel().catch(() => {});
    return { status: res.status, retryAfterMs: retryAfterMs({ "retry-after": res.headers.get("retry-after") ?? "" }) };
  } catch {
    return signal.aborted ? NO_ANSWER : FAILED;
  }
}

/** A computer's subscription as stored: with the public key of the pair it was registered with (none: before 1.0.56). */
type StoredSubscription = BrowserSubscription & { pair?: string };

/** What is stored of a computer registered with the pair `keys`, encrypted. */
export const sealSubscription = (key: Buffer, s: BrowserSubscription, keys: KeyPair): string =>
  encrypt(key, JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, pair: keys.publicKey } satisfies StoredSubscription));

/**
 * How this server reaches a stored computer: its subscription and the pair it was registered with. `kept`: it cannot now
 * (its address or its pair was saved under a SECRET_KEY this server does not have), and may again. `lost`: what is
 * stored is no subscription, or no push can be encrypted for it (usableKeys).
 */
export function reachOf(key: Buffer, stored: string, keys: PushKeys): { to: BrowserSubscription; keys: PushKeys } | "kept" | "lost" {
  if (isUnreadable(key, stored)) return "kept";
  let s: StoredSubscription;
  try {
    s = JSON.parse(decrypt(key, stored)) as StoredSubscription;
  } catch {
    return "lost";
  }
  if (typeof s?.endpoint !== "string" || typeof s.keys?.p256dh !== "string" || typeof s.keys.auth !== "string" || !usableKeys(s.keys)) return "lost";
  const { earlier = [], ...used } = keys;
  // Registered before 1.0.56: with the first pair there was.
  const pair = s.pair === undefined ? (earlier.at(-1) ?? used) : [used, ...earlier].find((p) => p.publicKey === s.pair);
  return pair ? { to: { endpoint: s.endpoint, keys: s.keys }, keys: { ...pair, subject: keys.subject } } : "kept";
}

/**
 * Failed sends in a row after which a computer refused for its own sake is forgotten (it registers again by opening the
 * console). An outage before those refusals counts in the row, up to MAX_OUTAGE_FAILURES.
 */
const MAX_FAILURES = 10;
/**
 * How far the failures that are not a computer's own count: this server without a way out, a push service that is down or
 * overloaded. Enough for the console to say that alerts do not reach the computer (alerts.js), never to forget it: its
 * registration ends with its sign-in anyway.
 */
const MAX_OUTAGE_FAILURES = 3;
/** A refusal of this very computer: the push service answered, and not for lack of time (408) or for too much at once (429). */
const refusesIt = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;
/** One failure is counted for a computer in this time, whatever the alerts and their tries: many at once are one outage. */
const FAILURE_GAP_MS = 60_000;
/** A visitor writing several messages in a row: one alert per request and computer in this time. */
const MESSAGE_QUIET_MS = 20_000;
/** An alert queued longer ago than this (the worker was stopped) is dropped. */
const STALE_MS = 5 * 60_000;
const lastMessageAlert = new Map<string, number>();

export interface AlertDeps {
  sql: Sql;
  log: Pick<Logger, "warn">;
  cfg: PushConfig & Pick<Config, "NODE_ENV" | "WEB_PUSH_HOSTS" | "CONSOLE_IDLE_MINUTES" | "OUTBOUND_ALLOW_PRIVATE_NETWORKS">;
  key: Buffer;
  send?: PushSender;
  /** Instead of ALERT_TIME_MS (tests). */
  alertTimeMs?: number;
  /** Instead of what this process knows of the push services (tests). */
  services?: Map<string, ServiceState>;
}

export interface DeviceRow {
  id: string;
  subscription: string;
  language: string;
  /** When it was registered. */
  created_at?: Date;
  /** The person who registered it (AlertPayload.who). */
  who?: string;
}

/** The job of an alert. As the queue claims it, with its id and attempt: what it told is noted in its row. */
export type AlertJob = Pick<JobRow, "tenant_id" | "payload"> & Partial<Pick<JobRow, "id" | "attempts" | "type">>;

/**
 * One line for an alert, or a reminder, that somebody should have had and nobody gets any more, with the reason: its job
 * ends as done, and nothing else would say it. One that failed at its last attempt is said by the queue.
 */
export const alertGivenUp = (log: Pick<Logger, "warn">, job: AlertJob, reason: string, more: Record<string, unknown> = {}): void =>
  log.warn({ job: job.id, type: job.type, ...more, reason }, "an operator alert was given up");

/** A computer whose push service refused it for now is sent to again this much later, or when that service says. */
const TRY_AGAIN_SECONDS = 30;
/** The computers a job is for, when it tries again only those refused (tryAgain); null: everyone who gets the alert. */
const onlyOf = (job: AlertJob): Set<unknown> | null => (Array.isArray(job.payload.only) ? new Set(job.payload.only as unknown[]) : null);
/** Of these computers, those the job is for. */
export const meantFor = <D extends DeviceRow>(job: AlertJob, devices: D[]): D[] => {
  const only = onlyOf(job);
  return only ? devices.filter((d) => only.has(d.id)) : devices;
};
/**
 * One more try, in a job of its own, for the computers whose push service said clearly that it did not take the alert
 * for now (429, 503): they were not told, so nobody is told twice. Not a second time, nor once the alert would be too
 * old by then. Returns whether they are tried again.
 */
async function tryAgain(sql: Sql, job: AlertJob, refused: { id: string; restMs: number }[]): Promise<boolean> {
  if (!job.type || onlyOf(job)) return false;
  const seconds = Math.max(TRY_AGAIN_SECONDS, ...refused.map((r) => Math.ceil(r.restMs / 1000)));
  const from = typeof job.payload.at === "string" ? Date.parse(job.payload.at) : Date.now();
  if (Date.now() + seconds * 1000 > from + STALE_MS) return false;
  const { told: _told, putBack: _putBack, ...payload } = job.payload;
  await enqueueJob(sql, job.tenant_id, job.type, { ...payload, only: refused.map((r) => r.id) }, { afterSeconds: seconds });
  return true;
}

/**
 * Notes in the job's row the computers about to be told (their ids only), before anything is sent to them: an attempt
 * that came after this one would pass over them. False when this attempt no longer holds the job (a later one has it):
 * it sends no more.
 */
async function noteTold(sql: Sql, job: Pick<JobRow, "id" | "attempts">, ids: string[]): Promise<boolean> {
  const noted = await sql`
    UPDATE jobs SET payload = jsonb_set(payload, '{told}', coalesce(payload->'told', '[]'::jsonb) || ${sql.json(ids)}::jsonb)
    WHERE ${held(sql, job)} RETURNING id`;
  return noted.length > 0;
}

/** Computers of one push service sent to at once; before each such batch, who may still get the alert is read again. */
const SEND_BATCH = 8;

/** One push service's part of an alert: its computers, sent to in batches. */
interface Part {
  state: ServiceState;
  to: { d: DeviceRow; to: BrowserSubscription; keys: PushKeys; again?: boolean }[];
  /** The first computer of the batch being sent; those before `noted` are in the job's row (noteTold). */
  at: number;
  noted: number;
  over: boolean;
  error?: unknown;
  /** Its job no longer waits for it: whether the computers left were noted in the job's row (noteTold), so it may go on. */
  apart?: Promise<boolean>;
}

/**
 * Sends one notification to each device and keeps the list right: a sent one notes the time; a computer the push
 * service no longer knows (404, 410) or that refuses this server's pair (401, 403: the pair changed) is forgotten;
 * other failures count, one in FAILURE_GAP_MS at most, and the computer is forgotten after MAX_FAILURES in a row when it
 * is refused itself (refusesIt); no answer, or a fault of the push service, counts up to MAX_OUTAGE_FAILURES and forgets
 * none. A service that takes no more for now (429, or 503 with Retry-After) counts for none, and one refused twice for
 * the same alert (tryAgain) for one. One this server cannot reach for now (reachOf) is kept. Returns how many were sent.
 * `still`: the devices that may still get it, read again before each batch of SEND_BATCH (a person's access, sign-in
 * or registration changed while slow push services were answering); the others are skipped.
 * The push services are sent to side by side, by host: a computer's address decides only which others wait with it. One
 * that answered nothing for SEND_BATCH computers in a row gets no more of this alert; a computer it does not take for
 * now, saying when to come back (Retry-After), is left alone until then and sent to once more, alone: the limit may be
 * its own. Nothing starts after ALERT_TIME_MS. The computers it refused for now and that were not told by then get one
 * more try in a job of their own (tryAgain). What is left out is counted in the log: the console says the same alert in
 * its open tabs, and an alert this late helps nobody.
 * `job`: the alert's job, whose next ones wait for it: it waits JOB_WAIT_MS at most, and not at all for a service that
 * was slow in the last SLOW_MS; those parts go on by themselves. The computers about to be told are noted in its row
 * (noteTold), so that no two attempts of it tell the same one.
 */
export async function pushToDevices(
  deps: AlertDeps,
  keys: PushKeys,
  devices: DeviceRow[],
  payloadOf: (language: AlertLanguage) => AlertPayload,
  still?: () => Promise<Set<string>>,
  job?: AlertJob,
): Promise<number> {
  const { sql, log } = deps;
  const known = deps.services ?? pushServices;
  const run = job?.id !== undefined && job.attempts !== undefined ? { id: job.id, attempts: job.attempts } : null;
  const told = new Set(run && Array.isArray(job?.payload.told) ? (job.payload.told as unknown[]) : []);
  // Some were told by an earlier attempt: a computer registered since the event may be one of them, signed in anew under
  // another id. It is passed over: its console is open, and shows the request.
  const since = told.size ? Date.parse(String(job?.payload.at ?? job?.payload.due)) : NaN;
  const toldBefore = (d: DeviceRow) => told.has(d.id) || (d.created_at !== undefined && d.created_at.getTime() > since);
  const until = Date.now() + (deps.alertTimeMs ?? ALERT_TIME_MS);
  const left = () => until - Date.now();
  const send = deps.send ?? pushSender(deps.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS);
  let sent = 0;
  let kept = 0;
  let passed = 0;
  const parts = new Map<string, Part>();
  for (const d of devices) {
    const reach = reachOf(deps.key, d.subscription, keys);
    if (reach === "kept") kept++;
    else if (reach === "lost" || !pushEndpointAllowed(reach.to.endpoint, deps.cfg)) await sql`DELETE FROM operator_push_devices WHERE id = ${d.id}`;
    else if (toldBefore(d)) passed++;
    else {
      const { host } = new URL(reach.to.endpoint);
      const part = parts.get(host) ?? { state: stateOf(known, host), to: [], at: 0, noted: 0, over: false };
      part.to.push({ d, ...reach });
      parts.set(host, part);
    }
  }
  if (passed) log.warn({ computers: passed }, "operator alerts not sent again to some computers: an earlier attempt, which did not end, had begun to tell them, and may not have");
  const one = async (state: ServiceState, { d, to, keys }: Part["to"][number]): Promise<number> => {
    state.waiting++;
    const answer = await send(to, { ...payloadOf(alertLanguage(d.language)), ...(d.who ? { who: d.who } : {}) }, keys, Math.max(1, Math.min(SEND_TIMEOUT_MS, left()))).finally(() => state.waiting--);
    const { status, retryAfterMs: rest } = typeof answer === "number" ? { status: answer, retryAfterMs: undefined } : answer;
    // It takes no more for now: that is no failure of the computer's.
    const restNow = status === 429 || (status === 503 && !!rest);
    if (rest && restNow) state.resting.set(d.id, Date.now() + Math.min(rest, STALE_MS));
    const ok = status >= 200 && status < 300;
    if (ok) sent++;
    else if (![401, 403, 404, 410].includes(status)) log.warn({ status }, status === FAILED ? "an operator alert could not be sent to a computer" : "an operator alert was not accepted by the push service");
    // The alert has gone, or not: a database that does not take the note of it does not stop the other computers.
    try {
      if (ok) await sql`UPDATE operator_push_devices SET last_sent_at = now(), failures = 0 WHERE id = ${d.id}`;
      else if ([401, 403, 404, 410].includes(status)) await sql`DELETE FROM operator_push_devices WHERE id = ${d.id}`;
      else if (!restNow && !(status === 503 && job && onlyOf(job)) && (state.failed.get(d.id) ?? 0) + FAILURE_GAP_MS < Date.now()) {
        state.failed.set(d.id, Date.now());
        if (refusesIt(status)) {
          await sql`UPDATE operator_push_devices SET failures = failures + 1 WHERE id = ${d.id}`;
          await sql`DELETE FROM operator_push_devices WHERE id = ${d.id} AND failures >= ${MAX_FAILURES}`;
        } else await sql`UPDATE operator_push_devices SET failures = failures + 1 WHERE id = ${d.id} AND failures < ${MAX_OUTAGE_FAILURES}`;
      }
    } catch (err) {
      log.warn({ err }, "the result of an operator alert could not be noted");
    }
    return status;
  };
  /** Whether there is time for one more batch, once not too many sends wait for this service's answers. */
  const inTime = async (state: ServiceState): Promise<boolean> => {
    while (state.waiting >= MOST_WAITING && left() > 0) await pause(Math.min(250, left()));
    return left() > 0;
  };
  const sendPart = async (part: Part): Promise<void> => {
    const { state, to } = part;
    const restOf = ({ d }: Part["to"][number]) => (state.resting.get(d.id) ?? 0) - Date.now();
    const later: Part["to"] = [];
    /** Those it refused for now (429, 503) without saying for how long. */
    const refused: Part["to"] = [];
    let silent = 0;
    /** Sends to these computers, but those that rest: they are kept for later, as those that must rest from now. False: no more, this attempt no longer holds the job. */
    const sendTo = async (next: Part["to"], note: boolean): Promise<boolean> => {
      const now = still ? await still() : null;
      const batch = now ? next.filter(({ d }) => now.has(d.id)) : next;
      if (run && batch.length && note && !part.apart) {
        if (await noteTold(sql, run, batch.map(({ d }) => d.id))) part.noted = part.at + next.length;
        else if (!part.apart) return false;
      }
      if (part.apart && !(await part.apart)) return false;
      const due = batch.filter((x) => restOf(x) <= 0);
      const statuses = await Promise.all(due.map((x) => one(state, x)));
      const rest = new Set(batch.filter((x) => !due.includes(x) || restOf(x) > 0));
      later.push(...rest);
      refused.push(...due.filter((x, i) => (statuses[i] === 429 || statuses[i] === 503) && !rest.has(x)));
      // No answer at all for so many: the service is down or out of reach, and the next batch would wait as long.
      silent = statuses.some((status) => status > 0) ? 0 : silent + statuses.filter((status) => status === NO_ANSWER).length;
      if (silent) state.slowUntil = Date.now() + SLOW_MS;
      return true;
    };
    while (part.at < to.length && silent < SEND_BATCH && (await inTime(state))) {
      const next = to.slice(part.at, part.at + SEND_BATCH);
      if (!(await sendTo(next, true))) return;
      part.at += next.length;
    }
    let leftOut = to.length - part.at;
    // Those that rested, once more, unless the alert would be over by then or a person waits for the answer (a test).
    const waited = later.splice(0);
    const again = waited.filter((x) => run && restOf(x) < left());
    const resting = waited.filter((x) => !again.includes(x));
    if (again.length) await pause(Math.max(0, ...again.map(restOf)));
    for (let i = 0; i < again.length; i += SEND_BATCH) {
      if (silent >= SEND_BATCH || !(await inTime(state))) resting.push(...again.slice(i, i + SEND_BATCH));
      else if (!(await sendTo(again.slice(i, i + SEND_BATCH), false))) return;
    }
    resting.push(...later);
    // Clearly refused, so not told: once more, a little later, in a job of their own.
    const untold = [...resting, ...refused];
    if (!run || !untold.length || !(await tryAgain(sql, job!, untold.map((x) => ({ id: x.d.id, restMs: restOf(x) }))))) leftOut += resting.length;
    if (leftOut > 0) log.warn({ computers: leftOut }, "operator alerts not sent to some computers: their push service did not answer in time, or takes no more for now");
  };
  const started = [...parts.values()].map((part) => ({
    part,
    // Known as slow: its part starts, and the job does not wait for it.
    slow: part.state.slowUntil > Date.now(),
    ended: sendPart(part)
      .catch((err: unknown) => {
        part.error = err;
        if (part.apart) log.warn({ err }, "operator alerts to one push service stopped");
      })
      .finally(() => (part.over = true)),
  }));
  const all = Promise.all(started.filter((x) => !run || !x.slow).map((x) => x.ended));
  let timer: NodeJS.Timeout | undefined;
  await (run ? Promise.race([all, new Promise((ok) => (timer = setTimeout(ok, JOB_WAIT_MS)))]) : all);
  clearTimeout(timer);
  const apart = started.map((x) => x.part).filter((part) => !part.over);
  if (run && apart.length) {
    // They go on once the computers left are noted; not at all when another attempt has the job, or the note fails.
    const rest = apart.flatMap((part) => part.to.slice(Math.max(part.at, part.noted)).map(({ d }) => d.id));
    const noted = rest.length ? noteTold(sql, run, rest) : Promise.resolve(true);
    for (const part of apart) {
      part.apart = noted.catch(() => false);
      part.state.slowUntil = Date.now() + SLOW_MS;
    }
    await noted;
  }
  if (kept) log.warn({ computers: kept }, "operator alerts not sent to some computers: they were registered with a key pair, or saved under a SECRET_KEY, this server does not have (the former key goes in SECRET_KEY_PREVIOUS); they are kept");
  const failed = started.find((x) => x.part.over && x.part.error !== undefined);
  if (failed) throw failed.part.error;
  return sent;
}

/** The devices of these people whose console sign-in still lasts; `failing`: something was sent there and nothing ever arrived. */
export async function liveDevices(sql: Tx, tenantId: string, users: string[], idleMinutes: number): Promise<(DeviceRow & { user_id: string; failing?: boolean })[]> {
  if (!users.length) return [];
  return sql<(DeviceRow & { user_id: string; failing?: boolean })[]>`
    SELECT d.id, d.subscription, d.language, d.created_at, d.user_id, d.tenant_id || ':' || d.user_id AS who,
      d.last_sent_at IS NULL AND d.failures > 0 AS failing
    FROM operator_push_devices d
    JOIN console_sessions s ON s.token_hash = d.session_hash AND s.user_id = d.user_id
    JOIN tenants t ON t.id = d.tenant_id AND t.status = 'active'
    WHERE d.tenant_id = ${tenantId} AND d.user_id = ANY(${users}) AND s.expires_at > now()
      AND (s.carrier = 'bearer' OR ${idleMinutes} = 0 OR s.last_seen_at > now() - make_interval(mins => ${idleMinutes}))
    ORDER BY d.id`;
}

/** Of these computers, those that no newer alert of the same request told: one that waited for its next try adds nothing to it. */
async function notToldSince(sql: Sql, job: AlertJob, devices: (DeviceRow & { user_id: string })[]): Promise<(DeviceRow & { user_id: string })[]> {
  const { at, conversationId } = job.payload;
  if (typeof at !== "string" || !devices.length) return devices;
  const newer = await sql<{ told: unknown }[]>`
    SELECT payload->'told' AS told FROM jobs
    WHERE tenant_id = ${job.tenant_id} AND type = 'operator_alert' AND created_at > now() - interval '1 hour'
      AND payload->>'conversationId' = ${String(conversationId)} AND payload->>'at' > ${at}`;
  const told = new Set(newer.flatMap((j) => (Array.isArray(j.told) ? (j.told as unknown[]) : [])));
  return devices.filter((d) => !told.has(d.id));
}

/** The people note `noteId` names who may answer the request now; nobody once the note is deleted. */
const mentionedIn = async (sql: Tx, conv: AlertConversation, noteId: string): Promise<string[]> => {
  const named = await sql<{ user_id: string }[]>`
    SELECT m.user_id FROM note_mentions m JOIN conversation_notes n ON n.tenant_id = m.tenant_id AND n.id = m.note_id
    WHERE n.tenant_id = ${conv.tenant_id} AND n.conversation_id = ${conv.id} AND n.id = ${noteId}`;
  const may = named.length ? new Set(await eligibleUsers(sql, conv)) : new Set<string>();
  return named.map((r) => r.user_id).filter((id) => may.has(id));
};

/**
 * The `operator_alert` job: checks again that the alert still holds (a request still in the Inbox's waiting list, as it
 * was queued; a request still handled by a person; one passed still with that person, and for `unopened` not yet opened;
 * one that left somebody still not theirs; a note not deleted), finds who gets it and sends it to their computers, at most once to
 * each (pushToDevices). It fails when the database did not answer, and is left to another server when this one cannot
 * read the key pair. Too old by then, it is given up, saying so; tried again, it passes over the computers a newer alert
 * of the same request told meanwhile.
 */
export async function deliverOperatorAlert(deps: AlertDeps, job: AlertJob): Promise<number> {
  const { sql } = deps;
  const p = job.payload as { kind?: AlertKind; conversationId?: string; at?: string; entry?: string; except?: string; messageAt?: string; messageId?: string; to?: string; from?: string; noteId?: string };
  if (!p.kind || !KINDS.includes(p.kind) || !p.conversationId) return 0;
  type Row = AlertConversation & RequestColumns & Pick<ConversationRow, "assignee_key_id" | "assigned_at" | "handoff_at" | "handoff_released_at" | "handoff_resolved_at" | "handoff_notified_at" | "assignment_rev"> & { waiting: boolean; site: string };
  /** The conversation now, while the alert still holds; and the computers that may get it now. */
  const holding = async (): Promise<Row | null> => {
    const [conv] = await sql<Row[]>`
      SELECT c.*, w.name AS site FROM (
        SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, assignee_key_id, assigned_at, handoff_at, handoff_released_at, handoff_resolved_at, handoff_notified_at, assignment_rev,
          (${sql.unsafe(INBOX_WAITING)}) AS waiting, ${sql.unsafe(requestColumns("conversations"))} FROM conversations
        WHERE tenant_id = ${job.tenant_id} AND id = ${p.conversationId!}
      ) c JOIN widgets w ON w.id = c.widget_id`;
    if (!conv) return null;
    if ((p.kind === "passed" || p.kind === "unopened") && (conv.mode !== "human" || assignmentOf(conv as never) !== p.entry)) return null;
    if (p.kind === "unopened" && (!conv.passed || conv.passed.opened)) return null;
    if (p.kind === "taken" && (!p.to || conv.assignee_id === p.to)) return null;
    if (p.kind === "request" && (!conv.waiting || (p.entry !== undefined && assignmentOf(conv as never) !== p.entry))) return null;
    if (p.kind === "message" && conv.mode !== "human") return null;
    return conv;
  };
  // A message already shown to a person (their console's read position reached it, to the millisecond, as the console
  // reads times) is not alerted to them; a request's alert goes as it is (reading a message is not taking the request).
  const messageAt = p.kind === "message" && typeof p.messageAt === "string" && !Number.isNaN(Date.parse(p.messageAt)) ? new Date(p.messageAt) : null;
  const notRead = async (users: string[]) => {
    if (!messageAt || !users.length) return users;
    const read = await sql<{ user_id: string }[]>`
      SELECT user_id FROM operator_reads WHERE conversation_id = ${p.conversationId!} AND user_id = ANY(${users}) AND read_at >= ${messageAt}`;
    const seen = new Set(read.map((r) => r.user_id));
    return users.filter((u) => !seen.has(u));
  };
  const recipients = async (conv: Row): Promise<string[]> => {
    if (p.kind === "taken") return eligibleUsers(sql, conv, { user: p.to! });
    if (p.kind === "mention") return mentionedIn(sql, conv, p.noteId ?? "");
    if (p.kind !== "unopened") return alertRecipients(sql, conv);
    // As if it waited: those who may take it, and whoever passed it on; not the person who has it, told when it came.
    const others = await alertRecipients(sql, { ...conv, mode: "assistant" });
    const sender = p.from ? await eligibleUsers(sql, conv, { user: p.from }) : [];
    return [...new Set([...others, ...sender])].filter((u) => u !== conv.assignee_id);
  };
  const reachable = async (conv: Row) =>
    meantFor(job, await liveDevices(sql, conv.tenant_id, await notRead((await recipients(conv)).filter((u) => u !== p.except)), deps.cfg.CONSOLE_IDLE_MINUTES));
  const conv = await holding();
  if (!conv) return 0;
  let devices = await reachable(conv);
  if ((job.attempts ?? 1) > 1 || onlyOf(job)) devices = await notToldSince(sql, job, devices);
  if (!devices.length) return 0;
  // Still somebody to tell, and too late to help: said, as nobody is told any more.
  if (p.at && Date.now() - Date.parse(p.at) > STALE_MS) {
    alertGivenUp(deps.log, job, `older than ${STALE_MS / 60_000} minutes`, { computers: devices.length });
    return 0;
  }
  // After the request: one already taken or ended closes the job quietly, also where the key pair cannot be read.
  const keys = await pushKeys(deps, { toSend: true });
  if (!keys) return 0;
  if (p.kind === "message") {
    const now = Date.now();
    for (const [k, at] of lastMessageAlert) if (now - at > MESSAGE_QUIET_MS) lastMessageAlert.delete(k);
    devices = devices.filter((d) => !lastMessageAlert.has(`${d.id}:${conv.id}`));
    for (const d of devices) lastMessageAlert.set(`${d.id}:${conv.id}`, now);
  }
  if (!devices.length) return 0;
  const still = async () => {
    const now = await holding();
    return new Set(now ? (await reachable(now)).map((d) => d.id) : []);
  };
  try {
    const event =
      p.kind === "request" ? requestEvent(conv, assignmentOf(conv as never))
      : p.kind === "message" ? p.messageId && `message:${p.messageId}`
      : p.kind === "mention" ? `mention:${p.noteId}`
      : `${p.kind}:${conv.id}:${assignmentOf(conv as never)}`;
    return await pushToDevices(deps, keys, devices, (language) => alertPayload(p.kind!, language, conv.site, conv.id, event, conv.request_number, conv.mode === "human"), still, job);
  } catch (err) {
    // Some were not told: the visitor's next message alerts them.
    for (const d of devices) lastMessageAlert.delete(`${d.id}:${conv.id}`);
    throw err;
  }
}
