/**
 * What a visitor wrote about themselves stays out of what the team saves from their conversation (knowledge/visitorData):
 * a reply that repeats the visitor's e-mail, phone or tax code has them masked; the office's own contacts stay. The
 * numbers are made up so that none can be anyone's: "+39 000…" (no Italian number starts with 00, the international
 * prefix), a tax code born on day 00, addresses at example domains.
 */
import { describe, expect, it } from "vitest";
import { detailKey, detailsOf, MAX_COMPARED, MAX_SCANNED, MAX_WRITTEN, withoutVisitorData, withoutVisitorDataIn } from "../src/knowledge/visitorData.js";

const visitor = detailsOf(
  ["Hello, my e-mail is luca.verdi@example.com and my number +39 000 000 0000.", "My tax code is RSSMRA80A00H501U, thanks."],
  { email: "l.verdi@example.org", phone: "+39 000 999 0000" },
);

describe("a reply's text without the visitor's personal data", () => {
  it("masks the visitor's e-mail, phone and tax code echoed in the reply, however written", () => {
    const r = withoutVisitorData(
      "We will write to Luca.Verdi@example.com and call 0039 000-000-0000 about RSSMRA80A00H501U; or +39 0009990000, or l.verdi@example.org.",
      visitor,
    );
    expect(r.text).toBe("We will write to [email] and call [phone] about [tax id]; or [phone], or [email].");
    expect(r.masked.sort()).toEqual(["email", "phone", "taxId"]);
  });

  it("keeps the office's own phone and e-mail, which come from the knowledge", () => {
    const text = "Call the registry office on +39 000 111 2222 or write to anagrafe@comune.example.";
    expect(withoutVisitorData(text, visitor)).toEqual({ text, masked: [] });
  });

  it("does not break a longer word or number that holds a detail", () => {
    const text = "Codes XRSSMRA80A00H501UY and 39000000000012 and mluca.verdi@example.com.au stay as they are.";
    expect(withoutVisitorData(text, visitor)).toEqual({ text, masked: [] });
    // Longer on one side only: before it, and after it.
    for (const word of ["XRSSMRA80A00H501U", "RSSMRA80A00H501UY", "mluca.verdi@example.com", "x.luca.verdi@example.com", "luca.verdi@example.com.au"]) {
      expect(withoutVisitorData(`Code ${word}.`, visitor), word).toEqual({ text: `Code ${word}.`, masked: [] });
    }
  });

  it("masks nothing when the visitor wrote no personal data", () => {
    const none = detailsOf(["When is the office open?"]);
    expect(withoutVisitorData("Write to info@example.com, +39 000 111 2222.", none)).toEqual({ text: "Write to info@example.com, +39 000 111 2222.", masked: [] });
  });

  it("masks the visitor's details where the masking of personal data finds them: in Markdown, glued to a label", () => {
    const mobile = detailsOf(["Call me on +39 000 000 0000."]);
    expect(withoutVisitorData("We will call you on _+39 000 000 0000_ or *+39 0000000000*.", mobile).text).toBe("We will call you on _[phone]_ or *[phone]*.");
    expect(withoutVisitorData("Tel.+390000000000 / cell:+39-000-000-0000", mobile).text).toBe("Tel.[phone] / cell:[phone]");
  });

  it("masks a detail as the visitor wrote it where the masking finds no personal data", () => {
    // After "pratica" a bare number reads as a file number; the visitor gave it as their phone.
    const d = detailsOf(["My cell 00000000, please."]);
    expect(withoutVisitorData("Your file pratica 00000000 is open.", d)).toEqual({ text: "Your file pratica [phone] is open.", masked: ["phone"] });
  });

  it("takes an address with a +tag, or broken over two lines, for the same address", () => {
    expect(withoutVisitorData("We write to luca.verdi@example.com.", detailsOf(["Write to luca.verdi+news@example.com"])).text).toBe("We write to [email].");
    expect(withoutVisitorData("We write to luca.verdi@example.com.", detailsOf(["Write to luca.verdi@\nexample.com"])).text).toBe("We write to [email].");
    expect(detailKey("Luca.Verdi+News@Example.com")).toBe("luca.verdi@example.com");
  });

  it("stays quick with a conversation full of details", () => {
    // 60 messages of 306 addresses each: a search for each one took seconds and held every other request.
    const texts = Array.from({ length: 60 }, (_, i) => Array.from({ length: 306 }, (_, j) => `p${i}x${j}@example.com`).join(" "));
    const started = performance.now();
    const many = detailsOf(texts);
    const r = withoutVisitorData(`${texts[0]} ${texts[59]} and the office anagrafe@comune.example`, many);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(many.keys.size).toBe(60 * 306);
    expect(many.written.size).toBe(MAX_WRITTEN);
    expect(r.text.match(/@/g)).toHaveLength(1);
  });

  it("takes no date and no number under 6 digits for a phone number, as a contact's phone field may hold", () => {
    for (const phone of ["16/12/2026", "2026-12-16", "16.12.26", "12345"]) {
      const d = detailsOf([], { phone });
      expect(d.keys.size, phone).toBe(0);
      const reply = "La TARI scade il 16/12/2026 (2026-12-16); vedi Art. 12345, CAP 12345.";
      expect(withoutVisitorData(reply, d).text, phone).toBe(reply);
    }
    // A number written with dots in groups is still one.
    expect(detailsOf([], { phone: "06.1234.5678" }).keys).toEqual(new Set(["0612345678"]));
  });

  it("keeps the contact's details first when a conversation has more than can be searched as written", () => {
    const many = Array.from({ length: MAX_WRITTEN + 50 }, (_, i) => `p${i}@example.com`).join(" ");
    const d = detailsOf([many], { email: "left.contact@example.org", phone: "+39 000 999 1111" });
    expect(d.written.size).toBe(MAX_WRITTEN);
    expect(d.written.has("left.contact@example.org")).toBe(true);
    expect(d.written.has("+39 000 999 1111")).toBe(true);
  });

  it("reads at most MAX_SCANNED characters of what the visitor wrote or sent, quickly", () => {
    // 120 files of 60,000 characters each: reading them all held the server for more than a second.
    const file = `${"Modulo di richiesta. ".repeat(2000)} late.detail@example.com ${"x ".repeat(9000)}`;
    const started = performance.now();
    const d = detailsOf(["My e-mail: first.detail@example.com", ...Array.from({ length: 120 }, () => file)]);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(d.keys.has("first.detail@example.com")).toBe(true);
    expect(d.partial).toBe(true);
    // Past the limit: not read (the limit is documented), and said, so the dialog asks for a check by hand.
    const after = detailsOf(["x".repeat(MAX_SCANNED), "late.detail@example.com"]);
    expect([after.keys.size, after.partial]).toEqual([0, true]);
    const cut = detailsOf([`${"x".repeat(MAX_SCANNED - 10)} late.detail@example.com`]);
    expect([cut.keys.size, cut.partial]).toEqual([0, true]);
    // Exactly up to the limit, or less: read in full.
    expect(detailsOf(["x".repeat(MAX_SCANNED)]).partial).toBe(false);
    expect(detailsOf(["first.detail@example.com", ""]).partial).toBe(false);
  });

  it("masks a tax code or a card number whoever wrote it: the assistant also reads pictures, which are not kept", () => {
    const none = detailsOf(["Here is a photo of my card."]);
    // Read from a picture: the visitor never wrote them. An office publishes neither about itself.
    expect(withoutVisitorData("Il suo codice fiscale è RSSMRA80A00H501U; carta 4111 1111 1111 1111.", none)).toEqual({
      text: "Il suo codice fiscale è [tax id]; carta [card].",
      masked: ["taxId", "card"],
    });
    expect(withoutVisitorData("Codice: ＲＳＳＭＲＡ８０Ａ００Ｈ５０１Ｕ.", none).text).toBe("Codice: [tax id].");
    // The office's own kinds stay unless the visitor wrote them.
    expect(withoutVisitorData("Ufficio: +39 000 111 2222, anagrafe@comune.example.", none).masked).toEqual([]);
  });

  it("takes full-width and look-alike characters for the plain ones, both ways", () => {
    const wide = detailsOf(["Il mio numero: +39 ０００ ０００ ５５５５, e-mail luca．verdi＠example.com"]);
    expect(withoutVisitorData("La chiamiamo al +39 000 000 5555 e scriviamo a luca.verdi@example.com.", wide).text).toBe("La chiamiamo al [phone] e scriviamo a [email].");
    const plain = detailsOf(["Il mio numero: +39 000 000 6666, e-mail anna.rossi@example.net"]);
    expect(withoutVisitorData("La chiamiamo al +39 ０００ ０００ ６６６６ e scriviamo a anna．rossi＠example.net.", plain).text).toBe("La chiamiamo al [phone] e scriviamo a [email].");
    expect(detailKey("+39 ０００ ０００ ５５５５")).toBe(detailKey("+39 000 000 5555"));
    expect(detailKey("luca．verdi＠example.com")).toBe("luca.verdi@example.com");
  });

  it("masks a detail as written also where the masking finds it inside a longer one", () => {
    // "+39 000 000 7777/8" is found as one number, not the visitor's: the visitor's, as they wrote it, is still masked.
    const d = detailsOf(["Call me: +39 000 000 7777"]);
    expect(withoutVisitorData("Tel. +39 000 000 7777/8", d)).toEqual({ text: "Tel. [phone]/8", masked: ["phone"] });
  });

  it("reads the digits of every script as digits, both ways: phone numbers and cards", () => {
    // Arabic-Indic, Persian (Extended Arabic-Indic) and Devanagari digits, as a visitor writing in their language types them.
    const scripts = { arabic: "+٣٩ ٠٠٠ ٠٠٠ ٥٥٥٥", persian: "+۳۹ ۰۰۰ ۰۰۰ ۵۵۵۵", devanagari: "+३९ ००० ००० ५५५५" };
    for (const [script, number] of Object.entries(scripts)) {
      const d = detailsOf([`رقمي ${number}`]);
      expect(withoutVisitorData("La richiameremo al +39 000 000 5555.", d).text, script).toBe("La richiameremo al [phone].");
      // The other way: the visitor wrote plain digits, the reply (in the visitor's language) another script's.
      expect(withoutVisitorData(`رقمك ${number}.`, detailsOf(["Il mio numero è +39 000 000 5555"])).text, script).toBe("رقمك [phone].");
      expect(detailKey(number), script).toBe(detailKey("+39 000 000 5555"));
    }
    // A card number is masked whoever wrote it, in any script's digits (Luhn-checked as plain digits).
    const none = detailsOf([]);
    for (const card of ["٤١١١ ١١١١ ١١١١ ١١١١", "۴۱۱۱ ۱۱۱۱ ۱۱۱۱ ۱۱۱۱", "४१११ ११११ ११११ ११११"]) {
      expect(withoutVisitorData(`Carta ${card}.`, none), card).toEqual({ text: "Carta [card].", masked: ["card"] });
    }
    // The office's own number in another script stays, as in plain digits.
    expect(withoutVisitorData("Ufficio: +٣٩ ٠٠٠ ١١١ ٢٢٢٢.", none).masked).toEqual([]);
    // Digits a visitor wrote in look-alike forms the masking reads only as plain ones (NFKC): circled, mathematical bold.
    for (const number of ["③③③ ⓪⓪⓪ ④③②①", "𝟑𝟑𝟑 𝟎𝟎𝟎 𝟒𝟑𝟐𝟏"]) {
      expect(withoutVisitorData("La richiamiamo al 333 000 4321.", detailsOf([`numero ${number}`])).text, number).toBe("La richiamiamo al [phone].");
    }
  });

  it("finds an e-mail address with invisible characters inside whole, both ways, and masks all of it", () => {
    // Soft hyphen, zero-width space, non-joiner and joiner, word joiner, byte order mark; also between a word and the address.
    for (const c of ["\u00AD", "\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"]) {
      const name = JSON.stringify(c);
      const d = detailsOf([`La mia mail: anna.ver${c}di.rv@exam${c}ple.org`]);
      expect(withoutVisitorData("Scriveremo a anna.verdi.rv@example.org.", d).text, name).toBe("Scriveremo a [email].");
      // The question saved: the whole address, not only from that character on.
      expect(withoutVisitorData(`La mia mail: anna.ver${c}di.rv@exam${c}ple.org`, d).text, name).toBe("La mia mail: [email]");
      const plain = detailsOf(["La mia mail: anna.verdi.rv@example.org"]);
      expect(withoutVisitorData(`Scriveremo a anna.ver${c}di.rv@exam${c}ple.org.`, plain).text, name).toBe("Scriveremo a [email].");
      // Glued to the word before it, the word goes with the address.
      expect(withoutVisitorData(`Scriveremo a${c}anna.verdi.rv@example.org.`, plain).text, name).toBe("Scriveremo [email].");
      expect(withoutVisitorData("Scriveremo a anna.verdi.rv@example.org.", detailsOf([`Mail:${c}anna.verdi.rv@example.org`])).text, name).toBe("Scriveremo a [email].");
      expect(detailKey(`anna.ver${c}di.rv@exam${c}ple.org`), name).toBe("anna.verdi.rv@example.org");
    }
    // A phone number with them inside is one number, and is masked as written also where the masking finds no phone.
    expect(withoutVisitorData("Tel. +39 000\u200B000\u00AD5555.", detailsOf(["numero +39 000 000 5555"])).text).toBe("Tel. [phone].");
    expect(withoutVisitorData("Pratica 0000004321.", detailsOf(["Il mio numero: 000\u200B0004321"])).text).toBe("Pratica [phone].");
  });

  it("masks every detail when one check holds more than MAX_COMPARED: many guesses tell nothing", () => {
    const d = detailsOf(["Il mio numero: 0000004321, la mia mail anna.guess@example.org"]);
    const none = detailsOf(["Nessun dato"]);
    const guesses = (n: number, as: (i: string) => string) => Array.from({ length: n }, (_, i) => as(String(4300 + i))).join(", ");
    // Written where the masking takes them for references ("pratica …"), and as phone numbers and addresses.
    for (const as of [(i: string) => `pratica 000000${i}`, (i: string) => `+39 000 000 ${i}`, (i: string) => `anna.g${i}@example.org`]) {
      const many = [guesses(MAX_COMPARED, as), guesses(MAX_COMPARED, as)];
      const masked = withoutVisitorDataIn(many, d);
      expect(masked).toEqual(withoutVisitorDataIn(many, none));
      expect(masked.texts.join(" ")).not.toMatch(/\d{4}@|\d{6}/);
    }
    // The texts of a check count together.
    const half = (as: (i: string) => string) => [guesses(MAX_COMPARED / 2 + 1, as), guesses(MAX_COMPARED / 2 + 1, as)];
    expect(withoutVisitorDataIn(half((i) => `pratica 000000${i}`), d)).toEqual(withoutVisitorDataIn(half((i) => `pratica 000000${i}`), none));
    // Up to MAX_COMPARED, only the visitor's are masked: a number of a reference stays, the office's too.
    const few = withoutVisitorDataIn([guesses(MAX_COMPARED - 2, (i) => `pratica 000000${i}`), "Ufficio: +39 000 111 2222, mail anna.guess@example.org"], d);
    expect(few.texts[0]).toBe(guesses(MAX_COMPARED - 2, (i) => (i === "4321" ? "pratica [phone]" : `pratica 000000${i}`)));
    expect(few.texts[1]).toBe("Ufficio: +39 000 111 2222, mail [email]");
    // A date is no detail, also with many.
    expect(withoutVisitorDataIn([`${guesses(MAX_COMPARED + 1, (i) => `+39 000 000 ${i}`)} il 16/12/2026`], none).texts[0]).toMatch(/\[phone\] il 16\/12\/2026$/);
  });

  it("compares details however written", () => {
    expect(detailKey("+39 000 000 0000")).toBe(detailKey("0039 000-000-0000"));
    expect(detailKey("+39 000 000 0000")).toBe("0000000000");
    expect(detailKey("Luca.Verdi@Example.com")).toBe(detailKey("luca.verdi@example.com"));
    expect(detailKey("rssmra80a00h501u")).toBe(detailKey("RSSMRA 80A00 H501U"));
  });
});
