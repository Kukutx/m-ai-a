/**
 * A source whose address or reading settings are changed is read again by itself (1.0.59): once, however many saves,
 * also when a read is running or about to end; a new name reads nothing. The documents stay until the new read ends well.
 * Against Postgres (TEST_DATABASE_URL, whose schema is dropped and recreated) and a test site on this machine.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KnowledgeSourcePatch } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { personActor } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingestJob } from "../src/knowledge/ingest.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { updateSourceChecked } from "../src/knowledge/sources.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** What each address answers: links of a page, a status, or JSON; anything else is not found. */
type Answer = { links?: string[]; status?: number; json?: unknown };
const site = {
  answers: {} as Record<string, Answer>,
  /** The address whose answer waits until `release`; `reached` once it was asked for. */
  held: null as { path: string; reached: () => void; released: Promise<void> } | null,
  asked: [] as { path: string; headers: IncomingHttpHeaders }[],
};
/** Holds the answer of an address: resolves `reached` when a read asks for it, and answers after `release`. */
function hold(path: string) {
  let release!: () => void;
  let reached!: () => void;
  const at = new Promise<void>((ok) => (reached = ok));
  site.held = { path, reached, released: new Promise<void>((ok) => (release = ok)) };
  return { reached: at, release: () => ((site.held = null), release()) };
}
/** A start page under `prefix` and `n` pages it links. */
const pages = (prefix: string, n: number): Record<string, Answer> => {
  const paths = Array.from({ length: n }, (_, i) => `${prefix}p${i + 1}`);
  return { [prefix]: { links: paths }, ...Object.fromEntries(paths.map((p) => [p, {}])) };
};
const items = (...ids: string[]) => ({ json: { items: ids.map((id) => ({ id, title: `Title of ${id}`, body: `What the item ${id} says, long enough to be stored.` })) } });
const questions = (...texts: string[]) => ({ json: { items: texts.map((text) => ({ text })) } });

