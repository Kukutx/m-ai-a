/**
 * One organisation (tenant) never reaches another's data, over every route that takes an id: the admin API, the
 * widget's API, the channels and the platform API. The routes come from the app's registry (fixtures/routeWalk.ts),
 * not from a list kept by hand, so a route added later is walked too, and the test asks for each new id to be
 * classified.
 *
 * Two organisations, A and B, each with one of everything a route can name. A calls every route with B's ids, with each
 * of its ways in: its console session, its admin key, a visitor of its widget and, where the app has support access, a
 * support session of the provider inside A's console. B's ids go in the path (B's alone, and A's parent with B's
 * child), the query and the body. Each call must:
 * - be refused when the path names B's object: 404 or 403 with a credential made for the route, 401, 403 or 404 with
 *   another one;
 * - answer nothing of B's (no text and no id of B's that the call did not send);
 * - change nothing of B's (every row of B, compared before and after);
 * - leave no row joining A's and B's (an A assistant listing B's source, an A widget on B's assistant).
 * A filter in a query or a body naming B's object answers as for an id that does not exist (an empty list, a 404 or a
 * 400): nothing of B's comes back and nothing of B's changes.
 * The exceptions are listed below, each with its reason (PUBLIC, PLATFORM, REFUSED_BEFORE_LOOKING).
 * Then every route is called as A with A's own ids, which must not be refused: so a 404 above came from the
 * organisation's filter, not from a call that could never work. Needs TEST_DATABASE_URL.
 */
