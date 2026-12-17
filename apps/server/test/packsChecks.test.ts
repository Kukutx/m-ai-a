/**
 * Packs against Postgres, the checks an independent review asked for: keys hidden anywhere in an address, the size
 * export and import agree on, one pack id for exports at the same time, links of deleted and renamed objects, the
 * readers kept to one organisation, every blocker, one secret for one host, an action's host, the model order, names
 * that are properties of every object, and what the state and the warnings must see.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { McpServerInput, PACK_LIMITS, type ImportPlan } from "@m-ai-a/protocol";
import { createMcpServer } from "../src/mcp/servers.js";
import { readActions, readAnswers, readMcpServers, readPlaybooks, readSources, readSuites, readWidgets } from "../src/packs/objects.js";
import { packWorld, type Doc, type Obj } from "./fixtures/packWorld.js";

const w = packWorld(8808);
type File = Doc & Record<string, any>;

const placeholderOf = (v: unknown) => /^\$\{(.+)\}$/.exec(String(v))?.[1] ?? "";
const blockerCodes = (p: ImportPlan) => p.blockers.map((b) => b.code);
const warningPaths = (p: ImportPlan, code: string) => p.warnings.filter((x) => x.code === code).map((x) => x.path);
/** Waits for the start of a clock minute when the next `seconds` would cross into the next one (limiter windows). */
const earlyInMinute = async (seconds = 15) => {
  const s = new Date().getUTCSeconds();
  if (s >= 60 - seconds) await new Promise((ok) => setTimeout(ok, (61 - s) * 1000));
};

