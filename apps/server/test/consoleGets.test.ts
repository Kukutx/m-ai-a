/**
 * No GET of the console changes anything (ADR 0008). A page that may not be framed is refused by the browser, but its
 * request still reaches the server, with the console's cookie when whatever frames it may send that. Every GET the
 * console's pages can reach (the admin API, /auth, the console's own files) is requested as an owner, on real data,
 * in the browser's cookie and in Authorization, while a trigger on every table records each row written; HEAD runs the
 * same handlers (Hono). Allowed: the session's
 * time of use (the idle limit) and the audit entry of a read (an export). A GET that writes on purpose is listed with
 * its reason; one this test cannot reach with data is listed with why, and fails once it is reached.
 * Against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { McpServerInput } from "@m-ai-a/protocol";
import { createCookieSession } from "../src/auth/cookieSession.js";
import { channelSubject, createConversation } from "../src/db/store.js";
import { backgroundIdle } from "../src/lib/background.js";
import { createMcpServer } from "../src/mcp/servers.js";
import { installDemoGallery } from "../src/templates/gallery.js";
import { consoleApp, ORIGIN, type ConsoleApp } from "./fixtures/consoleApp.js";
import { COOKIE_NAME } from "./fixtures/consoleCookie.js";

const DB = process.env.TEST_DATABASE_URL;

/** The GETs that write, with the reason. */
const WRITES: Record<string, string> = {
  "GET /auth/oidc/callback": "the identity provider sends the browser back here (the protocol's redirect): it opens the session of the sign-in this browser started, with its state cookie and its PKCE verifier",
};

/** The GETs not reached with data here, with why. Each is checked to answer an error, and fails once it does not. */
const UNREACHED: Record<string, string> = {
  "GET /auth/brand/logo": "no sign-in logo is set here (consoleBrand.test.ts): it reads the logo",
  "GET /admin/preview-picture": "answers only as a frame of the console's own page (Sec-Fetch-Dest and Sec-Fetch-Site, not sent here) and reads no database (previewPicture.test.ts)",
  "GET /v1/admin/me/support-session": "a support session's own banner: a person gets 404 (supportAccess.test.ts reads it inside one)",
  "GET /auth/frame/{slot}": "no frame picture is set here (consoleFrame.test.ts): it reads the picture",
};

/** The GETs not walked: they never read the console's cookie. */
const OTHERS = /^\/(?:v1\/(?:platform|conversations|runs|messages|memories|search|help|widgets|sessions|channels)\b|mcp$|widget\/|healthz$|readyz$|metrics$)/;

/** Query strings a route needs. */
const QUERY: Record<string, string> = {
  "GET /v1/admin/assistants/{id}/search": "q=return",
  "GET /v1/admin/channels/threads": "address=0042",
  "GET /v1/admin/model-connections/location": "provider=openai-compatible&baseUrl=https%3A%2F%2Fmodels.example.com%2Fv1",
  "GET /v1/admin/usage/export": "from=2026-01-01",
};

/**
 * Writes that are not a change: the session's time of use (the idle limit), the count of requests per address against
 * abuse (any page can send those requests anyway), and the audit entry of the one read that is recorded.
 */
const allowed = (route: string, w: Written) =>
  (w.op === "UPDATE" && w.tbl === "console_sessions" && w.cols!.every((c) => c === "last_seen_at")) ||
  ((w.op === "INSERT" || w.op === "UPDATE") && w.tbl === "rate_limits") ||
  (w.op === "INSERT" && w.tbl === "audit_log" && route === "GET /v1/admin/conversations/export" && w.action === "conversations.export");

type Written = { tbl: string; op: string; cols: string[] | null; action: string | null };

/** The first id of a list answer (an array, or the first array in an object). */
function firstOf(body: unknown, key = "id"): string | null {
  const list = Array.isArray(body) ? body : body && typeof body === "object" ? Object.values(body).find(Array.isArray) : null;
  const v = (list as Record<string, unknown>[] | null)?.find((x) => x && typeof x === "object" && x[key] != null)?.[key];
  return v == null ? null : String(v);
}

const firstOfList = (body: unknown) => firstOf(body);

