// The words several pages share: errors (with the revision check's "changed"), masked data, counts, languages, and
// how a source's last sync went.
import { describe, expect, it } from "vitest";
import type { AdminDefaults } from "@m-ai-a/protocol";
import { format, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS, FILES } from "../src/i18n";
import { listWords, partialRead } from "../src/knowledge/syncWords";
import { hasInterface, languageName } from "../src/languages/installation";
import { ApiError } from "../src/session/api";
import { changedMeanwhile, errorWords } from "../src/shell/ErrorNotice";
import { COMMON_WORDS, elapsed, isOne, maskedText, maskedWords, sentences } from "../src/words";

const en = (text: string, ...args: unknown[]) => format(text, args);
const it_ = makeT("it", CATALOGS);
const refused = (status: number, code = "x", reason?: string) => new ApiError(status, code, reason, undefined, "server words");

describe("error words", () => {
  const w = { t: en, lang: "en" as const };
  it("says a save refused by the revision check plainly, and keeps the server's words out of it", () => {
    const changed = refused(409, "conflict", "changed");
    expect(changedMeanwhile(changed)).toBe(true);
    expect(changedMeanwhile(refused(409, "conflict", "other"))).toBe(false);
    expect(changedMeanwhile(new Error("x"))).toBe(false);
    expect(errorWords(w, changed)).toEqual({ text: "Someone else saved a change meanwhile, so this was not saved. Reload to see the current version.", technical: null, fields: [] });
    expect(errorWords({ t: it_, lang: "it" }, changed).text).toBe(CATALOGS.it!["Someone else saved a change meanwhile, so this was not saved. Reload to see the current version."]);
  });

  it("words each code and reason as the classic console does, with the server's words folded as technical", () => {
    expect(errorWords(w, refused(0, "network")).text).toBe("The server cannot be reached. Check the connection and try again.");
    expect(errorWords(w, refused(409, "conflict", "not_open")).text).toBe("This item is not open any more: it changed meanwhile. Close this window to see the list as it is now.");
    expect(errorWords(w, refused(409, "conflict", "something_new")).text).toBe("This clashes with something that already exists or is in progress.");
    expect(errorWords(w, refused(403, "forbidden", "owner_only"))).toMatchObject({ text: "Only an Owner can manage keys with full admin access." });
    expect(errorWords(w, new ApiError(403, "forbidden", undefined, { role: "viewer" }, "x")).text).toBe("Your role (Viewer) does not allow this. Ask an administrator.");
    expect(errorWords(w, refused(404, "not_found"))).toEqual({ text: "Not found: it may have been deleted in the meantime. Reload the page.", technical: "server words", fields: [] });
    expect(errorWords(w, refused(500, "internal_error")).technical).toBeNull();
    // A refusal of the whole request by its reason (adding a suggested question from Insights), without the server's words.
    expect(errorWords(w, refused(400, "bad_request", "suggestions_full"))).toEqual({
      text: "This list already has the most suggested questions it can hold (6): remove one in Assistants first.",
      technical: null,
      fields: [],
    });
    expect(errorWords(w, refused(502, "gateway"))).toEqual({
      text: "The server could not do this (error 502). Try again; if it keeps happening, tell whoever runs the server.",
      technical: "gateway\nserver words",
      fields: [],
    });
    expect(errorWords(w, new Error("boom"))).toEqual({ text: "Something went wrong. Try again.", technical: "boom", fields: [] });
  });

  it("says which field a form sent wrong, by the form's own label or a known one", () => {
    const issues = [
      { path: "name", code: "too_big", origin: "string", maximum: 80, message: "Too big" },
      { path: "allowedOrigins.1", code: "custom", reason: "origin_wildcard", message: "bad" },
      { path: "extra", code: "weird", message: "Unknown thing" },
    ];
    const err = new ApiError(400, "bad_request", undefined, issues as unknown as Record<string, unknown>, "Invalid");
    const r = errorWords(w, err, { name: "Widget name" });
    expect(r.fields).toEqual([
      { path: "name", text: "Widget name: too long (at most 80 characters)." },
      { path: "allowedOrigins.1", text: "Allowed websites, line 2: an address with * must look like https://*.example.com." },
      { path: "extra", text: "A value: this value is not valid." },
    ]);
    expect(r.technical).toBe("extra: Unknown thing");
  });

  it("has words for every reason the protocol refuses a console form with, in Italian too", () => {
    const issue = (path: string, reason: string) => new ApiError(400, "bad_request", undefined, [{ path, code: "custom", reason, message: "server words" }] as unknown as Record<string, unknown>, "Invalid");
    const cases: [string, string, string][] = [
      ["answerLanguages.list", "languages_duplicate", "Field: each language may be listed only once."],
      ["answerLanguages.list", "languages_empty", "List at least one language, or answer in the visitor's language."],
      ["defaultLocale", "language_code", "Field: write a language code such as it, en or zh, in lowercase and without a region."],
      ["fontStack", "font_stack_needed", "For a custom font, write the font names."],
      ["texts", "greeting_variable", "Field: only {operator} can be used as a placeholder."],
    ];
    for (const [path, reason, text] of cases) {
      const r = errorWords(w, issue(path, reason), { [path]: "Field" });
      expect(r.text, reason).toBe(text);
      expect(r.technical, reason).toBeNull();
      expect(errorWords({ t: it_, lang: "it" }, issue(path, reason), { [path]: "Campo" }).text, reason).not.toBe(r.text);
    }
    expect(errorWords({ t: it_, lang: "it" }, issue("list", "languages_duplicate"), { list: "Lingue" }).text).toBe("Lingue: ogni lingua può comparire una sola volta.");
    // The channel conflicts the classic console words, in the same words.
    expect(errorWords(w, refused(409, "conflict", "missing_fields")).text).toBe("Fill in the required fields before switching the channel on.");
    expect(errorWords({ t: it_, lang: "it" }, refused(409, "conflict", "not_connected")).text).toBe("Collega il canale prima di attivarlo.");
  });
});

