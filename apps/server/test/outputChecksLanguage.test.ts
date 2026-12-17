/**
 * The answer in the visitor's language (runs/outputChecks/language.ts): the start of an answer is held until its
 * language can be told; in another language, the model is asked once more before anything of it is shown. With a
 * scripted model: no test calls a real one. Also how long the start of an answer is held, at a model's usual pace.
 */
import { describe, expect, it } from "vitest";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { expectedLanguage, languageGuard, languageVerdict, retryLine, LANGUAGE_MOST } from "../src/runs/outputChecks/language.js";
import { outputChecks } from "../src/runs/outputChecks/index.js";

/** Writes the answers it is given, one per call, in pieces of a few characters; a clock advances at a model's pace. */
class Scripted implements ChatModel {
  readonly id: string;
  readonly provider: string;
  readonly model = "scripted";
  requests: ChatRequest[] = [];
  partial: { inputTokens: number; outputTokens: number }[] = [];
  constructor(
    private readonly answers: (string | { text: string; tool: string })[],
    private readonly clock?: { t: number; perChar: number },
    builtin = false,
  ) {
    this.id = builtin ? "quotes" : "scripted";
    this.provider = builtin ? "builtin" : "test";
  }
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    const a = this.answers[this.requests.length - 1] ?? "";
    const text = typeof a === "string" ? a : a.text;
    let done = false;
    let sent = 0;
    try {
      for (const piece of text.match(/[\s\S]{1,4}/gu) ?? []) {
        if (this.clock) this.clock.t += piece.length * this.clock.perChar;
        sent += piece.length;
        yield { type: "text", text: piece };
      }
      if (typeof a !== "string") yield { type: "tool_call", call: { id: "t1", name: a.tool, input: {} } };
      yield { type: "usage", inputTokens: 100, outputTokens: Math.ceil(sent / 4) };
      done = true;
    } finally {
      // As the providers' adapters do: a call ended early tells what it used.
      if (!done) {
        const u = { inputTokens: 100, outputTokens: Math.ceil(sent / 4) };
        this.partial.push(u);
        req.onPartialUsage?.(u, this.id);
      }
    }
  }
}

const registry = (model: ChatModel) => {
  const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
  models.register(model, ["standard"]);
  return models;
};
const QUESTION = "How much does the electronic identity card cost and where do I apply for it?";
const request = (onPartialUsage?: ChatRequest["onPartialUsage"]): ChatRequest => ({
  system: "You are the assistant of a town.",
  messages: [{ role: "user", content: `<sources>…</sources>\n\nQuestion: ${QUESTION}\n\n(Answer in English, the language of the question.)` }],
  question: QUESTION,
  sources: [],
  maxOutputTokens: 500,
  signal: AbortSignal.timeout(10_000),
  ...(onPartialUsage ? { onPartialUsage } : {}),
});
const ITALIAN = "La carta d'identità elettronica costa 22,21 euro [1]. Si richiede all'Ufficio Anagrafe del Comune, su appuntamento. Porta una fototessera recente e il documento scaduto.";
const ENGLISH = "The electronic identity card costs 22.21 euros [1]. You apply at the Ufficio Anagrafe of the town hall, by appointment. Bring a recent photo and your old card.";

async function run(guard: ReturnType<typeof languageGuard>, model: Scripted, req = request()) {
  const models = registry(model);
  let text = "";
  const order: string[] = [];
  for await (const c of guard.stream(models, "standard", req)) {
    order.push(c.chunk.type);
    if (c.chunk.type === "text") text += c.chunk.text;
  }
  return { text, order };
}

