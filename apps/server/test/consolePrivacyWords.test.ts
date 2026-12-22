/**
 * Both consoles say what a switch does and where the data go; none sends the person to a data protection officer before
 * using it (docs/console-texts.md, rule 15). One check over every catalog: a text that names the officer again fails
 * here, unless it is one of the few that state a fact.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const apps = join(import.meta.dirname, "..", "..");
const folders = [join(apps, "server", "static", "admin", "i18n"), join(apps, "console", "src", "i18n", "it")];
const catalogs = folders.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f)));
const entries = catalogs.flatMap((file) => Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, string>).map(([en, text]) => ({ file: file.slice(apps.length + 1).replaceAll("\\", "/"), en, text })));

const OFFICER = /data[- ]protection officer|privacy officer|\bDPO\b|\bRPD\b|responsabile (della protezione|della privacy|dei dati|privacy)|referente (per la |della )?privacy|保护官|保护负责人|隐私官/i;
/**
 * «Responsabile del trattamento» is the law's name for a processor (a supplier who handles the data), and also what
 * people call the officer by mistake: it stands for the officer where the English does not speak of a processor.
 */
const names = ({ en, text }: { en: string; text: string }) => OFFICER.test(en) || OFFICER.test(text) || (/responsabil[ei] del trattamento/i.test(text) && !/\bprocessors?\b/i.test(en));

/** Texts that name the officer as a fact, never as someone to ask first. */
const FACTS = [
  // The vendor's own contact.
  "Data protection officer or privacy contact",
  "e.g. dpo@example.com",
  // Who reads the vendor's details.
  "Who supplies and runs this installation, for the documents a data-protection officer or a tender asks for. One set for the whole server.",
  "Who supplies and runs this installation. Every customer sees them, and the documents for a data-protection officer or a tender quote them.",
  // The readiness item for when the contract is signed (ReadinessItem.later).
  "Review by the data protection officer",
];
/** The widget editor's («Privacy and features», views/widgets.js): the first two go with that editor's next change, the line for minors stays. */
const WIDGET_EDITOR = [
  "Your data protection officer decides on these two; both are off by default.",
  "Choices about visitors' data: decide them with your data protection officer.",
  "Language codes without the region (it, en, pt…). [words](https://…) link another page, such as the terms of use. A language without a text gets the built-in one. To add a line, for example for minors, paste the whole text approved by your data protection officer.",
];

describe("console texts: no switch sends people to a data protection officer", () => {
  it("reads the catalogs of both consoles", () => {
    expect(catalogs.length).toBeGreaterThan(10);
    expect(entries.length).toBeGreaterThan(3000);
  });

  it("knows the officer by each name the texts could use, and a processor from the officer", () => {
    const officer = ["Chiedi al DPO", "Senti il responsabile della protezione dei dati", "Parlane con il referente privacy", "Parlane con il referente per la privacy", "Chiedi prima al responsabile del trattamento"];
    expect(officer.filter((text) => !names({ en: "Ask first", text }))).toEqual([]);
    expect(names({ en: "The provider acts as a processor.", text: "Il fornitore è nominato responsabile del trattamento." })).toBe(false);
    expect(names({ en: "Who answers for the source", text: "Responsabile della fonte" })).toBe(false);
  });

  it("names the officer only where it states a fact", () => {
    const named = entries.filter((e) => names(e) && !FACTS.includes(e.en) && !WIDGET_EDITOR.includes(e.en));
    expect(named.map((e) => `${e.file}: ${e.en} → ${e.text}`)).toEqual([]);
  });

  it("allows no text that is gone", () => {
    expect(FACTS.filter((en) => !entries.some((e) => e.en === en))).toEqual([]);
  });
});
