/**
 * What a visitor gave about themselves stays out of what the team saves from their conversation
 * (knowledge/visitorData): a reply that repeats their e-mail, phone or tax code has them masked; the office's own
 * contacts stay. The details are made up so that none can be anyone's: "+39 000…" (no Italian number starts with 00,
 * the international prefix), a tax code born on day 00, addresses at example domains.
 */
import { describe, expect, it } from "vitest";
import { checksOf, compare as compareRead, masked, MAX_COMPARED, MAX_SCANNED, readTexts, visitorOf, type Visitor } from "../src/knowledge/visitorData.js";

const compare = (texts: string[], v: Visitor) => compareRead(readTexts(texts), v);

/** The texts of one check with what this visitor gave masked, nothing known as the organisation's own. */
const all = (texts: string[], v: Visitor) => masked(compare(texts, v));
const one = (text: string, v: Visitor) => {
  const r = all([text], v);
  return { text: r.texts[0], masked: r.masked };
};
const said = (...texts: string[]) => visitorOf(texts);

const visitor = visitorOf(
  ["Hello, my e-mail is luca.verdi@example.com and my number +39 000 000 0000.", "My tax code is RSSMRA80A00H501U, thanks."],
  ["l.verdi@example.org", "+39 000 999 0000"],
);

describe("a reply's text without the visitor's personal data", () => {
  it("masks the visitor's e-mail, phone and tax code echoed in the reply, however written", () => {
    const r = one("We will write to Luca.Verdi@example.com and call 0039 000-000-0000 about RSSMRA80A00H501U; or +39 0009990000, or l.verdi@example.org.", visitor);
    expect(r.text).toBe("We will write to [email] and call [phone] about [tax id]; or [phone], or [email].");
    expect([...r.masked].sort()).toEqual(["email", "phone", "taxId"]);
  });

  it("keeps what the visitor did not give: the office's own phone and e-mail", () => {
    const text = "Call the registry office on +39 000 111 2222 or write to anagrafe@comune.example.";
    expect(one(text, visitor)).toEqual({ text, masked: [] });
    expect(one(text, said("When is the office open?"))).toEqual({ text, masked: [] });
  });

  it("masks every detail of a question in a visitor's words, whoever's it is, and only there", () => {
    const text = "Is +39 000 111 2222 the registry office?";
    const r = masked(compare([text, text], said("Hello")), { fromVisitor: true });
    expect(r).toEqual({ texts: ["Is [phone] the registry office?", text], masked: ["phone"], everyDetail: false });
  });

  it("does not break a longer word or number that holds a detail", () => {
    for (const word of ["XRSSMRA80A00H501UY", "XRSSMRA80A00H501U", "RSSMRA80A00H501UY", "39000000000012", "mluca.verdi@example.com", "x.luca.verdi@example.com", "luca.verdi@example.com.au"]) {
      expect(one(`Code ${word}.`, visitor), word).toEqual({ text: `Code ${word}.`, masked: [] });
    }
  });

  it("masks the visitor's details in Markdown and glued to a label", () => {
    const mobile = said("Call me on +39 000 000 0000.");
    expect(one("We will call you on _+39 000 000 0000_ or *+39 0000000000*.", mobile).text).toBe("We will call you on _[phone]_ or *[phone]*.");
    expect(one("Tel.+390000000000 / cell:+39-000-000-0000", mobile).text).toBe("Tel.[phone] / cell:[phone]");
  });

  it("masks a number the visitor gave as theirs where the masking takes it for a reference", () => {
    // After "pratica" a bare number reads as a file number.
    expect(one("Your file pratica 00000000 is open.", said("My cell 00000000, please."))).toEqual({ text: "Your file pratica [phone] is open.", masked: ["phone"] });
    // A reference on both sides is one, and stays.
    const file = "Your file pratica 00000000 is open.";
    expect(one(file, said("About pratica 00000000"))).toEqual({ text: file, masked: [] });
    // Beside a second number, only the visitor's.
    expect(one("Tel. +39 000 000 7777/8", said("Call me: +39 000 000 7777"))).toEqual({ text: "Tel. [phone]/8", masked: ["phone"] });
  });

  it("takes a number with and without its +39 or 0039 for the same number", () => {
    const [bare, plus, zeros] = ["000 000 5555", "+39 000 000 5555", "0039 000 000 5555"];
    for (const [given, reply] of [[bare, plus], [bare, zeros], [plus, bare], [zeros, bare], [zeros, plus]]) {
      expect(one(`Tel. ${reply}.`, said(`My phone number: ${given}`)).text, `${given} / ${reply}`).toBe("Tel. [phone].");
    }
  });

  it("masks an IBAN and a VAT number the visitor gave, with other spaces", () => {
    const v = said("IBAN IT60X0542811101000000123456, partita IVA 01234567897");
    expect(one("Rimborso su IT60 X054 2811 1010 0000 0123 456, P.IVA 01234567897.", v)).toEqual({ text: "Rimborso su [iban], P.IVA [vat].", masked: ["iban", "vat"] });
    const office = "Bonifico su IT60 X054 2811 1010 0000 0123 456.";
    expect(one(office, said("A chi pago?"))).toEqual({ text: office, masked: [] });
  });

  it("takes an address with a +tag, or broken over two lines, for the same address", () => {
    for (const as of ["luca.verdi+news@example.com", "luca.verdi@\nexample.com", "_luca.verdi@example.com_"]) {
      expect(one("We write to luca.verdi@example.com.", said(`Write to ${as}`)).text, as).toBe("We write to [email].");
    }
  });

  it("takes no date and no number under 6 digits for a phone number, as a contact's phone field may hold", () => {
    const reply = "La TARI scade il 16/12/2026 (2026-12-16); vedi Art. 12345, CAP 12345, delibera 12/2026.";
    for (const phone of ["16/12/2026", "2026-12-16", "16.12.26", "12345", "12/2026"]) expect(one(reply, visitorOf([], [phone])).text, phone).toBe(reply);
    // A number written with dots in groups is still one.
    expect(one("Tel. 0612345678", visitorOf([], ["06.1234.5678"])).text).toBe("Tel. [phone]");
  });

  it("reads at most MAX_SCANNED characters of what the visitor wrote or sent, quickly, the contacts always", () => {
    const file = (i: number) => `${i} ${"Modulo di richiesta. ".repeat(2000)} late.detail@example.com ${"x ".repeat(9000)}`;
    const many = Array.from({ length: 60 }, (_, i) => Array.from({ length: 306 }, (_, j) => `p${i}x${j}@example.com`).join(" "));
    const started = performance.now();
    const long = visitorOf(["My e-mail: first.detail@example.com", ...many, ...Array.from({ length: 120 }, (_, i) => file(i))], ["left.contact@example.org"]);
    expect(one("first.detail@example.com, p59x305@example.com, left.contact@example.org, anagrafe@comune.example", long).text).toBe("[email], [email], [email], anagrafe@comune.example");
    expect(performance.now() - started).toBeLessThan(2000);
    expect(long.partial).toBe(true);
    // Past the limit: not read, and said, so the dialog asks for a check by hand.
    const after = visitorOf(["x".repeat(MAX_SCANNED), "late.detail@example.com"]);
    expect([one("late.detail@example.com", after).masked, after.partial]).toEqual([[], true]);
    // Exactly up to the limit, or less: read in full. The same text again (a page's attributes) counts once.
    expect(visitorOf(["x".repeat(MAX_SCANNED)]).partial).toBe(false);
    expect(visitorOf(["x".repeat(MAX_SCANNED), "x".repeat(MAX_SCANNED)]).partial).toBe(false);
  });

  it("masks a tax code or a card number whoever wrote it: the assistant also reads pictures, which are not kept", () => {
    const none = said("Here is a photo of my card.");
    expect(one("Il suo codice fiscale è RSSMRA80A00H501U; carta 4111 1111 1111 1111.", none)).toEqual({ text: "Il suo codice fiscale è [tax id]; carta [card].", masked: ["taxId", "card"] });
    expect(one("Codice: ＲＳＳＭＲＡ８０Ａ００Ｈ５０１Ｕ.", none).text).toBe("Codice: [tax id].");
  });

  it("takes the address after an Italian elision, and one whose name holds an apostrophe whole, both ways", () => {
    const anna = said("La mia mail: anna@example.org");
    for (const to of ["all'", "l'", "dell'", "all\u2019"]) {
      expect(one(`Scriveremo ${to}anna@example.org.`, anna).text, to).toBe(`Scriveremo ${to}[email].`);
      expect(one("Scriveremo a anna@example.org.", said(`La mia mail è ${to}anna@example.org`)).text, to).toBe("Scriveremo a [email].");
    }
    expect(one("Write to o'neil@example.org.", said("I am o'neil@example.org")).text).toBe("Write to o'[email].");
    expect(one("Scriveremo all'anna@example.org.", said("bea@example.org")).masked).toEqual([]);
    expect(one("Scriveremo a anna@example.org.", said("'anna'@example.org")).text).toBe("Scriveremo a [email].");
  });

  it("takes what a page, a link or Markdown writes another way for the same detail, and an IBAN with dots or glued to a word", () => {
    const v = said("luca_verdi@example.org, +39 000 000 4321, contoIT60X0542811101000000123456");
    expect(one("[Scrivi](mailto:luca_verdi%40example.org) a luca\\_verdi@example.org", v).text).toBe("[Scrivi](mailto:[email]) a [email]");
    expect(one("Tel. +39&nbsp;000&nbsp;000&nbsp;4321.", v).text).toBe("Tel. [phone].");
    for (const iban of ["IT60/X/05428/11101/000000123456", "IT60.X.05428.11101.000000123456", "IT60/X054/2811/1010/0000/0123/456"]) expect(one(`Su ${iban}.`, v).text, iban).toBe("Su [iban].");
    expect(one("Su IT60.X054.2811.1010.0000.0123.456 o IT60 X054 2811 1010 0000 0123 456.", v).text).toBe("Su [iban] o [iban].");
    expect(one("Orari&nbsp;e contatti: 100%40, a\\_b", v)).toEqual({ text: "Orari&nbsp;e contatti: 100%40, a\\_b", masked: [] });
  });

  it("counts no time, date or reference with its year as a detail, and never masks one", () => {
    const days = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
    const hours = days.flatMap((d) => [`- ${d}: 9.00-12.30 e 15.00-17.30`, `- ${d}: 8.30 - 12.30 / 15.00 – 17.30`, `- ${d}: 9-12.30, 15.00-18`]).join("\n");
    const laws = "L. 241/1990, D.Lgs. 33/2013, D.P.R. 445/2000 - 380/2001, D.Lgs. 82/2005, L. 160/2019, D.Lgs. 267/2000, L. 127/1997, anno 2026/2027, dal 01/02/2027 al 31/03/2027 9.00-12.30";
    const text = `${hours}\n${laws}\n${laws}\nTel. +39 000 000 4321, uffici +39 000 111 2222.`;
    expect(one(text, said("Il mio numero: +39 000 000 4321"))).toEqual({ text: text.replace("+39 000 000 4321", "[phone]"), masked: ["phone"] });
    expect(one("Vedi L. 12241/1990.", said("Il mio telefono è 122411990")).masked).toEqual([]);
    // One written so that the masking takes it for a number is one.
    expect(one("Tel. 09.12.15.30", said("Il mio numero: 09121530")).text).toBe("Tel. [phone]");
    // A number the visitor gave stays one beside a time.
    expect(one("Chiamiamo il 000 000 4321 9.00-12.30.", said("Il mio numero: 000 000 4321")).text).toBe("Chiamiamo il [phone] 9.00-12.30.");
  });

  it("takes hours however an office lists them for hours, also those the masking takes for a number", () => {
    const days = Array.from({ length: 30 }, (_, i) => `giorno ${"abcdefghijklmnopqrstuvwxyzabcd"[i]}`);
    for (const hours of ["8.30-12.30/14-17", "9-12/14.30-17", "9.00-12.30 (15.00-17.30)", "9.00÷12.30", "8.30-12.30 / 14-17", "9.00-12.30/14-18", "(9.00-12.30) (14.30-17)"]) {
      const text = days.map((d) => `${d}: ${hours}`).join("\n");
      expect(one(text, said("Buongiorno")), hours).toEqual({ text, masked: [] });
      expect(compare([text], said("Buongiorno")).everyDetail, hours).toBe(false);
      // Also when the visitor asks about the same hours.
      expect(one(`Aperto ${hours}.`, said(`Siete aperti ${hours}?`)).text, hours).toBe(`Aperto ${hours}.`);
    }
    // A number the visitor gave is one, also in pairs.
    expect(one("Chiamiamo lo 06.30.12.45.", said("Il mio numero è 06301245")).text).toBe("Chiamiamo lo [phone].");
    expect(one("Chiamiamo lo 06.30 12.45.", said("Il mio numero è 06301245")).text).toBe("Chiamiamo lo [phone].");
    expect(one("Aperto 06.30 12.45.", said("Il mio numero è 000 000 4321")).text).toBe("Aperto 06.30 12.45.");
  });

  it("reads files of dates, and addresses among invisible characters, in the time of any other text", () => {
    const reply = readTexts(["We call +39 000 000 4321 and write to anna@example.org, 9.00-12.30/14-18."]);
    const time = (line: string) => {
      const file = line.repeat(Math.ceil(60_000 / line.length)).slice(0, 60_000);
      const files = Array.from({ length: Math.floor(MAX_SCANNED / 60_000) }, (_, i) => `${file.slice(0, -2)}${i}\n`);
      const started = performance.now();
      compareRead(reply, visitorOf(files));
      return performance.now() - started;
    };
    // Compared with a text of the same length, not with a clock: a second time when another program slowed one down.
    const ratio = (line: string, base: string) => {
      const once = () => time(line) / Math.max(time(base), 100);
      const first = once();
      return first < 12 ? first : Math.min(first, once());
    };
    for (const dates of ["01/02/2026\n", "1/1/26 ", "2026-12-16 ", "9.00-12.30/14-18 "]) expect(ratio(dates, "12 45 78 (90) "), dates).toBeLessThan(12);
    for (const marked of ["a\u200b.b\u200b@\u200bc.e\u200b", "@\u200b", `${"a\u200b".repeat(90)}@${"b\u200b.".repeat(80)} `]) expect(ratio(marked, "a.b@c.example ")).toBeLessThan(12);
  }, 120_000);

  it("compares a number in pairs that stands beside hours or a date, on both sides", () => {
    for (const [near, number, kept] of [
      ["0776 69 25 19 9.00-12.30", "0776 692519", " 9.00-12.30"],
      ["9.00-12.30 06 29 87 69 12", "0629876912", "9.00-12.30 "],
      ["9.00-12.10 06 29 87 69 12", "0629876912", "9.00-12.10 "],
      ["0776 69 25 19 01/02/2027", "0776 692519", " 01/02/2027"],
    ] as const) {
      const r = one(`Chiamiamo: ${near}.`, said(`Il mio telefono è ${number}`));
      expect(r.masked, near).toEqual(["phone"]);
      expect(r.text, near).toContain(kept);
      expect(r.text, near).not.toMatch(/69 ?25|29 ?87/);
      expect(one(`Chiamiamo il ${number}.`, said(`Il mio telefono: ${near}`)).text, near).toBe("Chiamiamo il [phone].");
    }
    for (const date of ["16/12/2026", "16-12-26", "16.12.2026", "2026-12-16", "16 12 2026", "2026 12 16", "12/2026"]) {
      expect(one(`Il ${date}.`, said(`Il mio telefono è ${date.replace(/\D/g, "")}`)).masked, date).toEqual([]);
    }
    // What stands in a contact's phone field is a number, however it is written.
    expect(compareRead(readTexts(["Chiamiamo lo 06.30 12.45."]), visitorOf([], ["06.30-12.45"])).texts[0]!.given).toHaveLength(1);
  });

  it("leaves the words before an address that begin as an IBAN does", () => {
    const v = said("ab12.anna.rossi@example.org, IBAN IT60X0542811101000000123456");
    expect(one("Scriviamo a ab12.anna.rossi@example.org.", v).text).toBe("Scriviamo a [email].");
    for (const iban of ["IT60 X054 2811 1010 0000 0123 456", "IT60.X054.2811.1010.0000.0123.456", "IT60/X/05428/11101/000000123456", "IT60-X-05428-11101-000000123456"]) {
      expect(one(`Bonifico su ${iban}.`, v).text, iban).toBe("Bonifico su [iban].");
    }
  });

  it("masks every address past MAX_COMPARED, also one the masking does not take for one", () => {
    const names = Array.from({ length: MAX_COMPARED + 1 }, (_, i) => `anna${"abcdefghijklmnopqrstuvwxyz"[i]}`);
    const r = one(names.map((n) => `${n} @ example.org`).join(", "), said("Buongiorno"));
    expect(r).toEqual({ text: names.map(() => "[email]").join(", "), masked: ["email"] });
  });

  it("counts one check for a conversation's texts, and one more for every MAX_COMPARED details in them", () => {
    const phones = (n: number) => readTexts([Array.from({ length: n }, (_, i) => `+39 000 000 ${4300 + i}`).join(", ")]);
    expect(checksOf([])).toBe(1);
    expect(checksOf(Array.from({ length: 200 }, () => readTexts(["Quando apre?", "Dalle 9.00 alle 12.30, L. 241/1990."])))).toBe(1);
    expect(checksOf([phones(MAX_COMPARED)])).toBe(1);
    expect(checksOf([phones(MAX_COMPARED), phones(1)])).toBe(2);
    // An answer with more than are compared is no more guesses than those.
    expect(checksOf([phones(MAX_COMPARED + 30)])).toBe(1);
  });

  it("past MAX_COMPARED compares nothing: masks what the masking finds, leaves other numbers, the same for every visitor", () => {
    const d = said("Il mio numero: 0000004321, la mia mail anna.guess@example.org");
    const none = said("Nessun dato");
    const guesses = (n: number, as: (i: string) => string) => Array.from({ length: n }, (_, i) => as(String(4300 + i))).join(", ");
    // Written where the masking takes them for references ("pratica …"), and as phone numbers and addresses.
    for (const as of [(i: string) => `pratica 000000${i}`, (i: string) => `+39 000 000 ${i}`, (i: string) => `anna.g${i}@example.org`]) {
      const many = [guesses(MAX_COMPARED, as), guesses(MAX_COMPARED, as)];
      const r = all(many, d);
      expect(r).toEqual(all(many, none));
      expect(r.everyDetail).toBe(true);
      expect(r.texts).toEqual(as("").startsWith("pratica") ? many : many.map((t) => t.replace(/[^,]+(?=,|$)/g, (x) => x.replace(/\S.*/, as("").includes("@") ? "[email]" : "[phone]"))));
    }
    // The texts of a check count together.
    const half = [guesses(MAX_COMPARED / 2 + 1, (i) => `pratica 000000${i}`), guesses(MAX_COMPARED / 2 + 1, (i) => `pratica 000000${i}`)];
    expect(all(half, d)).toEqual(all(half, none));
    // Up to MAX_COMPARED, only the visitor's: a reference stays, the office's phone too.
    const few = all([guesses(MAX_COMPARED - 2, (i) => `pratica 000000${i}`), "Ufficio: +39 000 111 2222, mail anna.guess@example.org"], d);
    expect(few.texts[0]).toBe(guesses(MAX_COMPARED - 2, (i) => (i === "4321" ? "pratica [phone]" : `pratica 000000${i}`)));
    expect([few.texts[1], few.everyDetail]).toEqual(["Ufficio: +39 000 111 2222, mail [email]", false]);
    // A date is no detail, also with many.
    expect(all([`${guesses(MAX_COMPARED + 1, (i) => `+39 000 000 ${i}`)} il 16/12/2026`], none).texts[0]).toMatch(/\[phone\] il 16\/12\/2026$/);
  });
});

