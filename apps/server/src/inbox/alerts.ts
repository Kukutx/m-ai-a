/**
 * Alerts to the people who answer requests (1.0.55): a new request for a person, and a visitor's new message in a
 * request a person handles, on each computer where that person turned alerts on, also while the console is closed
 * (Web Push through the browser's own push service). Off until a person turns them on, per computer.
 *
 * What an alert says: «New request» or «New message in a request» and the site's or channel's name, never a visitor's
 * words (a notification can show on a locked or shared screen), and which request it opens. The words travel encrypted
 * to the browser (RFC 8291): the push service sees when an alert goes to which computer, its size and an opaque tag
 * per request and computer, never the words or the request.
 *
 * Who gets one: alertRecipients. Which computers: those whose console sign-in still lasts (a row of
 * operator_push_devices goes with its sign-in: signing out, the sign-in ending, the person removed). Each alert is a
 * job of the queue, sent by one instance; a computer the push service no longer knows (404, 410) is forgotten, and an
 * alert older than a few minutes is dropped. What this server cannot read, saved under a SECRET_KEY it does not have, is
 * kept: a rotation half done, or an instance still on the former key, forgets no computer.
 */
import { createECDH, createHmac } from "node:crypto";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { assignmentOf, INBOX_WAITING, type ConversationRow } from "../db/store.js";
import { enqueueJob, held, type JobRow } from "../knowledge/jobs.js";
import { guardedFetch } from "../knowledge/safeFetch.js";
import { eligible, eligibleUsers } from "./eligible.js";
import { decrypt, encrypt, isCurrent } from "../lib/crypto.js";
import { isUnreadable } from "../lib/storedSecrets.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type AlertKind = "request" | "message";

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
      OR NOT EXISTS (
        SELECT 1 FROM console_users u JOIN team_members m ON m.user_id = u.id AND m.tenant_id = c.tenant_id AND m.team_id = c.team_id
        WHERE u.tenant_id = c.tenant_id AND ${eligible(sql, "u", sql`c.widget_id`)}))` as Fragment;

/**
 * Queues the alert about a conversation: a new request, or one handed back to the Inbox's waiting list, or a visitor's
 * message to the person handling it. A request's alert names its place in the list (`entry`, the conversation's
 * assignment as queued): taken, handed back again or closed before it goes, it is not sent. `except`: the person who
 * handed it back. A message's alert names when the message was written (`messageAt`): a person whose console has shown
 * it to them by the time the alert goes is not told (their read position, inbox/reminders.ts). Nothing is queued for an
 * organization where nobody turned alerts on. Never throws: an alert that cannot be queued must not fail the visitor's
 * request.
 */
export async function queueOperatorAlert(
  sql: Tx,
  conv: Pick<AlertConversation, "id" | "tenant_id">,
  kind: AlertKind,
  log: Pick<Logger, "warn">,
  extra: { entry?: string; except?: string; messageAt?: string } = {},
): Promise<void> {
  try {
    const [any] = await sql`SELECT 1 FROM operator_push_devices WHERE tenant_id = ${conv.tenant_id} LIMIT 1`;
    if (!any) return;
    await enqueueJob(sql as Sql, conv.tenant_id, "operator_alert", { kind, conversationId: conv.id, at: new Date().toISOString(), ...extra });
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
 * registers, never on a read. Read each time, as another instance may have changed it. Never logged.
 */
export async function pushKeys(deps: { sql: Sql; cfg: PushConfig; key: Buffer; log: Pick<Logger, "warn"> }, opts: { make?: boolean } = {}): Promise<PushKeys | null> {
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

/** What a notification shows, in the console's three languages: the title by kind; the site's name is the body. */
const WORDS = {
  en: { request: "New request", message: "New message in a request", test: "Test notification", testBody: "Alerts reach this computer." },
  it: { request: "Nuova richiesta", message: "Nuovo messaggio in una richiesta", test: "Notifica di prova", testBody: "Gli avvisi arrivano su questo computer." },
  zh: { request: "新的请求", message: "请求中有新消息", test: "测试通知", testBody: "提醒会显示在这台电脑上。" },
} as const;
export type AlertLanguage = keyof typeof WORDS;
export const alertLanguage = (lang: string | null | undefined): AlertLanguage => (lang && lang in WORDS ? (lang as AlertLanguage) : "en");

/** The notification an alert carries (the payload the browser's worker shows), with no visitor text. */
export interface AlertPayload {
  v: 1;
  kind: AlertKind | "test";
  title: string;
  body: string;
  /** The request it opens; empty for a test. */
  conversationId: string;
  /** The Inbox view it opens in. */
  view: "waiting" | "mine";
}

export function alertPayload(kind: AlertKind | "test", language: AlertLanguage, site: string, conversationId = ""): AlertPayload {
  const w = WORDS[language];
  if (kind === "test") return { v: 1, kind, title: w.test, body: w.testBody, conversationId: "", view: "waiting" };
  return { v: 1, kind, title: w[kind], body: site, conversationId, view: kind === "message" ? "mine" : "waiting" };
}

/** Sends one notification and answers with the push service's status, 0 when it gave none within `timeoutMs`. */
export type PushSender = (subscription: BrowserSubscription, payload: AlertPayload, keys: PushKeys, timeoutMs: number) => Promise<number>;

/** How long one push service may take to answer for one computer. */
const SEND_TIMEOUT_MS = 5_000;
/** How long one alert may take in all, whatever its computers and their push services: the next alerts wait for it. */
const ALERT_TIME_MS = 20_000;

/**
 * Sends one notification: encrypted for the browser (aes128gcm), signed with the server's pair, kept by the push
 * service for 5 minutes at most (an alert later than that helps nobody), one per request at a time (`Topic`, an
 * opaque tag keyed by the computer's own secret, so the push service cannot tell the request nor match it across
 * computers). The push service's status, or 0 when it could not be reached. No redirect is followed; nothing of the
 * address or the answer is logged.
 */
export const pushSender = (allowPrivate: boolean): PushSender => {
  // The same address checks as the server's other outgoing calls (private networks refused unless allowed), at connect time.
  const fetchGuarded = guardedFetch(allowPrivate);
  return (subscription, payload, keys, timeoutMs) => sendPush(subscription, payload, keys, timeoutMs, fetchGuarded);
};

/** `Topic` (RFC 8030: at most 32 characters of base64url): the same for one request on one computer, opaque to the push service. */
export const alertTopic = (subscription: BrowserSubscription, conversationId: string): string =>
  createHmac("sha256", subscription.keys.auth).update(conversationId).digest("base64url").slice(0, 32);

async function sendPush(subscription: BrowserSubscription, payload: AlertPayload, keys: PushKeys, timeoutMs: number, fetchGuarded: typeof fetch): Promise<number> {
  try {
    const details = generateRequestDetails(subscription, JSON.stringify(payload), {
      vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 300,
      urgency: "high",
      ...(payload.conversationId ? { topic: alertTopic(subscription, payload.conversationId) } : {}),
    });
    const res = await fetchGuarded(details.endpoint, {
      method: "POST",
      redirect: "error",
      headers: details.headers as Record<string, string>,
      body: details.body ? new Uint8Array(details.body) : null,
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => {});
    return res.status;
  } catch {
    return 0;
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
 * stored is no subscription.
 */
export function reachOf(key: Buffer, stored: string, keys: PushKeys): { to: BrowserSubscription; keys: PushKeys } | "kept" | "lost" {
  if (isUnreadable(key, stored)) return "kept";
  let s: StoredSubscription;
  try {
    s = JSON.parse(decrypt(key, stored)) as StoredSubscription;
  } catch {
    return "lost";
  }
  if (typeof s?.endpoint !== "string" || typeof s.keys?.p256dh !== "string" || typeof s.keys.auth !== "string") return "lost";
  const { earlier = [], ...used } = keys;
  // Registered before 1.0.56: with the first pair there was.
  const pair = s.pair === undefined ? (earlier.at(-1) ?? used) : [used, ...earlier].find((p) => p.publicKey === s.pair);
  return pair ? { to: { endpoint: s.endpoint, keys: s.keys }, keys: { ...pair, subject: keys.subject } } : "kept";
}

/** Failed sends in a row after which a computer is forgotten (it turns alerts on again by opening the console). */
const MAX_FAILURES = 10;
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
}

export interface DeviceRow {
  id: string;
  subscription: string;
  language: string;
  /** When it was registered. */
  created_at?: Date;
}

/** The job of an alert. As the queue claims it, with its id and attempt: what it told is noted in its row. */
export type AlertJob = Pick<JobRow, "tenant_id" | "payload"> & Partial<Pick<JobRow, "id" | "attempts">>;

/**
 * Notes in the job's row the computers about to be told (their ids only), before anything is sent to them: whatever
 * stops this attempt, the next one passes over them. False when this attempt no longer holds the job (a later one has
 * it): it sends no more.
 */
async function noteTold(sql: Sql, job: Pick<JobRow, "id" | "attempts">, ids: string[]): Promise<boolean> {
  const noted = await sql`
    UPDATE jobs SET payload = jsonb_set(payload, '{told}', coalesce(payload->'told', '[]'::jsonb) || ${sql.json(ids)}::jsonb)
    WHERE ${held(sql, job)} RETURNING id`;
  return noted.length > 0;
}

/** Computers of one push service sent to at once; before each such batch, who may still get the alert is read again. */
const SEND_BATCH = 8;

/** The push service of an address: a browser's own by its entry in PUSH_SERVICE_HOSTS (one service, many hosts), else its host. */
const serviceOf = (endpoint: string): string => {
  const { hostname, host } = new URL(endpoint);
  return PUSH_SERVICE_HOSTS.find((n) => (n.startsWith("*.") ? hostname.endsWith(n.slice(1)) : hostname === n)) ?? host;
};

/**
 * Sends one notification to each device and keeps the list right: a sent one notes the time; a computer the push
 * service no longer knows (404, 410) or that refuses this server's pair (401, 403: the pair changed) is forgotten;
 * other failures count, and the computer is forgotten after MAX_FAILURES in a row. One this server cannot reach for now
 * (reachOf) is kept. Returns how many were sent.
 * `still`: the devices that may still get it, read again before each batch of SEND_BATCH (a person's access, sign-in
 * or registration changed while slow push services were answering); the others are skipped.
 * The push services are sent to side by side, so a slow one holds back its own computers only; one that answered nothing
 * for SEND_BATCH computers in a row gets no more of this alert, and nothing starts after ALERT_TIME_MS. What is left out
 * then is counted in the log: the console says the same alert in its open tabs, and an alert this late helps nobody.
 * `job`: the alert's job. It may run again after a failure (the database did not answer): each computer gets the alert
 * at most once over all its attempts (noteTold), and an attempt that fails for one push service still ends the others.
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
  const run = job?.id !== undefined && job.attempts !== undefined ? { id: job.id, attempts: job.attempts } : null;
  const told = new Set(run && Array.isArray(job?.payload.told) ? (job.payload.told as unknown[]) : []);
  // Some were told by an earlier attempt: a computer registered since the event may be one of them, signed in anew under
  // another id. It is passed over: its console is open, and shows the request.
  const since = told.size ? Date.parse(String(job?.payload.at ?? job?.payload.due)) : NaN;
  const toldBefore = (d: DeviceRow) => told.has(d.id) || (d.created_at !== undefined && d.created_at.getTime() > since);
  const until = Date.now() + (deps.alertTimeMs ?? ALERT_TIME_MS);
  const left = () => Math.min(SEND_TIMEOUT_MS, until - Date.now());
  const send = deps.send ?? pushSender(deps.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS);
  let sent = 0;
  let kept = 0;
  let leftOut = 0;
  const services = new Map<string, { d: DeviceRow; to: BrowserSubscription; keys: PushKeys }[]>();
  for (const d of devices) {
    const reach = reachOf(deps.key, d.subscription, keys);
    if (reach === "kept") kept++;
    else if (reach === "lost" || !pushEndpointAllowed(reach.to.endpoint, deps.cfg)) await sql`DELETE FROM operator_push_devices WHERE id = ${d.id}`;
    else if (!toldBefore(d)) {
      const service = serviceOf(reach.to.endpoint);
      services.set(service, [...(services.get(service) ?? []), { d, ...reach }]);
    }
  }
  const one = async ({ d, to, keys }: { d: DeviceRow; to: BrowserSubscription; keys: PushKeys }): Promise<number> => {
    const status = await send(to, payloadOf(alertLanguage(d.language)), keys, Math.max(1, left()));
    const ok = status >= 200 && status < 300;
    if (ok) sent++;
    else if (![401, 403, 404, 410].includes(status)) log.warn({ status }, "an operator alert was not accepted by the push service");
    // The alert has gone, or not: a database that does not take the note of it does not stop the other computers.
    try {
      if (ok) await sql`UPDATE operator_push_devices SET last_sent_at = now(), failures = 0 WHERE id = ${d.id}`;
      else if ([401, 403, 404, 410].includes(status)) await sql`DELETE FROM operator_push_devices WHERE id = ${d.id}`;
      else {
        await sql`UPDATE operator_push_devices SET failures = failures + 1 WHERE id = ${d.id}`;
        await sql`DELETE FROM operator_push_devices WHERE id = ${d.id} AND failures >= ${MAX_FAILURES}`;
      }
    } catch (err) {
      log.warn({ err }, "the result of an operator alert could not be noted");
    }
    return status;
  };
  const ended = await Promise.allSettled(
    [...services.values()].map(async (to) => {
      let silent = 0;
      for (let i = 0; i < to.length; i += SEND_BATCH) {
        let batch = to.slice(i, i + SEND_BATCH);
        if (still) {
          const now = await still();
          batch = batch.filter(({ d }) => now.has(d.id));
        }
        if (left() <= 0) {
          leftOut += to.length - i;
          return;
        }
        if (run && batch.length && !(await noteTold(sql, run, batch.map(({ d }) => d.id)))) return;
        const statuses = await Promise.all(batch.map(one));
        // No answer at all for so many: the service is down or out of reach, and the next batch would wait as long.
        silent = statuses.some((status) => status !== 0) ? 0 : silent + statuses.length;
        if (silent >= SEND_BATCH) {
          leftOut += Math.max(0, to.length - i - SEND_BATCH);
          return;
        }
      }
    }),
  );
  if (kept) log.warn({ computers: kept }, "operator alerts not sent to some computers: they were registered with a key pair, or saved under a SECRET_KEY, this server does not have (the former key goes in SECRET_KEY_PREVIOUS); they are kept");
  if (leftOut) log.warn({ computers: leftOut }, "operator alerts not sent to some computers: their push service did not answer in time");
  const failed = ended.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return sent;
}

/** The devices of these people whose console sign-in still lasts. */
export async function liveDevices(sql: Tx, tenantId: string, users: string[], idleMinutes: number): Promise<(DeviceRow & { user_id: string })[]> {
  if (!users.length) return [];
  return sql<(DeviceRow & { user_id: string })[]>`
    SELECT d.id, d.subscription, d.language, d.created_at, d.user_id FROM operator_push_devices d
    JOIN console_sessions s ON s.token_hash = d.session_hash AND s.user_id = d.user_id
    JOIN tenants t ON t.id = d.tenant_id AND t.status = 'active'
    WHERE d.tenant_id = ${tenantId} AND d.user_id = ANY(${users}) AND s.expires_at > now()
      AND (s.carrier = 'bearer' OR ${idleMinutes} = 0 OR s.last_seen_at > now() - make_interval(mins => ${idleMinutes}))
    ORDER BY d.id`;
}

/**
 * The `operator_alert` job: checks again that the alert still holds (a request still in the Inbox's waiting list, as it
 * was queued; a request still handled by a person), finds who gets it and sends it to their computers. Safe to run
 * again after a failure: a computer gets it at most once (pushToDevices); a send the push service did not take is not
 * tried again.
 */
export async function deliverOperatorAlert(deps: AlertDeps, job: AlertJob): Promise<number> {
  const { sql } = deps;
  const p = job.payload as { kind?: AlertKind; conversationId?: string; at?: string; entry?: string; except?: string; messageAt?: string };
  if ((p.kind !== "request" && p.kind !== "message") || !p.conversationId) return 0;
  if (p.at && Date.now() - Date.parse(p.at) > STALE_MS) return 0;
  const keys = await pushKeys(deps);
  if (!keys) return 0;
  type Row = AlertConversation & Pick<ConversationRow, "assignee_key_id" | "assigned_at" | "handoff_at" | "handoff_released_at" | "handoff_resolved_at" | "assignment_rev"> & { waiting: boolean; site: string };
  /** The conversation now, while the alert still holds; and the computers that may get it now. */
  const holding = async (): Promise<Row | null> => {
    const [conv] = await sql<Row[]>`
      SELECT c.*, w.name AS site FROM (
        SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, assignee_key_id, assigned_at, handoff_at, handoff_released_at, handoff_resolved_at, assignment_rev,
          (${sql.unsafe(INBOX_WAITING)}) AS waiting FROM conversations
        WHERE tenant_id = ${job.tenant_id} AND id = ${p.conversationId!}
      ) c JOIN widgets w ON w.id = c.widget_id`;
    if (!conv) return null;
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
  const reachable = async (conv: Row) =>
    liveDevices(sql, conv.tenant_id, await notRead((await alertRecipients(sql, conv)).filter((u) => u !== p.except)), deps.cfg.CONSOLE_IDLE_MINUTES);
  const conv = await holding();
  if (!conv) return 0;
  let devices = await reachable(conv);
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
    return await pushToDevices(deps, keys, devices, (language) => alertPayload(p.kind!, language, conv.site, conv.id), still, job);
  } catch (err) {
    // Some were not told: the visitor's next message alerts them, without waiting for this one's next attempt.
    for (const d of devices) lastMessageAlert.delete(`${d.id}:${conv.id}`);
    throw err;
  }
}
