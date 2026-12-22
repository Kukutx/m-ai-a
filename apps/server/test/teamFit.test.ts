/**
 * Which group a request clearly belongs to (1.0.56, inbox/teamFit.ts), without a model or a database: the set of requests in
 * fixtures/teamRequests.ts, never sent to a wrong group, and the rules one by one.
 */
import { describe, expect, it } from "vitest";
import { TeamInput, TeamSettingsInput } from "@m-ai-a/protocol";
import { fitTeam, topicWords, type TeamSubject } from "../src/inbox/teamFit.js";
import { DEPARTMENTS, ENGLISH, ITALIAN, OFFICES, SCHOOL, SCHOOL_REQUESTS, UTILITY, UTILITY_REQUESTS, type Request } from "./fixtures/teamRequests.js";

const g = (id: string, topics: string[], description = "", name = id): TeamSubject => ({ id, name, description, topics });
/** The group for a message that asks for a person, after others (oldest first). */
const fit = (teams: TeamSubject[], ...said: string[]) => {
  const [now, ...before] = said.reverse();
  return fitTeam(teams, { now: [now!], before });
};

describe("the set of requests", () => {
  const outcome = (groups: TeamSubject[], r: Request) => {
    const said = [...r.said].reverse();
    return fitTeam(groups, r.asks ? { now: [said[0]!], before: said.slice(1) } : { now: [], before: said });
  };
  // `right`: the least of the requests with a right group that must find it (the others are asked, never sent elsewhere).
  it.each([
    ["Italian, a public body", OFFICES, ITALIAN, 33],
    ["Italian, a utility company", UTILITY, UTILITY_REQUESTS, 14],
    ["English, a company", DEPARTMENTS, ENGLISH, 11],
    ["English, a school", SCHOOL, SCHOOL_REQUESTS, 8],
  ])("%s: none goes to a wrong group, and most find theirs", (_name, groups, requests, right) => {
    const results = requests.map((r) => ({ said: r.said, want: r.team, got: outcome(groups, r).team }));
    expect(results.filter((r) => r.got && r.got !== r.want)).toEqual([]);
    expect(results.filter((r) => r.got && r.got === r.want).length).toBeGreaterThanOrEqual(right);
  });

  it.each([
    ["C'è posto in una residenza per anziani? Vorrei parlare con qualcuno", OFFICES, "sociali"],
    ["Posso pagare a rate? Vorrei parlare con qualcuno", UTILITY, "bollette"],
  ])("asked, nothing marked: %s", (text, groups, right) => {
    const request = [...ITALIAN, ...UTILITY_REQUESTS].find((r) => r.said.at(-1) === text)!;
    expect(request.team).toBe(right);
    // The card marks `team` alone (cardAmong): without one, nothing.
    expect(outcome(groups, request)).toMatchObject({ team: null, by: null, topic: null });
  });

  it("where one fits and the visitor is asked all the same, the card lists it first or second", () => {
    const asked = ([[OFFICES, ITALIAN], [UTILITY, UTILITY_REQUESTS], [DEPARTMENTS, ENGLISH], [SCHOOL, SCHOOL_REQUESTS]] as const).flatMap(([groups, requests]) =>
      requests.filter((r) => r.team && !outcome(groups, r).team).map((r) => outcome(groups, r).likely.indexOf(r.team!)));
    expect(asked.filter((at) => at === 0).length).toBeGreaterThanOrEqual(6);
    expect(asked.filter((at) => at === 0 || at === 1).length).toBeGreaterThanOrEqual(asked.length - 1);
  });

  it("holds enough of them: 40 in Italian and 10 in English, a good part with no clear group", () => {
    expect(ITALIAN.length).toBeGreaterThanOrEqual(40);
    expect(ENGLISH.length).toBeGreaterThanOrEqual(10);
    expect([...ITALIAN, ...ENGLISH].filter((r) => r.team === null).length).toBeGreaterThanOrEqual(15);
  });
});