// These also rest on what redactPii reads in such characters: run again when lib/pii.ts changes.
describe("details in other characters", () => {
  it("takes full-width and look-alike characters for the plain ones, both ways", () => {
    const wide = said("Il mio numero: +39 ０００ ０００ ５５５５, e-mail luca．verdi＠example.com");
    expect(one("La chiamiamo al +39 000 000 5555 e scriviamo a luca.verdi@example.com.", wide).text).toBe("La chiamiamo al [phone] e scriviamo a [email].");
    const plain = said("Il mio numero: +39 000 000 6666, e-mail anna.rossi@example.net");
    expect(one("La chiamiamo al +39 ０００ ０００ ６６６６ e scriviamo a anna．rossi＠example.net.", plain).text).toBe("La chiamiamo al [phone] e scriviamo a [email].");
  });

  it("reads the digits of every script as digits, both ways: phone numbers and cards", () => {
    const scripts = { arabic: "+٣٩ ٠٠٠ ٠٠٠ ٥٥٥٥", persian: "+۳۹ ۰۰۰ ۰۰۰ ۵۵۵۵", devanagari: "+३९ ००० ००० ५५५५" };
    for (const [script, number] of Object.entries(scripts)) {
      expect(one("La richiameremo al +39 000 000 5555.", said(`رقمي ${number}`)).text, script).toBe("La richiameremo al [phone].");
      expect(one(`رقمك ${number}.`, said("Il mio numero è +39 000 000 5555")).text, script).toBe("رقمك [phone].");
    }
    for (const card of ["٤١١١ ١١١١ ١١١١ ١١١١", "۴۱۱۱ ۱۱۱۱ ۱۱۱۱ ۱۱۱۱", "४१११ ११११ ११११ ११११"]) {
      expect(one(`Carta ${card}.`, said("Ciao")), card).toEqual({ text: "Carta [card].", masked: ["card"] });
    }
    // The office's own number in another script stays, as in plain digits.
    expect(one("Ufficio: +٣٩ ٠٠٠ ١١١ ٢٢٢٢.", said("Ciao")).masked).toEqual([]);
    for (const number of ["③③③ ⓪⓪⓪ ④③②①", "𝟑𝟑𝟑 𝟎𝟎𝟎 𝟒𝟑𝟐𝟏"]) {
      expect(one("La richiamiamo al 333 000 4321.", said(`numero ${number}`)).text, number).toBe("La richiamiamo al [phone].");
    }
  });

  it("finds an e-mail address with invisible characters inside whole, both ways, and masks all of it", () => {
    // Soft hyphen, zero-width space, non-joiner and joiner, word joiner, byte order mark; also between a word and the address.
    for (const c of ["\u00AD", "\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"]) {
      const name = JSON.stringify(c);
      const hidden = `anna.ver${c}di.rv@exam${c}ple.org`;
      const d = said(`La mia mail: ${hidden}`);
      expect(one("Scriveremo a anna.verdi.rv@example.org.", d).text, name).toBe("Scriveremo a [email].");
      expect(one(`La mia mail: ${hidden}`, d).text, name).toBe("La mia mail: [email]");
      const plain = said("La mia mail: anna.verdi.rv@example.org");
      expect(one(`Scriveremo a ${hidden}.`, plain).text, name).toBe("Scriveremo a [email].");
      expect(one(`Scriveremo a${c}anna.verdi.rv@example.org.`, plain).text, name).toBe("Scriveremo [email].");
      expect(one("Scriveremo a anna.verdi.rv@example.org.", said(`Mail:${c}anna.verdi.rv@example.org`)).text, name).toBe("Scriveremo a [email].");
    }
    expect(one("Tel. +39 000\u200B000\u00AD5555.", said("numero +39 000 000 5555")).text).toBe("Tel. [phone].");
    expect(one("Pratica 0000004321.", said("Il mio numero: 000\u200B0004321")).text).toBe("Pratica [phone].");
  });

  it("takes an accent written apart from its letter for the same letter, both ways, in the name and in the domain", () => {
    for (const whole of ["niccol\u00f2@example.com", "luca@citt\u00e0.example"]) {
      const apart = whole.normalize("NFD");
      expect(apart).not.toBe(whole);
      for (const [given, saved] of [[whole, apart], [apart, whole], [apart, apart]] as const) {
        expect(one(`We write to ${saved}.`, said(`My e-mail is ${given}`)), whole).toEqual({ text: "We write to [email].", masked: ["email"] });
      }
      // Another letter is another address.
      const plainLetter = apart.replace(/\p{M}/gu, "");
      expect(one(`We write to ${apart}.`, said(`My e-mail is ${plainLetter}`)).masked, whole).toEqual([]);
    }
  });

  it("takes an address for the same with a word written against it, as scripts without spaces do, both ways, and leaves the word", () => {
    const address = "luca.verdi@example.com";
    for (const [language, before, after] of [
      ["Chinese", "我们会写信到", "确认"],
      ["Japanese", "返信は", "へ送ります"],
      ["Korean", "메일은", "로 보내겠습니다"],
      ["Thai", "อีเมลที่", "ครับ"],
      ["Hindi", "ईमेलहै", "पर"],
      ["Arabic", "بريدكَ", "وشكرا"],
    ] as const) {
      for (const end of ["", ".", "。"]) {
        for (const [a, b] of [[before, ""], ["", after], [before, after]] as const) {
          const name = `${language} ${a ? "before" : ""} ${b ? "after" : ""} "${end}"`;
          expect(one(`${a}${address}${b}${end}`, said(`Write to ${address}`)), name).toEqual({ text: `${a}[email]${b}${end}`, masked: ["email"] });
          expect(one(`We write to ${address}.`, said(`${a}${address}${b}${end}`)), name).toEqual({ text: "We write to [email].", masked: ["email"] });
        }
      }
      // With another word against it on each side, and another person's address so written.
      expect(one(`${before}${address}${after}`, said(`${after}${address}${before}`)).text, language).toBe(`${before}[email]${after}`);
      expect(one(`${before}${address}${after}`, said(`${before}bea@example.com${after}`)).masked, language).toEqual([]);
    }
  });

  it("compares an address in another script whole", () => {
    for (const address of ["用户@例子.中国", "用户@例子.com", "luca@例子.中国", "ผู้ใช้@ตัวอย่าง.ไทย", "उपयोगकर्ता@उदाहरण.भारत", "محمد@مثال.مصر", "用户luca@example.com"]) {
      expect(one(`We write to ${address}, or call.`, said(`My e-mail is ${address}.`)), address).toEqual({ text: "We write to [email], or call.", masked: ["email"] });
      expect(one(`We write to ${address}, or call.`, said("My e-mail is bea@example.com")).masked, address).toEqual([]);
    }
    // Given whole, and a shorter one with a word against it: masked whole.
    expect(one("We write to 用户luca@example.com", said("我的luca@example.com, 用户luca@example.com")).text).toBe("We write to [email]");
  });

  it("takes an address for the same beside a long dash, or a full stop and the next sentence, both ways", () => {
    const address = "luca.verdi@example.com";
    for (const [before, after] of [["", "—please check"], ["", "–ok"], ["", "——谢谢"], ["", ".Many thanks"], ["", ".谢谢"], ["", "...ok"], ["", "…ok"], ["", ".2 days"], ["Contact—", ""], ["Contact...", ""], ["Contact…", "...ok"], ["to--", ""], ["to﹘", ""], ["Contact–", "—ok"]] as const) {
      const name = `${before}@${after}`;
      expect(one(`It is ${before}${address}${after}.`, said(address)), name).toEqual({ text: `It is ${before}[email]${after}.`, masked: ["email"] });
      expect(one(`We write to ${address}.`, said(`It is ${before}${address}${after}.`)), name).toEqual({ text: "We write to [email].", masked: ["email"] });
      expect(one(`It is ${before}${address}${after}.`, said("bea@example.com")).masked, name).toEqual([]);
    }
    // Another address, longer or with a hyphen; and one in capitals, whole.
    for (const other of ["luca.verdi@example.com.br", "luca.verdi@example.com-it.org", "luca.verdi@example.com-thanks"]) {
      expect(one(`We write to ${other}, or call.`, said(address)).masked, other).toEqual([]);
      expect(one(`We write to ${address}, or call.`, said(other)).masked, other).toEqual([]);
    }
    expect(one("We write to LUCA.VERDI@MAIL.EXAMPLE.COM.", said("luca.verdi@mail.example.com")).text).toBe("We write to [email].");
  });

  it("masks two or three addresses with a word between them as one when they were given so, and else each by itself", () => {
    const [two, three] = ["luca@example.com或bea@example.org", "luca@example.com或bea@example.org或eva@example.net"];
    expect(one(`我们会写信到${two}。`, said(two))).toEqual({ text: "我们会写信到[email]。", masked: ["email"] });
    expect(one(three, said(three)).text).toBe("[email]");
    expect(one(`我们会写信到${two}。`, said("luca@example.com", "bea@example.org")).text).toBe("我们会写信到[email]或[email]。");
    expect(one(`我们会写信到${two}。`, said("bea@example.org")).text).toBe("我们会写信到luca@example.com或[email]。");
    for (const mark of ["...", "…", "--"]) {
      expect(one(["luca@example.com", "bea@example.org", "eva@example.net"].join(mark), said("luca@example.com", "eva@example.net")).text).toBe(`[email]${mark}bea@example.org${mark}[email]`);
    }
  });

  it("finds a number, an IBAN or a tax code against the word before or after an address", () => {
    const [mail, phone, iban, taxCode] = ["luca@example.com", "+390000000000", "IT60X0542811101000000123456", "RSSMRA80A00H501U"];
    for (const [text, given, expected] of [
      [`电话${phone}邮箱${mail}。`, [mail, "000 000 0000"], "电话[phone]邮箱[email]。"],
      [`电话+39 000 000 0000邮箱${mail}。`, [mail, phone], "电话[phone]邮箱[email]。"],
      [`电话${phone}邮箱${mail}。`, [phone], `电话[phone]邮箱${mail}。`],
      [`电话${phone}邮箱${mail}。`, [`我的电话${phone}邮箱${mail}`], "电话[phone]邮箱[email]。"],
      [`账号${iban}邮箱${mail}。`, [mail, iban], "账号[iban]邮箱[email]。"],
      [`Tel ${phone}—${mail}`, [mail, phone], "Tel [phone]—[email]"],
      // Always masked, whoever's it is.
      [`税号${taxCode}邮箱${mail}。`, ["Hello"], `税号[tax id]邮箱${mail}。`],
      [`邮箱${mail}税号${taxCode}。`, [mail], "邮箱[email]税号[tax id]。"],
      [`邮箱${mail}税号RSS MRA 80A00 H501U。`, [mail], "邮箱[email]税号[tax id]。"],
      [`税号RSS MRA 80A00 H501 U邮箱${mail}。`, [mail], "税号[tax id]邮箱[email]。"],
      [`CF ${taxCode}…${mail}`, ["Hello"], `CF [tax id]…${mail}`],
      // Only an invisible character between the two: nothing of the second is left.
      [`${mail}\u200b${taxCode}.`, [mail], "[email]."],
      [`${mail}\u200b${taxCode}.`, ["Hello"], `${mail}\u200b[tax id].`],
      [`${mail}\u200b${iban}.`, [mail, iban], "[iban]."],
      [`${taxCode}\u200b${mail}.`, ["Hello"], `[tax id]\u200b${mail}.`],
      // Another person's.
      [`电话${phone}邮箱${mail}。`, [mail], `电话${phone}邮箱[email]。`],
      [`电话${phone}邮箱${mail}。`, ["+39 000 111 2222", "bea@example.com"], `电话${phone}邮箱${mail}。`],
      [`账号${iban}邮箱${mail}。`, [mail], `账号${iban}邮箱[email]。`],
    ] as const) {
      expect(one(text, said(...given)).text, `${text} ${given.join(" ")}`).toBe(expected);
    }
    // A question in a visitor's words.
    expect(masked(compare([`税号${taxCode}邮箱${mail}`], said("Hello")), { fromVisitor: true }).texts).toEqual(["[email]"]);
    // Two that overlap are named by the longer.
    expect(masked(compare([`电话+39 000 000 0000邮箱${mail}`], said("Hello")), { fromVisitor: true })).toEqual({ texts: ["电话[email]"], masked: ["email"], everyDetail: false });
    // The organisation's own contacts stay, though the visitor wrote them.
    const reads = readTexts([`电话${phone}邮箱${mail}—ok`]);
    const own = (key: string) => new Set(reads[0]!.details.filter((d) => d.keys.includes(key)));
    const visitorsToo = compareRead(reads, said(phone, mail));
    expect(masked(visitorsToo, { own: own("0000000000") }).texts).toEqual([`电话${phone}邮箱[email]—ok`]);
    expect(masked(visitorsToo, { own: own(mail) }).texts).toEqual([`电话[phone]邮箱${mail}—ok`]);
    // Each counts towards how many are compared.
    const many = Array.from({ length: MAX_COMPARED }, (_, i) => `电话+3900000000${10 + i}邮箱a${i}@example.com，`);
    expect(all(many.slice(0, MAX_COMPARED / 2), said("Hello")).everyDetail).toBe(false);
    expect(all(many.slice(0, MAX_COMPARED / 2 + 1), said("Hello")).everyDetail).toBe(true);
    // A number in groups counts once.
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `+39 0000 0000${10 + i}—a${i}@example.com, `).join("");
    expect(all([lines(MAX_COMPARED / 2)], said("Hello")).everyDetail).toBe(false);
    expect(all([lines(MAX_COMPARED / 2 + 1)], said("Hello")).everyDetail).toBe(true);
    // With too many, every one is masked but the organisation's own.
    const full = readTexts([`电话${phone}邮箱${mail}。${many.join("")}`]);
    const ownMail = new Set(full[0]!.details.filter((d) => d.keys.includes(mail)));
    expect(masked(compareRead(full, said("Hello")), { own: ownMail }).texts[0]!.startsWith(`电话[phone]邮箱${mail}。`)).toBe(true);
  });

  it("reads a control character inside a detail as if it were not there, both ways, and a tab or a line break as a space", () => {
    for (const c of ["\u0002", "\u007f", "\u0090"]) {
      for (const [whole, broken, kind] of [
        ["luca.verdi@example.com", `luca.${c}verdi@example.com`, "email"],
        ["luca.verdi@example.com", `luca.verdi@exam${c}ple.com`, "email"],
        ["333 1234567", `333 1${c}234567`, "phone"],
      ] as const) {
        const name = `${kind} ${c.charCodeAt(0)}`;
        for (const [given, saved] of [[whole, broken], [broken, whole], [broken, broken]] as const) {
          const r = one(`Write to ${saved} today.`, said(`Mine is ${given}`));
          expect(r.masked, name).toEqual([kind]);
          expect(r.text, name).toMatch(/^Write to \[(?:email|phone)\] today\.$/);
        }
      }
    }
    for (const c of ["\t", "\n", "\u0085"]) expect(one(`Write to${c}luca.verdi@example.com`, visitor).text).toBe(`Write to${c}[email]`);
  });
});
