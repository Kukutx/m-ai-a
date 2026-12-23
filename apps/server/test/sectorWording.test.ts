/**
 * The built-in wording by the organization's sector (1.0.55): `public` names the office; `general` (a new organization)
 * uses neutral words. In both, «nothing found» speaks of the sources, never of documentation or a support team.
 */
import { afterEach, describe, expect, it } from "vitest";
import { LANGUAGES } from "../src/i18n/languages/index.js";
import { messages } from "../src/i18n/messages.js";
import { buildSystemPrompt } from "../src/runs/prompt.js";
import { handoffResult, handoffToolDef, handoffToolFor, proposalResult, proposeToolDef } from "../src/runs/tools.js";
import { checkById, setPrivacyReviewMode } from "../src/readiness/checks.js";
import { toSector } from "../src/lib/sector.js";
import { DEFAULT_LAW_SOURCES, DEFAULT_OFFICIAL_SOURCES } from "@m-ai-a/protocol";
import { officialNote, officialSearch } from "../src/runs/officialSearch.js";
import { lawReading } from "../src/runs/lawArticles.js";
import { createLogger } from "../src/lib/log.js";

/** The handoff card's line and the «nothing found» text a public administration reads, in every language. */
const PUBLIC: Record<string, { line: string; nothing: string }> = {
  en: { line: "Your request goes to the office staff.", nothing: "I couldn't find anything on this topic in the sources I can consult. Try rephrasing your question, or contact the relevant office." },
  it: { line: "La richiesta arriva al personale dell'ufficio.", nothing: "Non ho trovato nulla su questo argomento nelle fonti che posso consultare. È possibile riformulare la domanda oppure rivolgersi all'ufficio competente." },
  zh: { line: "请求将发送给办公室工作人员。", nothing: "在我能查阅的资料中没有找到相关内容。请换一种方式提问，或联系相关部门。" },
  es: { line: "La solicitud llega al personal de la oficina.", nothing: "No he encontrado nada sobre este tema en las fuentes que puedo consultar. Puede servir reformular la pregunta o dirigirse a la oficina competente." },
  fr: { line: "La demande est transmise au personnel du bureau.", nothing: "Je n'ai rien trouvé à ce sujet dans les sources que je peux consulter. Il est possible de reformuler la question ou de s'adresser au service compétent." },
  de: { line: "Die Anfrage geht an die Mitarbeiter des Büros.", nothing: "In den Quellen, die ich einsehen kann, habe ich zu diesem Thema nichts gefunden. Eine andere Formulierung der Frage oder die zuständige Stelle kann weiterhelfen." },
  ja: { line: "リクエストは窓口の担当者に届きます。", nothing: "参照できる情報源には、この件に関する情報が見つかりませんでした。質問の言い方を変えてお試しいただくか、担当窓口にお問い合わせください。" },
  pt: { line: "A solicitação vai para a equipe do escritório.", nothing: "Não encontrei nada sobre este assunto nas fontes que posso consultar. Pode ajudar reformular a pergunta ou procurar o setor responsável." },
  sl: { line: "Zahteva bo posredovana osebju urada.", nothing: "V virih, ki so mi na voljo, o tej temi ni podatkov. Lahko pomaga drugače oblikovano vprašanje ali pristojni urad." },
  ro: { line: "Solicitarea ajunge la personalul biroului.", nothing: "Nu am găsit nimic despre acest subiect în sursele pe care le pot consulta. Se poate reformula întrebarea sau se poate contacta biroul competent." },
  sq: { line: "Kërkesa i shkon stafit të zyrës.", nothing: "Nuk gjeta asgjë për këtë temë në burimet që mund të konsultoj. Mund të ndihmojë riformulimi i pyetjes ose zyra përkatëse." },
  ar: { line: "يصل الطلب إلى موظفي المكتب.", nothing: "لم أجد أي معلومات عن هذا الموضوع في المصادر التي يمكنني الاطلاع عليها. يرجى إعادة صياغة السؤال أو التواصل مع المكتب المختص." },
  uk: { line: "Запит буде передано працівникам установи.", nothing: "У джерелах, до яких я маю доступ, нічого не знайдено на цю тему. Може допомогти інше формулювання запитання або звернення до відповідного відділу." },
};

/** Words of the public-administration wording that a general organization never reads in these two texts. */
const OFFICE_WORDS = /ufficio|office|办公室|oficina|bureau|Büro|窓口|escritório|urad|birou|zyr|المكتب|установ|відділ|офіс/i;

/** Words of a product's own help, which a visitor of an office's site cannot place. */
const PRODUCT_WORDS = /document|dokument|support|soporte|assistance|atendimento|knowledge|wissensdatenbank|conocimiento|connaissances|conhecimento|ドキュメント|サポート|ナレッジ|文档|客服|知识库/i;