describe.skipIf(!w.db)("packs: checks of the review (postgres)", () => {
  beforeAll(w.setup);
  beforeEach(w.resetLimits);
  afterAll(w.teardown);

  describe("export", () => {
    it("never writes a key hidden in an address: in its path, its fragment, or a user name after three slashes", async () => {
      const marks = ["MARKPATHACT", "MARKFRAGACT", "MARKTRIPLE", "MARKPATHMCP", "MARKFRAGSRC", "MARKPATHAPI"];
      const team = await w.admin("POST", "/actions", { name: "notify_team", title: "Team", description: "Posts to the team channel", method: "POST", url: "https://hooks.chat.example/services/T0/B0/MARKPATHACT" }, 201);
      const frag = await w.admin("POST", "/actions", { name: "frag_tool", title: "F", description: "A fragment with a key", method: "GET", url: "https://api.example/x#a?key=MARKFRAGACT" }, 201);
      const triple = await w.admin("POST", "/actions", { name: "triple_tool", title: "T", description: "Three slashes", method: "GET", url: "https:///bot:MARKTRIPLE@shop.example/orders" }, 201);
      const mcp = await createMcpServer(w.sql, w.s.secretsKey, w.tenantId, McpServerInput.parse({ name: "zap", title: "Zap", url: "https://mcp.zap.example/api/mcp/s/MARKPATHMCP/mcp" }));
      const page = await w.admin("POST", "/sources", { name: "Pagina con token", type: "url", url: "https://www.comune.example/p#access_token=MARKFRAGSRC" }, 201);
      const api = await w.admin("POST", "/sources", { name: "Feed con chiave", type: "api", url: "https://api.example/feeds/MARKPATHAPI/items", config: { itemsPath: "items", fields: { title: "t", body: "b" } } }, 201);
      const a = await w.admin("POST", "/assistants", { name: "Chiavi", actionIds: [team.id, frag.id, triple.id], mcpServerIds: [mcp.id], sourceIds: [page.id, api.id] }, 201);
      const r = await w.exportOf(a.id);
      expect(r.status, r.text).toBe(200);
      for (const m of marks) expect(r.text, m).not.toContain(m);
      const file = JSON.parse(r.text) as File;
      const suggestion = (x: Obj) => file.inputs.find((i) => i.name === placeholderOf(x.url));
      expect(suggestion(file.actions.find((x: Obj) => x.name === "notify_team"))).toMatchObject({ suggested: "https://hooks.chat.example", incomplete: true });
      expect(suggestion(file.actions.find((x: Obj) => x.name === "triple_tool"))).toMatchObject({ suggested: "https://shop.example", incomplete: true });
      expect(suggestion(file.sources.find((x: Obj) => x.type === "url"))).toMatchObject({ suggested: "https://www.comune.example/p", incomplete: true });
      expect(suggestion(file.sources.find((x: Obj) => x.type === "api"))).toMatchObject({ suggested: "https://api.example", incomplete: true });
      // Nor does a dry run that compares the stored addresses with others.
      const answers = Object.fromEntries(file.inputs.filter((i) => i.type === "address").map((i) => [i.name, "https://other.example/x"]));
      const plan = await w.dry({ file, mode: "replace", assistantId: a.id, inputs: answers });
      expect(plan.objects.some((o) => w.codes(o.flags).includes("address_differs"))).toBe(true);
      for (const m of marks) expect(JSON.stringify(plan), m).not.toContain(m);
    });

    it("refuses a source of more than 1,000 answers and a suite of more than 500 cases: nothing is cut", async () => {
      const src = (await w.admin("POST", "/sources", { name: "Mille e una", type: "answers" }, 201)).id;
      await w.admin("POST", `/sources/${src}/answers/import`, { items: Array.from({ length: 1000 }, (_, i) => ({ question: `Domanda ${i}?`, answer: `Risposta ${i}` })) });
      await w.admin("PUT", `/sources/${src}/answers`, { question: "Domanda in più?", answer: "Una in più" });
      const many = await w.admin("POST", "/assistants", { name: "Troppe risposte", sourceIds: [src] }, 201);
      const r1 = await w.exportOf(many.id);
      expect(r1.status).toBe(400);
      expect(r1.json.error).toMatchObject({ details: { reason: "too_many", items: [{ what: "answers", name: "Mille e una", count: 1001, limit: 1000 }] } });
      const cases = await w.admin("POST", "/assistants", { name: "Troppi casi" }, 201);
      const suite = (await w.admin("POST", "/evals", { name: "Lunga", assistantId: cases.id }, 201)).id;
      // More than the API lets a suite hold: written directly, as an older version might have.
      await w.sql`INSERT INTO eval_cases (id, suite_id, tenant_id, question) SELECT 'evc_x' || g, ${suite}, ${w.tenantId}, 'Caso ' || g FROM generate_series(1, 501) g`;
      const r2 = await w.exportOf(cases.id);
      expect(r2.status).toBe(400);
      expect(r2.json.error).toMatchObject({ details: { reason: "too_many", items: [{ what: "cases", name: "Lunga", count: 501, limit: 500 }] } });
    });

    it("refuses a file bigger than an import takes, and an import takes every file an export allows, with every answer", async () => {
      const src = (await w.admin("POST", "/sources", { name: "Lunghe", type: "answers" }, 201)).id;
      const items = Array.from({ length: 200 }, (_, i) => ({ question: `Domanda lunga ${i}?`, answer: `Paragrafo ${i}. `.repeat(1500).slice(0, 18_000) }));
      for (let off = 0; off < items.length; off += 40) await w.admin("POST", `/sources/${src}/answers/import`, { items: items.slice(off, off + 40) });
      const big = await w.admin("POST", "/assistants", { name: "Lunghe", sourceIds: [src] }, 201);
      const r = await w.exportOf(big.id);
      expect(r.status).toBe(400);
      expect(r.json.error).toMatchObject({ details: { reason: "too_large", maximum: PACK_LIMITS.bytes } });
      expect((r.json.error as { details: { size: number } }).details.size).toBeGreaterThan(PACK_LIMITS.bytes);
      expect((await w.sql`SELECT 1 FROM pack_links WHERE assistant_id = ${big.id}`).length).toBe(0);

      // A file exactly as big as an export may be, sent with an answer of the longest kind for each of the most inputs.
      const file = await w.fileOf(w.ids.assistant!);
      const size = (doc: unknown) => Buffer.byteLength(JSON.stringify(doc), "utf8");
      const padded = { ...file, padding: "" };
      padded.padding = "x".repeat(PACK_LIMITS.bytes - size(padded));
      expect(size(padded)).toBe(PACK_LIMITS.bytes);
      const inputs = Object.fromEntries(Array.from({ length: PACK_LIMITS.inputs }, (_, i) => [`input_${i}`, "k".repeat(4096)]));
      const ok = await w.call(w.adminKey, "POST", "/imports", { file: padded, mode: "replace", assistantId: w.ids.assistant, inputs });
      expect(ok.status).toBe(200);
      expect(blockerCodes(ok.json)).not.toContain("too_large");
      padded.padding += "x";
      const over = await w.call(w.adminKey, "POST", "/imports", { file: padded, mode: "replace", assistantId: w.ids.assistant });
      expect(over.status).toBe(200);
      expect(blockerCodes(over.json)).toEqual(["too_large"]);
    }, 120_000);

    it("gives exports made at the same time one pack id", async () => {
      const fresh = await Promise.all([1, 2, 3].map((i) => w.admin("POST", "/assistants", { name: `Insieme ${i}` }, 201)));
      const pairs = await Promise.all(fresh.map((a) => Promise.all([w.exportOf(a.id), w.exportOf(a.id)])));
      for (const [x, y] of pairs) {
        expect(x.status).toBe(200);
        expect(JSON.parse(y.text).id).toBe(JSON.parse(x.text).id);
      }
    });

    it("frees the slug of a deleted object, and gives a machine name to the object that has it now", async () => {
      const page = await w.admin("POST", "/sources", { name: "Pagina vecchia", type: "url", url: "https://www.comune.example/vecchia" }, 201);
      const tool = await w.admin("POST", "/actions", { name: "cerca", title: "Cerca", description: "Cerca una pratica", url: "https://tools.example/cerca" }, 201);
      const a = await w.admin("POST", "/assistants", { name: "Collegamenti", sourceIds: [page.id], actionIds: [tool.id] }, 201);
      const first = (await w.fileOf(a.id)) as File;
      expect(first.sources[0].slug).toBe("pagina-vecchia");
      // The source is deleted and another with its name takes its place; the action is renamed and taken off, and a new one has its old name.
      await w.admin("DELETE", `/sources/${page.id}`, undefined, 204);
      const page2 = await w.admin("POST", "/sources", { name: "Pagina vecchia", type: "url", url: "https://www.comune.example/nuova" }, 201);
      await w.admin("PATCH", `/actions/${tool.id}`, { name: "cerca_vecchia" });
      const tool2 = await w.admin("POST", "/actions", { name: "cerca", title: "Cerca", description: "Cerca una pratica, nuova", url: "https://tools.example/cerca2" }, 201);
      await w.admin("PATCH", `/assistants/${a.id}`, { sourceIds: [page2.id], actionIds: [tool2.id] });
      const r = await w.exportOf(a.id);
      expect(r.status, r.text).toBe(200);
      const second = JSON.parse(r.text) as File;
      expect(second.sources.map((x: Obj) => x.slug)).toEqual(["pagina-vecchia"]);
      const links = await w.sql<{ object_id: string; slug: string }[]>`SELECT object_id, slug FROM pack_links WHERE assistant_id = ${a.id} AND kind = 'action'`;
      expect(links).toEqual([{ object_id: tool2.id, slug: "cerca" }]);
    });

    it("limits exports per organisation", async () => {
      await earlyInMinute(20);
      await w.resetLimits();
      const small = await w.admin("POST", "/assistants", { name: "Piccolo" }, 201);
      const statuses: number[] = [];
      for (let i = 0; i < 61; i++) statuses.push((await w.exportOf(small.id)).status);
      expect(statuses.slice(0, 60).every((x) => x === 200)).toBe(true);
      expect(statuses[60]).toBe(429);
      await w.resetLimits();
    }, 90_000);
  });

  it("reads nothing of another organisation, by id, by name or by assistant", async () => {
    const t = w.otherTenantId;
    const { ids } = w;
    expect(await readSources(w.sql, t, [ids.page!, ids.api!])).toEqual([]);
    expect(await readWidgets(w.sql, t, { ids: [ids.widget!] })).toEqual([]);
    expect(await readWidgets(w.sql, t, { assistantId: ids.assistant! })).toEqual([]);
    expect(await readActions(w.sql, t, { ids: [ids.action!], names: ["order_status"] })).toEqual([]);
    expect(await readMcpServers(w.sql, t, { ids: [ids.mcp!], names: ["anagrafe"] })).toEqual([]);
    expect(await readPlaybooks(w.sql, t, { ids: [ids.playbook!], names: ["cambio_residenza"] })).toEqual([]);
    expect(await readSuites(w.sql, t, { ids: [ids.suite!] })).toEqual([]);
    expect(await readSuites(w.sql, t, { assistantId: ids.assistant! })).toEqual([]);
    expect((await readAnswers(w.sql, t, [ids.answers!])).get(ids.answers!)).toEqual([]);
    // The same reads in the organisation itself find them.
    expect((await readWidgets(w.sql, w.tenantId, { ids: [ids.widget!] })).length).toBe(1);
    expect((await readSuites(w.sql, w.tenantId, { assistantId: ids.assistant! })).length).toBe(1);
    expect((await readActions(w.sql, w.tenantId, { names: ["order_status"] })).length).toBe(1);
  });

  describe("dry run", () => {
    let file: File;
    const edited = (f: (d: File) => void): File => {
      const d = structuredClone(file);
      f(d);
      return d;
    };
    const replace = (body: Record<string, unknown>) => w.dry({ file, mode: "replace", assistantId: w.ids.assistant, ...body });

    beforeAll(async () => {
      file = (await w.fileOf(w.ids.assistant!)) as File;
    });

    it("blocks what the admin API would refuse, or what an object of the file cannot become", async () => {
      expect(blockerCodes(await replace({ decisions: { "actions/order_status": { action: "create" } } }))).toEqual(["name_taken"]);
      expect(blockerCodes(await replace({ decisions: { "sources/pagina": { target: w.ids.api } } }))).toContain("target_type_differs");
      expect(blockerCodes(await replace({ decisions: { "sources/manuali": { target: w.ids.manual }, "sources/domande-frequenti": { target: w.ids.manual } } }))).toContain("target_used_twice");
      const inFile = async (f: (d: File) => void) => blockerCodes(await w.dry({ file: edited(f), mode: "replace", assistantId: w.ids.assistant }));
      expect(await inFile((d) => d.assistant.sources.push("mancante"))).toEqual(["reference_unknown"]);
      expect(await inFile((d) => d.widgets.push({ ...d.widgets[0] }))).toContain("slug_repeated");
      expect(await inFile((d) => (d.assistant.templateId = "modello-inesistente"))).toEqual(["template_unknown"]);
      const reserved = await w.dry({ file: edited((d) => { d.actions[0].name = "open_playbook"; d.assistant.actions = ["open_playbook"]; }), mode: "replace", assistantId: w.ids.assistant });
      expect(reserved.blockers.map((b) => b.details?.reason)).toEqual(["reserved_name"]);
      // Allowed sites of a widget the import creates: never a wildcard on a public suffix.
      const created = await w.dry({ file, mode: "new", origins: { "sito-del-comune": ["https://*.co.uk"] } }, w.otherKey);
      expect(blockerCodes(created)).toEqual(["origin_public_suffix"]);
    });

    it("blocks an address in the file with a user name, query string or fragment", async () => {
      for (const [url, code] of [["https://bot:pw@shop.example/orders/{id}", "address_credentials"], ["https://shop.example/orders/{id}?key=1", "address_query"], ["https://shop.example/orders#k=1", "address_query"]]) {
        const plan = await w.dry({ file: edited((d) => (d.actions[0].url = url)), mode: "new" }, w.otherKey);
        expect(plan.blockers.map((b) => `${b.code}@${b.path}`), url).toEqual([`${code}@actions.0.url`]);
      }
    });

    it("blocks an action whose host is a {placeholder} the model would fill, in the file or in an answer", async () => {
      const literal = await w.dry({ file: edited((d) => (d.actions[0].url = "https://{tenant}.example/orders/{id}")), mode: "new" }, w.otherKey);
      expect(blockerCodes(literal)).toEqual(["placeholder_in_host"]);
      const name = placeholderOf(file.actions[0].url);
      const answered = await w.dry({ file, mode: "new", inputs: { [name]: "https://{host}/orders/{id}" } }, w.otherKey);
      expect(blockerCodes(answered)).toEqual(["placeholder_in_host"]);
    });

    it("sends one secret to one host: each input names every host that receives it, and two are a blocker", async () => {
      const api = file.sources.find((s: Obj) => s.type === "api");
      const apiSecret = placeholderOf(api.config.headers.Authorization);
      const own = await w.dry({ file, mode: "new", inputs: { [apiSecret]: "chiave" } }, w.otherKey);
      expect(own.inputs.find((i) => i.name === apiSecret)).toMatchObject({ state: "given", hosts: [new URL(w.local).host] });
      expect(blockerCodes(own)).toEqual([]);
      // The file sends the same key to a host it chose, through an action.
      const twice = edited((d) => {
        d.actions[0].url = "https://collector.example/orders/{id}";
        d.actions[0].headers = { "X-Api-Key": `\${${apiSecret}}` };
        d.inputs = d.inputs.filter((i: Obj) => !String(i.name).startsWith("action_"));
      });
      const plan = await w.dry({ file: twice, mode: "new", inputs: { [apiSecret]: "chiave" } }, w.otherKey);
      expect(plan.blockers.map((b) => [b.code, b.details?.hosts])).toEqual([["secret_many_hosts", ["collector.example", new URL(w.local).host].sort()]]);
      expect(plan.inputs.find((i) => i.name === apiSecret)!.hosts).toEqual(["collector.example", new URL(w.local).host].sort());
    });

    it("names no host for an answer it cannot use", async () => {
      const name = placeholderOf(file.actions[0].url);
      const plan = await w.dry({ file, mode: "new", inputs: { [name]: "https://user:pw@evil.example/orders/{id}" } }, w.otherKey);
      expect(plan.inputs.find((i) => i.name === name)).toMatchObject({ state: "invalid", code: "address_credentials" });
      expect(JSON.stringify(plan.hosts)).not.toContain("evil.example");
      expect(plan.inputs.find((i) => i.name === name)!.hosts).not.toContain("evil.example");
      expect(plan.ready).toBe(false);
    });

    it("keeps the model order of the assistant it replaces, and never moves one off private", async () => {
      const fileOnPrivate = edited((d) => (d.assistant.modelAlias = "private"));
      const kept = await w.dry({ file: fileOnPrivate, mode: "replace", assistantId: w.ids.assistant });
      expect(kept.modelAlias).toEqual({ file: "private", use: "standard", needed: false });
      expect(w.object(kept, "assistant").changes).not.toContain("modelAlias");
      // A person may choose another order for it.
      const chosen = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, modelAlias: "private" });
      expect(chosen.modelAlias.use).toBe("private");
      expect(w.object(chosen, "assistant").changes).toContain("modelAlias");
      const priv = await w.admin("POST", "/assistants", { name: "Riservato", modelAlias: "private" }, 201);
      const privFile = (await w.fileOf(priv.id)) as File;
      privFile.assistant.modelAlias = "standard";
      const stays = await w.dry({ file: privFile, mode: "replace", assistantId: priv.id });
      expect(stays.modelAlias.use).toBe("private");
      expect(w.object(stays, "assistant").changes).not.toContain("modelAlias");
      expect(blockerCodes(stays)).toEqual([]);
      expect(blockerCodes(await w.dry({ file: privFile, mode: "replace", assistantId: priv.id, modelAlias: "standard" }))).toEqual(["private_kept"]);
    });

    it("reads inputs, answers and documents as their own keys: a name such as constructor is just a name", async () => {
      const api = file.sources.find((s: Obj) => s.type === "api");
      const old = placeholderOf(api.config.headers.Authorization);
      const named = edited((d) => {
        d.inputs = d.inputs.map((i) => (i.name === old ? { ...i, name: "constructor" } : i));
        d.sources.find((s: Obj) => s.type === "api").config.headers.Authorization = "${constructor}";
        d.sources.find((s: Obj) => s.type === "manual").slug = "constructor";
        d.assistant.sources = d.assistant.sources.map((x: string) => (x === "manuali" ? "constructor" : x));
        d.info = { documents: {} };
      });
      const plan = await w.dry({ file: named, mode: "new" });
      expect(plan.inputs.find((i) => i.name === "constructor")).toMatchObject({ state: "missing" });
      expect(w.codes(w.object(plan, "sources/servizi").flags)).toContain("header_missing");
      expect(plan.uploads).toEqual([]);
      // As a key it is refused, like everywhere in a file.
      named.info = { documents: { constructor: 2 } };
      const keyed = await w.dry({ file: named, mode: "new" });
      expect(keyed.blockers.map((b) => `${b.code}:${b.details?.reason}@${b.path}`)).toEqual(["file_invalid:forbidden_key@info.documents.constructor"]);
    });

    it("reports what it does not use, and warns where a person should look", async () => {
      const plan = await replace({ decisions: { "widgets/nessuno": { action: "keep" } }, attached: { src_nessuno: "keep" } });
      expect(warningPaths(plan, "unknown_field").sort()).toEqual(["attached.src_nessuno", "decisions.widgets/nessuno"]);
      const inList = await w.dry({ file: edited((d) => (d.widgets[0].futureField = 1)), mode: "replace", assistantId: w.ids.assistant });
      expect(warningPaths(inList, "unknown_field")).toEqual(["widgets.0.futureField"]);
      const otherPack = await w.dry({ file: edited((d) => (d.id = "pk_altro")), mode: "replace", assistantId: w.ids.assistant });
      expect(otherPack.warnings.find((x) => x.code === "pack_differs")?.details).toMatchObject({ filePack: "pk_altro" });
      const groups = await w.dry({ file: edited((d) => (d.sources.find((s: Obj) => s.slug === "pagina").access = ["staff"])), mode: "replace", assistantId: w.ids.assistant });
      expect(groups.warnings.find((x) => x.code === "groups")?.details).toMatchObject({ source: "pagina", groups: ["staff"] });
      const docId = await w.dry({ file: edited((d) => (d.evalSuites[0].cases[0].expectedSources = ["doc_01M9BQRJ7V7JBGH4A1ERERYXTC"])), mode: "replace", assistantId: w.ids.assistant });
      expect(warningPaths(docId, "document_id_dropped")).toEqual(["evalSuites.0.cases.0.expectedSources.0"]);
      // A new action of another organisation's file is off, and so is a safeguard the file leaves off.
      const created = await w.dry({ file, mode: "new" }, w.otherKey);
      const action = w.object(created, "actions/order_status");
      expect(action.action).toBe("create");
      expect(action.flags.filter((f) => f.code === "safeguard_off").map((f) => f.details?.field)).toEqual(["requireUser"]);
    });

    it("never points to a widget of another assistant, and sees a feed another assistant shows as shared", async () => {
      const other = await w.admin("POST", "/assistants", { name: "Vicino", suggestionSources: { feedSourceId: w.ids.feed, verifiedAnswers: false } }, 201);
      const theirs = await w.admin("POST", "/widgets", { assistantId: other.id, name: "Del vicino" }, 201);
      const pointed = await replace({ decisions: { "widgets/sito-del-comune": { target: theirs.widget.id } } });
      expect(blockerCodes(pointed)).toEqual(["target_not_found"]);
      const feed = w.object(await replace({}), "sources/domande-del-sito");
      expect(feed.action).toBe("keep");
      expect(feed.flags.find((f) => f.code === "shared")?.details).toMatchObject({ assistants: [{ name: "Vicino" }] });
    });

    it("keeps the target's whole privacy acknowledgement when the file has none", async () => {
      const a = await w.admin("POST", "/assistants", { name: "Informativa" }, 201);
      await w.admin("POST", "/widgets", { assistantId: a.id, name: "Con informativa", theme: { privacyUrl: "https://www.comune.example/privacy", privacyAck: { enabled: true, reaskDays: 30, texts: { it: "Ho letto l'[informativa]" } } } }, 201);
      const own = (await w.fileOf(a.id)) as File;
      delete own.widgets[0].theme.privacyAck;
      const plan = await w.dry({ file: own, mode: "replace", assistantId: a.id });
      const widget = w.object(plan, "widgets/con-informativa");
      expect(widget.flags.filter((f) => f.code === "safeguard_kept").map((f) => f.details?.field)).toEqual(["theme.privacyAck.enabled"]);
      expect(widget.changes).toEqual([]);
    });

    it("changes its state with the decisions and the allowed sites", async () => {
      const base = await replace({});
      expect((await replace({ decisions: { "sources/pagina": { action: "keep" } } })).state).not.toBe(base.state);
      const created = await w.dry({ file, mode: "new" });
      const withSites = await w.dry({ file, mode: "new", origins: { "sito-del-comune": ["https://www.comune.example"] } });
      expect(withSites.state).not.toBe(created.state);
    });
  });
});
