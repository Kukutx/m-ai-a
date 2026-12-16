/**
 * What a visitor wrote about themselves stays out of what the team saves from their conversation (knowledge/visitorData):
 * a reply that repeats the visitor's e-mail, phone or tax code has them masked; the office's own contacts stay. The
 * numbers are made up so that none can be anyone's: "+39 000…" (no Italian number starts with 00, the international
 * prefix), a tax code born on day 00, addresses at example domains.
 */
import { describe, expect, it } from "vitest";
import { detailKey, detailsOf, withoutVisitorData } from "../src/knowledge/visitorData.js";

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
    for (const word of ["XRSSMRA80A00H501U", "RSSMRA80A00H501UY", "mluca.verdi@example.com", "luca.verdi@example.com.au"]) {
      expect(withoutVisitorData(`Code ${word}.`, visitor), word).toEqual({ text: `Code ${word}.`, masked: [] });
    }
  });

  it("masks nothing when the visitor wrote no personal data", () => {
    const none = detailsOf(["When is the office open?"]);
    expect(withoutVisitorData("Write to info@example.com, +39 000 111 2222.", none)).toEqual({ text: "Write to info@example.com, +39 000 111 2222.", masked: [] });
  });

  it("compares details however written", () => {
    expect(detailKey("+39 000 000 0000")).toBe(detailKey("0039 000-000-0000"));
    expect(detailKey("+39 000 000 0000")).toBe("0000000000");
    expect(detailKey("Luca.Verdi@Example.com")).toBe(detailKey("luca.verdi@example.com"));
    expect(detailKey("rssmra80a00h501u")).toBe(detailKey("RSSMRA 80A00 H501U"));
  });
});
