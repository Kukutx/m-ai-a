// The assistant's form of address in the operator hours' texts for visitors (1.0.55): the texts are read in it, so a
// language with texts of its own in that form (the Italian «Lei») gives them; none given, the language's usual ones.
import { OperatorHours } from "@m-ai-a/protocol";
import { describe, expect, it, vi } from "vitest";
import { messages } from "../src/i18n/messages.js";
import { availabilityText, closedText, hoursStatus, recordedText } from "../src/runs/hours.js";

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

  it("Italian in the formal form: a request taken while nobody answers says «sua» and «le» (1.0.55)", () => {
    expect(messages("it", "formal").handoffRecordedSoon).toBe(
      "Ho inoltrato la sua richiesta al team. Al momento non c'è nessuno disponibile. Il team le risponderà qui quando qualcuno sarà disponibile.",
    );
    expect(messages("it", "informal").handoffRecordedSoon).toBe(messages("it").handoffRecordedSoon);
  });

  it("none given: the language's usual texts, as before", () => {
    const { out, ...reads } = texts();
    expect(reads).toEqual({ formal: 0, informal: 0 });
    expect(out).toEqual({
      recorded: "Ho inoltrato la tua richiesta al team. Al momento non c'è nessuno disponibile: il team torna lunedì alle 9:00 e ti risponderà qui.",
      closed: "Al momento non c'è nessuno del team disponibile. Il team torna lunedì alle 9:00.",
      availability: "Il team torna lunedì alle 9:00.",
    });
  });
});