/** A chat channel's line while the person waits for someone (new in 1.0.55), as a public administration reads it. */
const QUEUED_PUBLIC: Record<string, string> = {
  ar: "سيرد عليك أحد موظفي المكتب هنا، في هذه المحادثة، في أقرب وقت ممكن. يمكنك إغلاق التطبيق: سيصل الرد إلى هنا.",
  de: "Eine Person aus dem Büro antwortet Ihnen hier in diesem Chat, so bald wie möglich. Sie können die App schließen: Die Antwort kommt hierher.",
  en: "Someone from the office will answer you here, in this chat, as soon as possible. You can close the app: the answer will arrive here.",
  es: "Una persona de la oficina te responderá aquí, en este chat, lo antes posible. Puedes cerrar la app: la respuesta llegará aquí.",
  fr: "Une personne du bureau vous répondra ici, dans cette conversation, dès que possible. Vous pouvez fermer l'application : la réponse arrivera ici.",
  it: "Una persona dell'ufficio risponderà qui, in questa chat, appena possibile. Si può chiudere l'app: la risposta arriverà qui.",
  ja: "担当者がこのチャットでできるだけ早く返信します。アプリを閉じても大丈夫です。返信はここに届きます。",
  pt: "Uma pessoa do escritório vai responder-lhe aqui, nesta conversa, assim que possível. Pode fechar a aplicação: a resposta chegará aqui.",
  ro: "O persoană de la birou vă va răspunde aici, în această conversație, cât mai curând. Puteți închide aplicația: răspunsul va sosi aici.",
  sl: "Oseba iz urada vam bo odgovorila tukaj, v tem klepetu, takoj ko bo mogoče. Aplikacijo lahko zaprete: odgovor bo prišel sem.",
  sq: "Një person nga zyra do t'ju përgjigjet këtu, në këtë bisedë, sa më shpejt. Mund ta mbyllni aplikacionin: përgjigjja do të vijë këtu.",
  uk: "Працівник офісу відповість вам тут, у цьому чаті, якнайшвидше. Ви можете закрити застосунок: відповідь надійде сюди.",
  zh: "办公室的工作人员会尽快在此聊天中回复您。您可以关闭应用：回复会发送到这里。",
};

describe("server texts by sector", () => {
  it("lists every language", () => {
    expect(Object.keys(PUBLIC).sort()).toEqual([...LANGUAGES].sort());
  });

  it.each(Object.keys(PUBLIC))("public: %s names the office", (l) => {
    const t = messages(l, undefined, "public");
    expect(t.handoffCard.line).toBe(PUBLIC[l]!.line);
    expect(t.extractiveNothing).toBe(PUBLIC[l]!.nothing);
  });

  it.each(Object.keys(PUBLIC))("general: %s names no office", (l) => {
    for (const t of [messages(l), messages(l, undefined, "general")]) {
      expect(t.handoffCard.line).not.toBe(PUBLIC[l]!.line);
      expect(t.handoffCard.line).not.toMatch(OFFICE_WORDS);
      expect(t.extractiveNothing).not.toMatch(OFFICE_WORDS);
    }
  });

  it.each(Object.keys(PUBLIC))("%s speaks of sources and of the site's information, not of documentation, a knowledge base or a support team", (l) => {
    for (const sector of ["general", "public"] as const) {
      const t = messages(l, undefined, sector);
      for (const text of [t.extractiveIntro, t.extractiveNothing, t.searchStep]) expect(text, `${sector}: ${text}`).not.toMatch(PRODUCT_WORDS);
    }
    // Who answers after a hand-off, without a name of their own; in Chinese the usual word for a person who answers has 客服 in it.
    if (l !== "zh") expect(messages(l).teamName).not.toMatch(PRODUCT_WORDS);
  });

  it.each(Object.keys(PUBLIC))("a chat channel's waiting line: %s names the office only for public, in every form of address", (l) => {
    for (const form of ["default", "formal", "informal"] as const) {
      expect(messages(l, form, "public").channel.more.queued).toBe(QUEUED_PUBLIC[l]);
      expect(messages(l, form).channel.more.queued).not.toMatch(OFFICE_WORDS);
    }
  });

  it("the other texts of the card are the same in both", () => {
    const { line: _a, ...pub } = messages("it", undefined, "public").handoffCard;
    const { line: _b, ...gen } = messages("it").handoffCard;
    expect(pub).toEqual(gen);
    expect(messages("it", "formal", "public").takeoverGreeting).toBe(messages("it", "formal").takeoverGreeting);
    // A channel's other lines too, in a form of address with lines of its own.
    const others = (sector?: "public") => {
      const { channel } = messages("it", "formal", sector);
      return { ...channel, more: { ...channel.more, queued: "" } };
    };
    expect(others("public")).toEqual(others());
    expect(others().failed).toBe(messages("it", "formal").channel.failed);
  });

  it("reads anything but public as general", () => {
    expect([toSector("public"), toSector("general"), toSector(null), toSector("x")]).toEqual(["public", "general", "general", "general"]);
  });
});

