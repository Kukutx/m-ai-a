// @vitest-environment happy-dom
// The visitor's own copy of the conversation (1.0.55), the first sentence read out for an answer (XC-21) and a link's
// new-tab icon kept with its last word (XC-16).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localMessage } from "../src/chat/model.js";
import { downloadTranscript, saveTranscript, storedMessages, transcriptName, transcriptText } from "../src/chat/transcript.js";
import { link } from "../src/dom.js";
import { firstSentence } from "../src/format.js";
import { STRINGS } from "../src/i18n/index.js";

const IT = STRINGS.it;
const AT = new Date(2026, 11, 21, 21, 5);

beforeEach(() => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL("https://www.example.com/servizi"));
afterEach(() => vi.restoreAllMocks());

describe("transcript", () => {
  const messages = [
    localMessage("user", "Orari dell'anagrafe?", { createdAt: new Date(2026, 11, 21, 21, 1).toISOString() }),
    localMessage("assistant", "### Orari\n\nL'anagrafe è aperta **dal lunedì al venerdì** [1]. Scrivere a [email] per altro.", {
      createdAt: new Date(2026, 11, 21, 21, 2).toISOString(),
      citations: [{ index: 1, documentId: "d1", title: "Orari degli uffici", url: "https://www.example.com/orari", snippet: "" }],
    }),
    localMessage("notice", "Richiesta di parlare con un operatore."),
    localMessage("assistant", "Buongiorno, come posso aiutare?", { author: "Maria Rossi", createdAt: new Date(2026, 11, 21, 21, 4).toISOString() }),
    // Left out: an answer still written, a failed one.
    localMessage("assistant", "a metà", { status: "streaming" }),
    localMessage("assistant", "", { error: "Errore" }),
  ];

  it("names who wrote each message and when, in plain text, with an answer's sources and the conversation's notices", () => {
    const text = transcriptText({ t: IT, lang: "it", name: "Assistente del Comune", site: "www.example.com", messages, now: AT });
    const lines = text.split("\n");
    expect(lines[0]).toBe(`Conversazione con Assistente del Comune su www.example.com, scaricata il ${AT.toLocaleString("it", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}`);
    expect(lines[1]).toMatch(/^=+$/);
    expect(text).toContain(`Tu · ${new Date(2026, 11, 21, 21, 1).toLocaleString("it", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}\nOrari dell'anagrafe?`);
    expect(text).toContain("Assistente del Comune (IA) · ");
    // Markdown gone, masked data in the visitor's language, the markers as on screen and the sources listed.
    expect(text).toContain("L'anagrafe è aperta dal lunedì al venerdì.[1] Scrivere a [dato oscurato] per altro.");
    expect(text).not.toMatch(/\*\*|###/);
    expect(text).toContain("Fonti:\n[1] Orari degli uffici — https://www.example.com/orari");
    expect(text).toContain("— Richiesta di parlare con un operatore. —");
    expect(text).toContain("Maria Rossi · ");
    expect(text).not.toContain("a metà");
    expect(text).not.toContain("Errore");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("numbers sources as on screen, then the others; lists the files sent, a stopped answer, and the widget's AI notice", () => {
    const sources = [3, 6, 8].map((i) => ({ index: i, documentId: `d${i}`, title: `Pagina ${i}`, url: `https://www.example.com/p${i}`, snippet: "" }));
    const text = transcriptText({
      t: IT,
      lang: "it",
      name: "Assistente",
      site: "www.example.com",
      notice: "Le risposte sono generate dall'**IA**.",
      messages: [
        localMessage("user", "", { images: [{ name: "foto.png", attachmentId: "a1" }, { name: "modulo.pdf", attachmentId: "a2", file: true }] }),
        localMessage("assistant", "Prima [6], poi [3].", { citations: sources, status: "cancelled" }),
      ],
      now: AT,
    });
    expect(text.split("\n").slice(3, 5)).toEqual(["Le risposte sono generate dall'IA.", ""]);
    expect(text).toContain("[Immagine allegata: foto.png]\n[File allegato: modulo.pdf]");
    // Markers where the screen shows them: after the punctuation of their clause.
    expect(text).toContain("Prima,[1] poi.[2]\nRisposta interrotta.");
    expect(text).toContain("Fonti:\n[1] Pagina 6 — https://www.example.com/p6\n[2] Pagina 3 — https://www.example.com/p3\n[3] Pagina 8 — https://www.example.com/p8");
  });

  it("writes a stopped answer without the signs it was stopped in, as on screen", () => {
    for (const [words, shown] of [["Serve **la carta", "Serve la carta"], ["Serve **la ", "Serve la"], ["Serve **la *carta", "Serve la carta"], ["Costa 22 €*, 10€** (IVA", "Costa 22 €*, 10€** (IVA"], ["Campi (*)", "Campi (*)"]]) {
      const text = transcriptText({ t: IT, lang: "it", name: "Assistente", site: "www.example.com", messages: [localMessage("assistant", words!, { status: "cancelled" })], now: AT });
      expect(text).toContain(`${shown}\nRisposta interrotta.`);
    }
  });

  it("leaves out the sources and their markers where the widget hides them, from the menu as from History", async () => {
    const off = transcriptText({ t: IT, lang: "it", name: "Assistente", site: "www.example.com", messages, now: AT, sources: false });
    expect(off).toContain("Scrivere a [dato oscurato] per altro.");
    expect(off).not.toContain("Fonti");
    expect(off).not.toContain("Orari degli uffici");
    expect(off).not.toContain("[1]");
    // Both downloads (the menu's and History's) go through downloadTranscript, which reads the widget's setting.
    const made: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (made.push(b as Blob), "blob:transcript"));
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const env = (sources: boolean) => ({ t: IT, lang: "it", cfg: { assistant: { name: "Assistente", disclaimer: null }, features: { sources } } }) as never;
    downloadTranscript(env(false), messages, document.body);
    downloadTranscript(env(true), messages, document.body);
    const [hidden, shown] = await Promise.all(made.map((b) => b.text()));
    expect(hidden).not.toContain("Orari degli uffici");
    expect(hidden).not.toContain("[1]");
    expect(shown).toContain("Fonti:\n[1] Orari degli uffici — https://www.example.com/orari");
  });

  it("reads a conversation of History whole, its pages going back in time", async () => {
    const msg = (id: string, content: string) => ({ id, conversationId: "c1", role: "user" as const, content, citations: [], status: "complete" as const, feedback: null, createdAt: AT.toISOString() });
    const pages: Record<string, { items: ReturnType<typeof msg>[]; nextCursor: string | null }> = {
      "": { items: [msg("m3", "terza"), msg("m4", "quarta")], nextCursor: "m3" },
      m3: { items: [msg("m1", "prima"), msg("m2", "seconda")], nextCursor: null },
    };
    const listMessages = vi.fn(async (_id: string, cursor?: string) => pages[cursor ?? ""]!);
    const got = await storedMessages({ listMessages } as never, "c1");
    expect(got.map((m) => m.content)).toEqual(["prima", "seconda", "terza", "quarta"]);
    expect(listMessages.mock.calls).toEqual([["c1", undefined], ["c1", "m3"]]);
  });

  it("names the file by the word for a conversation in the visitor's language, the date and the time", () => {
    expect(transcriptName(IT, AT)).toBe("conversazione-2026-12-21-2105.txt");
    expect(transcriptName(STRINGS.en, AT)).toBe("conversation-2026-12-21-2105.txt");
    expect(transcriptName({ ...IT, transcriptFile: 'a/b:c "d"' }, AT)).toBe("a-b-c-d-2026-12-21-2105.txt");
  });

  it("hands the text to the browser as a download from a link in the widget's own root, and frees its address", async () => {
    vi.useFakeTimers();
    try {
      const made: Blob[] = [];
      vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (made.push(b as Blob), "blob:transcript"));
      const freed = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const clicked: HTMLAnchorElement[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push(this);
      });
      const host = document.body.appendChild(document.createElement("div"));
      const root = host.attachShadow({ mode: "open" });
      saveTranscript("Tu · 21:01\nCiao\n", "conversazione-2026-12-21-2105.txt", root);
      expect(clicked).toHaveLength(1);
      expect(clicked[0]!.download).toBe("conversazione-2026-12-21-2105.txt");
      expect(clicked[0]!.href).toBe("blob:transcript");
      expect(root.querySelector("a")).toBeNull(); // removed at once
      expect(made[0]!.type).toBe("text/plain;charset=utf-8");
      // UTF-8 with its byte-order mark, for older editors.
      expect([...new Uint8Array(await made[0]!.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect((await made[0]!.text()).replace(/^\uFEFF/, "")).toBe("Tu · 21:01\nCiao\n");
      expect(freed).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      expect(freed).toHaveBeenCalledWith("blob:transcript");
    } finally {
      vi.useRealTimers();
    }
  });

  it("every language has the texts, with the placeholders the code fills in", () => {
    for (const [code, t] of Object.entries(STRINGS)) {
      for (const p of ["{name}", "{site}", "{date}"]) expect(t.transcriptHead, code).toContain(p);
      expect(t.contactFormSent, code).toContain("{contact}");
      for (const k of ["download", "downloaded", "transcriptFile", "clearConfirm", "cancel"] as const) expect(t[k].trim(), `${code} ${k}`).not.toBe("");
    }
  });
});

describe("first sentence (XC-21)", () => {
  it("is read out up to the first stop after a few words, or a line break, and never longer than its limit", () => {
    expect(firstSentence("L'anagrafe è aperta dal lunedì al venerdì. Il sabato è chiusa.")).toBe("L'anagrafe è aperta dal lunedì al venerdì.");
    // A heading or an abbreviation at the start does not make the sentence.
    expect(firstSentence("Orari\n\nL'anagrafe è aperta dal lunedì al venerdì. Il sabato no.")).toBe("Orari L'anagrafe è aperta dal lunedì al venerdì.");
    expect(firstSentence("Ad es. la carta d'identità si rinnova in Comune. Poi altro.")).toBe("Ad es. la carta d'identità si rinnova in Comune.");
    expect(firstSentence("Per rinnovare la carta d'identità servono:\n- una foto\n- il vecchio documento")).toBe("Per rinnovare la carta d'identità servono:");
    expect(firstSentence("营业时间为周一至周五上午九点到下午五点。周六休息。")).toBe("营业时间为周一至周五上午九点到下午五点。");
    expect(firstSentence("Sì.")).toBe("Sì.");
    const long = firstSentence(`${"parola ".repeat(80)}fine.`, 60);
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/ …$/);
  });
});

describe("a link's new-tab icon (XC-16)", () => {
  it("stays with the link's last word and its hidden words, in a span that does not wrap", () => {
    const a = link(IT, "https://other.example.org/agenda", "inline", {}, "Agenda CIE");
    const end = a.querySelector(".ga-link-end")!;
    expect(end).not.toBeNull();
    expect(end.firstChild!.textContent).toBe("CIE");
    expect(end.querySelector(".ga-sr")!.textContent).toBe(` ${IT.newTab}`);
    expect(end.lastElementChild!.tagName.toLowerCase()).toBe("svg");
    expect(a.firstChild!.textContent).toBe("Agenda ");
    expect(a.textContent).toBe(`Agenda CIE ${IT.newTab}`);
  });

  it("holds a last part that is not plain text whole, and leaves links on the same site as they are", () => {
    const a = link(IT, "https://other.example.org/x", "inline", {}, "Vedi ", Object.assign(document.createElement("b"), { textContent: "qui" }));
    expect(a.querySelector(".ga-link-end > b")!.textContent).toBe("qui");
    const own = link(IT, `${location.origin}/pagina`, "inline", {}, "Pagina interna");
    expect(own.querySelector(".ga-link-end")).toBeNull();
  });

  it("of an address as the link's text, holds its last part; of a very long word, its last letter: the rest can wrap on a narrow line", () => {
    const held = (text: string) => link(IT, "https://other.example.org/x", "inline", {}, text).querySelector(".ga-link-end")!.firstChild!.textContent;
    expect(held("https://www.example.org/servizi/anagrafe")).toBe("anagrafe");
    expect(held("www.example.org/")).toBe("org/");
    expect(held("modulo_richiesta-2026.pdf")).toBe("pdf");
    expect(held("Assistentevirtualedelcomunediesempio")).toBe("o");
    expect(held("l'anagrafe")).toBe("l'anagrafe");
    expect(held("Cafe\u0301")).toBe("Cafe\u0301"); // short: whole
    expect(held("Supercalifragilistiche\u0301")).toBe("e\u0301"); // its last letter with its accent
  });
});
