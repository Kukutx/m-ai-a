// The words several pages share: errors (with the revision check's "changed"), masked data, counts, languages, and
// how a source's last sync went.
import { describe, expect, it } from "vitest";
import type { AdminDefaults } from "@m-ai-a/protocol";
import { format, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { listWords, partialRead } from "../src/knowledge/syncWords";
import { hasInterface, languageName } from "../src/languages/installation";
import { ApiError } from "../src/session/api";
import { changedMeanwhile, errorWords } from "../src/shell/ErrorNotice";
import { elapsed, isOne, maskedText, sentences } from "../src/words";

const en = (text: string, ...args: unknown[]) => format(text, args);
const it_ = makeT("it", CATALOGS);
const refused = (status: number, code = "x", reason?: string) => new ApiError(status, code, reason, undefined, "server words");

describe("error words", () => {
  it("says a save refused by the revision check plainly, and keeps the server's words out of it", () => {
    const changed = refused(409, "conflict", "changed");
    expect(changedMeanwhile(changed)).toBe(true);
    expect(changedMeanwhile(refused(409, "conflict", "other"))).toBe(false);
    expect(changedMeanwhile(new Error("x"))).toBe(false);
    expect(errorWords(en, changed)).toEqual({ text: "Someone else changed this meanwhile. Reload to see it as it is now; what you typed is kept.", technical: null });
    expect(errorWords(it_, changed).text).toBe("Nel frattempo qualcun altro l'ha modificato. Ricarica per vederlo com'è ora; quello che hai scritto resta.");
  });

  it("has a sentence for each kind of failure, with the server's words folded as technical", () => {
    expect(errorWords(en, refused(0)).text).toBe("The server cannot be reached. Check the connection and try again.");
    expect(errorWords(en, refused(403, "forbidden"))).toEqual({ text: "Your role does not allow this. Ask an administrator.", technical: "server words" });
    expect(errorWords(en, refused(404)).text).toBe("It no longer exists: someone may have deleted it meanwhile.");
    expect(errorWords(en, refused(400)).text).toBe("Some values are not valid. Check them and try again.");
    expect(errorWords(en, refused(500, "internal"))).toEqual({
      text: "The server could not do this (error 500). Try again; if it keeps happening, tell whoever runs the server.",
      technical: "internal\nserver words",
    });
    expect(errorWords(en, new Error("boom"))).toEqual({ text: "Something went wrong. Try again.", technical: "boom" });
  });
});

describe("shared words", () => {
  it("puts masked personal data in words", () => {
    expect(maskedText(en, "Write to [email] or call [phone]")).toBe("Write to [e-mail hidden] or call [phone number hidden]");
    expect(maskedText(it_, "[tax id]")).toBe(CATALOGS.it!["[tax ID hidden]"]);
    expect(maskedText(en, null)).toBe("");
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
