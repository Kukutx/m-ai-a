/**
 * The dry run of an import against Postgres: nothing written and nothing called, matching by link and name, shared
 * objects, placeholders, versions, an untrusted file, rows, what the file lacks, another organisation's objects, the
 * state, and every safeguard field by field.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { McpServerInput, PACK_GUARDS, type PackGuardKind } from "@m-ai-a/protocol";
import { createMcpServer } from "../src/mcp/servers.js";
import { packChecksum } from "../src/packs/form.js";
import { MARKERS, ORIGIN, packWorld, type Doc, type Obj } from "./fixtures/packWorld.js";

const w = packWorld(8802);

describe.skipIf(!w.db)("pack import, dry run (postgres)", () => {
  beforeAll(w.setup);
  beforeEach(w.resetLimits);
  afterAll(async () => {
    vi.restoreAllMocks();
    await w.teardown();
  });

  describe("dry run", () => {
    it("matches the export with its own assistant: everything by link, nothing changes", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const plan = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      expect(plan.blockers).toEqual([]);
      expect(plan.pack).toMatchObject({ id: file.id, checksum: packChecksum(file) });
      for (const o of plan.objects) {
        expect(o.action, o.key).toBe("update");
        expect(o.changes, o.key).toEqual([]);
        expect(o.matchedBy, o.key).toBe("link");
        expect(w.codes(o.flags), o.key).toEqual([]);
      }
      expect(w.object(plan, "sources/domande-frequenti").rows).toEqual({ added: 0, unchanged: 2, updated: 0, kept: 0 });
      expect(w.object(plan, "evalSuites/domande-di-prova").rows).toEqual({ added: 0, unchanged: 3, updated: 0, kept: 0 });
      expect(plan.attached.filter((a) => a.action !== "untouched")).toEqual([]);
      expect(plan.inputs.every((i) => i.state === "unused")).toBe(true);
      expect(plan.ready).toBe(true);
      // What the server will call, the target's addresses kept.
      expect(plan.hosts.server).toEqual([new URL(w.local).host, "shop.example", "www.comune.example"]);
      expect(plan.modelAlias).toEqual({ file: "standard", use: "standard", needed: false });
    });

    it("as a new assistant: creates the assistant's own parts, asks the inputs, keeps shared tools", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const plan = await w.dry({ file, mode: "new" });
      expect(plan.blockers).toEqual([]);
      expect(w.object(plan, "assistant").action).toBe("create");
      for (const k of ["widgets/sito-del-comune", "sources/servizi", "sources/manuali", "evalSuites/domande-di-prova"]) expect(w.object(plan, k).action, k).toBe("create");
      // Actions, MCP servers and playbooks have one machine name per organisation: the existing ones, used by Sportello.
      for (const k of ["actions/order_status", "mcpServers/anagrafe", "playbooks/cambio_residenza"]) {
        expect(w.object(plan, k)).toMatchObject({ action: "keep", matchedBy: "name" });
        expect(w.codes(w.object(plan, k).flags)).toContain("shared");
      }
      expect(w.object(plan, "evalSuites/domande-di-prova").rows).toEqual({ added: 3, unchanged: 0, updated: 0, kept: 0 });
      const api = plan.inputs.find((i) => i.usedBy.includes("sources/servizi") && i.type === "address")!;
      expect(api).toMatchObject({ needed: true, state: "missing", incomplete: true, hosts: [new URL(w.local).host] });
      expect(plan.inputs.find((i) => i.usedBy.includes("sources/pagina"))).toMatchObject({ state: "suggested", hosts: ["www.comune.example"] });
      // The actions and MCP servers are kept as they are: their inputs are not needed, and name no host.
      for (const i of plan.inputs.filter((x) => x.usedBy.some((k) => k.startsWith("actions/") || k.startsWith("mcpServers/")))) expect(i, i.name).toMatchObject({ needed: false, state: "unused", hosts: [] });
      const feed = plan.inputs.find((i) => i.usedBy.includes("sources/domande-del-sito") && i.type === "address")!;
      expect(w.codes(w.object(plan, "sources/servizi").flags)).toContain("header_missing");
      expect(w.codes(plan.warnings)).toEqual(expect.arrayContaining(["address_incomplete", "uploads_missing", "safeguard_off"]));
      expect(plan.uploads).toEqual([{ source: "manuali", documents: 1 }]);
      expect(plan.hosts.links).toEqual(expect.arrayContaining(["www.comune.example"]));
      expect(plan.hosts.texts).toEqual(["www.comune.example"]);
      expect(plan.ready).toBe(false);
      const answered = await w.dry({ file, mode: "new", inputs: { [api.name]: `${w.local}/servizi?key=nuova`, [feed.name]: `${w.local}/feed` } });
      expect(answered.inputs.find((i) => i.name === api.name)!.state).toBe("given");
      expect(answered.hosts.server).toEqual(expect.arrayContaining([new URL(w.local).host, "www.comune.example"]));
      expect(answered.ready).toBe(true);
    });

    it("writes no configuration, calls nothing outside, and keeps secrets out of its answer and the logs", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const before = await w.snapshot();
      const answers = Object.fromEntries(file.inputs.map((i) => [i.name, i.type === "secret" ? "MARKER_HEADER_9" : `${w.local}/x`]));
      const decisions = Object.fromEntries(["sources/servizi", "actions/order_status", "mcpServers/anagrafe"].map((k) => [k, { addresses: "file", guards: "file", rows: "file" }]));
      const plans = [
        await w.dry({ file, mode: "new", inputs: answers, origins: { "sito-del-comune": [ORIGIN] } }),
        await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, inputs: answers, decisions }),
      ];
      expect(await w.snapshot()).toEqual(before);
      expect(w.hits).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
      for (const p of plans) for (const m of [...MARKERS, "MARKER_HEADER_9"]) expect(JSON.stringify(p), m).not.toContain(m);
      for (const m of [...MARKERS, "MARKER_HEADER_9"]) expect(w.logLines.join("\n"), m).not.toContain(m);
      expect((await w.sql`SELECT 1 FROM audit_log WHERE route = '/v1/admin/imports'`).length).toBe(0);
      // Taking the file's address replaces the headers: a secret given is the new header, the tool goes off.
      expect(w.codes(w.object(plans[1]!, "actions/order_status").flags)).toEqual(expect.arrayContaining(["address_differs", "will_be_off"]));
      expect(w.object(plans[1]!, "actions/order_status").changes).toEqual(expect.arrayContaining(["url", "headers"]));
    });

    it("keeps the target's address and headers unless the file's is taken", async () => {
      const file = (await w.fileOf(w.ids.assistant!)) as Doc & { actions: Obj[] };
      const name = /^\$\{(.+)\}$/.exec(file.actions[0]!.url as string)![1]!;
      const moved = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, inputs: { [name]: "https://other.example/orders/{id}" } });
      const o = w.object(moved, "actions/order_status");
      expect(o.changes).toEqual([]);
      // Hosts only: the stored address's path and query may hold a key.
      expect(o.flags.find((f) => f.code === "address_differs")?.details).toEqual({ file: "https://other.example", target: "https://shop.example", part: "host" });
      expect(JSON.stringify(moved)).not.toContain("orders");
      expect(moved.inputs.find((i) => i.name === name)!.needed).toBe(false);
      // Taken, without a secret: the stored header does not follow, it is removed and asked.
      const taken = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, inputs: { [name]: "https://other.example/orders/{id}" }, decisions: { "actions/order_status": { addresses: "file" } } });
      const t = w.object(taken, "actions/order_status");
      expect(t.changes).toEqual(["headers.X-Api-Key", "url"]);
      expect(w.codes(t.flags)).toEqual(expect.arrayContaining(["header_missing", "will_be_off"]));
      expect(taken.hosts.server).toContain("other.example");
    });

    it("checks placeholders: an undeclared one is text, a declared one stands only where it may", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const with_ = (f: (d: Doc & Record<string, any>) => void) => {
        const d = structuredClone(file) as Doc & Record<string, any>;
        f(d);
        return d;
      };
      expect((await w.dry({ file: with_((d) => (d.assistant.instructions = "Scrivi ${nome} nel modulo")), mode: "new" })).blockers).toEqual([]);
      const declared = file.inputs[0]!.name;
      const misplaced = await w.dry({ file: with_((d) => (d.assistant.instructions = `Vedi \${${declared}}`)), mode: "new" });
      expect(misplaced.blockers.map((b) => `${b.code}@${b.path}`)).toEqual(["placeholder_misplaced@assistant.instructions"]);
      const address = file.inputs.find((i) => i.type === "address" && i.name.startsWith("action"))!.name;
      const host = await w.dry({ file: with_((d) => (d.actions[0].url = `\${${address}}.example.org/x`)), mode: "new" });
      expect(w.codes(host.blockers)).toEqual(["placeholder_misplaced"]);
      const literal = await w.dry({ file: with_((d) => (d.actions[0].headers = { "X-Api-Key": "chiave-in-chiaro" })), mode: "new" });
      expect(w.codes(literal.blockers)).toEqual(["header_not_secret"]);
      const userInAnswer = await w.dry({ file, mode: "new", inputs: { [address]: "https://user:pw@shop.example/orders/{id}" } });
      expect(userInAnswer.inputs.find((i) => i.name === address)).toMatchObject({ state: "invalid", code: "address_credentials" });
      expect(userInAnswer.ready).toBe(false);
    });

    it("refuses newer files and unknown required features, and reports fields it does not know", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      expect(w.codes((await w.dry({ file: { ...file, formatVersion: 2 }, mode: "new" })).blockers)).toEqual(["format_newer"]);
      expect(w.codes((await w.dry({ file: { ...file, minProductVersion: "99.0.0" }, mode: "new" })).blockers)).toEqual(["product_older"]);
      expect(w.codes((await w.dry({ file: { ...file, requires: ["when"] }, mode: "new" })).blockers)).toEqual(["requires_unknown"]);
      const future = await w.dry({ file: { ...file, assistant: { ...(file.assistant as Obj), futureField: true } }, mode: "replace", assistantId: w.ids.assistant });
      expect(future.blockers).toEqual([]);
      expect(future.warnings.filter((w) => w.code === "unknown_field").map((w) => w.path)).toEqual(["assistant.futureField"]);
      expect(w.object(future, "assistant").changes).toEqual([]);
      const noAssistant = { ...file } as Record<string, unknown>;
      delete noAssistant.assistant;
      expect(w.codes((await w.dry({ file: noAssistant, mode: "new" })).blockers)).toEqual(["no_assistant"]);
    });

    it("treats the file as untrusted: depth, keys, NUL, counts and size", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      let deep: unknown = "x";
      for (let i = 0; i < 40; i++) deep = { d: deep };
      expect((await w.dry({ file: { ...file, extra: deep }, mode: "new" })).blockers.map((b) => b.details?.reason)).toEqual(["too_deep"]);
      const proto = JSON.stringify({ file, mode: "new" }).replace('"assistant":{', '"assistant":{"__proto__":{"groundedOnly":false},');
      const r = await w.call(w.adminKey, "POST", "/imports", proto);
      expect(r.status).toBe(200);
      expect(r.json.blockers.map((b) => `${b.code}:${b.details?.reason}@${b.path}`)).toEqual(["file_invalid:forbidden_key@assistant.__proto__"]);
      const nul = await w.call(w.adminKey, "POST", "/imports", { file: { ...file, name: "a\u0000b" }, mode: "new" });
      expect(nul.status).toBe(400);
      expect(nul.json.error).toMatchObject({ details: [{ reason: "text_unstorable" }] });
      const widgets = Array.from({ length: 21 }, (_, i) => ({ ...(file.widgets as Obj[])[0], slug: `w${i}` }));
      expect(w.codes((await w.dry({ file: { ...file, widgets }, mode: "new" })).blockers)).toEqual(["too_many"]);
      const huge = await w.call(w.adminKey, "POST", "/imports", { file: { ...file, description: "x".repeat(4 * 1024 * 1024) }, mode: "new" });
      expect(huge.status).toBe(413);
    });

    it("is for administrators: other roles get 403", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      for (const role of ["editor", "analyst", "agent", "viewer"]) expect((await w.call(w.tokens[role]!, "POST", "/imports", { file, mode: "new" })).status, role).toBe(403);
    });

    it("never matches another organisation's objects", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const plan = await w.dry({ file, mode: "new" }, w.otherKey);
      for (const k of ["actions/order_status", "mcpServers/anagrafe", "playbooks/cambio_residenza"]) expect(w.object(plan, k)).toMatchObject({ action: "create", target: null });
      const pointed = await w.dry({ file, mode: "new", decisions: { "sources/pagina": { target: w.ids.page, action: "update" } } }, w.otherKey);
      expect(w.codes(pointed.blockers)).toEqual(["target_not_found", "target_not_found"]);
      expect((await w.call(w.otherKey, "POST", "/imports", { file, mode: "replace", assistantId: w.ids.assistant })).status).toBe(404);
      expect((await w.call(w.otherKey, "POST", "/imports", { file, mode: "replace" })).status).toBe(400);
      expect((await w.call(w.adminKey, "POST", "/imports", { file, mode: "new", apply: true })).json.error).toMatchObject({ details: { reason: "apply_unavailable" } });
    });

    it("keeps shared objects by default, and changes them for every assistant when chosen", async () => {
      await w.admin("POST", "/assistants", { name: "Altro sportello", sourceIds: [w.ids.page] }, 201);
      const file = (await w.fileOf(w.ids.assistant!)) as Doc & { sources: Obj[] };
      file.sources.find((x) => x.slug === "pagina")!.maxPages = 10;
      const plan = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      const page = w.object(plan, "sources/pagina");
      expect(page).toMatchObject({ action: "keep", changes: [] });
      expect(page.flags.find((f) => f.code === "shared")?.details).toMatchObject({ assistants: [{ name: "Altro sportello" }] });
      const chosen = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, decisions: { "sources/pagina": { action: "update" } } });
      expect(w.object(chosen, "sources/pagina")).toMatchObject({ action: "update", changes: ["maxPages"] });
    });

    it("tells what changed here, keeps what was added here, and detaches what the last import had", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      await w.admin("PATCH", `/playbooks/${w.ids.playbook}`, { title: "Residenza" });
      const extra = await w.admin("POST", "/actions", { name: "extra_tool", title: "Extra", description: "Uno strumento aggiunto qui", url: "https://tools.example/x" }, 201);
      await w.admin("PATCH", `/assistants/${w.ids.assistant}`, { actionIds: [w.ids.action, extra.id] });
      const plan = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      expect(w.codes(w.object(plan, "playbooks/cambio_residenza").flags)).toContain("changed_here");
      expect(w.object(plan, "playbooks/cambio_residenza").changes).toEqual(["title"]);
      expect(w.codes(w.object(plan, "assistant").flags)).toContain("changed_here");
      // After an export alone, what the file lacks stays attached.
      expect(plan.attached.find((a) => a.id === extra.id)).toMatchObject({ action: "keep", inLastImport: false });
      expect(w.object(plan, "assistant").changes).toEqual([]);
      // The last imported file of this pack had it: it was removed from the pack since, so it is detached.
      const withExtra = { ...file, actions: [...(file.actions as Obj[]), { name: "extra_tool", title: "Extra", description: "Uno strumento aggiunto qui", url: "https://tools.example/x", headers: {} }] };
      await w.sql`INSERT INTO pack_runs (id, tenant_id, assistant_id, mode, pack_id, checksum, file) VALUES ('pkr_test_1', ${w.tenantId}, ${w.ids.assistant!}, 'replace', ${file.id as string}, 'x', ${w.sql.json(withExtra as never)})`;
      const after = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      expect(after.attached.find((a) => a.id === extra.id)).toMatchObject({ action: "detach", inLastImport: true });
      expect(w.codes(after.warnings)).toContain("detached");
      expect(w.object(after, "assistant").changes).toEqual(["actions"]);
      expect(after.lastImport).toMatchObject({ runId: "pkr_test_1", packId: file.id });
      const kept = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, attached: { [extra.id]: "keep" } });
      expect(kept.attached.find((a) => a.id === extra.id)!.action).toBe("keep");
      await w.sql`DELETE FROM pack_runs WHERE id = 'pkr_test_1'`;
    });

    it("merges rows: added, unchanged, updated when changed only in the file, kept when edited here", async () => {
      const src = (await w.admin("POST", "/sources", { name: "Risposte", type: "answers" }, 201)).id;
      for (const [q, a] of [["Uno?", "a1"], ["Due?", "a2"], ["Tre?", "a3"]]) await w.admin("PUT", `/sources/${src}/answers`, { question: q, answer: a });
      const righe = await w.admin("POST", "/assistants", { name: "Righe", sourceIds: [src] }, 201);
      const suite = (await w.admin("POST", "/evals", { name: "Prove", assistantId: righe.id }, 201)).id;
      await w.admin("POST", `/evals/${suite}/cases`, { cases: Array.from({ length: 499 }, (_, i) => ({ question: `Domanda ${i}?` })) }, 201);
      const base = (await w.fileOf(righe.id)) as Doc & { sources: Obj[]; evalSuites: Obj[] };
      await w.sql`INSERT INTO pack_runs (id, tenant_id, assistant_id, mode, pack_id, checksum, file) VALUES ('pkr_test_2', ${w.tenantId}, ${righe.id}, 'new', ${base.id as string}, 'x', ${w.sql.json(base as never)})`;
      // Here, "Tre?" was edited after the import.
      const tre = (await w.admin("GET", `/sources/${src}/answers`)).find((x: Obj) => x.question === "Tre?");
      await w.admin("PUT", `/sources/${src}/answers`, { id: tre.id, question: "Tre?", answer: "a3 corretta qui" });
      const file = structuredClone(base);
      file.sources[0]!.answers = [
        { question: "Uno?", answer: "a1" },
        { question: "Due?", answer: "a2 nuova" },
        { question: "Tre?", answer: "a3 dal file" },
        { question: "Quattro?", answer: "a4" },
      ];
      // Cases the file lacks stay: two new ones (one question, two earlier turns) are two.
      file.evalSuites[0]!.cases = [
        { question: "E poi?", history: [{ role: "user", content: "A" }] },
        { question: "E poi?", history: [{ role: "user", content: "B" }] },
      ];
      const plan = await w.dry({ file, mode: "replace", assistantId: righe.id });
      expect(w.object(plan, "sources/risposte").rows).toEqual({ added: 1, unchanged: 1, updated: 1, kept: 1 });
      expect(w.codes(w.object(plan, "sources/risposte").flags)).toContain("rows_kept");
      expect(w.object(plan, "evalSuites/prove").rows).toEqual({ added: 2, unchanged: 0, updated: 0, kept: 0 });
      // 499 + 2 is more than a suite holds.
      expect(plan.blockers.map((b) => `${b.code}@${b.path}`)).toEqual(["too_many@evalSuites.0.cases"]);
      const taken = await w.dry({ file, mode: "replace", assistantId: righe.id, decisions: { "sources/risposte": { rows: "file" } } });
      expect(w.object(taken, "sources/risposte").rows).toEqual({ added: 1, unchanged: 1, updated: 2, kept: 0 });
      await w.sql`DELETE FROM pack_runs WHERE id = 'pkr_test_2'`;
    });

    it("limits dry runs per organisation", async () => {
      // The limiter counts per clock minute: start early in one, so the 61 requests fall in the same minute.
      const second = new Date().getUTCSeconds();
      if (second >= 45) await new Promise((ok) => setTimeout(ok, (61 - second) * 1000));
      await w.sql`DELETE FROM rate_limits`;
      const statuses: number[] = [];
      for (let i = 0; i < 61; i++) statuses.push((await w.call(w.otherKey, "POST", "/imports", { file: { format: "other" }, mode: "new" })).status);
      expect(statuses.slice(0, 60).every((x) => x === 200)).toBe(true);
      expect(statuses[60]).toBe(429);
      await w.sql`DELETE FROM rate_limits`;
    }, 60_000);

    it("gives the same state for the same request, another once the target changes", async () => {
      const file = await w.fileOf(w.ids.assistant!);
      const a = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      const b = await w.dry({ file, mode: "replace", assistantId: w.ids.assistant });
      expect(b.state).toBe(a.state);
      expect(a.state).toMatch(/^[0-9a-f]{64}$/);
      await w.admin("PATCH", `/assistants/${w.ids.assistant}`, { greeting: "Buongiorno!" });
      expect((await w.dry({ file, mode: "replace", assistantId: w.ids.assistant })).state).not.toBe(a.state);
      expect((await w.dry({ file, mode: "replace", assistantId: w.ids.assistant, inputs: { [file.inputs[0]!.name]: `${w.local}/y` } })).state).not.toBe(a.state);
    });
  });

  describe("safeguards, field by field", () => {
    // The safe value of each kind, and one the file may weaken it to. `enable`: safe is off.
    const STRONG: Record<PackGuardKind, unknown> = { switch: true, list: ["vietato"], template: "public-services", "signed-in": "signed-in", groups: ["staff"], tools: ["lookup"], enable: false };
    const WEAK: Record<PackGuardKind, unknown> = { switch: false, list: [], template: null, "signed-in": "everyone", groups: ["staff", "public"], tools: null, enable: true };
    /** A change listed at `guardrails` or `theme.privacyAck` covers the fields under it. */
    const covers = (changes: string[], field: string) => changes.some((c) => field === c || field.startsWith(`${c}.`));
    const g: Record<string, string> = {};
    let file: Doc & Record<string, any>;

    /** Sets a guard field on the target through the admin API. */
    const setTarget = async (section: string, field: string, value: unknown) => {
      if (section === "assistant") {
        const a = await w.admin("GET", `/assistants/${g.assistant}`);
        const body = field.startsWith("guardrails.") ? { guardrails: { ...a.guardrails, [field.slice(11)]: value } } : { [field]: value };
        await w.admin("PATCH", `/assistants/${g.assistant}`, body);
      } else if (section === "widgets" && field.includes(".")) {
        // A widget's theme and features are replaced as a whole.
        const wg = await w.admin("GET", `/widgets/${g.widget}`);
        const [part, ...rest] = field.split(".") as [string, ...string[]];
        const whole = structuredClone(wg[part]);
        let x = whole;
        for (const k of rest.slice(0, -1)) x = x[k];
        x[rest.at(-1)!] = value;
        await w.admin("PATCH", `/widgets/${g.widget}`, { [part]: whole });
      } else {
        const path = { widgets: `/widgets/${g.widget}`, sources: `/sources/${g.source}`, actions: `/actions/${g.action}`, mcpServers: `/mcp-servers/${g.mcp}` }[section]!;
        await w.admin("PATCH", path, { [field]: value });
      }
    };
    const fileWith = (section: string, field: string, value: unknown) => {
      const d = structuredClone(file);
      const o = section === "assistant" ? d.assistant : d[section][0];
      const keys = field.split(".");
      let x = o;
      for (const k of keys.slice(0, -1)) x = x[k];
      x[keys.at(-1)!] = value;
      return d;
    };
    const keyOf = (section: string) => (section === "assistant" ? "assistant" : `${section}/${(file[section][0] as Obj).slug ?? (file[section][0] as Obj).name}`);

    beforeAll(async () => {
      g.source = (await w.admin("POST", "/sources", { name: "Riservata", type: "manual", access: ["staff"] }, 201)).id;
      g.action = (await w.admin("POST", "/actions", { name: "guard_action", title: "G", description: "Un'azione protetta", url: "https://tools.example/g", confirm: true, requireUser: true }, 201)).id;
      g.mcp = (await createMcpServer(w.sql, w.s.secretsKey, w.tenantId, McpServerInput.parse({ name: "guard_mcp", title: "G", url: "https://mcp.example/g", confirm: true, requireUser: true, allowedTools: ["lookup"] }))).id;
      g.assistant = (await w.admin("POST", "/assistants", {
        name: "Guardie", sourceIds: [g.source], actionIds: [g.action], mcpServerIds: [g.mcp], redactPii: true, groundedOnly: true, templateId: "public-services", memory: false, clientTools: false,
        guardrails: { moderation: true, promptInjection: true, checkAnswers: true, blockedTerms: ["vietato"], blockedTopics: ["argomenti vietati"] },
      }, 201)).id;
      g.widget = (await w.admin("POST", "/widgets", {
        assistantId: g.assistant, name: "Area riservata", access: "signed-in",
        theme: { privacyUrl: "https://www.comune.example/privacy", privacyAck: { enabled: true } },
        features: { feedback: true, sources: true, history: true, voice: false, attachments: false, helpCenter: false },
      }, 201)).widget.id;
      file = (await w.fileOf(g.assistant!)) as Doc & Record<string, any>;
    });

    for (const guard of PACK_GUARDS) {
      it(`${guard.section}.${guard.field}`, async () => {
        const strong = guard.section === "assistant" && guard.field === "guardrails.blockedTopics" ? ["argomenti vietati"] : STRONG[guard.kind];
        const weak = WEAK[guard.kind];
        const key = keyOf(guard.section);
        const field = guard.field;
        // Weaker in the file: the target's value is kept and flagged.
        const kept = await w.dry({ file: fileWith(guard.section, field, weak), mode: "replace", assistantId: g.assistant });
        expect(kept.blockers).toEqual([]);
        const o = w.object(kept, key);
        expect(o.flags.filter((f) => f.code === "safeguard_kept").map((f) => f.details?.field)).toEqual([field]);
        expect(covers(o.changes, field), o.changes.join()).toBe(false);
        // Taken by a person: applied.
        const taken = await w.dry({ file: fileWith(guard.section, field, weak), mode: "replace", assistantId: g.assistant, decisions: { [key]: { guards: "file" } } });
        expect(covers(w.object(taken, key).changes, field)).toBe(true);
        expect(w.codes(w.object(taken, key).flags)).not.toContain("safeguard_kept");
        // Stricter in the file: applied like any other field.
        await setTarget(guard.section, field, weak);
        try {
          const stricter = await w.dry({ file: fileWith(guard.section, field, strong), mode: "replace", assistantId: g.assistant });
          expect(covers(w.object(stricter, key).changes, field)).toBe(true);
          expect(w.codes(w.object(stricter, key).flags)).not.toContain("safeguard_kept");
        } finally {
          await setTarget(guard.section, field, strong);
        }
      });
    }
  });
});