import { createECDH, createHmac, randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { routeRegistry } from "../src/http/define.js";
import { encrypt } from "../src/lib/crypto.js";
import { createMcpServer } from "../src/mcp/servers.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";
import { fillPath, outsideRoutes, routeKey, sampleFor, walkRoutes, withIds, type IdField, type WalkedRoute } from "./fixtures/routeWalk.js";

const DB = process.env.TEST_DATABASE_URL;
const PLATFORM_TOKEN = "platform-token-0123456789abcdefghijklmnop";

/** What a route's id can name. */
type Kind =
  | "assistant" | "widget" | "channelWidget" | "source" | "answersSource" | "document" | "answer" | "suggestion" | "action"
  | "webhook" | "key" | "user" | "passkey" | "topic" | "mcp" | "connection" | "reply" | "eval" | "evalCase" | "evalRun"
  | "playbook" | "conversation" | "channelConversation" | "attachment" | "outgoing" | "run" | "message" | "memory"
  | "team" | "note" | "supportGrant" | "recovery" | "tenant" | "platformObject"
  | "subject" | "version" | "alias";

/** The kind of a path parameter, by the collection before it. */
const OF: Record<string, Kind> = {
  assistants: "assistant", widgets: "widget", sources: "source", documents: "document", answers: "answer", suggestions: "suggestion",
  actions: "action", webhooks: "webhook", keys: "key", users: "user", passkeys: "passkey", topics: "topic", "mcp-servers": "mcp",
  "model-connections": "connection", "saved-replies": "reply", evals: "eval", cases: "evalCase", "eval-runs": "evalRun", playbooks: "playbook",
  conversations: "conversation", attachments: "attachment", outgoing: "outgoing", runs: "run", messages: "message", memories: "memory",
  articles: "document", channels: "channelWidget", subjects: "subject", versions: "version", "model-orders": "alias",
  teams: "team", support: "supportGrant", "support-grants": "supportGrant", tenants: "tenant", operators: "platformObject",
  recoveries: "recovery", notes: "note",
};

/** Routes whose id must be of a narrower kind than its collection says (a channel widget, an answers source). */
const NARROWER: [RegExp, string, Kind][] = [
  [/^\/v1\/admin\/widgets\/\{id\}\/channel/, "id", "channelWidget"],
  [/^\/v1\/admin\/conversations\/\{id\}\/channel/, "id", "channelConversation"],
  [/^\/v1\/admin\/sources\/\{id\}\/answers/, "id", "answersSource"],
  [/^\/v1\/platform\/keys\/\{id\}/, "id", "platformObject"],
];

/**
 * Keys within the caller's own organisation rather than objects of one: B's value names nothing of B's for A, so the
 * call may answer (an empty list, nothing erased) but must answer nothing of B's and change nothing of B's.
 */
const NAMESPACE: Partial<Record<Kind, string>> = {
  subject: "a visitor's id: within the caller's organisation (the same id in two organisations is two visitors)",
  version: "an assistant version's number, within the assistant named before it",
  alias: "a model alias (standard, fast): names an order of the caller's own",
};

/** Kinds that are no organisation's: the provider's own (an operator, a platform key). A made-up id stands for them. */
const NOT_AN_ORGANISATIONS: Partial<Record<Kind, string>> = {
  platformObject: "an operator or a key of the provider's: no organisation's (every /v1/platform route refuses A's credentials)",
};

/** Id-like fields of a query or body, by name (or `METHOD path field`), and what they name. */
const FIELD: Record<string, Kind> = {
  assistantId: "assistant", widgetId: "widget", sourceId: "source", sourceIds: "source", feedSourceId: "source", actionIds: "action",
  mcpServerIds: "mcp", playbookIds: "playbook", documentId: "document", attachmentIds: "attachment", connectionId: "connection", targetId: "assistant", actorId: "user",
  teamId: "team", teamIds: "team", proposedTeamId: "team", fromTeamId: "team", memberIds: "user", mentionIds: "user", userId: "user", messageId: "message", grantId: "supportGrant", tenantId: "tenant",
  "PUT /v1/admin/saved-replies/order ids": "reply",
  "PUT /v1/admin/team-order ids": "team",
  "PUT /v1/admin/sources/{id}/answers id": "answer",
  "POST /v1/admin/me/reads conversationId": "conversation",
  "POST /v1/sessions/end conversationId": "conversation",
  subjectId: "subject",
};

/** Id-like fields that name no object of an organisation, with the reason. */
const NOT_AN_OBJECT: Record<string, string> = {
  anonymousId: "the visitor's own random id, chosen by the widget",
  nextAnonymousId: "the visitor's next random id, chosen by the widget",
  callId: "a tool call of the run named in the path",
  proposalId: "a handoff proposal of the conversation named in the path",
  externalId: "the caller's own key for a document, within the source named in the path",
  clientId: "the identity provider's client id: a setting, not an object of ours",
  templateId: "a product template, the same for every organisation",
  "config.fields.id": "a path into the API's JSON (the field holding an item's id), not an id",
  "feed.fields.id": "a path into the feed's JSON (the field holding an item's id), not an id",
  "acceptShorterList.id": "the refused list's id, within the source named in the path",
};

/** Path parameters that name nothing of an organisation's, as `METHOD path {param}`, with the reason. */
const NOT_AN_OBJECT_IN_PATH: Record<string, string> = {
  "GET /auth/frame/{slot} {slot}": "a place in the installation's console frame (the background, a logo): one of a few fixed names, the same for every organisation",
};

// ------------------------------------------------------------------ the exceptions, each with its reason

/**
 * Public routes: called without a credential, by a widget on a site or by a messaging provider, so they cannot answer
 * 401 or 404 for want of an organisation. Each refuses another organisation's widget in its own way (the site, the
 * provider's signature): called from A's site, with A's signature and with each of A's credentials, B's widget must
 * answer 4xx and nothing of B's. A public route that takes an organisation's id and is missing here fails the test.
 */
const PUBLIC: Record<string, string> = {
  "GET /v1/widgets/{widgetId}/config": "a widget's settings, given only to the sites the widget allows",
  "GET /v1/widgets/{widgetId}/logo": "a widget's icon, given only to the sites the widget allows",
  "POST /v1/sessions": "starts a visitor's session, only from a site the widget allows",
  "POST /v1/sessions/end": "ends an anonymous id, only from a site the widget allows and for a conversation of that id",
  "GET /v1/channels/{widgetId}/webhook": "a messaging provider's handshake, answered only to the channel's own verification",
  "POST /v1/channels/{widgetId}/webhook": "a messaging provider's messages, taken only with the channel's own signature",
};

/**
 * The platform API (/v1/platform/*) reaches every organisation by design, for the provider's operators and the
 * installation's platform token; who among them may call which route is checked by the platform tests. A's
 * credentials are refused on every one of its routes (401, 403 or 404), with B's ids, and nothing of B's comes back.
 */
const PLATFORM = /^\/v1\/platform\//;

/**
 * Refusals that come before any object is looked up, by their reason, each with why: still a refusal of B's object,
 * with nothing of B's read.
 */
const REFUSED_BEFORE_LOOKING: Record<string, string> = {
  not_a_user: "an admin key has no account of its own: the routes of the caller's own account (/v1/admin/me/…) refuse it with 400",
};

/**
 * Routes whose call as A with A's own ids is not made, with the reason: the attack is refused before what they do.
 * Each still has its attack checked above.
 */
const NO_CONTROL: Record<string, string> = {
  "POST /v1/admin/actions/{id}/test": "calls the action's address",
  "POST /v1/admin/webhooks/{id}/test": "calls the webhook's address",
  "POST /v1/admin/mcp-servers/{id}/refresh": "calls the MCP server",
  "POST /v1/admin/mcp-servers/{id}/test": "calls the MCP server",
  "POST /v1/admin/mcp-servers/{id}/approve": "calls the MCP server for the tools it approves",
  "POST /v1/admin/widgets/{id}/channel/register": "calls the provider",
  "POST /v1/admin/widgets/{id}/channel/check": "calls the provider",
  "POST /v1/admin/sources/{id}/left-out": "takes A's document out of the answers and the help center, whose routes then miss it (covered in leftOut.test.ts)",
  "POST /v1/runs/{id}/tool-results": "needs a question waiting for the visitor's answer (covered in agent.test.ts and mcpApproval.test.ts)",
  "POST /v1/conversations/{id}/close-identity": "A's visitor is signed in, whose id is never closed (403; covered in closedIdentity.test.ts)",
  "POST /v1/conversations/{id}/revoke-identity": "A's visitor is signed in, whose id is never ended (403; covered in closedIdentity.test.ts)",
  "POST /v1/sessions/end": "ends an anonymous id of a conversation of that id; A's visitor is signed in, so A has none (covered in closedIdentity.test.ts)",
};

/**
 * Tables that record the calls an organisation made, with the ids it sent: A's record of a call naming B's id holds
 * what A sent, nothing of B's.
 */
const RECORDS_OF_CALLS = new Set(["audit_log"]);

/** The key each side's visitor asked their question with: the same, so B's conversation has a question by the key A names. */
const QUESTION_KEY = "question-of-the-visitor";

/** Bodies for routes whose schema the generator cannot fill. */
const BODY: Record<string, unknown> = {
  "POST /v1/conversations/{id}/runs/cancel": { idempotencyKey: QUESTION_KEY },
  "POST /v1/conversations/{id}/handoff/contact": { email: "visitor@example.com" },
  "POST /v1/admin/widgets/{id}/channel/simulate": { from: "+390000000001", text: "Hello" },
  // Exactly one of a page (by either id) and a folder.
  "POST /v1/admin/sources/{id}/left-out": { documentId: "x" },
  "POST /v1/admin/conversations/{id}/transfer": { teamId: null },
};
/** Fields of which a body holds exactly one: each is tried alone, or the call would be refused for the other. */
const ONE_OF: Record<string, string[]> = { "POST /v1/admin/conversations/{id}/transfer": ["teamId", "userId"] };
const QUERY: Record<string, Record<string, string>> = {
  "GET /v1/admin/usage/export": { from: "2026-01-01", to: "2026-01-31" },
};

/** Support access, where the app has it: an operator asks, an owner approves, the operator enters the console. */
const SUPPORT = {
  ask: "POST /v1/platform/tenants/{id}/support-grants",
  approve: "POST /v1/admin/support/{id}/approve",
  enter: "POST /v1/platform/support-grants/{id}/enter",
};

/** A one-pixel image, the file a visitor sends. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const hasRoute = (key: string) => routeRegistry().some((r) => routeKey(r) === key);

type Ids = Partial<Record<Exclude<Kind, "version" | "alias" | "tenant" | "platformObject">, string>>;

interface Side {
  name: "A" | "B";
  tenantId: string;
  marker: string;
  origin: string;
  ip: string;
  owner: { id: string; token: string };
  /** The organisation's admin key. */
  key: string;
  visitor: string;
  channelSecret: string;
  ids: Ids;
}

/** One of A's ways in, and the routes it is made for. */
interface Cred {
  name: string;
  token: string;
  for: "admin" | "session";
}

type Call = { status: number; text: string };

/** ISOLATION_REPORT=<file> writes each call made and its status there (to read what the walk covered). */
const report = (line: string) => {
  if (process.env.ISOLATION_REPORT) appendFileSync(process.env.ISOLATION_REPORT, `${line}\n`);
};

