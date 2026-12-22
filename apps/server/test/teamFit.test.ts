/**
 * Which group a request clearly belongs to (1.0.56, inbox/teamFit.ts), without a model or a database: two sets of requests
 * (fixtures/teamRequests.ts, written before the matching, and fixtures/teamConversations.ts, written against it), how
 * visitors say what it is not about in each language (fixtures/teamDenials.ts), the rules
 * one by one, and the time it takes at the most an organization may save and a visitor may write.
 */
import { describe, expect, it } from "vitest";
import { TeamInput, TeamSettingsInput } from "@m-ai-a/protocol";
import { fitTeam, topicWords, type TeamFit, type TeamSubject } from "../src/inbox/teamFit.js";
import { LANGUAGES } from "../src/i18n/languages/index.js";
import { CONVERSATIONS, type Conversation } from "./fixtures/teamConversations.js";
import { DENIALS } from "./fixtures/teamDenials.js";
import { DEPARTMENTS, ENGLISH, ITALIAN, OFFICES, SCHOOL, SCHOOL_REQUESTS, UTILITY, UTILITY_REQUESTS } from "./fixtures/teamRequests.js";

const g = (id: string, topics: string[], description = "", name = id): TeamSubject => ({ id, name, description, topics });
/** The group for a message that asks for a person, after others (oldest first). */
const fit = (teams: TeamSubject[], ...said: string[]) => {
  const [now, ...before] = said.reverse();
  return fitTeam(teams, { now: [now!], before });
};