/** Reads an event stream until its first frame, then closes it. */
async function firstFrame(res: Response): Promise<null> {
  const reader = res.body!.getReader();
  try {
    let text = "";
    while (!text.includes("\n\n")) {
      const r = await reader.read();
      if (r.done) break;
      text += new TextDecoder().decode(r.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return null;
}

/** The first value of `key` anywhere in the answers so far. */
function anywhere(bodies: unknown[], key: string, inArray?: string): string | null {
  const seen = new Set<unknown>();
  const walk = (v: unknown): string | null => {
    if (!v || typeof v !== "object" || seen.has(v)) return null;
    seen.add(v);
    const o = v as Record<string, unknown>;
    if (inArray && Array.isArray(o[inArray])) {
      const id = firstOf(o[inArray]);
      if (id) return id;
    }
    if (!inArray && typeof o[key] === "string") return o[key] as string;
    for (const x of Object.values(o)) {
      const r = walk(x);
      if (r) return r;
    }
    return null;
  };
  for (const b of bodies) {
    const r = walk(b);
    if (r) return r;
  }
  return null;
}

describe.skipIf(!DB)("every GET of the console (postgres)", () => {
  let t: ConsoleApp;
  /** How each carrier sends the owner's session: the browser's cookie (the console's pages), Authorization (as before). */
  const carriers: Record<"cookie" | "bearer", Record<string, string>> = { cookie: {}, bearer: {} };
  /** Addresses for routes whose list does not give their id. */
  const given: Record<string, string> = {};

  beforeAll(async () => {
    // SUPPORT_ACCESS on: the customer's support access page is among the GETs.
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", SERVE_CONSOLE: "true", SUPPORT_ACCESS: "true" });
    const { sql } = t;
    const owner = await t.user("owner");
    const token = owner.token;
    carriers.bearer = { authorization: `Bearer ${token}` };
    const jar = await createCookieSession(sql, { userId: owner.id }, { method: "sso", factor: null, hours: 2, ip: null, userAgent: null });
    carriers.cookie = { cookie: `${COOKIE_NAME}=${jar.token}`, "x-m-ai-a-session": jar.publicId, "sec-fetch-site": "same-origin" };
    // Real data: the demo sites (assistants, widgets, sources with documents, evaluation suites), a visitor's
    // conversation with an answer and an attachment, a webhook.
    const sites = await installDemoGallery({ sql, log: t.s.log, embeddings: null, allowPrivate: false }, t.tenantId, { allowedOrigins: [ORIGIN], secretKey: "test-secret-key-0123456789abcdefghijkl" });
    const visitor = { origin: ORIGIN, "content-type": "application/json" };
    const post = async (path: string, body: unknown, bearer?: string) =>
      (await t.app.request(path, { method: "POST", headers: { ...visitor, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) })).json() as Promise<any>;
    const opened = await post("/v1/sessions", { widgetId: sites[0]!.widgetId, anonymousId: "visitor-of-every-console-get" });
    if (!opened.token) throw new Error(`no session: ${JSON.stringify(opened)}`);
    const { token: visitorToken } = opened;
    const conv = await post("/v1/conversations", {}, visitorToken);
    const started = await post(`/v1/conversations/${conv.id}/runs`, { content: "How do I return an order?" }, visitorToken);
    if (!started.run) throw new Error(`run not started: ${JSON.stringify(started)} ${JSON.stringify(conv)}`);
    const { run } = started;
    for (let i = 0; i < 100; i++) {
      const r = (await (await t.app.request(`/v1/runs/${run.id}`, { headers: { ...visitor, authorization: `Bearer ${visitorToken}` } })).json()) as { status: string };
      if (r.status !== "queued" && r.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    const [m] = await sql<{ id: string }[]>`SELECT id FROM messages WHERE conversation_id = ${conv.id} AND role = 'user'`;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await sql`INSERT INTO attachments (id, tenant_id, conversation_id, message_id, media_type, name, size, data)
              VALUES ('att_gets_0001', ${t.tenantId}, ${conv.id}, ${m!.id}, 'image/png', 'screen.png', ${png.length}, ${png})`;
    await sql`UPDATE messages SET attachments = ${sql.json([{ id: "att_gets_0001", mediaType: "image/png", name: "screen.png", size: png.length }])} WHERE id = ${m!.id}`;
    // A colleague's reply, which a verified answer can start from.
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, author_name) VALUES ('msg_gets_team', ${t.tenantId}, ${conv.id}, 'assistant', 'At the desk.', 'complete', 'Anna')`;
    given["GET /v1/admin/conversations/{id}/messages/{messageId}/answer"] = `/v1/admin/conversations/${conv.id}/messages/msg_gets_team/answer`;
    const made = async (path: string, body: unknown) => {
      const r = await t.call(token, "POST", path, body);
      if (r.status >= 300) throw new Error(`POST ${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await made("/webhooks", { url: "https://hooks.example.com/in", events: ["conversation.created"] });
    await made("/playbooks", { name: "returns", title: "Returns", description: "How to handle a request to return an order.", instructions: "Ask for the order number first." });
    await made("/actions", { name: "order_status", title: "Order status", description: "Looks up where an order is.", url: "https://shop.example.com/api/status" });
    // Without connecting to it (creating one through the API fetches its tools).
    await createMcpServer(sql, t.s.secretsKey, t.tenantId, McpServerInput.parse({ name: "docs", title: "Docs", url: "https://mcp.example.com/mcp" }));
    await made("/insights/topics", {});
    const answers = await made("/sources", { type: "answers", name: "Verified answers" });
    given["GET /v1/admin/sources/{id}/answers"] = `/v1/admin/sources/${answers.id}/answers`;
    given["GET /v1/admin/sources/{id}/answers/export"] = `/v1/admin/sources/${answers.id}/answers/export`;
    const evalRun = await made(`/evals/${sites[0]!.suiteId}/runs`, {});
    given["GET /v1/admin/eval-runs/{id}"] = `/v1/admin/eval-runs/${evalRun.id}`;
    // A channel widget on the simulator (nothing leaves the test) and a person on it, older than the visitor's
    // conversation so that the conversations' routes keep walking that one.
    const channel = (await made("/widgets", { kind: "channel", assistantId: sites[0]!.assistantId, name: "Channel", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } })).widget.id as string;
    const connected = await t.call(token, "PUT", `/widgets/${channel}/channel`, { provider: "simulator", settings: {} });
    if (connected.status !== 200) throw new Error(`PUT channel: ${connected.status} ${JSON.stringify(connected.body)}`);
    // A security contact, so that security.txt answers (it is not found without one).
    const vendor = await t.call(token, "PATCH", "/settings/vendor", { securityContact: "security@example.com" });
    if (vendor.status !== 200) throw new Error(`PATCH vendor: ${vendor.status} ${JSON.stringify(vendor.body)}`);
    await sql`INSERT INTO channel_threads (id, tenant_id, widget_id, address, display_name) VALUES ('thr_gets_0001', ${t.tenantId}, ${channel}, '+100000000042', 'Channel person')`;
    const onChannel = await createConversation(sql, { tenantId: t.tenantId, widgetId: channel, subjectId: channelSubject("thr_gets_0001"), assistantId: sites[0]!.assistantId, subjectKind: "anonymous" }, null);
    await sql`UPDATE channel_threads SET conversation_id = ${onChannel.id} WHERE id = 'thr_gets_0001'`;
    await sql`UPDATE conversations SET created_at = now() - interval '1 day', updated_at = now() - interval '1 day' WHERE id = ${onChannel.id}`;
    given["GET /v1/admin/widgets/{id}/channel"] = `/v1/admin/widgets/${channel}/channel`;
    given["GET /v1/admin/conversations/{id}/channel"] = `/v1/admin/conversations/${onChannel.id}/channel`;
    // The brand fonts' stylesheet (1.0.51): the folder itself is not listed.
    given["GET /admin/fonts/*"] = "/admin/fonts/fonts.css";
    // Nothing still running writes while the GETs are walked (no worker takes queued jobs in this test).
    for (const path of [`/eval-runs/${evalRun.id}`, `/insights/topics/${firstOfList((await t.call(token, "GET", "/insights/topics")).body)}`]) {
      for (let i = 0; ; i++) {
        const { status } = (await t.call(token, "GET", path)).body as { status: string };
        if (status !== "running") break;
        if (i > 400) throw new Error(`${path} still ${status}`);
        await new Promise((ok) => setTimeout(ok, 50));
      }
    }
    await backgroundIdle();

    // A note of every row written, on every table.
    await sql.unsafe(`
      CREATE TABLE written (tbl text, op text, cols text[], action text);
      CREATE FUNCTION note_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          INSERT INTO written SELECT TG_TABLE_NAME, TG_OP,
            array(SELECT e.key FROM jsonb_each(to_jsonb(NEW)) e WHERE to_jsonb(OLD) -> e.key IS DISTINCT FROM e.value), NULL;
        ELSIF TG_OP = 'INSERT' THEN
          INSERT INTO written VALUES (TG_TABLE_NAME, TG_OP, NULL, to_jsonb(NEW) ->> 'action');
        ELSE
          INSERT INTO written VALUES (TG_TABLE_NAME, TG_OP, NULL, NULL);
        END IF;
        RETURN NULL;
      END $$;`);
    const tables = await sql<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relname <> 'written'`;
    for (const { name } of tables) {
      await sql.unsafe(`CREATE TRIGGER note_write AFTER INSERT OR UPDATE OR DELETE ON "${name}" FOR EACH ROW EXECUTE FUNCTION note_write()`);
      await sql.unsafe(`CREATE TRIGGER note_truncate AFTER TRUNCATE ON "${name}" FOR EACH STATEMENT EXECUTE FUNCTION note_write()`);
    }
    expect(tables.length).toBeGreaterThan(30);
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it.each(["cookie", "bearer"] as const)("writes nothing, on any GET the console's pages can reach (session in %s)", async (carrier) => {
    const { sql } = t;
    const paths = [...new Set(t.app.routes.filter((r) => r.method === "GET" && !OTHERS.test(r.path)).map((r) => r.path))].sort(
      (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
    );
    expect(paths.length).toBeGreaterThan(60);
    // HEAD runs the GET handlers: none of its own.
    expect(t.app.routes.filter((r) => r.method === "HEAD").map((r) => r.path)).toEqual([]);
    const answers = new Map<string, unknown>();
    const fill = (path: string): string | null => {
      let out = path;
      for (const m of path.matchAll(/\/:(\w+)/g)) {
        const at = out.indexOf(`/:${m[1]}`);
        const list = out.slice(0, at);
        const v =
          m[1] === "id"
            ? firstOf(answers.get(list))
            : m[1] === "version"
              ? firstOf(answers.get(list), "version")
              : m[1] === "attachmentId"
                ? anywhere([...answers.values()], "id", "attachments")
                : anywhere([...answers.values()], m[1]!);
        if (!v) return null;
        out = out.replace(`:${m[1]}`, encodeURIComponent(v));
      }
      return out.replace(/\/\*$/, "/");
    };

    const wrote: string[] = [];
    const reached: string[] = [];
    const unreached: string[] = [];
    let used = 0;
    for (const path of paths) {
      const name = `GET ${path.replace(/:(\w+)/g, "{$1}")}`;
      const url = given[name] ?? fill(path);
      if (!url) {
        unreached.push(`${name} (no data for it)`);
        continue;
      }
      // The session was last used long enough ago that this request records its use again.
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '2 minutes' WHERE user_id IS NOT NULL`;
      await sql`TRUNCATE written`;
      const res = await t.app.request(`${url}${QUERY[name] ? `?${QUERY[name]}` : ""}`, {
        headers: { ...carriers[carrier], "x-forwarded-for": "198.51.100.7", "x-m-ai-a-console": "1" },
      });
      const type = res.headers.get("content-type") ?? "";
      // An event stream stays open (the inbox's, the request open's): its first frame, then closed.
      const body = type.includes("json")
        ? await res.json().catch(() => null)
        : type.includes("text/event-stream")
          ? await firstFrame(res)
          : await res.arrayBuffer().then(() => null);
      await backgroundIdle();
      if (res.status < 400) {
        reached.push(name);
        answers.set(url.replace(/\/$/, ""), body);
      } else unreached.push(`${name} (${res.status})`);
      const rows = await sql<Written[]>`SELECT * FROM written`;
      if (rows.some((w) => w.tbl === "console_sessions")) used++;
      const changes = rows.filter((w) => !allowed(name, w));
      if (changes.length && !WRITES[name]) wrote.push(`${name}: ${changes.map((w) => `${w.op} ${w.tbl}${w.cols ? ` (${w.cols.join(", ")})` : ""}`).join("; ")}`);
    }
    expect(wrote, "a GET that changes something: make it a POST, or list it in WRITES with its reason").toEqual([]);
    expect(
      unreached.filter((u) => !UNREACHED[u.replace(/ \(.*$/, "")]),
      "reach these with data (a fixture, QUERY) or list them in UNREACHED with why",
    ).toEqual([]);
    expect(Object.keys(UNREACHED).filter((k) => reached.includes(k)), "reached now: take them off UNREACHED").toEqual([]);
    expect(Object.keys(WRITES).filter((k) => !paths.some((p) => `GET ${p.replace(/:(\w+)/g, "{$1}")}` === k)), "no longer registered").toEqual([]);
    expect(reached.length).toBeGreaterThan(60);
    // Each call of the admin API recorded the session's use (what the allowance lets through does happen), and so did
    // the probe on the cookie, and an admin GET that answered 404 once signed in (a support session's own banner).
    const afterSignIn = unreached.filter((u) => u.startsWith("GET /v1/admin/") && u.endsWith(" (404)")).length;
    expect(used).toBe(reached.filter((r) => r.startsWith("GET /v1/admin/") || (carrier === "cookie" && r === "GET /auth/console-session")).length + afterSignIn);
  }, 120_000);
});