describe("common words", () => {
  it("has each in the shared catalogue, in the classic console's Italian", () => {
    for (const word of COMMON_WORDS) expect(FILES["it/shared.json"]![word], word).toBeTruthy();
    expect(it_("Save")).toBe("Salva");
    expect(it_("Loading…")).toBe("Caricamento in corso…");
  });
});

describe("shared words", () => {
  it("puts masked personal data in words", () => {
    expect(maskedText(en, "Write to [email] or call [phone]")).toBe("Write to [e-mail hidden] or call [phone number hidden]");
    expect(maskedText(it_, "[tax id]")).toBe(CATALOGS.it!["[tax ID hidden]"]);
    expect(maskedText(en, null)).toBe("");
    // The words that stand for hidden data, found again in a text about to be saved for everyone.
    expect(maskedWords(it_, maskedText(it_, "Chiami il [phone]"))).toBe("[numero di telefono oscurato]");
    expect(maskedWords(it_, "Chiami lo 06 1234")).toBeUndefined();
  });

  it("picks the singular by each language's rules, and joins sentences", () => {
    expect(isOne("it", 1)).toBe(true);
    expect(isOne("it", 0)).toBe(false);
    expect(isOne("fr", 0)).toBe(true);
    expect(sentences("en", "One.", null, false, "Two.")).toBe("One. Two.");
    expect(sentences("zh", "一。", "二。")).toBe("一。二。");
  });

  it("says time that has passed, rounded down", () => {
    expect(elapsed("en", 30_000)).toBe("1 min");
    expect(elapsed("en", 3 * 3_600_000 + 5 * 60_000)).toBe("3 hr 5 min");
    expect(elapsed("en", 49 * 3_600_000)).toBe("2 days");
  });
});

describe("languages", () => {
  const installation = { language: "it", languages: [{ code: "it", name: "Italiano" }, { code: "en", name: "English" }] } as AdminDefaults;
  it("names a language by the server first, then the browser, then its code", () => {
    expect(languageName("it", installation)).toBe("Italiano");
    expect(languageName("de", installation)).toBe("Deutsch");
    expect(languageName("123", installation)).toBe("123");
    expect(hasInterface("en", installation)).toBe(true);
    expect(hasInterface("de", installation)).toBe(false);
    expect(hasInterface("en", null)).toBe(false);
  });
});

describe("sync words", () => {
  const w = { t: en, lang: "en" as const };
  it("says why a source was read only in part, and what to do, by its type", () => {
    expect(partialRead(w, "page_limit", "api", { limit: 500 })).toEqual({
      said: "The last sync stopped at the item limit (500) with more items listed: nothing was removed.",
      todo: "Raise Max items.",
    });
    expect(partialRead(w, "page_limit", "website", { limit: 1200 }, true)!.said).toBe(
      "The last sync stopped at the page limit (1,200) with more pages found: nothing else was removed.",
    );
    expect(partialRead(w, "pages_cut", "website", { count: 2, linked: true, url: "https://example.org/a" })).toMatchObject({
      said: "2 pages are too large to read whole: only their beginning is in the knowledge. The pages linked only from the rest of them were not reached, so nothing was removed.",
      url: "https://example.org/a",
      urlLabel: "One of them:",
    });
    expect(partialRead(w, "gone_removed", "website", { count: 1 })!.said).toBe("1 page found gone was removed (it no longer exists, or now asks for a sign-in).");
    expect(partialRead(w, "something_new", "website")).toBeNull();
  });

  it("says what a much shorter list lists now, by what lists it", () => {
    expect(listWords(w, { listedBy: "sitemap", items: 3, lastComplete: 40 }).lists()).toBe("The sitemap lists 3 of 40 pages: nothing was removed.");
    expect(listWords(w, { listedBy: "llms_txt", items: 0, lastComplete: 1, held: true }).none()).toBe(
      "llms.txt no longer lists any page; the source holds 1 document: nothing was removed.",
    );
    expect(listWords(w, { listedBy: null, items: 1, lastComplete: 9 }).now()).toBe(
      "The API now lists 1 item; its last complete sync listed 9. The next sync removes the documents it no longer lists.",
    );
  });
});