describe.skipIf(!DB)("one tenant never reaches another (postgres)", () => {
  let c: ConsoleApp;
  let A: Side;
  let B: Side;
  let creds: Cred[];
  let routes: WalkedRoute[];
  let tables: { name: string; tenant: boolean }[];
  let aIds: RegExp;
  let bIds: string[];

  async function send(as: Side, who: "admin" | "visitor" | "none" | Cred, method: string, path: string, opts: { body?: unknown; query?: Record<string, unknown>; headers?: Record<string, string>; raw?: string | Uint8Array } = {}): Promise<Call> {
    const q = opts.query && Object.keys(opts.query).length ? `?${new URLSearchParams(Object.entries(opts.query).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, String(x)]) : [[k, String(v)]])))}` : "";
    const headers: Record<string, string> = { "x-forwarded-for": as.ip, ...opts.headers };
    if (who === "admin") headers.authorization = `Bearer ${as.owner.token}`;
    if (who === "visitor") {
      headers.authorization = `Bearer ${as.visitor}`;
      headers.origin = as.origin;
    }
    if (typeof who === "object") {
      headers.authorization = `Bearer ${who.token}`;
      if (who.for === "session") headers.origin = as.origin;
    }
    const body = opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined);
    if (opts.body !== undefined && !headers["content-type"]) headers["content-type"] = "application/json";
    const controller = new AbortController();
    const r = await c.app.request(`${path}${q}`, { method: method.toUpperCase(), headers, body, signal: controller.signal });
    let text = "";
    if ((r.headers.get("content-type") ?? "").startsWith("text/event-stream") && r.body) {
      // A stream stays open: what it sends in a moment is enough.
      const reader = r.body.getReader();
      const until = Date.now() + 400;
      const dec = new TextDecoder();
      while (Date.now() < until) {
        const next = await Promise.race([reader.read(), new Promise<null>((res) => setTimeout(() => res(null), until - Date.now()))]);
        if (!next || next.done) break;
        text += dec.decode(next.value);
      }
      await reader.cancel().catch(() => {});
      controller.abort();
    } else {
      text = await r.text();
    }
    return { status: r.status, text };
  }

  async function ok<T = any>(as: Side, method: string, path: string, body?: unknown, status = [200, 201, 202]): Promise<T> {
    const r = await send(as, "admin", method, `/v1/admin${path}`, { body });
    expect(status, `${as.name} ${method} ${path}: ${r.text}`).toContain(r.status);
    return (r.text ? JSON.parse(r.text) : null) as T;
  }

  async function until(what: string, check: () => Promise<boolean>, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  /** One of everything a route can name, for one organisation, made as its owner and its visitors do. */
  async function seed(name: "A" | "B", tenantId: string, ownerEmail: string, origin: string, ip: string, key?: string): Promise<Side> {
    const marker = `${name === "A" ? "alfa" : "bravo"}${randomBytes(4).toString("hex")}`;
    const owner = await c.user("owner", ownerEmail, tenantId);
    if (!key) {
      const k = generateAdminKey();
      await insertAdminKey(c.sql, tenantId, `key ${marker}`, k.hash, k.prefix);
      key = k.key;
    }
    const side = { name, tenantId, marker, origin, ip, owner, key, visitor: "", channelSecret: "", ids: {} } as Side;
    const ids = side.ids;
    const M = marker;
    // Ids made here hold no marker: A sends B's ids, and what A sent does not count as B's in an answer.
    const made = (prefix: string) => `${prefix}_${randomBytes(6).toString("hex")}`;

    ids.source = (await ok(side, "POST", "/sources", { name: `Guide ${M}`, type: "manual" })).id;
    await ok(side, "PUT", `/sources/${ids.source}/documents`, { title: `Opening hours ${M}`, content: `# Opening hours ${M}\n\nThe office ${M} opens at nine and closes at five.` });
    const docs = await ok(side, "GET", `/sources/${ids.source}/documents`);
    ids.document = (docs.items ?? docs)[0].id;
    ids.answersSource = (await ok(side, "POST", "/sources", { name: `Answers ${M}`, type: "answers" })).id;
    ids.answer = (await ok(side, "PUT", `/sources/${ids.answersSource}/answers`, { question: `When does ${M} open?`, answer: `At nine, ${M}.` })).id;
    ids.action = (await ok(side, "POST", "/actions", { name: "lookup", title: `Lookup ${M}`, description: `Looks up an order of ${M}`, method: "GET", url: `https://api.example.com/${M}` })).id;
    // Stored without connecting: no outbound call.
    ids.mcp = (await createMcpServer(c.sql, c.s.secretsKey, tenantId, { name: "remote", title: `Remote ${M}`, url: `https://mcp.example.com/${M}`, headers: {}, confirm: true, requireUser: false, allowedTools: null, enabled: true })).id;
    ids.playbook = (await ok(side, "POST", "/playbooks", { name: "refund_request", title: `Refunds ${M}`, description: "When a customer asks for money back for an order.", instructions: `1. Ask for the order number of ${M}.` })).id;
    ids.assistant = (
      await ok(side, "POST", "/assistants", {
        name: `Helper ${M}`, instructions: `Be brief, ${M}.`, sourceIds: [ids.source, ids.answersSource], actionIds: [ids.action], playbookIds: [ids.playbook], mcpServerIds: [ids.mcp],
      })
    ).id;
    await ok(side, "PATCH", `/assistants/${ids.assistant}`, { name: `Helper ${M} two` });
    await ok(side, "POST", `/assistants/${ids.assistant}/suggestions`, { text: `Where is the office of ${M}?`, fromVisitor: true });
    // A question suggested from the assistant's verified answers, as their check leaves it.
    ids.suggestion = made("sug");
    await c.sql`INSERT INTO suggestion_items (id, tenant_id, origin, assistant_id, external_id, language, text, rank)
      VALUES (${ids.suggestion}, ${tenantId}, 'answers', ${ids.assistant}, ${ids.answer}, 'en', ${`When does ${M} open?`}, 1)`;
    // The organisation's logo, shown as the widget's icon (GET /v1/widgets/{id}/logo serves it).
    await ok(side, "PATCH", "/settings", { brand: { logo: `data:image/png;base64,${Buffer.from(PNG).toString("base64")}` } });
    const w = await ok(side, "POST", "/widgets", {
      assistantId: ids.assistant, name: `Site ${M}`, allowedOrigins: [origin], theme: { icon: "brand" }, features: { attachments: true, helpCenter: true, contactForm: true },
    });
    ids.widget = w.widget.id;
    const identitySecret: string = w.identitySecret;
    const cw = await ok(side, "POST", "/widgets", { kind: "channel", assistantId: ids.assistant, name: `Channel ${M}`, defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } });
    ids.channelWidget = cw.widget.id;
    await ok(side, "PUT", `/widgets/${ids.channelWidget}/channel`, { provider: "simulator", settings: { markup: "stars" } });
    await ok(side, "POST", `/widgets/${ids.channelWidget}/resume`);
    side.channelSecret = (await ok(side, "POST", `/widgets/${ids.channelWidget}/channel/reveal`)).generated.secret;
    ids.webhook = (await ok(side, "POST", "/webhooks", { url: `https://hooks.example.com/${M}`, events: ["handoff.requested"] })).webhook.id;
    // A delivery of the webhook, as a failed one is kept (no outbound call): what its deliveries list would show.
    await c.sql`INSERT INTO jobs (id, tenant_id, type, payload, status, attempts, last_error)
      VALUES (${`job_${M}`}, ${tenantId}, 'deliver_webhook', ${c.sql.json({ webhookId: ids.webhook, event: "handoff.requested" } as never)}, 'failed', 3, 'HTTP 500 Internal Server Error')`;
    ids.reply = (await ok(side, "POST", "/saved-replies", { title: `Hello ${M}`, body: `Good morning from ${M}.`, language: "en", personal: false })).id;
    ids.connection = (await ok(side, "POST", "/model-connections", { name: `Gateway ${M}`, provider: "openai-compatible", baseUrl: `https://gateway.example.com/${M}`, model: "m1", enabled: false })).id;
    ids.eval = (await ok(side, "POST", "/evals", { name: `Suite ${M}`, assistantId: ids.assistant })).id;
    await ok(side, "POST", `/evals/${ids.eval}/cases`, { cases: [{ question: `When does ${M} open?` }] });
    const cases = await ok(side, "GET", `/evals/${ids.eval}/cases`);
    ids.evalCase = (cases.items ?? cases)[0].id;
    await ok(side, "POST", `/evals/${ids.eval}/runs`, {});
    ids.evalRun = (await c.sql<{ id: string }[]>`SELECT id FROM eval_runs WHERE tenant_id = ${tenantId}`)[0]!.id;
    await ok(side, "POST", "/insights/topics", { days: 7 });
    ids.topic = (await c.sql<{ id: string }[]>`SELECT id FROM topic_reports WHERE tenant_id = ${tenantId}`)[0]!.id;
    ids.user = (await c.user("agent", `agent-${M}@example.com`, tenantId)).id;
    // Groups of people who answer requests, where the app has them.
    if (hasRoute("POST /v1/admin/teams")) {
      const team = await ok(side, "POST", "/teams", { name: `Office ${M}`, description: `Desk ${M}`, memberIds: [ids.user] });
      ids.team = team.id ?? team.team?.id;
    }
    // A recovery of access the provider started for the owner, waiting to be sent, where the app has them: an owner
    // may cancel it (POST /v1/admin/settings/recoveries/{id}/cancel), an operator may approve or cancel it.
    if (hasRoute("POST /v1/admin/settings/recoveries/{id}/cancel")) {
      ids.recovery = made("rcv");
      await c.sql`INSERT INTO tenant_recoveries (id, tenant_id, email, user_id, reason, ticket, requested_by, approved_by, approved_at, send_after)
        VALUES (${ids.recovery}, ${tenantId}, ${ownerEmail}, ${owner.id}, 'Lost the password', 'T-1', 'Support 1', 'Support 1', now(), now() + interval '1 day')`;
    }
    // Alerts on the owner's computer, where the app has them: what GET /v1/admin/me/alerts lists.
    if (hasRoute("PUT /v1/admin/me/alerts/device")) {
      const b64 = (n: number) => randomBytes(n).toString("base64url");
      await ok(side, "PUT", "/me/alerts/device", { subscription: { endpoint: `https://push.example.com/send/${M}`, keys: { p256dh: createECDH("prime256v1").generateKeys("base64url"), auth: b64(16) } }, language: "en" });
    }
    ids.key = (await ok(side, "GET", "/keys"))[0].id;
    // The owner signs in with a password (a person of the identity provider has no passkeys of ours to manage).
    await c.sql`UPDATE console_users SET password_hash = ${"$argon2id$fixture"} WHERE id = ${owner.id}`;
    ids.passkey = made("pkey");
    await c.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, rp_id, name)
      VALUES (${ids.passkey}, ${owner.id}, ${`cred-${M}`}, ${Buffer.from("key")}, 'console.example.com', ${`Phone ${M}`})`;

    // A visitor: a conversation with a question answered, a file, a fact remembered.
    // Signed in through the site (memories are kept for signed-in visitors only).
    const userToken = await new SignJWT({ sub: `user-${randomBytes(6).toString("hex")}`, exp: Math.floor(Date.now() / 1000) + 3600, name: `Visitor ${M}` })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(identitySecret));
    const sess = await send(side, "none", "POST", "/v1/sessions", { body: { widgetId: ids.widget, userToken }, headers: { origin } });
    expect(sess.status, sess.text).toBe(201);
    side.visitor = JSON.parse(sess.text).token;
    const conv = await send(side, "visitor", "POST", "/v1/conversations", { body: {} });
    expect(conv.status, conv.text).toBe(201);
    ids.conversation = JSON.parse(conv.text).id;
    // A note among colleagues beside it, where the app has them.
    if (hasRoute("POST /v1/admin/conversations/{id}/notes")) ids.note = (await ok(side, "POST", `/conversations/${ids.conversation}/notes`, { content: `Called ${M} back` })).id;
    // A file in the conversation, as an upload leaves it (the extractive model reads none, so it is stored directly).
    ids.attachment = made("att");
    await c.sql`INSERT INTO attachments (id, tenant_id, conversation_id, media_type, name, size, data)
      VALUES (${ids.attachment}, ${tenantId}, ${ids.conversation}, 'image/png', ${`dot-${M}.png`}, ${PNG.byteLength}, ${Buffer.from(PNG)})`;
    const asked = await send(side, "visitor", "POST", `/v1/conversations/${ids.conversation}/runs`, { body: { content: `When does the office ${M} open?`, idempotencyKey: QUESTION_KEY } });
    expect([200, 201, 202], asked.text).toContain(asked.status);
    const run = JSON.parse(asked.text);
    ids.run = run.runId ?? run.run?.id ?? run.id;
    await until(`${name}'s answer`, async () => (await c.sql`SELECT 1 FROM runs WHERE id = ${ids.run!} AND finished_at IS NOT NULL`).length > 0);
    ids.message = (await c.sql<{ id: string }[]>`SELECT assistant_message_id AS id FROM runs WHERE id = ${ids.run!}`)[0]!.id;
    ids.subject = (await c.sql<{ s: string }[]>`SELECT subject_id AS s FROM conversations WHERE id = ${ids.conversation!}`)[0]!.s;
    ids.memory = made("mem");
    await c.sql`INSERT INTO memories (id, tenant_id, subject_id, content, conversation_id) VALUES (${ids.memory}, ${tenantId}, ${ids.subject}, ${`Prefers mornings, ${M}`}, ${ids.conversation!})`;

    // A person on the channel: their thread, conversation and the answer sent to them.
    const raw = JSON.stringify({ messages: [{ id: `m-${M}`, from: "+390000000099", text: `Hello from ${M}` }] });
    const played = await send(side, "none", "POST", `/v1/channels/${ids.channelWidget}/webhook`, { raw, headers: { "content-type": "application/json", "x-simulator-signature": sign(side.channelSecret, raw) } });
    expect(played.status, played.text).toBe(200);
    await until(`${name}'s channel answer`, async () => (await c.sql`SELECT 1 FROM channel_outbound o JOIN channel_threads t ON t.id = o.thread_id WHERE t.widget_id = ${ids.channelWidget!}`).length > 0);
    const [thread] = await c.sql<{ conv: string; out: string }[]>`
      SELECT t.conversation_id AS conv, (SELECT o.id FROM channel_outbound o WHERE o.thread_id = t.id ORDER BY o.id LIMIT 1) AS out
      FROM channel_threads t WHERE t.widget_id = ${ids.channelWidget!}`;
    ids.channelConversation = thread!.conv;
    ids.outgoing = thread!.out;
    await until(`${name}'s channel run`, async () => (await c.sql`SELECT 1 FROM runs WHERE widget_id = ${ids.channelWidget!} AND finished_at IS NULL`).length === 0);

    for (const [k, v] of Object.entries(ids)) expect(v, `${name}'s ${k}`).toBeTruthy();
    // B's marker in an answer is B's data only while A never sends it: no id A may send holds it.
    for (const [k, v] of Object.entries(ids)) expect(v!.includes(M), `${name}'s ${k} holds the marker`).toBe(false);
    return side;
  }

  /**
   * Support access, where the app has it: operators of the provider, each with an authenticator app. A's owner
   * approves a grant per scope and an operator enters A's console with each: those support sessions are A's ways in
   * too. B gets a request of its own, so its grant has an id for A to try.
   */
  async function supportSessions(): Promise<Cred[]> {
    if (!Object.values(SUPPORT).every(hasRoute)) return [];
    // The provider's modules exist only where the app has support access.
    const load = (p: string) => import(/* @vite-ignore */ fileURLToPath(new URL(p, import.meta.url)));
    const { createOperator } = await load("../src/platform/operators.ts");
    const { ensurePlatformOrganization } = await load("../src/platform/organization.ts");
    const platformId: string = (await ensurePlatformOrganization(c.sql)).id;
    let n = 0;
    const operator = async () => {
      const i = ++n;
      const op: { id: string } = await c.sql.begin((tx) => createOperator(tx, platformId, { email: `support-${i}@provider.example.net`, name: `Support ${i}`, role: "support" }));
      const secret = newTotpSecret();
      await c.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(c.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
      const token = (await redeemLoginCode(c.sql, await createLoginCode(c.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
      return async (method: string, path: string, body?: unknown): Promise<{ status: number; text: string; body: any }> => {
        // A code is taken once per step: the step taken last is forgotten first.
        await c.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
        const code = new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
        const r = await c.app.request(path, {
          method,
          headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.30", "x-m-ai-a-code": code, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const text = await r.text();
        return { status: r.status, text, body: text ? JSON.parse(text) : null };
      };
    };
    const ask = async (call: Awaited<ReturnType<typeof operator>>, tenantId: string, scope: string): Promise<string> => {
      const r = await call("POST", `/v1/platform/tenants/${tenantId}/support-grants`, { reason: "Checking how the assistant is set up", ticket: "T-1", scope });
      expect(r.status, r.text).toBe(201);
      return r.body.id;
    };
    const sessions: Cred[] = [];
    for (const scope of ["write", "conversations"]) {
      const call = await operator();
      const grant = await ask(call, A.tenantId, scope);
      await ok(A, "POST", `/support/${grant}/approve`, { scope });
      const entered = await call("POST", `/v1/platform/support-grants/${grant}/enter`);
      expect(entered.status, entered.text).toBe(201);
      sessions.push({ name: `a support session in A's console (${scope})`, token: entered.body.token, for: "admin" });
      A.ids.supportGrant ??= grant;
    }
    B.ids.supportGrant = await ask(await operator(), B.tenantId, "conversations");
    return sessions;
  }

  /** Every row of B (a hash per table) and the tables with rows that join A's and B's, with how many. */
  async function state(): Promise<{ b: Map<string, string>; mixed: Map<string, number> }> {
    const a = aIds.source;
    const b = bIds.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const parts = tables.map(
      (t) =>
        `SELECT '${t.name}' AS t, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text) FILTER (WHERE ${t.tenant ? "x.tenant_id = $1" : "x::text ~ $3 AND x::text !~ $2"}), '')) AS h, ` +
        `${RECORDS_OF_CALLS.has(t.name) ? "0" : "count(*) FILTER (WHERE x::text ~ $2 AND x::text ~ $3)"}::int AS mixed FROM "${t.name}" x`,
    );
    const rows = await c.sql.unsafe<{ t: string; h: string; mixed: number }[]>(parts.join(" UNION ALL "), [B.tenantId, a, b]);
    return { b: new Map(rows.map((r) => [r.t, r.h])), mixed: new Map(rows.filter((r) => r.mixed > 0).map((r) => [r.t, r.mixed])) };
  }

  /** What changed between two states: B's tables changed, and the tables with new rows joining A's and B's. */
  function compare(before: Awaited<ReturnType<typeof state>>, after: Awaited<ReturnType<typeof state>>): { changed: string[]; joined: string[] } {
    const changed = [...after.b].filter(([t, h]) => before.b.get(t) !== h).map(([t]) => t);
    const joined = [...after.mixed].filter(([t, n]) => n > (before.mixed.get(t) ?? 0)).map(([t]) => t);
    // The next call is compared with this one: a failure is reported once, at the call that made it.
    for (const t of changed) before.b.set(t, after.b.get(t)!);
    for (const t of joined) before.mixed.set(t, after.mixed.get(t)!);
    return { changed, joined };
  }

  /** What a route's path parameter names, or why it names nothing of an organisation's. */
  /** What a path parameter names; null when it names nothing of an organisation's (NOT_AN_OBJECT_IN_PATH). */
  function paramKind(r: WalkedRoute, name: string, of: string): Kind | null | undefined {
    if (NOT_AN_OBJECT_IN_PATH[`${r.key} {${name}}`]) return null;
    for (const [re, p, k] of NARROWER) if (re.test(r.path) && p === name) return k;
    return OF[of];
  }
  /** Whether a route names an object of an organisation in its path. */
  const namesAnObject = (r: WalkedRoute) => r.params.some((p) => {
    const k = paramKind(r, p.name, p.of);
    return k ? ofAnOrganisation(k) : false;
  });

  /**
   * What a query or body field names; null when it names nothing of an organisation's (NOT_AN_OBJECT). A name with a
   * word before a known one names the same (`fromTeamId`, `proposedTeamId`: a team), unless listed otherwise.
   */
  function fieldKind(r: WalkedRoute, f: IdField): Kind | null | undefined {
    const place = f.at.join(".");
    const known = /^[a-z]+([A-Z]\w*Ids?)$/.exec(f.name);
    const kind = FIELD[`${r.key} ${place}`] ?? FIELD[place] ?? FIELD[f.name];
    if (kind) return kind;
    if (NOT_AN_OBJECT[place] || NOT_AN_OBJECT[f.name]) return null;
    return known ? FIELD[known[1]!.charAt(0).toLowerCase() + known[1]!.slice(1)] : undefined;
  }

  /** Whether a kind names an object of an organisation (not a key within the caller's own, not the provider's). */
  const ofAnOrganisation = (k: Kind) => !NAMESPACE[k] && !NOT_AN_ORGANISATIONS[k];

  const idOf = (side: Side, k: Kind): string => {
    if (k === "version") return "1";
    if (k === "alias") return "standard";
    if (k === "tenant") return side.tenantId;
    if (k === "platformObject") return "zz_platform_object";
    const id = side.ids[k];
    if (!id) throw new Error(`no ${k} of ${side.name}'s: seed one`);
    return id;
  };

  const who = (r: WalkedRoute): "admin" | "visitor" | "none" => (r.auth === "admin" ? "admin" : r.auth === "session" ? "visitor" : "none");
  const isPlatform = (r: WalkedRoute) => PLATFORM.test(r.path) || r.auth === "platform";

  const bodyOf = (r: WalkedRoute): unknown => (r.key in BODY ? BODY[r.key] : r.spec.body ? sampleFor(r.spec.body) : undefined);
  const queryOf = (r: WalkedRoute): Record<string, unknown> | undefined => (QUERY[r.key] ?? (r.spec.query ? (sampleFor(r.spec.query) as Record<string, unknown>) : undefined)) ?? undefined;

  /** The credentials made for a route: A's admin ones for the admin API, A's visitor for the widget's. */
  const credsFor = (r: WalkedRoute): Cred[] => creds.filter((x) => x.for === r.auth);

  /**
   * A refusal of B's object: 404 or 403 with a credential made for the route, 401 too with another; any 4xx on a public
   * route; a 400 for one of the reasons in REFUSED_BEFORE_LOOKING.
   */
  const refused = (r: WalkedRoute, cred: Cred, res: Call): boolean => {
    if (r.auth === "none") return res.status >= 400 && res.status < 500;
    if (res.status === 400) return Object.keys(REFUSED_BEFORE_LOOKING).some((reason) => res.text.includes(`"reason":"${reason}"`));
    return cred.for === r.auth ? res.status === 404 || res.status === 403 : res.status === 401 || res.status === 403 || res.status === 404;
  };

  /** Everything A sent so far: A's own record of its calls (the audit log) may show it back. */
  let sentByA = "";

  /** B's data in an answer: B's marker, or one of B's ids that A did not send itself. */
  function leaks(text: string, sent: string): string[] {
    sentByA += ` ${sent}`;
    return [B.marker, ...bIds].filter((x) => text.includes(x) && !sentByA.includes(x)).map((x) => {
      const at = text.indexOf(x);
      return `${x} in «…${text.slice(Math.max(0, at - 120), at + x.length + 40)}…»`;
    });
  }

  /** The body and query with each id they hold that names an object filled with `side`'s, so the call works but for its path. */
  function ownIds(r: WalkedRoute, side: Side, body: unknown, query: Record<string, unknown> | undefined): { body: unknown; query: Record<string, unknown> | undefined } {
    const has = (v: unknown, at: string[]): boolean => !at.length || (!!v && typeof v === "object" && !Array.isArray(v) && at[0] !== "*" && has((v as Record<string, unknown>)[at[0]!], at.slice(1)));
    for (const f of r.bodyIds) {
      const k = fieldKind(r, f);
      // Of fields that exclude each other, the one its body has.
      if (ONE_OF[r.key]?.includes(f.name) && !(f.name in ((body ?? {}) as object))) continue;
      if (k && ofAnOrganisation(k) && has(body, f.at)) body = withIds(body, f, [idOf(side, k)]);
    }
    for (const f of r.queryIds) {
      const k = fieldKind(r, f);
      if (k && ofAnOrganisation(k) && query && f.name in query) query = { ...query, [f.name]: idOf(side, k) };
    }
    return { body, query };
  }

  /** A's provider credential on a channel route: the body it signs, and the signature. */
  function channelCall(method: string, id: string): { raw: string | undefined; headers: Record<string, string> } {
    const raw = JSON.stringify({ messages: [{ id, from: "+390000000098", text: "From A" }] });
    return { raw: method === "post" ? raw : undefined, headers: { "content-type": "application/json", "x-simulator-signature": sign(A.channelSecret, raw) } };
  }

  beforeAll(async () => {
    // Support access and the platform API on, where the app has them, so their routes are walked with real ids.
    c = await consoleApp(DB!, {
      RATE_LIMIT_RUNS_PER_MINUTE: "1000", RATE_LIMIT_SESSIONS_PER_HOUR_IP: "100000", RATE_LIMIT_RUNS_PER_HOUR_IP: "100000",
      PLATFORM_ADMIN_TOKEN: PLATFORM_TOKEN, PLATFORM_API: "on", SUPPORT_ACCESS: "true",
    });
    await c.s.bus.listen();
    // The channels' worker answers the people on them while the organisations are made, then stops: nothing of B's
    // moves on its own while A calls.
    c.s.channels!.start({ timing: { quietMs: 100, batchMaxMs: 500, refusedForMs: 300, retryBaseMs: 50, retryMaxMs: 200 } });
    A = await seed("A", c.tenantId, "owner-a@example.com", "https://a.example.com", "198.51.100.10", c.adminKey);
    B = await seed("B", await createTenant(c.sql, "Bravo"), "owner-b@example.org", "https://b.example.org", "198.51.100.20");
    await c.s.channels!.idle();
    await c.s.channels!.stop(1000);
    creds = [
      { name: "A's console session", token: A.owner.token, for: "admin" },
      { name: "A's admin key", token: A.key, for: "admin" },
      { name: "A's visitor", token: A.visitor, for: "session" },
      ...(await supportSessions()),
    ];
    routes = walkRoutes();
    tables = (
      await c.sql<{ name: string; tenant: boolean }[]>`
        SELECT t.table_name AS name, EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = t.table_name AND k.column_name = 'tenant_id') AS tenant
        FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> 'schema_migrations' ORDER BY 1`
    ).map((t) => ({ name: t.name, tenant: t.tenant }));
    // A visitor's id names nothing of B's for A (NAMESPACE): only the ids of B's objects, its key and its people.
    const idList = (s: Side) => [s.tenantId, s.owner.id, s.key, ...Object.entries(s.ids).filter(([k]) => ofAnOrganisation(k as Kind)).map(([, v]) => v!)];
    aIds = new RegExp([A.marker, ...idList(A)].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"));
    bIds = [...new Set(idList(B))];
  }, 180_000);

  afterAll(async () => {
    await c?.close();
  });

  it("classifies every id a route takes, lists every public route that takes one, and walks every route", () => {
    const unclassified: string[] = [];
    const unlisted: string[] = [];
    for (const r of routes) {
      const kinds: (Kind | null | undefined)[] = [];
      for (const p of r.params) {
        const k = paramKind(r, p.name, p.of);
        if (k === undefined) unclassified.push(`${r.key}: {${p.name}}`);
        kinds.push(k);
      }
      for (const f of [...r.queryIds, ...r.bodyIds]) {
        const k = fieldKind(r, f);
        if (k === undefined) unclassified.push(`${r.key}: ${f.at.join(".")}`);
        kinds.push(k);
      }
      if (r.auth === "none" && r.path.startsWith("/v1/") && kinds.some((k) => k && ofAnOrganisation(k)) && !PUBLIC[r.key]) unlisted.push(r.key);
    }
    expect(unclassified, "say what these ids name (OF, FIELD) or why they name nothing of an organisation's (NOT_AN_OBJECT)").toEqual([]);
    expect(unlisted, "public routes taking an organisation's id: list each in PUBLIC with why another organisation's id is refused").toEqual([]);
    // Every route of the admin API, the widget's API, the channels and the platform is declared with route(), so it is walked here.
    expect(outsideRoutes(c.app).filter((k) => /\s\/v1\//.test(k))).toEqual([]);
    for (const key of [...Object.keys(NO_CONTROL), ...Object.keys(PUBLIC)]) expect(routes.some((r) => r.key === key), `${key} no longer exists`).toBe(true);
    for (const key of [...Object.keys(BODY), ...Object.keys(ONE_OF), ...Object.keys(QUERY)]) expect(routes.some((r) => r.key === key), `${key} no longer exists`).toBe(true);
    // Each of A's ways in is walked.
    expect(creds.map((x) => x.name).slice(0, 3)).toEqual(["A's console session", "A's admin key", "A's visitor"]);
  });

  it("refuses every route that names B's object in its path, with each of A's credentials, and answers or changes nothing of B's", async () => {
    const before = await state();
    expect([...before.mixed.keys()], "rows joining A's and B's before the test").toEqual([]);
    const failures: string[] = [];
    let calls = 0;
    for (const r of routes) {
      // Walked with B's ids: every route with a parameter in its path, but those whose every parameter names nothing of an
      // organisation's (NOT_AN_OBJECT_IN_PATH). One of a NAMESPACE kind is walked too: it answers and changes nothing of B's.
      if (isPlatform(r) || !r.params.length || r.params.every((p) => paramKind(r, p.name, p.of) === null)) continue;
      const kinds = r.params.map((p) => paramKind(r, p.name, p.of)!);
      const objects = kinds.filter(ofAnOrganisation).length;
      // B's ids everywhere; then, for a nested route, A's parent with B's child.
      const plans: { label: string; values: Record<string, string> }[] = [];
      plans.push({ label: "B's ids", values: Object.fromEntries(r.params.map((p, i) => [p.name, idOf(B, kinds[i]!)])) });
      for (let i = 1; i < r.params.length; i++) {
        if (!ofAnOrganisation(kinds[i]!)) continue;
        plans.push({ label: `A's ${r.params.slice(0, i).map((p) => p.name).join(", ")} with B's ${r.params[i]!.name}`, values: Object.fromEntries(r.params.map((p, j) => [p.name, idOf(j < i ? A : B, kinds[j]!)])) });
      }
      for (const plan of plans) {
        const path = fillPath(r.path, plan.values);
        const { body, query } = ownIds(r, A, bodyOf(r), queryOf(r));
        for (const cred of creds) {
          let res: Call;
          if (r.path.startsWith("/v1/channels/")) {
            // A's provider credential on B's channel.
            const { raw, headers } = channelCall(r.method, `x-${calls}`);
            res = await send(A, cred, r.method, path, { raw, headers });
          } else {
            // A widget's public routes are called from A's site, which B's widget does not allow.
            res = await send(A, cred, r.method, path, { body, query, headers: { origin: A.origin } });
          }
          calls++;
          const label = `${r.key} (${plan.label}; ${cred.name})`;
          report(`path\t${res.status}\t${label}`);
          const sent = `${path} ${JSON.stringify(body ?? "")} ${JSON.stringify(query ?? "")}`;
          if (objects > 0 && !refused(r, cred, res)) failures.push(`${label}: ${res.status} ${res.text.slice(0, 200)}`);
          else if (res.status >= 500) failures.push(`${label}: ${res.status} ${res.text.slice(0, 200)}`);
          const leaked = leaks(res.text, sent);
          if (leaked.length) failures.push(`${label}: answers B's ${leaked.join(", ")}`);
          const { changed, joined } = compare(before, await state());
          if (changed.length) failures.push(`${label}: changed B's ${changed.join(", ")}`);
          if (joined.length) failures.push(`${label}: ${res.status}, rows joining A's and B's in ${joined.join(", ")}`);
        }
      }
    }
    expect(failures).toEqual([]);
    expect(calls).toBeGreaterThan(300);
  }, 900_000);

  it("refuses A's credentials on every platform route, with B's ids, and answers or changes nothing of B's", async () => {
    const before = await state();
    const failures: string[] = [];
    let calls = 0;
    for (const r of routes) {
      if (!isPlatform(r)) continue;
      const path = fillPath(r.path, Object.fromEntries(r.params.map((p) => [p.name, idOf(B, paramKind(r, p.name, p.of)!)])));
      let body = bodyOf(r);
      let query = queryOf(r);
      for (const f of r.bodyIds) {
        const k = fieldKind(r, f);
        if (k && body !== undefined) body = withIds(body, f, [idOf(B, k)]);
      }
      for (const f of r.queryIds) {
        const k = fieldKind(r, f);
        if (k) query = { ...(query ?? {}), [f.name]: idOf(B, k) };
      }
      for (const cred of creds) {
        // Each call from an address of its own: the platform API slows down an address after a few refused
        // credentials, and its 429 would hide whether the credential was refused.
        const ip = `198.18.${Math.floor(calls / 250)}.${(calls % 250) + 1}`;
        const res = await send(A, cred, r.method, path, { body, query, headers: { "x-forwarded-for": ip } });
        calls++;
        const label = `${r.key} (${cred.name})`;
        report(`platform\t${res.status}\t${label}`);
        if (![401, 403, 404].includes(res.status)) failures.push(`${label}: ${res.status} ${res.text.slice(0, 200)}`);
        const leaked = leaks(res.text, `${path} ${JSON.stringify(body ?? "")} ${JSON.stringify(query ?? "")}`);
        if (leaked.length) failures.push(`${label}: answers B's ${leaked.join(", ")}`);
        const { changed, joined } = compare(before, await state());
        if (changed.length) failures.push(`${label}: changed B's ${changed.join(", ")}`);
        if (joined.length) failures.push(`${label}: ${res.status}, rows joining A's and B's in ${joined.join(", ")}`);
      }
    }
    expect(failures).toEqual([]);
    expect(calls).toBeGreaterThan(10);
  }, 300_000);

  it("takes no id of B's in a query or a body: nothing of B's in the answer, no row joining A's and B's, nothing of B's changed", async () => {
    const before = await state();
    const failures: string[] = [];
    let calls = 0;
    for (const r of routes) {
      if (isPlatform(r)) continue;
      for (const [where, fields] of [["query", r.queryIds], ["body", r.bodyIds]] as const) {
        for (const f of fields) {
          const k = fieldKind(r, f);
          if (!k) continue;
          // Lists get A's id and B's: a check that one of them exists is not enough.
          const ids = f.many ? [idOf(A, k), idOf(B, k)] : [idOf(B, k)];
          const values = Object.fromEntries(r.params.map((p) => [p.name, idOf(A, paramKind(r, p.name, p.of)!)]));
          const path = fillPath(r.path, values);
          let body = bodyOf(r);
          let query = queryOf(r);
          if (where === "body") body = withIds(ONE_OF[r.key]?.includes(f.name) ? {} : (body ?? {}), f, ids);
          else query = { ...(query ?? {}), [f.name]: f.many ? ids : ids[0] };
          // A widget's public routes are called from A's site, which B's widget does not allow.
          for (const as of r.auth === "none" ? (["none"] as const) : credsFor(r)) {
            const res = await send(A, as, r.method, path, { body, query, headers: r.auth === "none" ? { origin: A.origin } : {} });
            calls++;
            const label = `${r.key} ${where} ${f.at.join(".")}${typeof as === "object" ? ` (${as.name})` : ""}`;
            report(`field\t${res.status}\t${label}`);
            const sent = `${path} ${JSON.stringify(body ?? "")} ${JSON.stringify(query ?? "")}`;
            if (res.status >= 500 || (r.auth === "none" && (res.status < 400 || res.status >= 500))) failures.push(`${label}: ${res.status} ${res.text.slice(0, 200)}`);
            const leaked = leaks(res.text, sent);
            if (leaked.length) failures.push(`${label}: answers B's ${leaked.join(", ")}`);
            const { changed, joined } = compare(before, await state());
            if (changed.length) failures.push(`${label}: changed B's ${changed.join(", ")}`);
            if (joined.length) failures.push(`${label}: ${res.status}, rows joining A's and B's in ${joined.join(", ")}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(calls).toBeGreaterThan(40);
  }, 600_000);

  it("lists nothing of B's on any route without an id, with each of A's credentials", async () => {
    const failures: string[] = [];
    for (const r of routes) {
      if (r.method !== "get" || r.params.length || isPlatform(r) || r.auth === "none") continue;
      const query = queryOf(r);
      for (const cred of credsFor(r)) {
        const res = await send(A, cred, "get", r.path, { query });
        report(`list\t${res.status}\t${r.key} (${cred.name})`);
        if (res.status >= 500) failures.push(`${r.key} (${cred.name}): ${res.status}`);
        const leaked = leaks(res.text, "");
        if (leaked.length) failures.push(`${r.key} (${cred.name}): answers B's ${leaked.join(", ")}`);
      }
    }
    expect(failures).toEqual([]);
  }, 300_000);

  it("answers A's own ids on the same routes, so each refusal above came from the organisation's filter", async () => {
    const before = await state();
    const failures: string[] = [];
    const walked = routes.filter((r) => !isPlatform(r) && namesAnObject(r));
    // The visitor's calls first, then the console's, then what deletes, the deepest first; after a delete, what it
    // removed is not asked for again.
    const LAST: Kind[] = ["document", "answer", "attachment", "evalCase", "passkey", "memory", "note", "conversation", "evalRun", "eval", "team", "widget", "channelWidget", "assistant"];
    const order = (r: WalkedRoute) => {
      if (r.method !== "delete") return r.auth === "session" ? 0 : 1;
      const k = paramKind(r, r.params.at(-1)!.name, r.params.at(-1)!.of)!;
      return 1000 + (r.auth === "session" ? 0 : 100) + (LAST.includes(k) ? LAST.indexOf(k) * 10 : 500);
    };
    const gone = new Set<string>();
    const KIDS: Record<string, Kind[]> = { conversations: ["run", "message", "attachment", "note"], sources: ["document", "answer"], assistants: ["suggestion", "eval", "evalCase", "evalRun"], evals: ["evalCase", "evalRun"], widgets: ["conversation", "run", "message", "attachment"] };
    let resumed = false;
    // Within one kind, the longer path first: `/sources/{id}/documents` before `/sources/{id}`.
    for (const r of [...walked].sort((x, y) => order(x) - order(y) || y.path.length - x.path.length)) {
      if (r.key in NO_CONTROL) continue;
      if (r.method === "delete" && !resumed) {
        // A control above may have paused A's widget: its visitor deletes next.
        await ok(A, "POST", `/widgets/${A.ids.widget}/resume`);
        resumed = true;
      }
      const values = Object.fromEntries(r.params.map((p) => [p.name, idOf(A, paramKind(r, p.name, p.of)!)]));
      if (r.key === "DELETE /v1/conversations/{id}") {
        // The console's delete of the same conversation comes later: the visitor deletes one of their own made now.
        const conv = await send(A, "visitor", "POST", "/v1/conversations", { body: {} });
        values.id = JSON.parse(conv.text).id;
      }
      if (Object.values(values).some((v) => gone.has(v))) {
        report(`own\tgone\t${r.key}`);
        continue;
      }
      const path = fillPath(r.path, values);
      const res = r.path.startsWith("/v1/channels/")
        ? await send(A, "none", r.method, path, channelCall(r.method, `own-${r.method}`))
        : await send(A, who(r), r.method, path, { ...ownIds(r, A, bodyOf(r), queryOf(r)), headers: r.auth === "none" ? { origin: A.origin } : {} });
      report(`own\t${res.status}\t${r.key}`);
      // The handshake of a provider that has none (the simulator) is a 404 of its own: the POST is the call.
      if (r.key === "GET /v1/channels/{widgetId}/webhook") continue;
      if (res.status === 404 || res.status === 403 || res.status >= 500) failures.push(`${r.key}: ${res.status} ${res.text.slice(0, 200)}`);
      // A delete of the object itself (not of something under it, as `/sources/{id}/documents`).
      if (r.method === "delete" && res.status < 300 && r.path.endsWith("}")) {
        const last = values[r.params.at(-1)!.name]!;
        gone.add(last);
        const of = r.params.at(-1)!.of;
        if (r.params.length === 1) for (const k of KIDS[of] ?? []) gone.add(idOf(A, k));
      }
    }
    expect(failures).toEqual([]);
    const { changed, joined } = compare(before, await state());
    expect(changed, "B changed by A's own calls").toEqual([]);
    expect(joined, "rows joining A's and B's made by A's own calls").toEqual([]);
  }, 300_000);
});