describe("the language an answer is read in", () => {
  it("is the one the question clearly shows, as the model is told", () => {
    expect(expectedLanguage(QUESTION, ["it"])).toBe("en");
    expect(expectedLanguage("Quanto costa la carta d'identità?", ["it"])).toBe("it");
    expect(expectedLanguage("ok", ["it"])).toBeNull();
  });

  it("tells an answer in the visitor's language, one in the sources', and one that switches after its first line", () => {
    expect(languageVerdict(ENGLISH, "en", true).verdict).toBe("right");
    expect(languageVerdict(ITALIAN, "en", true)).toEqual({ verdict: "wrong", found: "it" });
    const switched = "身份证的费用如下。\n\nLa carta d'identità elettronica costa 22,21 euro e si richiede all'Ufficio Anagrafe su appuntamento.";
    expect(languageVerdict(switched, "zh", true)).toEqual({ verdict: "wrong", found: "it" });
    expect(languageVerdict("电子身份证的费用是22.21欧元，需要在市政府户籍办公室预约办理。请带一张近照。", "zh", true).verdict).toBe("right");
  });

  it("takes names, list items and quotations in the sources' language for what they are", () => {
    const named =
      "You can apply for it at the **Ufficio Anagrafe**, which is open in the morning.\n\nBring:\n- Modulo di richiesta della carta d'identità\n- Fototessera recente in formato tessera\n\nThe page says: «La carta si ritira presso lo sportello entro sei giorni lavorativi».";
    expect(languageVerdict(named, "en", true).verdict).toBe("right");
  });

  it("waits while too little came, and decides when nothing more comes", () => {
    expect(languageVerdict("The electronic", "en", false).verdict).toBe("wait");
    const one = "The card costs 22.21 euros and you can apply for it at the town hall.";
    expect(languageVerdict(one, "en", false).verdict).toBe("wait");
    expect(languageVerdict(one, "en", true).verdict).toBe("right");
    // Too few words to tell: shown as it is.
    expect(languageVerdict("The electronic identity card costs 22.21 euros.", "en", true).verdict).toBe("unsure");
    expect(languageVerdict("OK [1].", "en", true).verdict).toBe("unsure");
  });
});

describe("an answer in another language than the question's", () => {
  it("is asked for once more, with the language repeated, and nothing of it is shown; its tokens count", async () => {
    const model = new Scripted([ITALIAN, ENGLISH]);
    const partial: unknown[] = [];
    const guard = languageGuard("en", "it");
    const { text } = await run(guard, model, request((u) => partial.push(u)));
    expect(text).toBe(ENGLISH);
    expect(model.requests).toHaveLength(2);
    const last = model.requests[1]!.messages.at(-1)!;
    expect(last.role === "user" && last.content.endsWith(retryLine("en"))).toBe(true);
    expect(retryLine("en")).toContain("Write the whole answer in English");
    // The first call stopped early: what it used is told as partial usage.
    expect(model.partial).toHaveLength(1);
    expect(partial).toHaveLength(1);
    expect(guard.report).toMatchObject({ expected: "en", held: true, retriedFrom: "it" });
  });

  it("is asked for only once in a run: the second answer is shown as it is", async () => {
    const model = new Scripted([ITALIAN, ITALIAN, ITALIAN]);
    const guard = languageGuard("en", "it");
    expect((await run(guard, model)).text).toBe(ITALIAN);
    expect((await run(guard, model)).text).toBe(ITALIAN);
    expect(model.requests).toHaveLength(3);
  });

  it("after a tool's result: the line goes after that result", async () => {
    const model = new Scripted([ITALIAN, ENGLISH]);
    const req = request();
    req.messages = [...req.messages, { role: "assistant", content: "", toolCalls: [{ id: "t", name: "search_knowledge", input: {} }] }, { role: "tool", results: [{ callId: "t", name: "search_knowledge", content: "<source index=\"4\">…</source>" }] }];
    await run(languageGuard("en", "it"), model, req);
    const last = model.requests[1]!.messages.at(-1)!;
    expect(last.role === "tool" && last.results.at(-1)!.content.endsWith(retryLine("en"))).toBe(true);
  });
});