describe.skipIf(!DB)("a source whose settings change (postgres)", () => {
  const servers: Server[] = [];
  let base: string;
  /** The same site at another origin. */
  let other: string;
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, `${method} ${path}: ${text}`).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** Runs the next read that is due, if any. */
  const readNext = () => new JobWorker(sql, s.log, { ingest_source: ingestJob(s.ingest) }).tick(["ingest_source"]);
  /** Runs the reads due now, one after the other: how many there were. */
  const readAll = async () => {
    let n = 0;
    while (await readNext()) n++;
    return n;
  };
  const waiting = async (id: string) =>
    (await sql<{ due: boolean }[]>`SELECT run_after <= now() AS due FROM jobs WHERE type = 'ingest_source' AND status = 'queued' AND payload->>'sourceId' = ${id}`).map((j) => j.due);
  const dueNow = (id: string) => sql`UPDATE jobs SET run_after = now() WHERE status = 'queued' AND payload->>'sourceId' = ${id}`;
  /** Another server whose read, once all of it is written (`ended`), keeps the source until `letGo`. */
  const slowToLetGo = () => {
    let end!: () => void;
    let letGo!: () => void;
    const ended = new Promise<void>((ok) => (end = ok));
    const released = new Promise<void>((ok) => (letGo = ok));
    const slow = new Proxy(sql, {
      apply(target, self, args: unknown[]) {
        const run = () => Reflect.apply(target as (...a: unknown[]) => unknown, self, args);
        if (!Array.isArray(args[0]) || !String(args[0][0]).includes("DELETE FROM source_sync_leases")) return run();
        end();
        return released.then(run);
      },
    });
    return { ended, letGo, read: () => new JobWorker(sql, s.log, { ingest_source: ingestJob({ ...s.ingest, sql: slow }) }).tick(["ingest_source"]) };
  };
  const create = async (body: Record<string, unknown>) => {
    const src = await admin("POST", "/sources", { name: "Site", type: "website", maxPages: 50, ...body }, 201);
    expect(await readAll()).toBe(1);
    return src.id as string;
  };
  const save = (id: string, body: Record<string, unknown>) => admin("PATCH", `/sources/${id}`, body);
  const get = (id: string) => admin("GET", `/sources/${id}`);
  const docs = async (id: string) => (await sql<{ external_id: string }[]>`SELECT external_id FROM documents WHERE source_id = ${id} ORDER BY 1`).map((d) => d.external_id.replace(base, ""));
  /** After a new address: accepts the list the read offers, whose documents outside it go. The documents then. */
  const confirmed = async (id: string, outside: number) => {
    const { shorterList } = await get(id);
    expect(shorterList).toMatchObject({ outside, toRemove: outside, listedBy: "website" });
    await admin("POST", `/sources/${id}/sync`, { acceptShorterList: { id: shorterList.id } }, 202);
    expect(await readAll()).toBe(1);
    return docs(id);
  };
  /** Waits until another connection waits for a lock. */
  const someoneWaits = async () => {
    for (let i = 0; i < 400; i++) {
      const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (r!.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    throw new Error("nobody waited for a lock");
  };

  beforeAll(async () => {
    const listen = async () => {
      const server = createServer((rq, rs) => {
        const { pathname } = new URL(rq.url ?? "/", "http://x");
        site.asked.push({ path: pathname, headers: rq.headers });
        const answer = () => {
          const a = site.answers[pathname];
          if (!a || a.status) return void rs.writeHead(a?.status ?? 404).end("no page");
          if (a.json !== undefined) {
            const body = JSON.stringify(a.json);
            const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
            if (rq.headers["if-none-match"] === etag) return void rs.writeHead(304, { etag }).end();
            return void rs.writeHead(200, { "content-type": "application/json", etag }).end(body);
          }
          rs.writeHead(200, { "content-type": "text/html" }).end(
            `<!doctype html><html><head><title>Page ${pathname}</title></head><body><main><h1>Page ${pathname}</h1><p>What ${pathname} says, long enough to be stored.</p>${(a.links ?? []).map((l) => `<a href="${l}">${l}</a>`).join(" ")}</main></body></html>`,
          );
        };
        const held = site.held;
        if (held?.path !== pathname) return answer();
        held.reached();
        void held.released.then(answer);
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      servers.push(server);
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };
    base = await listen();
    other = await listen();
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      INGEST_ALLOW_PRIVATE_NETWORKS: "true",
    });
    s = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
    app = createApp(s);
    tenantId = await createTenant(sql, "Organization");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
  });

  beforeEach(async () => {
    Object.assign(site, { answers: {}, held: null, asked: [] });
    await sql`DELETE FROM knowledge_sources`;
    await sql`DELETE FROM jobs`;
  });

  afterAll(async () => {
    for (const server of servers) server.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is read at its new address by itself, and keeps the old pages until somebody confirms that they go", async () => {
    site.answers = { ...pages("/a/", 3), ...pages("/b/", 3) };
    const id = await create({ url: `${base}/a/` });
    expect(await save(id, { url: `${base}/b/` })).toMatchObject({ reread: "queued", outside: 4, status: "queued", url: `${base}/b/` });
    expect(await waiting(id)).toEqual([true]);
    expect(await docs(id)).toEqual(["/a/", "/a/p1", "/a/p2", "/a/p3"]);
    expect(await readAll()).toBe(1);
    expect(await docs(id)).toEqual(["/a/", "/a/p1", "/a/p2", "/a/p3", "/b/", "/b/p1", "/b/p2", "/b/p3"]);
    expect(await confirmed(id, 4)).toEqual(["/b/", "/b/p1", "/b/p2", "/b/p3"]);
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: null });
  });

  it("keeps the old pages until somebody confirms also when the new site has the same paths, as the save said", async () => {
    site.answers = pages("/a/", 3);
    const id = await create({ url: `${base}/a/` });
    expect(await save(id, { url: `${other}/a/` })).toMatchObject({ reread: "queued", outside: 4 });
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", documentCount: 8 });
    expect((await confirmed(id, 4)).every((d) => d.startsWith(other))).toBe(true);
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: null, documentCount: 4 });
    // The next reads ask nothing, whatever goes from the site then.
    delete site.answers["/a/p3"];
    site.answers["/a/"] = { links: ["/a/p1", "/a/p2"] };
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: null, documentCount: 3 });
  });

  it("is not read again for a name, a description, who reads it or how often, nor for the same settings sent again", async () => {
    site.answers = { ...pages("/a/", 1), "/api": items("one"), "/api/v2": items("one") };
    const id = await create({ url: `${base}/a/` });
    for (const body of [{ name: "New name" }, { description: "Opening hours of the offices" }, { access: ["staff"] }, { syncIntervalHours: 168 }, { url: `${base}/a/`, maxPages: 50, name: "Again" }]) {
      expect(await save(id, body), JSON.stringify(body)).toMatchObject({ reread: null, outside: 0, status: "succeeded" });
    }
    // The settings of an API as the console sends them, with the headers typed again: the stored ones are sealed.
    const config = { itemsPath: "items", fields: { id: "id", title: "title", body: "body" }, pagination: { type: "none" }, headers: { "X-Key": "one", "X-Unit": "office" } };
    const api = await create({ name: "API", type: "api", url: `${base}/api`, config });
    expect(await save(api, { config: { ...config, headers: { "X-Unit": "office", "X-Key": "one" } }, url: `${base}/api` })).toMatchObject({ reread: null });
    expect(await save(api, { config: { ...config, headers: undefined } })).toMatchObject({ reread: null });
    // Uploaded documents are never read by themselves.
    const manual = await admin("POST", "/sources", { name: "Documents", type: "manual" }, 201);
    expect(await save(manual.id, { name: "Uploaded documents", maxPages: 5 })).toMatchObject({ reread: null });
    expect(await sql`SELECT 1 FROM jobs WHERE status = 'queued'`).toHaveLength(0);

    // Another key, field or address is a change; the same headers sent for another origin are kept for it.
    expect(await save(api, { config: { ...config, headers: { "X-Key": "two" } } })).toMatchObject({ reread: "queued" });
    expect(await readAll()).toBe(1);
    expect(site.asked.at(-1)).toMatchObject({ path: "/api", headers: { "x-key": "two" } });
    expect(await save(api, { url: `${other}/api/v2`, config: { ...config, headers: { "X-Key": "two" } } })).toMatchObject({ reread: "queued", config: { headerNames: ["X-Key"] } });
    expect(await readAll()).toBe(1);
    expect(site.asked.at(-1)).toMatchObject({ path: "/api/v2", headers: { "x-key": "two" } });
  });

  it("does not start from a folder that is left out: that folder is used again first", async () => {
    site.answers = { ...pages("/", 2), ...pages("/old/", 2) };
    site.answers["/"]!.links!.push("/old/");
    const id = await create({ url: `${base}/`, leftOutFolders: ["/old/"] });
    const refused = await admin("PATCH", `/sources/${id}`, { url: `${base}/old/`, name: "Old pages" }, 400);
    expect(refused.error.details).toMatchObject([{ path: "url", reason: "start_left_out", folder: "/old/" }]);
    expect(await get(id)).toMatchObject({ name: "Site", url: `${base}/`, status: "succeeded" });
    expect(await waiting(id)).toEqual([]);
    await admin("DELETE", `/sources/${id}/left-out?folder=/old/`);
    expect(await save(id, { url: `${base}/old/` })).toMatchObject({ reread: "queued", outside: 3 });
    expect(await readAll()).toBe(1);
    expect(await confirmed(id, 3)).toEqual(["/old/", "/old/p1", "/old/p2"]);
  });

  it("is read once after many saves in a row", async () => {
    site.answers = { ...pages("/a/", 5), ...pages("/b/", 5) };
    const id = await create({ url: `${base}/a/`, maxPages: 3 });
    for (const body of [{ maxPages: 4 }, { url: `${base}/b/` }, { maxPages: 40 }]) expect(await save(id, body)).toMatchObject({ reread: "queued" });
    await Promise.all([save(id, { maxPages: 41 }), save(id, { maxPages: 42 }), save(id, { maxPages: 43 })]);
    expect(await waiting(id)).toEqual([true]);
    expect(await readAll()).toBe(1);
    // Read at the address and with the limit saved last.
    expect((await docs(id)).filter((d) => d.startsWith("/b/"))).toHaveLength(6);
  });

  it("is read once more, at the end, when it changes while it is read", async () => {
    site.answers = { ...pages("/a/", 3), ...pages("/b/", 3) };
    const id = await create({ url: `${base}/a/` });
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const gate = hold("/a/p2");
    const running = readNext();
    await gate.reached;
    expect(await save(id, { url: `${base}/b/` })).toMatchObject({ reread: "after_current", status: "running" });
    expect(await save(id, { maxPages: 30 })).toMatchObject({ reread: "after_current" });
    expect(await save(id, { name: "New name" })).toMatchObject({ reread: null });
    // Nothing waits beside the running read.
    expect(await waiting(id)).toEqual([]);
    gate.release();
    await running;
    expect(await get(id)).toMatchObject({ status: "queued" });
    expect(await waiting(id)).toEqual([true]);
    expect(await docs(id)).toEqual(["/a/", "/a/p1", "/a/p2", "/a/p3"]);
    expect(await readAll()).toBe(1);
    // The read that ended with the old address did not forget that the new one leaves pages outside.
    expect(await confirmed(id, 4)).toEqual(["/b/", "/b/p1", "/b/p2", "/b/p3"]);
    // A change taken back before the read ended leaves nothing to read.
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const again = hold("/b/p2");
    const second = readNext();
    await again.reached;
    await save(id, { url: `${base}/a/` });
    await save(id, { url: `${base}/b/` });
    again.release();
    await second;
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: null });
    expect(await waiting(id)).toEqual([]);
  });

  it("is not lost between a save and the end of a read, whichever comes first", async () => {
    site.answers = { ...pages("/a/", 3), ...pages("/b/", 3) };
    const id = await create({ url: `${base}/a/` });
    const writer = { tenantId, actor: personActor({ id: "usr_x", name: null, email: "x@example.com", role: "admin", tenant_id: tenantId }), secretsKey: s.secretsKey };

    // The save is not in yet when the read gets to its end: the read waits for it, and queues the next one.
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const gate = hold("/a/p2");
    const running = readNext();
    await gate.reached;
    await sql.begin(async (tx) => {
      expect(await updateSourceChecked(tx, writer, id, KnowledgeSourcePatch.parse({ url: `${base}/b/` }))).toMatchObject({ reread: "after_current" });
      gate.release();
      await someoneWaits();
    });
    await running;
    expect(await waiting(id)).toEqual([true]);
    expect(await readAll()).toBe(1);
    expect(await confirmed(id, 4)).toEqual(["/b/", "/b/p1", "/b/p2", "/b/p3"]);

    // The read is ending, its last write not in yet, when the save arrives: the save waits for it, and queues the read.
    site.answers["/b/"] = { links: ["/b/p1", "/b/p2"] };
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    let saved: Promise<unknown> | undefined;
    let ending: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      // Holds the page this read removes at its end, after it took the source.
      await tx`SELECT 1 FROM documents WHERE source_id = ${id} AND external_id = ${`${base}/b/p3`} FOR UPDATE`;
      ending = readNext();
      await someoneWaits();
      saved = save(id, { url: `${base}/a/` });
      await new Promise((ok) => setTimeout(ok, 200));
    });
    await ending;
    expect(await saved).toMatchObject({ reread: "queued", outside: 3, status: "queued" });
    expect(await waiting(id)).toEqual([true]);
    expect(await readAll()).toBe(1);
    expect(await confirmed(id, 3)).toEqual(["/a/", "/a/p1", "/a/p2", "/a/p3"]);
  });

  it("is read again also when another server takes the next read before the first one has let the source go", async () => {
    site.answers = { ...pages("/a/", 3), ...pages("/b/", 3) };
    const id = await create({ url: `${base}/a/` });
    // Saved while it is read: that read queues the next one with its last write.
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const gate = hold("/a/p2");
    const first = slowToLetGo();
    const running = first.read();
    await gate.reached;
    await save(id, { url: `${base}/b/` });
    gate.release();
    await first.ended;
    expect(await get(id)).toMatchObject({ status: "queued" });
    expect(await readNext()).toBe(true);
    // The next read waits a moment instead of ending there.
    expect(await waiting(id)).toEqual([false]);
    first.letGo();
    await running;
    await dueNow(id);
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded" });
    expect(await confirmed(id, 4)).toEqual(["/b/", "/b/p1", "/b/p2", "/b/p3"]);

    // «Sync now» in the same moment; however often it has to wait, no attempt is used up.
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    const second = slowToLetGo();
    const ending = second.read();
    await second.ended;
    expect(await get(id)).toMatchObject({ status: "succeeded" });
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    for (let i = 0; i < 4; i++) {
      await dueNow(id);
      expect(await readNext()).toBe(true);
      expect(await waiting(id)).toEqual([false]);
    }
    second.letGo();
    await ending;
    site.asked = [];
    await dueNow(id);
    expect(await readAll()).toBe(1);
    expect(site.asked.map((a) => a.path)).toContain("/b/p3");
    expect(await get(id)).toMatchObject({ status: "succeeded" });
    expect(await waiting(id)).toEqual([]);
  });

  it("says why a new address cannot be read, and removes nothing", async () => {
    site.answers = pages("/a/", 3);
    const id = await create({ url: `${base}/a/` });
    const old = ["/a/", "/a/p1", "/a/p2", "/a/p3"];
    await save(id, { url: `${base}/missing/` });
    expect(await readNext()).toBe(true);
    expect(await get(id)).toMatchObject({ status: "failed", syncError: { code: "http_status", params: { status: 404 } } });
    expect(await docs(id)).toEqual(old);

    // That read waits to be tried again: a corrected address is read now, by that same read.
    expect(await waiting(id)).toEqual([false]);
    expect(await save(id, { url: `${base}/a/` })).toMatchObject({ reread: "queued", status: "queued" });
    expect(await waiting(id)).toEqual([true]);
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", documentCount: 4 });

    // Another site that answers one page and leads nowhere (a wrong name, a site not ready): the pages wait for a confirmation.
    site.answers["/"] = {};
    await save(id, { url: `${other}/` });
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: { items: 1, lastComplete: 4, toRemove: 4, listedBy: "website" } });
    expect((await docs(id)).filter((d) => d.startsWith("/a/"))).toEqual(old);
    // The right one, with as many pages at other paths, still asks before the old ones go.
    Object.assign(site.answers, pages("/", 3));
    await admin("POST", `/sources/${id}/sync`, undefined, 202);
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", shorterList: { items: 4, outside: 4, toRemove: 4 }, documentCount: 8 });
    expect((await confirmed(id, 4)).filter((d) => d.startsWith("/a/"))).toEqual([]);
  });

  it("is read at the new address at once when the read of the old one fails", async () => {
    site.answers = { "/a/": { status: 500 }, ...pages("/b/", 1) };
    const { id } = await admin("POST", "/sources", { name: "Site", type: "website", url: `${base}/a/` }, 201);
    const gate = hold("/a/");
    const running = readNext();
    await gate.reached;
    expect(await save(id, { url: `${base}/b/` })).toMatchObject({ reread: "after_current" });
    gate.release();
    await running;
    expect(await waiting(id)).toEqual([true]);
    expect(await readAll()).toBe(1);
    expect(await get(id)).toMatchObject({ status: "succeeded", documentCount: 2 });
  });

  it("holds for an API too, whether its read finds nothing new, something new or fails", async () => {
    const config = { itemsPath: "items", fields: { id: "id", title: "title", body: "body" }, pagination: { type: "none" } };
    site.answers = { "/api": items("one") };
    const id = await create({ type: "api", url: `${base}/api`, config });
    const reads: [from: string, to: string, meanwhile: Answer | null, shows: string][] = [
      ["/api", "/api/new", null, "two"], // answers 304: nothing new
      ["/api/new", "/api", items("three"), "one"],
      ["/api", "/api/new", { status: 500 }, "two"],
    ];
    for (const [from, to, meanwhile, shows] of reads) {
      await admin("POST", `/sources/${id}/sync`, undefined, 202);
      const gate = hold(from);
      const running = readNext();
      await gate.reached;
      expect(await save(id, { url: `${base}${to}` })).toMatchObject({ reread: "after_current" });
      if (meanwhile) site.answers[from] = meanwhile;
      site.answers[to] = items(shows);
      const before = site.asked.length;
      gate.release();
      await running;
      expect(await waiting(id), from).toEqual([true]);
      // The first read learns from one answer that nothing is new.
      if (!meanwhile) expect(site.asked.slice(before - 1)).toMatchObject([{ path: from, headers: { "if-none-match": expect.any(String) } }]);
      expect(await readAll()).toBe(1);
      expect(await get(id)).toMatchObject({ status: "succeeded", url: `${base}${to}` });
      expect(await docs(id)).toEqual([shows]);
    }
  });

  it("holds for a list of suggested questions too, whether its read finds something new, nothing new or fails", async () => {
    const [first, second] = ["Where do I pay the waste tax?", "How do I renew my identity card?"];
    site.answers = { "/feed": questions(first), "/feed/new": questions(second) };
    const id = await create({ name: "Questions", type: "suggestions", url: `${base}/feed`, feed: { itemsPath: "items", fields: { text: "text" } } });
    const shown = async () => (await sql<{ text: string }[]>`SELECT text FROM suggestion_items WHERE source_id = ${id}`).map((r) => r.text);
    const reads: [from: string, to: string, meanwhile: Answer | null, shows: string][] = [
      ["/feed", "/feed/new", null, second], // answers 304: nothing new
      ["/feed/new", "/feed", { status: 500 }, first],
      ["/feed", "/feed/new", questions("When is the library open?"), second],
    ];
    for (const [from, to, meanwhile, shows] of reads) {
      await admin("POST", `/sources/${id}/sync`, undefined, 202);
      const gate = hold(from);
      const running = readNext();
      await gate.reached;
      expect(await save(id, { url: `${base}${to}` })).toMatchObject({ reread: "after_current" });
      if (meanwhile) site.answers[from] = meanwhile;
      site.answers[to] = questions(shows);
      gate.release();
      await running;
      expect(await waiting(id), from).toEqual([true]);
      expect(await readAll()).toBe(1);
      expect(await get(id)).toMatchObject({ status: "succeeded", url: `${base}${to}` });
      expect(await shown()).toEqual([shows]);
    }
  });
});
