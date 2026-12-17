/**
 * What a visitor wrote about themselves stays out of what the team saves from their conversation (knowledge/visitorData):
 * a reply that repeats the visitor's e-mail, phone or tax code has them masked; the office's own contacts stay. The
 * numbers are made up so that none can be anyone's: "+39 000…" (no Italian number starts with 00, the international
 * prefix), a tax code born on day 00, addresses at example domains.
 */
import { describe, expect, it } from "vitest";
import { detailKey, detailsOf, MAX_WRITTEN, withoutVisitorData } from "../src/knowledge/visitorData.js";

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

  it("compares details however written", () => {
    expect(detailKey("+39 000 000 0000")).toBe(detailKey("0039 000-000-0000"));
    expect(detailKey("+39 000 000 0000")).toBe("0000000000");
    expect(detailKey("Luca.Verdi@Example.com")).toBe(detailKey("luca.verdi@example.com"));
    expect(detailKey("rssmra80a00h501u")).toBe(detailKey("RSSMRA 80A00 H501U"));
  });
});