describe("what makes a group fit", () => {
  const teams = [g("a", ["carta d'identità", "residenza"], "Certificati e documenti", "Anagrafe"), g("t", ["TARI", "IMU"], "Tasse comunali", "Ufficio Tributi")];

  it("a topic named, whatever the accents, the letter case, singular or plural, one word between", () => {
    for (const said of ["Un operatore per la carta d'identità", "CARTA DI IDENTITA, operatore", "le carte d’identità dei figli", "la carta nuova di identità"])
      expect(fit(teams, said), said).toMatchObject({ team: "a", by: "topic", topic: "carta d'identità" });
  });

  it("the name of the group, also without the word for office, and enough words of its sentence", () => {
    expect(fit(teams, "Passami i tributi")).toMatchObject({ team: "t", by: "name" });
    expect(fit(teams, "Tasse comunali: vorrei una persona")).toMatchObject({ team: "t", by: "words" });
    // One word of a sentence alone is a hint, not a fit.
    expect(fit(teams, "Vorrei un operatore per i certificati")).toMatchObject({ team: null, likely: ["a"] });
  });

  it("two groups that fit equally, or a word of another one beside a topic, is a question", () => {
    expect(fit(teams, "Per la carta d'identità e per la TARI")).toMatchObject({ team: null, likely: ["a", "t"] });
    // A word of a longer topic is a hint: that group is listed first, not marked.
    expect(fit([...teams, g("c", ["separazione e divorzio"])], "Vorrei il divorzio, un operatore")).toMatchObject({ team: null, likely: ["c"] });
    expect(fit(teams, "La TARI con il cambio di residenza")).toMatchObject({ team: null });
    // The same topic on two groups shows neither.
    expect(fit([g("x", ["rimborsi"]), g("y", ["rimborsi"])], "Vorrei un rimborso")).toMatchObject({ team: null, likely: ["x", "y"] });
    // The longer topic holds the shorter one of another group.
    expect(fit([g("x", ["residenza"]), g("y", ["residenza per anziani"])], "Una residenza per anziani")).toMatchObject({ team: "y" });
  });

  it("the latest message decides when it names a subject; what was said before counts when it all points to one group", () => {
    expect(fit(teams, "Quanto costa la TARI?", "Un operatore per la carta d'identità")).toMatchObject({ team: "a" });
    expect(fit(teams, "Quanto costa la TARI?", "Vorrei parlare con una persona")).toMatchObject({ team: "t" });
    // Two subjects before, none now: a question, with the latest one first.
    expect(fit(teams, "Quanto costa la TARI?", "E la carta d'identità?", "Vorrei parlare con una persona")).toMatchObject({ team: null, likely: ["a", "t"] });
    // The words that ask for a person are no subject.
    expect(fit([g("hr", [], "", "Human resources"), g("b", ["billing"])], "I want to talk to a human")).toMatchObject({ team: null, likely: [] });
  });

  it("what the request is not about shows no group", () => {
    expect(fit(teams, "Non riguarda la TARI, vorrei una persona")).toMatchObject({ team: null });
    expect(fit(teams, "It's not about my IMU, a person please")).toMatchObject({ team: null });
    expect(fit(teams, "Non ho ricevuto la carta d'identità, un operatore")).toMatchObject({ team: "a" });
  });

  it("the assistant's own choice never decides alone: another one than the words show is a question, with it first", () => {
    const vague = { now: ["Vorrei una persona"], before: ["Mia nonna non riesce a camminare"] };
    expect(fitTeam(teams, vague, "a")).toMatchObject({ team: null, likely: ["a"] });
    expect(fitTeam(teams, vague, "elsewhere")).toMatchObject({ team: null, likely: [] });
    const clear = { now: ["Vorrei una persona per la TARI"], before: [] };
    expect(fitTeam(teams, clear, "t")).toMatchObject({ team: "t", by: "topic", likely: [] });
    expect(fitTeam(teams, clear, "a")).toMatchObject({ team: null, likely: ["a", "t"] });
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
    expect(["informazioni", "un operatore", "???"].map(topicWords)).toEqual([[], [], []]);
    expect(topicWords("carta d'identità").length).toBeGreaterThan(0);
  });

  it("the settings take the word, who chooses, or both, never nothing", () => {
    expect([{ label: "offices" }, { choice: "auto" }, { label: "groups", choice: "visitor" }, {}, { choice: "model" }].map((v) => TeamSettingsInput.safeParse(v).success)).toEqual([true, true, true, false, false]);
  });
});