describe("what is not held or asked again", () => {
  it("an answer in the question's language: shown once its language is told", async () => {
    const model = new Scripted([ENGLISH]);
    const guard = languageGuard("en", "it");
    expect((await run(guard, model)).text).toBe(ENGLISH);
    expect(model.requests).toHaveLength(1);
    expect(guard.report.retriedFrom).toBeNull();
    // Its first sentence and the start of the next.
    expect(guard.report.heldChars).toBeGreaterThan(50);
    expect(guard.report.heldChars).toBeLessThan(110);
  });

  it("a question in the language answers drift to, or with no clear language", async () => {
    for (const [expected, main] of [["it", "it"], [null, "it"]] as const) {
      const model = new Scripted([ENGLISH]);
      const guard = languageGuard(expected, main);
      expect((await run(guard, model)).text).toBe(ENGLISH);
      expect(guard.report).toMatchObject({ held: false, heldChars: 0, retriedFrom: null });
    }
  });

  it("the text before a tool call, and quotes from the sources", async () => {
    const tool = new Scripted([{ text: "Cerco le informazioni sul sito del Comune, un momento per favore.", tool: "search_knowledge" }]);
    const { order } = await run(languageGuard("en", "it"), tool);
    expect(tool.requests).toHaveLength(1);
    expect(order).toContain("tool_call");
    const quotes = new Scripted([ITALIAN], undefined, true);
    const guard = languageGuard("en", "it");
    expect((await run(guard, quotes)).text).toBe(ITALIAN);
    expect(quotes.requests).toHaveLength(1);
    expect(guard.builtin).toBe(true);
  });

  it("quotes go through the whole stage as they are", async () => {
    const quotes = new Scripted(["Vedi [la pagina](https://falso.example/x) [1]."], undefined, true);
    const checks = outputChecks({ question: QUESTION, locales: ["it"], main: "it", sources: () => [], given: () => ({ system: "", messages: [], question: QUESTION }) });
    let shown = "";
    for await (const c of checks.stream(registry(quotes), "standard", request())) if (c.chunk.type === "text") shown += checks.take(c.chunk.text);
    expect(shown + checks.rest()).toBe("Vedi [la pagina](https://falso.example/x) [1].");
  });
});

describe("how long the start of an answer is held", () => {
  // At a model's usual pace: about 250 characters a second in Latin scripts, 60 in Chinese.
  const SAMPLES: [string, string, number][] = [
    ["en", ENGLISH, 4],
    ["en", "Yes. The office is open from Monday to Friday, 9:00 to 12:30 [2].", 4],
    ["de", "Der elektronische Personalausweis kostet 22,21 Euro [1]. Sie beantragen ihn beim Ufficio Anagrafe der Gemeinde, mit Termin.", 4],
    ["fr", "La carte d'identité électronique coûte 22,21 euros [1]. Vous la demandez à l'Ufficio Anagrafe de la mairie, sur rendez-vous.", 4],
    ["es", "El documento de identidad electrónico cuesta 22,21 euros [1]. Se solicita en la Ufficio Anagrafe del ayuntamiento, con cita previa.", 4],
    ["ro", "Cartea de identitate electronică costă 22,21 euro [1]. Se solicită la Ufficio Anagrafe al primăriei, cu programare.", 4],
    ["zh", "电子身份证的费用是22.21欧元[1]。您需要在市政府的户籍办公室预约办理。请带一张近照和旧证件。", 1000 / 60],
  ];

  it("is the first sentence and the start of the next, a fraction of a second; at most LANGUAGE_MOST letters", async () => {
    const rows: string[] = [];
    for (const [lang, text, perChar] of SAMPLES) {
      const clock = { t: 0, perChar };
      const model = new Scripted([text], clock);
      const guard = languageGuard(lang, "it", () => clock.t);
      expect((await run(guard, model)).text).toBe(text);
      expect(guard.report.retriedFrom, lang).toBeNull();
      rows.push(`${lang}: ${guard.report.heldChars} characters, ${Math.round(guard.report.heldMs)} ms`);
      expect(guard.report.heldChars).toBeLessThanOrEqual(LANGUAGE_MOST * 1.5);
      expect(guard.report.heldMs, lang).toBeLessThan(800);
    }
    console.log(`Held before the language is told:\n${rows.join("\n")}`);
  });
});
