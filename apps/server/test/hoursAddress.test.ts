// The assistant's form of address in the operator hours' texts for visitors (1.0.55): the texts are read in it, so a
// language with texts of its own in that form (the Italian «Lei») gives them; none given, the language's usual ones.
import { OperatorHours } from "@m-ai-a/protocol";
import { describe, expect, it, vi } from "vitest";
import { messages } from "../src/i18n/messages.js";
import { availabilityText, closedText, hoursStatus, movedText, recordedText } from "../src/runs/hours.js";

// The real texts, with the form each read asked for.
vi.mock("../src/i18n/messages.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/i18n/messages.js")>();
  return { ...real, messages: vi.fn(real.messages) };
});
const read = vi.mocked(messages);

const office = OperatorHours.parse({ timeZone: "Europe/Rome", weekly: { mon: [{ from: "09:00", to: "13:00" }], fri: [{ from: "09:00", to: "13:00" }] } });
// Friday 16:00 in Rome: closed, back on Monday at 9:00.
const now = new Date("2026-12-18T15:00:00Z");
const closed = hoursStatus(office, now);
const BACK = "lunedì alle 9:00";

/** The three texts in `address`, and how many reads of the texts asked for each form (the words for when the team is
 * back, "lunedì alle 9:00", are the same in every form and are read without one). */
function texts(address?: "formal" | "informal") {
  read.mockClear();
  const out = {
    recorded: recordedText(office, closed, "it", now, address),
    closed: closedText(office, closed, "it", null, now, address).message,
    availability: availabilityText(closed, office.timeZone, "it", now, address),
  };
  const reads = (form?: string) => read.mock.calls.filter(([, a]) => a === form).length;
  return { out, formal: reads("formal"), informal: reads("informal") };
}

describe("operator hours' texts in the assistant's form of address", () => {
  it("reads every text in the form given, and fills in when the team is back", () => {
    for (const address of ["formal", "informal"] as const) {
      const m = messages("it", address);
      const { out, ...reads } = texts(address);
      expect(reads).toEqual({ formal: address === "formal" ? 3 : 0, informal: address === "informal" ? 3 : 0 });
      expect(out).toEqual({
        recorded: m.handoffRecorded.replace("{when}", BACK),
        closed: `${m.handoffUnavailable} ${m.nextAvailable.replace("{when}", BACK)}`,
        availability: m.nextAvailable.replace("{when}", BACK),
      });
    }
  });

  it("Italian: a request taken while nobody answers addresses nobody, so it fits either form (1.0.55)", () => {
    const text = messages("it").handoffRecordedSoon;
    expect(text).toBe("Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team risponderà qui quando qualcuno sarà disponibile.");
    expect(text).not.toMatch(/\b(tu|ti|te|tua|tuo|lei|sua|suo)\b/i);
    expect(messages("it", "formal").handoffRecordedSoon).toBe(text);
  });

  it("a request to a group names it, with when it is back (1.0.56); the name as written", () => {
    expect(recordedText(office, closed, "it", now, undefined, "Ufficio Anagrafe")).toBe(
      "Ho inoltrato la richiesta a: Ufficio Anagrafe. Al momento non c'è nessuno disponibile. Il servizio riprende lunedì alle 9:00: la risposta arriverà qui.",
    );
    expect(recordedText(office, closed, "en", now, undefined, "Front $& desk {when}")).toBe(
      "I've passed your request to: Front $& desk {when}. Nobody there is available right now: they are back on Monday at 9:00 and will answer you here.",
    );
  });

  it("a request moved while nobody can answer says where it went and when they are back; a name is put in as it is (1.0.56)", () => {
    const away = { open: false, opensAt: null, closesAt: null };
    expect(movedText(office, closed, "it", now, undefined, "Anagrafe")).toBe(
      "La richiesta è stata passata a: Anagrafe. Al momento non c'è nessuno disponibile. Il servizio riprende lunedì alle 9:00: la risposta arriverà qui.",
    );
    expect(movedText(office, away, "it", now, undefined, "Anagrafe")).toBe(
      "La richiesta è stata passata a: Anagrafe. Al momento non c'è nessuno disponibile. La risposta arriverà qui quando qualcuno sarà disponibile.",
    );
    expect(movedText(office, closed, "it", now)).toBe("La richiesta è stata passata al team. Al momento non c'è nessuno disponibile. Il team torna lunedì alle 9:00: la risposta arriverà qui.");
    expect(movedText(office, away, "it", now)).toBe("La richiesta è stata passata al team. Al momento non c'è nessuno disponibile. Il team risponderà qui quando qualcuno sarà disponibile.");
    expect(movedText(office, closed, "it", now, undefined, "Costi $& {when}")).toContain("passata a: Costi $& {when}. Al momento");
  });

  it("none given: the language's usual texts, as before", () => {
    const { out, ...reads } = texts();
    expect(reads).toEqual({ formal: 0, informal: 0 });
    expect(out).toEqual({
      recorded: "Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team torna lunedì alle 9:00: la risposta arriverà qui.",
      closed: "Al momento non c'è nessuno del team disponibile. Il team torna lunedì alle 9:00.",
      availability: "Il team torna lunedì alle 9:00.",
    });
  });
});