describe("model rules by sector", () => {
  const base = { assistantName: "Aiuto", instructions: "Rispondi.", groundedOnly: true };
  const all = { search: true, handoff: true, actions: true, official: true, law: true, page: true };
  const prompts = (sector?: "public" | "general") => [
    buildSystemPrompt({ ...base, tools: all, handoffConfirm: true, sector }),
    buildSystemPrompt({ ...base, tools: all, handoffConfirm: false, sector }),
    buildSystemPrompt({ ...base, sector }),
  ];
  /** Sentences of the rules of before 1.0.55 that speak of an office. */
  const OLD = [
    "Keep this organization's own part (booking, offices, local fees and local steps) from its sources.",
    "and never for this organization's own facts (its offices, opening hours, local services, local fees, events, people), ",
    "When they ask to talk to or write to an office or service, give its official contacts from the sources and call handoff_to_human too. ",
    "When they ask to talk to or write to an office or service, give its official contacts from the sources and offer to pass the request to a person. ",
    "A question about an office (opening hours, address, what it does) is not a request for a person: answer it.",
    "Names of services, offices and documents may stay as the sources write them, with a short translation when it helps.",
  ];

  it("public is the prompt of a caller that does not know the sector, with every sentence of before", () => {
    expect(prompts("public")).toEqual(prompts());
    const [confirm, offer, plain] = prompts("public");
    for (const s of [OLD[0]!, OLD[1]!, OLD[2]!, OLD[4]!, OLD[5]!]) expect(confirm).toContain(s);
    expect(offer).toContain(OLD[3]);
    expect(plain).toContain(OLD[5]);
  });

  it("general says «the organization, or one of its offices or services» and none of the office sentences", () => {
    const [confirm, offer, plain] = prompts("general");
    for (const p of [confirm!, offer!, plain!]) for (const s of OLD) expect(p).not.toContain(s);
    expect(confirm).toContain("When they ask to talk to or write to the organization, or one of its offices or services, give its contacts from the sources and call handoff_to_human too.");
    expect(offer).toContain("offer to pass the request to a person");
    expect(confirm).toContain("A question about the organization, or one of its offices or services (opening hours, address, what it does), is not a request for a person: answer it.");
    // Only the wording changes: the same rules, in the same order.
    expect(confirm!.split("\n- ").length).toBe(prompts("public")[0]!.split("\n- ").length);
  });

  it("the handoff tool: public or absent as before, general in neutral words", () => {
    expect(handoffToolFor(true)).toBe(proposeToolDef);
    expect(handoffToolFor(false, [], "public")).toBe(handoffToolDef);
    const offer = handoffToolFor(true, [], "general").description;
    const hand = handoffToolFor(false, [], "general").description;
    expect(offer).toContain("when they ask to talk to or write to the organization, or one of its offices or services, or you cannot solve");
    expect(hand).toContain("When they ask for the organization, or one of its offices or services, or you cannot solve");
    expect(offer).not.toContain("write to an office or");
    expect(hand).not.toContain("ask for an office,");
    expect(handoffToolFor(true, [], "general").parameters).toEqual(proposeToolDef.parameters);
  });

  it("while nobody from the team can answer: general names the organization, public is as before", () => {
    const tools = { search: true, handoff: true, actions: false };
    const OFFICE = ["an office or service", "the official contacts", "its official contacts", "the office's contacts", "A question about an office"];
    for (const handoffAway of [undefined, "recorded", "closed"] as const) {
      for (const handoffConfirm of [false, true]) {
        const p = { ...base, tools, handoffConfirm, handoffAway };
        const general = buildSystemPrompt({ ...p, sector: "general" });
        for (const w of OFFICE) expect(general, `${handoffAway} ${handoffConfirm} ${w}`).not.toContain(w);
        expect(general).toContain("the organization, or one of its offices or services");
        expect(buildSystemPrompt({ ...p, sector: "public" })).toBe(buildSystemPrompt(p));
        expect(buildSystemPrompt(p)).toContain(handoffAway === "closed" ? "give the official contacts from the sources" : "official contacts");
      }
    }
    expect(proposalResult("Italian", true, "public")).toBe(proposalResult("Italian", true));
    expect(proposalResult("Italian", true)).toContain("with the office's contacts");
    expect(proposalResult("Italian", true, "general")).toContain("with the organization's contacts");
    expect(proposalResult("Italian", false, "general")).toBe(proposalResult("Italian", false));
  });

  it("the handoff tool with groups: the same groups, in the organization's words", () => {
    const groups = [{ name: "Anagrafe", description: "certificati" }, { name: "Tributi", description: "" }];
    expect(handoffToolFor(true, groups, "public")).toEqual(handoffToolFor(true, groups));
    const general = handoffToolFor(true, groups, "general");
    expect(general.parameters).toEqual(handoffToolFor(true, groups).parameters);
    expect(general.description).toBe(handoffToolFor(true, [], "general").description);
    for (const d of [general.description, handoffToolFor(false, [], "general").description]) expect(d).not.toContain("the office's contacts");
    // Topics add to a group's line (1.0.56); a group without any reads as before.
    const told = (topics?: string[]) => (handoffToolFor(true, groups.map((g) => ({ ...g, ...(topics ? { topics } : {}) }))).parameters as any).properties.team.description;
    const before = "The group of the team that handles what the user needs, only when one clearly fits; \"None of them\" when unsure. The groups: Anagrafe: certificati; Tributi.";
    expect([told(), told([])]).toEqual([before, before]);
    expect(told(["TARI", "IMU"])).toContain("The groups: Anagrafe: certificati (TARI, IMU); Tributi: (TARI, IMU).");
    // Handing over at once: with groups when a request finds its group by itself (1.0.56), else the tool as it was.
    const direct = handoffToolFor(false, groups, "general");
    expect(direct.description).toBe(handoffToolFor(false, [], "general").description);
    expect(direct.parameters).toEqual(general.parameters);
    expect(handoffToolFor(false, [], "general").parameters.properties).not.toHaveProperty("team");
  });

  it("the result of a request outside hours names the office for public, the organization for general", () => {
    const r = { message: "M", url: null, recorded: false };
    expect(handoffResult(r, "Italian")).toContain("If the sources give the office's own contacts or opening hours, give them, in Italian");
    expect(handoffResult({ ...r, sector: "public" }, "Italian")).toBe(handoffResult(r, "Italian"));
    const general = handoffResult({ ...r, sector: "general" }, "Italian");
    expect(general).toContain("If the sources give the contacts or opening hours of the organization, or of the office or service concerned, give them, in Italian");
    expect(general).not.toContain("the office's own");
  });
});