describe("the sets of requests", () => {
  type Asked = Pick<Conversation, "groups" | "said" | "asks" | "want">;
  const outcome = (r: Asked): TeamFit => {
    const said = [...r.said].reverse();
    return fitTeam(r.groups, r.asks ? { now: [said[0]!], before: said.slice(1) } : { now: [], before: said });
  };
  /** The requests that went to a group that is not theirs, and how many found theirs. */
  const judged = (requests: Asked[]) => {
    const results = requests.map((r) => ({ said: r.said.join(" | "), want: r.want, ...outcome(r) }));
    return { wrong: results.filter((r) => r.team && !r.want.includes(r.team)).map((r) => `${r.said} -> ${r.team}`), right: results.filter((r) => r.team && r.want.includes(r.team)).length };
  };
  const own = [
    { name: "Italian, a public body", groups: OFFICES, requests: ITALIAN, right: 26 },
    { name: "Italian, a utility company", groups: UTILITY, requests: UTILITY_REQUESTS, right: 11 },
    { name: "English, a company", groups: DEPARTMENTS, requests: ENGLISH, right: 9 },
    { name: "English, a school", groups: SCHOOL, requests: SCHOOL_REQUESTS, right: 7 },
  ].map(({ requests, ...r }) => ({ ...r, requests: requests.map((x) => ({ ...x, groups: r.groups, want: [x.team] })) }));

  // `right`: the least of the requests with a right group that must find it (the others are asked, never sent elsewhere).
  it.each(own)("$name: none goes to a wrong group, and most find theirs", ({ requests, right }) => {
    const r = judged(requests);
    // Of two subjects one after the other, the newer one counts: what was asked before was answered.
    expect(r.wrong.filter((x) => !/^Quando scade la TARI\? \| .*carta d'identità/.test(x))).toEqual([]);
    expect(r.right).toBeGreaterThanOrEqual(right);
  });

  const kinds = [...new Set(CONVERSATIONS.map((c) => c.kind))];
  it.each(kinds.filter((k) => !["unknown", "one-word", "changed"].includes(k)))("%s: none goes to a wrong group", (kind) => {
    expect(judged(CONVERSATIONS.filter((c) => c.kind === kind)).wrong).toEqual([]);
  });

  it("the only wrong ones: a topic that is part of another thing's name, and the newer of two subjects", () => {
    // What the administrator wrote is found also there: a longer topic («cambio di residenza») is safer, as the field says.
    expect(judged(CONVERSATIONS).wrong.sort()).toEqual([
      "Aspetto un rimborso dalla compagnia aerea, potete aiutarmi? voglio una persona -> tributi",
      "Cerco posto in una residenza sanitaria per mia madre, con chi parlo? -> demografici",
      "Come si chiede una casa di edilizia popolare? Vorrei parlare con qualcuno -> edilizia",
      "Il reddito di cittadinanza come si chiede? Vorrei parlare con qualcuno -> demografici",
      "Il reddito di cittadinanza, a chi lo chiedo? Vorrei una persona -> civile",
      "Quando scade la TARI? | E dove si paga una multa? -> polizia",
      "SCIA per aprire un bar, con chi parlo? -> edilizia",
    ]);
  });

  it("the ordinary ones find theirs: 25 of 33 at least without a question", () => {
    const ordinary = CONVERSATIONS.filter((c) => c.kind === "ordinary");
    expect(ordinary).toHaveLength(33);
    expect(judged(ordinary).right).toBeGreaterThanOrEqual(28);
  });

  it("where one fits and the visitor is asked all the same, the card mostly lists it first or second", () => {
    const at = [...own.flatMap((r) => r.requests), ...CONVERSATIONS].filter((r) => r.want[0] && !outcome(r).team).map((r) => outcome(r).likely.indexOf(r.want[0]!));
    expect(at.filter((n) => n === 0 || n === 1).length / at.length).toBeGreaterThan(0.6);
  });
});

describe("what the request is not about, in every language, in full and as chats write it", () => {
  const offices = (topic: string) => [g("ruled out", [topic]), g("other", ["passport"])];
  it("every language the server has texts for is here", () => {
    expect(LANGUAGES.filter((l) => !DENIALS[l]?.denied.length)).toEqual([]);
  });

  it.each(Object.entries(DENIALS))("%s: never the office the visitor rules out or is done with, also when the assistant names it", (_language, { topic, denied, aside, about }) => {
    const sent = (said: string) => fitTeam(offices(topic), { now: [said], before: [] }).team ?? fitTeam(offices(topic), { now: [], before: [said] }).team ?? fitTeam(offices(topic), { now: [said], before: [] }, "ruled out").team;
    expect([...denied, ...aside].filter(sent)).toEqual([]);
    // The same words where they deny nothing, or only that something works or came.
    expect(about.filter((said) => sent(said) !== "ruled out")).toEqual([]);
  });

  it("thanks and «now»: a courtesy around the request, a question where they thank for the subject or stand between it and the asking", () => {
    const teams = offices("TARI");
    for (const said of ["Grazie, vorrei un operatore per la TARI", "Vorrei un operatore per la TARI ora, grazie", "Ora vorrei un operatore per la TARI"]) expect(fit(teams, said), said).toMatchObject({ team: "ruled out" });
    for (const said of ["Grazie infinite dei chiarimenti sulla TARI, un operatore", "Letta la TARI, ora un operatore", "Tutta la TARI, grazie, un operatore"]) expect(fit(teams, said), said).toMatchObject({ team: null, likely: ["ruled out"] });
  });

  it("«so», «then» between the subject and the asking turn away from nothing", () => {
    for (const said of [
      "La TARI è doppia, quindi vorrei parlare con qualcuno",
      "La TARI è doppia, allora vorrei un operatore",
      "La TARI è doppia, dunque vorrei un operatore",
      "My TARI bill is doubled, so I want to talk to someone",
      "My TARI bill is doubled, then let me talk to a person",
      "La TARI está duplicada, entonces quiero hablar con una persona",
      "La TARI está duplicada, pues quiero hablar con una persona",
      "La TARI est en double, donc je voudrais parler à quelqu'un",
      "Die TARI ist doppelt, also möchte ich mit jemandem sprechen",
      "Die TARI ist doppelt, dann möchte ich mit jemandem sprechen",
      "A TARI está em duplicado, então quero falar com uma pessoa",
      "TARI este dublă, atunci vreau să vorbesc cu cineva",
      "TARI është e dyfishtë, prandaj dua të flas me dikë",
      "TARI je dvojna, torej bi rad govoril z nekom",
      "TARI подвійна, отже хочу поговорити з людиною",
      "TARI двойная, тогда хочу поговорить с человеком",
      "TARI مضاعفة، لذلك أريد التحدث مع شخص",
      "TARI 重复了，所以我想找人工",
      "TARI が二重です、それでは担当者と話したいです",
    ])
      expect(fit(offices("TARI"), said), said).toMatchObject({ team: "ruled out" });
  });

  it("a short form of «not» is never taken for a topic in a text of its language", () => {
    for (const said of ["nn, vorrei un operatore", "dnt, I want to talk to a person", "nix, ich will einen Menschen sprechen", "нету, хочу поговорить с человеком"]) expect(fit([g("x", [said.split(",")[0]!])], said), said).toMatchObject({ team: null, topic: null });
  });
});

describe("what makes a group fit", () => {
  const teams = [g("a", ["carta d'identità", "residenza"], "Certificati e documenti", "Anagrafe"), g("t", ["TARI", "IMU"], "Tasse comunali", "Ufficio Tributi")];
  const ASKED = { team: null, by: null, topic: null };

  it("a topic named, whatever the accents, the letter case, singular or plural, one word between", () => {
    for (const said of ["Un operatore per la carta d'identità", "CARTA DI IDENTITA, operatore", "le carte d’identità dei figli", "la carta nuova di identità"])
      expect(fit(teams, said), said).toMatchObject({ team: "a", by: "topic", topic: "carta d'identità" });
  });

  it("its words close together: apart, they speak of other things", () => {
    expect(fit(teams, "La carta del locale scaduto porta una identità")).toMatchObject({ ...ASKED, likely: ["a"] });
    expect(fit(teams, "Ho perso la carta. L'identità del condominio è cambiata")).toMatchObject(ASKED);
  });

  it("the name only when the visitor asks for the office itself; words of the sentence never: the card lists that group first", () => {
    const named = [g("t", [], "Tasse comunali", "Ufficio Tributi"), g("p", [], "Viabilità", "Polizia locale"), g("s", [], "", "Scuola"), g("e", [], "", "Personale")];
    for (const [said, team] of [
      ["Passatemi l'ufficio tributi", "t"],
      ["Vorrei parlare con i tributi, per favore", "t"],
      ["Vorrei parlare con la Polizia locale", "p"],
      ["Vorrei parlare con l'ufficio personale", "e"],
    ] as const)
      expect(fit(named, said), said).toMatchObject({ team, by: "name", topic: null });
    // Whatever is denied, also only that something works.
    for (const said of ["Non riesco a parlare con l'ufficio tributi", "Non ho capito, vorrei parlare con l'ufficio tributi"]) expect(fit(named, said), said).toMatchObject({ ...ASKED, likely: ["t"] });
    for (const said of ["Tasse comunali: vorrei una persona", "Vorrei affittare un locale, con chi parlo?", "C'è un lampione rotto davanti alla scuola, vorrei un operatore", "Vorrei parlare con il personale", "Vorrei parlare dei tributi", "Vorrei parlare con la scuola media"])
      expect(fit(named, said), said).toMatchObject(ASKED);
    expect(fit(named, "Tasse comunali: vorrei una persona").likely).toEqual(["t"]);
  });

  it("two groups, or a word of another one right beside a topic, is a question", () => {
    expect(fit(teams, "Per la carta d'identità e per la TARI")).toMatchObject({ team: null, likely: ["a", "t"] });
    // A word of a longer topic is a hint: that group is listed first, not marked.
    expect(fit([...teams, g("c", ["separazione e divorzio"])], "Vorrei il divorzio, un operatore")).toMatchObject({ team: null, likely: ["c"] });
    expect(fit(teams, "La TARI con il cambio di residenza")).toMatchObject({ team: null });
    // The same topic on two groups shows neither.
    expect(fit([g("x", ["rimborsi"]), g("y", ["rimborsi"])], "Vorrei un rimborso")).toMatchObject({ team: null, likely: ["x", "y"] });
    // The longer topic holds the shorter one of another group.
    expect(fit([g("x", ["residenza"]), g("y", ["residenza per anziani"])], "Una residenza per anziani")).toMatchObject({ team: "y" });
    // «Anziani» is in another group's sentence: whose «residenza» is it?
    expect(fit([...teams, g("s", [], "Aiuto agli anziani")], "Una residenza per anziani, vorrei una persona")).toMatchObject({ ...ASKED, likely: ["a", "s"] });
  });

  it("the newest message with a subject decides alone; one no group has is a question, never the group of the subject before", () => {
    expect(fit(teams, "Quanto costa la TARI?", "Un operatore per la carta d'identità")).toMatchObject({ team: "a" });
    expect(fit(teams, "Quanto costa la TARI?", "E la carta d'identità?", "Vorrei parlare con una persona")).toMatchObject({ team: "a" });
    expect(fit(teams, "Quanto costa la TARI?", "Vorrei parlare con qualcuno per il rinnovo della patente")).toMatchObject({ ...ASKED, likely: ["t"] });
    expect(fit(teams, "Quanto costa la TARI?", "E il rinnovo della patente?", "Vorrei parlare con una persona")).toMatchObject({ ...ASKED, likely: ["t"] });
    // Also within one message: the last sentence with a subject counts.
    expect(fit(teams, "Ho letto della TARI. Ora vorrei rinnovare la patente")).toMatchObject(ASKED);
    // Only a message without a subject lets the one before it speak.
    expect(fit(teams, "Quanto costa la TARI?", "Vorrei parlare con una persona")).toMatchObject({ team: "t" });
    expect(fit([g("hr", [], "", "Human resources"), g("b", ["billing"])], "I want to talk to a human")).toMatchObject({ team: null, likely: [] });
  });

  it("no more than four messages before it are read", () => {
    // Short replies carry no subject: what was asked before them is still what it is about.
    const chat = ["Grazie mille", "Va bene", "Ok, perfetto"];
    expect(fit(teams, "Quanto costa la TARI?", ...chat, "Vorrei una persona")).toMatchObject({ team: "t" });
    expect(fit(teams, "Quanto costa la TARI?", ...chat, "D'accordo", "Vorrei una persona")).toMatchObject({ team: null, likely: [] });
  });

  it.each([
    // Denied.
    "Non riguarda la TARI, vorrei una persona",
    "Non voglio l'ufficio tributi, la TARI l'ho pagata",
    "It's not about my IMU, a person please",
    "Es geht nicht um die TARI, ich möchte mit jemandem sprechen",
    "Ce n'est pas pour la TARI, je voudrais parler à quelqu'un",
    "No es sobre la TARI, quiero hablar con una persona",
    "Não é sobre a TARI, quero falar com uma pessoa",
    "Nu este despre TARI, vreau să vorbesc cu cineva",
    "Nuk është për TARI, dua të flas me dikë",
    "Ne gre za TARI, rad bi govoril z nekom",
    "Це не про TARI, хочу поговорити з людиною",
    "Это не про TARI, хочу поговорить с человеком",
    "الأمر لا يتعلق بـ TARI، أريد التحدث مع شخص",
    "不是关于 TARI 的，我想找人工",
    "TARI のことではなく、担当者と話したいです",
    // Left aside, or another one.
    "A parte la TARI, vorrei un operatore",
    "Lasciamo perdere la TARI, passatemi un operatore",
    "Forget the TARI, I want to talk to someone",
    "Vorrei un altro ufficio, quello della TARI l'ho sentito",
    // Over.
    "Ho già parlato con l'ufficio della TARI, vorrei un operatore",
    "Grazie per la TARI, ora vorrei un operatore",
    "La TARI è apposto, vorrei un operatore",
    "TARI egal, ich möchte mit jemandem sprechen",
    // «Né» in each way it is written, and «ß».
    "Né per la TARI né per la multa, vorrei un operatore",
    "Nè la TARI nè la multa, un operatore",
    "NE' LA TARI NE' LA MULTA, UN OPERATORE",
    "Alles außer TARI, ich möchte mit jemandem sprechen",
  ])("denied, left aside or over is a question: %s", (said) => {
    expect(fit(teams, said)).toMatchObject(ASKED);
  });

  it("a word that denies only in another language, and one that says something does not work, is no denial", () => {
    for (const said of ["Me ne serve uno per la TARI, vorrei un operatore", "Non ho ricevuto la TARI, vorrei un operatore", "Non riesco a pagare la TARI, posso parlare con qualcuno?", "Não consigo pagar a TARI no balcão, quero falar com uma pessoa"])
      expect(fit(teams, said), said).toMatchObject({ team: "t" });
  });

  it("«né» is «born» in French, «ne» is «of it» in Italian, and «ß» is «ss»", () => {
    expect(fit([g("c", ["cantine"])], "Mon fils né le 3 mai va à la cantine, je veux parler à quelqu'un")).toMatchObject({ team: "c" });
    expect(fit([g("m", ["multa"])], "Ne ho due di multe, vorrei un operatore")).toMatchObject({ team: "m" });
    for (const [topic, said] of [["Straßenreinigung", "Strassenreinigung"], ["Strassenreinigung", "Straßenreinigung"]]) expect(fit([g("s", [topic!])], `Frage zur ${said}, bitte einen Mitarbeiter`)).toMatchObject({ team: "s" });
  });

  it("a topic that is itself a word of denial is read before the denials, which still deny", () => {
    const two = [g("b", ["PAS", "nulla osta", "CILA"]), g("f", ["NIE", "NDA", "dopo scuola", "不要品"]), g("t", ["TARI"])];
    for (const said of ["Vorrei parlare con qualcuno per la PAS", "Mi serve il nulla osta, vorrei un operatore", "NULLA-OSTA, UN OPERATORE PER FAVORE"]) expect(fit(two, said), said).toMatchObject({ team: "b", by: "topic" });
    for (const said of ["Necesito el NIE, quiero hablar con una persona", "I need to sign an NDA, can I talk to someone?", "Vorrei iscrivere mio figlio al dopo scuola, un operatore", "不要品の回収について担当者と話したい"]) expect(fit(two, said), said).toMatchObject({ team: "f", by: "topic" });
    // What rules them out, and the same word where it is only a word of the visitor's language.
    for (const said of ["Non è per la PAS, vorrei un operatore", "nn mi serve il nulla osta, un operatore", "Ce n'est PAS pour ça, je veux parler à quelqu'un", "je ne veux pas ça, une personne svp"]) expect(fit(two, said), said).toMatchObject({ ...ASKED, likely: ["b"] });
    for (const said of ["Das war nie so, ich will einen Menschen sprechen", "不要品ではなく、担当者と話したい"]) expect(fit(two, said), said).toMatchObject({ ...ASKED, likely: ["f"] });
    expect(fit(two, "Nulla per la TARI, vorrei un operatore")).toMatchObject({ ...ASKED, likely: ["t"] });
  });

  it("a newest message that only denies does not fall back on the subject before it", () => {
    for (const said of ["Non è per questo, un operatore", "No, un operatore", "Not that, a person please"]) expect(fit(teams, "Quando si paga la TARI?", said), said).toMatchObject(ASKED);
  });

  it("what stands after a place or a time word is not the subject", () => {
    const two = [g("s", ["scuola"]), g("l", ["lampioni"])];
    expect(fit(two, "Lampione rotto davanti alla scuola, vorrei un operatore")).toMatchObject({ team: "l" });
    expect(fit(two, "Il cane abbaia davanti alla scuola, vorrei un operatore")).toMatchObject({ ...ASKED, likely: ["s"] });
    // A topic with a small word in it, and one with a word of the table, too.
    for (const [topic, said] of [
      ["casa della cultura", "Hanno rubato la bici davanti alla casa della cultura, vorrei un operatore"],
      ["Haus der Jugend", "Müll vor dem Haus der Jugend, ich möchte mit jemandem sprechen"],
      ["dopo scuola", "Hanno rubato la bici davanti al dopo scuola, vorrei un operatore"],
    ] as const)
      expect(fit([g("h", [topic]), g("l", ["lampioni"])], said), said).toMatchObject({ ...ASKED, likely: ["h"] });
  });

  it("the assistant's own choice never decides alone: another one than the words show, or none, is a question", () => {
    const vague = { now: ["Vorrei una persona"], before: ["Mia nonna cammina a fatica"] };
    expect(fitTeam(teams, vague, "a")).toMatchObject({ team: null, likely: ["a"] });
    expect(fitTeam(teams, vague, "elsewhere")).toMatchObject({ team: null, likely: [] });
    const clear = { now: ["Vorrei una persona per la TARI"], before: [] };
    expect(fitTeam(teams, clear, "t")).toMatchObject({ team: "t", by: "topic", likely: [] });
    expect(fitTeam(teams, clear, "a")).toMatchObject({ team: null, likely: ["a", "t"] });
    // It was asked and named none: unsure. Not asked (the person button): the words alone.
    expect(fitTeam(teams, clear, null)).toMatchObject({ team: null, likely: ["t"] });
    expect(fitTeam(teams, clear)).toMatchObject({ team: "t" });
  });
});

describe("the time it takes", () => {
  /** A different word for each number, without digits. */
  const word = (n: number): string => `p${[...n.toString(26)].map((c) => String.fromCharCode(97 + parseInt(c, 26))).join("")}o`;
  /** The most that may be saved, 50 groups of 100 topics, and written, messages of 4,000 characters, every word a different one; `run` makes each time new ones. */
  const most = (run: number) => {
    const w = (n: number) => word(n + run * 100_000);
    const groups = Array.from({ length: 50 }, (_, i) => g(`g${i}`, Array.from({ length: 100 }, (_, k) => `${w(i * 100 + k)} di ${w(i * 100 + k + 7000)} ${w(k)}`), Array.from({ length: 20 }, (_, k) => w(20_000 + i * 31 + k)).join(" "), `Ufficio ${w(9000 + i)}`));
    const message = (m: number) => `Vorrei parlare con qualcuno per ${Array.from({ length: 900 }, (_, k) => w(m * 900 + k)).join(" ")}`.slice(0, 4000);
    return { groups, said: { now: [message(0)], before: [1, 2, 3, 4].map(message) } };
  };
  // On a server the same thread answers everyone. Measured on GitHub's machines; one shared with other work gets four times as long.
  const LIMIT = process.env.GITHUB_ACTIONS ? 50 : 200;
  it.each([["the person button and a message that asks", true], ["an offer of the assistant, also where the visitor chooses (sentences only)", false]])("at the most that may be saved and written, under 50 ms on GitHub: %s", (_name, topics) => {
    // The best of several, each with new words: other tests may run on the same machine, and a single one measures those.
    let best = Infinity;
    for (let run = 1; run <= 25 && best >= LIMIT; run++) {
      const { groups, said } = most(run + (topics ? 0 : 50));
      const teams = topics ? groups : groups.map((t) => ({ ...t, topics: [] }));
      const start = performance.now();
      expect(fitTeam(teams, said, topics ? undefined : null).team).toBeNull();
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(LIMIT);
  });
});

describe("topics as they are saved", () => {
  const topics = (list: unknown) => TeamInput.safeParse({ name: "Anagrafe", topics: list });

  it("each once, whatever the letter case, on one line and short; none is needed", () => {
    expect(topics(["TARI", "tari", " IMU "]).data!.topics).toEqual(["TARI", "IMU"]);
    expect(TeamInput.parse({ name: "Anagrafe" }).topics).toBeUndefined();
    expect(topics(["carta\nd'identità"]).data!.topics).toEqual(["carta d'identità"]);
    expect([topics([""]), topics(["x".repeat(61)]), topics(Array.from({ length: 101 }, (_, i) => `t${i}`))].map((r) => r.success)).toEqual([false, false, false]);
  });

  it("one that names no subject has no words to compare", () => {
    expect(["informazioni", "un operatore", "???", "INFO", "HELP", "SI", "pas"].map(topicWords)).toEqual([[], [], [], [], [], [], []]);
    // An everyday word of another language, in capitals, is a name.
    expect(topicWords("PAS")).toEqual(["pas"]);
    expect(topicWords("carta d'identità").length).toBeGreaterThan(0);
  });

  it("the settings take the word, who chooses, or both, never nothing", () => {
    expect([{ label: "offices" }, { choice: "auto" }, { label: "groups", choice: "visitor" }, {}, { choice: "model" }].map((v) => TeamSettingsInput.safeParse(v).success)).toEqual([true, true, true, false, false]);
  });
});
