// A visitor's Word file refused by the server for what it carries (macros, embedded objects, programs, a template from
// another site): the visitor reads why and what to send instead, not that Word files are not taken.
import { describe, expect, it } from "vitest";
import { ApiError } from "../src/client.js";
import { uploadErrorText } from "../src/format.js";
import { STRINGS } from "../src/i18n/index.js";

describe("a Word file refused for what it carries", () => {
  it("says why and what to send instead, in every language", () => {
    const refused = new ApiError(400, "file_type", "Word files with macros are not accepted", null, null, { reason: "active_content", found: ["macros"] });
    for (const [lang, t] of Object.entries(STRINGS)) {
      expect(uploadErrorText(t, refused), lang).toBe(t.fileActiveContent);
      expect(t.fileActiveContent, lang).not.toBe(t.fileUnsupported);
      expect(t.fileActiveContent, lang).toContain("Word");
      expect(t.fileActiveContent, lang).toContain("PDF");
    }
    // Other refusals of a type keep their text.
    expect(uploadErrorText(STRINGS.it, new ApiError(400, "file_type", "unsupported file"))).toBe(STRINGS.it.fileUnsupported);
    expect(uploadErrorText(STRINGS.it, new ApiError(400, "file_type", "x", null, null, { reason: "other" }))).toBe(STRINGS.it.fileUnsupported);
  });
});