describe("official websites and law texts by sector", () => {
  // Limits of 0 with no conversation: the tool answers with its limit text before it reads anything.
  const run = { tenantId: "t", assistantId: "a", conversationId: null, sources: [], signal: new AbortController().signal, language: "it" };
  const searched = (sector?: "general" | "public") =>
    officialSearch({ sql: null as never, models: null as never, log: createLogger("silent"), read: null as never }, { ...run, settings: { ...DEFAULT_OFFICIAL_SOURCES, enabled: true, domains: ["example.gov"], perConversation: 0 }, alias: "standard", modelAlias: "standard", sector, testRun: true })("costo carta");
  const read = (sector?: "general" | "public") =>
    lawReading({ sql: null as never, provider: null as never, log: createLogger("silent") }, { ...run, settings: { ...DEFAULT_LAW_SOURCES, enabled: true, perConversation: 0 }, sector })({ act_kind: "legge", act_number: "1", act_year: 2000, article: "1" });

  it("the note on official passages gives a municipal example for public only", () => {
    expect(officialNote("it", "public")).toBe(officialNote("it"));
    expect(officialNote("it")).toContain("the state fee of an identity card plus the municipality's own fees");
    const general = officialNote("it", "general");
    expect(general).not.toMatch(/municipal/);
    expect(general).toContain("a part set by this organization");
  });

  it("a limited search or reading points to the competent office for public, to the organization for general", async () => {
    expect(await searched("public")).toBe(await searched());
    expect(await searched()).toContain("point to the competent office or the official website by name");
    expect(await searched("general")).toContain("point to this organization's contacts or the official website by name");
    expect(await searched("general")).not.toContain("competent office");
    expect(await read("public")).toBe(await read());
    expect(await read()).toContain("could not be read now and point to the competent office.");
    expect(await read("general")).toContain("could not be read now and point to this organization's contacts.");
    expect(await read("general")).not.toContain("competent office");
  });
});

describe("privacy review (READINESS_PRIVACY_REVIEW)", () => {
  afterEach(() => setPrivacyReviewMode("advice"));
  it("is advice by default and blocking when the installation says so", () => {
    const def = checkById("privacy_review")!;
    expect(def.severityNow?.() ?? def.severity).toBe("advice");
    setPrivacyReviewMode("block");
    expect(def.severityNow?.()).toBe("blocking");
  });
});
