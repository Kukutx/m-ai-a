/**
 * «Draft with AI» writes for a person of the team (1.0.51): never as the AI assistant, never about missing sources.
 * The words are checked here, and the draft route is checked with a model that writes the wrong voice.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, insertMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { voiceProblems, withoutWrongVoice } from "../src/runs/draftVoice.js";
import { createServices } from "../src/services.js";

describe("the voice of a draft", () => {
  const AS_AI = [
    "Buongiorno, sono l'assistente virtuale del Comune di Valverde.",
    "Salve! Sono un assistente digitale e posso aiutarla.",
    "Come assistente virtuale non posso prenotare per lei.",
    "Sono un'intelligenza artificiale, quindi verifichi con l'ufficio.",
    "Hello, I am the virtual assistant of the town hall.",
    "Hi! I'm an AI assistant and I can help.",
    "As an AI, I cannot book appointments.",
    "您好，我是智能助手，很高兴为您服务。",
    "作为人工智能，我无法替您预约。",
    "我是AI客服机器人。",
    "Guten Tag, ich bin der virtuelle Assistent der Gemeinde.",
    "Bonjour, je suis l'assistant virtuel de la mairie.",
    "Sono un'IA e non posso prenotare.",
    "Ich bin eine KI.",
    // In capitals too, where the article or the end of the clause tells the AI from «ai».
    "SONO UN'IA E NON POSSO PRENOTARE.",
    "I AM AN AI ASSISTANT.",
    "ICH BIN KI.",
  ];
  const PERSON = [
    "Buongiorno, per il cambio di residenza serve un documento d'identità valido.",
    "Un attimo, verifico e le rispondo a breve.",
    "Può rivolgersi all'assistente sociale del suo quartiere, che la richiamerà.",
    "Hello, you can book the appointment at https://example.com/book.",
    "您好，办理居住变更需要带身份证到一楼窗口。",
    "Il servizio è gestito dall'ufficio tributi: le serve il codice fiscale?",
    // «ai» is a preposition, not the AI; «bot» only as a word of its own.
    "Gli sportelli sono ai piani terra e primo.",
    "SONO AI PIANI TERRA E PRIMO.",
    "Buongiorno. GLI SPORTELLI SONO AI PIANI TERRA E PRIMO.",
    "Proceda come ai punti 1 e 2 del modulo.",
    "Le tariffe sono ai sensi della delibera n. 12.",
    "Qui è ai margini del centro, vicino alla stazione.",
    "Il tasto funziona come bottone di invio.",
    "Lavoro come assistente amministrativa all'ufficio anagrafe.",
    "作为纳税人，您可以使用智能客服查询。",
    // Facts about documents, not about the search.
    "No documents are needed for the renewal.",
    "Non ci sono altri documenti da presentare.",
    "Non risultano a sistema informazioni sulla sua pratica.",
    "Sie brauchen keine Dokumente.",
    "No hay documentos que presentar.",
    "Não há documentos a apresentar.",
  ];

  it("finds a draft that speaks as the AI, in every language the console serves", () => {
    for (const text of AS_AI) expect(voiceProblems(text, "Assistente Servizi"), text).toContain("speaks_as_ai");
    for (const text of PERSON) expect(voiceProblems(text, "Assistente Servizi"), text).toEqual([]);
  });

  it("finds the assistant's own name and talk about sources", () => {
    expect(voiceProblems("Ciao, sono Aurora e ti aiuto volentieri.", "Aurora")).toContain("speaks_as_ai");
    expect(voiceProblems("Ciao, sono Aurora dell'ufficio anagrafe.", "Marta")).toEqual([]);
    for (const text of [
      "Mi scusi, non ci sono fonti che indichino gli orari.",
      "Non ho trovato informazioni nei documenti.",
      "Nelle fonti a mia disposizione non c'è l'orario.",
      "There are no sources about this.",
      "I couldn't find it in the documentation.",
      "没有找到相关资料。",
      "Je n'ai trouvé aucun document à ce sujet.",
      "Nelle fonti non ci sono indicazioni sugli orari.",
      "Non ho trovato nulla nelle fonti di cui dispongo.",
      "I have no sources about the opening hours.",
      "En las fuentes no aparece el horario.",
      "Dans les sources consultées, je ne trouve pas cet horaire.",
      "Aucune source ne mentionne cet horaire.",
    ]) {
      expect(voiceProblems(text, null), text).toContain("mentions_sources");
    }
  });

  it("keeps statements of fact that use the same words: sources of income, official sources, the office's documents", () => {
    for (const text of [
      "Tra le fonti di reddito rientrano anche le pensioni estere.",
      "Dalle fonti ufficiali risulta che la scadenza è il 30 giugno.",
      "Any sources of income must be declared in the ISEE.",
      "No sources of income are needed for this request.",
      "Non ho trovato la sua pratica nei documenti dell'ufficio: mi manda il numero?",
      "Nell'ISEE vanno indicate tutte le fonti di reddito del nucleo.",
      "Se non ha nessuna fonte di reddito, può chiedere l'esenzione.",
      "Keine Quellen von Einkommen? Dann füllen Sie Teil B aus.",
      "En las fuentes de ingresos se cuentan también las pensiones.",
      "Aucune source de revenus n'est exigée pour cette demande.",
      "Dans les sources du droit, la loi passe avant le règlement.",
      "Dans les sources d'énergie de la commune, le solaire vient en tête.",
    ]) {
      expect(voiceProblems(text, null), text).toEqual([]);
      expect(withoutWrongVoice(text, null), text).toEqual({ text, removed: 0 });
    }
  });

  it("keeps the rest of a draft and drops only the wrong sentences", () => {
    expect(withoutWrongVoice("Buongiorno, sono l'assistente virtuale del Comune. Per il cambio serve un documento d'identità.\nLo trova su https://example.com.", "X")).toEqual({
      text: "Per il cambio serve un documento d'identità.\nLo trova su https://example.com.",
      removed: 1,
    });
    expect(withoutWrongVoice("您好，我是智能助手。请带身份证到一楼窗口。", null)).toEqual({ text: "请带身份证到一楼窗口。", removed: 1 });
    expect(withoutWrongVoice("I am an AI assistant.", null)).toEqual({ text: "", removed: 1 });
    expect(withoutWrongVoice("Per il rinnovo non ci sono altri documenti da presentare. Basta la tessera.", null)).toEqual({
      text: "Per il rinnovo non ci sono altri documenti da presentare. Basta la tessera.",
      removed: 0,
    });
  });
});

const DB = process.env.TEST_DATABASE_URL;

/** Writes the drafts it is given, one per call, and keeps what it was asked. */
class ScriptedModel implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  outputs: string[] = [];
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    yield { type: "text", text: this.outputs.shift() ?? "" };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("drafts for a person of the team (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let widgetId: string;
  let assistantId: string;
  const model = new ScriptedModel();

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const conversation = async (question: string) => {
    const r = await app.request("/v1/sessions", { method: "POST", headers: { "content-type": "application/json", origin: "https://comune.example" }, body: JSON.stringify({ widgetId, anonymousId: `voice-${Math.random().toString(36).slice(2)}-abcdefghij` }) });
    const { token } = (await r.json()) as { token: string };
    const c = await app.request("/v1/conversations", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: "https://comune.example" }, body: "{}" });
    const { id } = (await c.json()) as { id: string };
    await insertMessage(sql, { tenantId, conversationId: id, role: "user", content: question, status: "complete" });
    return id;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "setup", k.hash, k.prefix);
    adminKey = k.key;
    // The organization's instructions give the AI a name and a role: the draft must not take them.
    assistantId = (await admin("POST", "/assistants", { name: "Aurora", instructions: "Sei Aurora, l'assistente virtuale del Comune. Presentati sempre." }, 201)).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Comune", allowedOrigins: ["https://comune.example"] }, 201)).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("tells the model to write as a person, and never as the assistant it is", async () => {
    const c = await conversation("Che documenti servono per il cambio di residenza?");
    model.outputs = ["Serve un documento d'identità valido e il codice fiscale."];
    const d = await admin("POST", `/conversations/${c}/draft`);
    expect(d.draft).toBe("Serve un documento d'identità valido e il codice fiscale.");
    const system = model.requests.at(-1)!.system!;
    expect(system).toContain("a human member of the organisation's team");
    expect(system).toContain('the assistant called "Aurora"');
    expect(system).toContain("Never mention documents, sources or searches");
  });

  it("tells the model the team's form of address, the one of its greeting, whatever the conversation holds", async () => {
    const formOf = async (question: string) => {
      model.outputs = ["Va bene."];
      await admin("POST", `/conversations/${await conversation(question)}/draft`);
      const system = model.requests.at(-1)!.system!;
      return system.includes("Address the visitor formally") ? "formal" : system.includes("Address the visitor informally") ? "informal" : null;
    };
    // One assistant with the default form: tu in Italian, Sie in German, none in English (one form only).
    expect(await formOf("Che documenti servono per il cambio di residenza?")).toBe("informal");
    expect(await formOf("Welche Unterlagen brauche ich für die Ummeldung?")).toBe("formal");
    expect(await formOf("Which documents do I need to change my residence?")).toBe(null);
    // Another assistant that says Lei: the team is formal in Italian everywhere, as its greeting (teamForm).
    const other = (await admin("POST", "/assistants", { name: "Tributi", instructions: "Rispondi sui tributi." }, 201)).id;
    await admin("PATCH", `/assistants/${other}`, { style: { tone: "neutral", address: "formal" } });
    expect(await formOf("Che documenti servono per il cambio di residenza?")).toBe("formal");
    await admin("DELETE", `/assistants/${other}`, undefined, 204);
    expect(await formOf("Che documenti servono per il cambio di residenza?")).toBe("informal");
  });

  it("writes again a draft that spoke as the AI, and leaves out what still does", async () => {
    const c = await conversation("Posso cambiare residenza online?");
    // The second try is right: it is the draft.
    model.outputs = ["Buongiorno, sono l'assistente virtuale del Comune. Sì, con SPID.", "Sì, può farlo online con SPID su https://example.com/residenza."];
    let asked = model.requests.length;
    let d = await admin("POST", `/conversations/${c}/draft`);
    expect(d.draft).toBe("Sì, può farlo online con SPID su https://example.com/residenza.");
    expect(model.requests.length - asked).toBe(2);
    expect(model.requests.at(-1)!.system).toContain("Your previous draft spoke as the AI assistant");
    expect(d).not.toHaveProperty("removed");

    // Wrong twice: the sentences that say it go, the rest stays.
    for (const [first, second, kept] of [
      ["Buongiorno, sono l'assistente virtuale del Comune. Mi scusi per la confusione. Non ci sono fonti che indichino gli orari.", "Sono Aurora. Verifico gli orari e le rispondo a breve.", "Verifico gli orari e le rispondo a breve."],
      ["Hello, I am the virtual assistant. You can book online.", "As an AI assistant, I suggest booking online. Booking is at https://example.com/book.", "Booking is at https://example.com/book."],
      ["您好，我是智能助手。", "作为人工智能助手，我建议您预约。请带身份证到一楼窗口。", "请带身份证到一楼窗口。"],
    ]) {
      asked = model.requests.length;
      model.outputs = [first!, second!];
      d = await admin("POST", `/conversations/${await conversation("Orari?")}/draft`);
      expect(d.draft).toBe(kept);
      // The person is told sentences were left out, to check nothing needed went with them.
      expect(d.removed).toBe(1);
      expect(voiceProblems(d.draft, "Aurora")).toEqual([]);
      expect(model.requests.length - asked).toBe(2);
    }

    // Nothing left but the wrong voice: no draft rather than a wrong one.
    model.outputs = ["Sono l'assistente virtuale del Comune.", "Sono Aurora, l'assistente virtuale."];
    const failed = await admin("POST", `/conversations/${await conversation("Ciao")}/draft`, undefined, 503);
    expect(failed.error.code).toBe("model_unavailable");
  });
});
