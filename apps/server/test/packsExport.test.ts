/**
 * The export of a pack against Postgres: the one form, no secret in it (headers, user names and query strings), links
 * that keep the pack id and slugs, the limits, the audit entry and who may export.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pack } from "@m-ai-a/protocol";
import { packChecksum } from "../src/packs/form.js";
import { MARKERS, packWorld, type Doc, type Obj } from "./fixtures/packWorld.js";

const w = packWorld(8801);

/** The file with each `${input}` replaced by its suggestion (an address) or nothing (a secret). */
const withSuggestions = (file: Doc): unknown => {
  const values = new Map(file.inputs.map((i) => [i.name, i.suggested ?? ""]));
  return JSON.parse(JSON.stringify(file).replace(/\$\{([a-z0-9_]+)\}/g, (m, name: string) => values.get(name) ?? m));
};

describe.skipIf(!w.db)("pack export (postgres)", () => {
  beforeAll(w.setup);
  beforeEach(w.resetLimits);
  afterAll(w.teardown);

  describe("export", () => {
    it("writes the assistant and everything it uses, with no secret in it", async () => {
      const r = await w.exportOf(w.ids.assistant!);
      expect(r.status, r.text).toBe(200);
      expect(r.headers.get("content-type")).toContain("application/json");
      expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="sportello-\d{4}-\d{2}-\d{2}\.json"$/);
      const file = JSON.parse(r.text) as Doc;
      expect(r.headers.get("pack-checksum")).toBe(packChecksum(file));
      // With its addresses filled in (the suggestions), the file passes the API's rules.
      expect(Pack.safeParse(withSuggestions(file)).error?.issues ?? []).toEqual([]);
      expect(r.text.endsWith("}\n")).toBe(true);
      for (const m of [...MARKERS, w.identitySecret]) expect(r.text, m).not.toContain(m);

      const f = file as unknown as Record<"widgets" | "sources" | "actions" | "mcpServers" | "playbooks" | "evalSuites", Obj[]> & { assistant: Obj; info: Obj };
      expect([f.widgets.length, f.sources.length, f.actions.length, f.mcpServers.length, f.playbooks.length, f.evalSuites.length]).toEqual([1, 5, 1, 1, 1, 1]);
      // Every address the server calls is an input, every header a secret input with no value.
      const declared = new Map(file.inputs.map((i) => [i.name, i]));
      const placeholder = (v: unknown) => (typeof v === "string" ? /^\$\{([a-z0-9_]+)\}$/.exec(v)?.[1] : undefined);
      const headerValues = [
        ...f.actions.flatMap((a) => Object.values(a.headers as Obj)),
        ...f.mcpServers.flatMap((a) => Object.values(a.headers as Obj)),
        ...f.sources.flatMap((x) => Object.values(((x.config ?? x.feed) as Obj | undefined)?.headers ?? {})),
      ];
      expect(headerValues).toHaveLength(4);
      for (const v of headerValues) expect(declared.get(placeholder(v)!)?.type, String(v)).toBe("secret");
      for (const x of [...f.actions, ...f.mcpServers, ...f.sources.filter((y) => y.url !== null)]) expect(declared.get(placeholder(x.url)!)?.type, String(x.url)).toBe("address");
      // Where a key may hide anywhere in the address, only its origin is suggested; a crawled page keeps its path.
      expect(declared.get(placeholder(f.actions[0]!.url)!)).toMatchObject({ suggested: "https://shop.example", incomplete: true });
      expect(declared.get(placeholder(f.mcpServers[0]!.url)!)).toMatchObject({ suggested: w.local, incomplete: true });
      expect(declared.get(placeholder(f.sources.find((x) => x.type === "api")!.url)!)).toMatchObject({ suggested: w.local, incomplete: true });
      expect(declared.get(placeholder(f.sources.find((x) => x.type === "url")!.url)!)).toMatchObject({ suggested: "https://www.comune.example/orari" });
      expect(declared.get(placeholder(f.sources.find((x) => x.type === "url")!.url)!)!.incomplete).toBeUndefined();
      expect(file.inputs.filter((i) => i.type === "secret").every((i) => i.suggested === undefined)).toBe(true);
      // What belongs to the installation stays.
      expect(f.widgets[0]).not.toHaveProperty("allowedOrigins");
      expect(f.widgets[0]).not.toHaveProperty("dailyTokenBudget");
      expect(f.actions[0]).not.toHaveProperty("enabled");
      expect(f.mcpServers[0]).not.toHaveProperty("enabled");
      // References are slugs and names, defaults are written out.
      expect(f.assistant).toMatchObject({ sources: ["manuali", "domande-frequenti", "servizi", "pagina"], actions: ["order_status"], mcpServers: ["anagrafe"], playbooks: ["cambio_residenza"], suggestionSources: { feedSource: "domande-del-sito", verifiedAnswers: true }, templateId: "public-services" });
      expect(f.assistant).toHaveProperty("guardrails.moderation", false);
      expect(f.widgets[0]).toHaveProperty("theme.radius", 16);
      expect(f.info).toEqual({ documents: { manuali: 1 } });
      expect((f.sources.find((x) => x.type === "answers")!.answers as unknown[]).length).toBe(2);
      // A document id leaves as the document's address.
      const cases = f.evalSuites[0]!.cases as Obj[];
      expect(cases[0]!.expectedSources).toEqual(["https://docs.comune.example/guida"]);
      expect(r.text).not.toContain(w.ids.doc);
      expect(w.hits).toBe(0);
    });

    it("writes the same bytes twice, and keeps the pack id and slugs when a widget is renamed", async () => {
      const a = await w.exportOf(w.ids.assistant!);
      const b = await w.exportOf(w.ids.assistant!);
      expect(b.text).toBe(a.text);
      expect(b.headers.get("pack-checksum")).toBe(a.headers.get("pack-checksum"));
      await w.admin("PATCH", `/widgets/${w.ids.widget}`, { name: "Portale del Comune" });
      const c = JSON.parse((await w.exportOf(w.ids.assistant!)).text) as Doc & { widgets: Obj[] };
      expect(c.id).toBe(JSON.parse(a.text).id);
      expect(c.widgets[0]).toMatchObject({ slug: "sito-del-comune", name: "Portale del Comune" });
      const links = await w.sql<{ kind: string; n: string }[]>`SELECT kind, count(*) AS n FROM pack_links WHERE assistant_id = ${w.ids.assistant!} GROUP BY kind ORDER BY kind`;
      expect(Object.fromEntries(links.map((l) => [l.kind, Number(l.n)]))).toEqual({ action: 1, assistant: 1, eval_suite: 1, mcp_server: 1, playbook: 1, source: 5, widget: 1 });
    });

    it("records each export once, with its checksum and no secret", async () => {
      const last = (await w.sql<{ last: string }[]>`SELECT coalesce(max(id), '') AS last FROM audit_log`)[0]!.last;
      const before = (await w.sql`SELECT 1 FROM audit_log WHERE route = '/v1/admin/assistants/{id}/export'`).length;
      const r = await w.exportOf(w.ids.assistant!);
      const rows = await w.sql<{ action: string; target_id: string; changes: Obj }[]>`SELECT action, target_id, changes FROM audit_log WHERE route = '/v1/admin/assistants/{id}/export' ORDER BY id`;
      expect(rows.length).toBe(before + 1);
      expect(rows.every((x) => x.action === "assistants.export")).toBe(true);
      expect(rows.at(-1)).toMatchObject({ target_id: w.ids.assistant, changes: { checksum: r.headers.get("pack-checksum") } });
      // What the export wrote (creating an action records its address as given: not the export's doing).
      const written = JSON.stringify(await w.sql`SELECT * FROM audit_log WHERE id > ${last}`);
      expect(written).toContain("assistants.export");
      for (const m of MARKERS) expect(written, m).not.toContain(m);
    });

    it("refuses an assistant beyond the limits of a pack, naming what (nothing is cut)", async () => {
      const big = await w.admin("POST", "/assistants", { name: "Grande" }, 201);
      for (let i = 0; i < 21; i++) await w.admin("POST", "/widgets", { assistantId: big.id, name: `W${i}` }, 201);
      const r = await w.exportOf(big.id);
      expect(r.status).toBe(400);
      expect(r.json.error).toMatchObject({ code: "bad_request", details: { reason: "too_many", items: [{ what: "widgets", count: 21, limit: 20 }] } });
      expect((await w.sql`SELECT 1 FROM pack_links WHERE assistant_id = ${big.id}`).length).toBe(0);
    });

    it("is for administrators: other roles get 403", async () => {
      for (const role of ["editor", "analyst", "agent", "viewer"]) expect((await w.exportOf(w.ids.assistant!, w.tokens[role]!)).status, role).toBe(403);
      const format = await w.call(w.tokens.viewer!, "GET", "/pack-format");
      expect(format.status).toBe(200);
      expect(format.json).toMatchObject({ format: "assistant-pack", formatVersion: 1, limits: { widgets: 20 } });
      expect((format.json.schema as Obj).type).toBe("object");
    });
  });
});
