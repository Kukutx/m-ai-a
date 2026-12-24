// @vitest-environment happy-dom
/**
 * The classic console says what it does (1.0.59): rules read from its modules as text, and the plain words of an answer.
 * - A question before one item goes (deleted, removed, revoked, erased, its secret rotated) names it, and says under the
 *   question what goes with it, unless the question itself does.
 * - What an upload may carry is what the server accepts.
 * - The requests page has one name in Italian, the menu's.
 * - Whoever reads Overview may read the MCP servers too, so its reason for one that does not connect tells nothing new.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_FILE_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_FILES, ROLE_PERMISSIONS } from "@m-ai-a/protocol";
import * as md from "../../../packages/widget/src/markdown.js";
import { plainAnswer } from "../static/admin/lib/markdown.js";

const views = join(import.meta.dirname, "..", "static", "admin", "views");
const sources = readdirSync(views).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(join(views, f), "utf8")] as const);

describe("a question before something goes", () => {
  const verbs = "(?:Delete|Remove|Revoke|Erase|Rotate)";
  /** Settings of the whole organization, one of each, with no name to give; and the examples and documents that are listed under the question. */
  const ONE_OF_ITS_KIND = ["Remove the name, logo, color and support contact set here?", "Remove single sign-on?", "Delete the examples?", "Delete 1 document?"];
  /** What goes is all in the question. */
  const WHOLE = ['Delete "{0}" and all its documents?', 'Delete "{0}" with its questions and runs?', 'Delete the question "{0}" from this test set?', 'Delete the answer to "{0}"?', "Delete the quick reply «{0}»?"];

  it("names the item", () => {
    const nameless = sources.flatMap(([file, text]) =>
      [...text.matchAll(new RegExp(String.raw`(?<!\bask\()\btx\("(${verbs} (?:[^"\\?]|\\.)*\?)(?:[^"\\]|\\.)*"\)`, "g"))].map((m) => `${file}: ${m[1]}`),
    );
    // A text with a place for the name is filled by ask(), which consoleAsk.test.ts follows.
    expect(nameless.filter((x) => !x.includes("{0}") && !ONE_OF_ITS_KIND.some((q) => x.endsWith(q)))).toEqual([]);
  });

  it("says what happens to it", () => {
    const asked = sources.flatMap(([file, text]) => [...text.matchAll(new RegExp(String.raw`\bask\(\s*tx\(("${verbs} (?:[^"\\]|\\.)*")\)`, "g"))].map((m) => [file, JSON.parse(m[1]!) as string] as const));
    expect(asked.length).toBeGreaterThan(15);
    for (const [file, question] of asked) expect(question, file).toContain("{0}");
    expect(asked.filter(([, q]) => q.endsWith("?") && !WHOLE.includes(q)).map(([file, q]) => `${file}: ${q}`)).toEqual([]);
  });
});

describe("an answer in plain words", () => {
  it("has no signs of Markdown and no source's [n]; masked words stay", () => {
    expect(plainAnswer("## Hours\n\nSee the **office page**: [Book here](https://www.example.org/book) [1], or write to [email].", md)).toBe("Hours\n\nSee the office page: Book here, or write to [email].");
    expect(plainAnswer(null, md)).toBe("");
  });

  it("is there with the renderer of the version before too, as an update can serve it", () => {
    const before = { plainText: md.plainText };
    expect(plainAnswer("See the **office page** [1].", before)).toBe("See the office page.");
    expect(plainAnswer(null, before)).toBe("");
  });

  it("has no mark or address left open where the piece was cut", () => {
    expect(plainAnswer("See the **office pa", md)).toBe("See the office pa");
    expect(plainAnswer("See the **office pa…", md)).toBe("See the office pa…");
    expect(plainAnswer("Book [on the page](https://www.example.org/bo", md)).toBe("Book on the page");
    expect(plainAnswer("Book *on the page", md)).toBe("Book on the page");
    expect(plainAnswer("Book [on the pa", md)).toBe("Book on the pa");
    // Not a mark: nothing is taken away.
    expect(plainAnswer("2 ** 3 is 8", md)).toBe("2 ** 3 is 8");
  });

  it("is as written without the widget's renderer", () => {
    expect(plainAnswer("**Hours** [1]", null)).toBe("**Hours** [1]");
    expect(plainAnswer(undefined, null)).toBe("");
  });

  it("is what every list of answers shows", () => {
    // Text put on the page straight from an answer, not through plainAnswer or answerNode.
    const raw = sources.flatMap(([file, text]) => [...text.matchAll(/\btext: (?:maskedText\()?(?:\w+)\.answer\b/g)].map((m) => `${file}: ${m[0]}`));
    expect(raw).toEqual([]);
  });
});

describe("what the console says of the server", () => {
  it("an upload carries at most what the server accepts: files, bytes in all, bytes of one file", () => {
    const text = sources.find(([f]) => f === "knowledge.js")![1];
    const here = (name: string) => {
      const [, n, mb] = new RegExp(String.raw`const ${name} = (\d+)( \* MB)?;`).exec(text)!;
      return Number(n) * (mb ? 1024 * 1024 : 1);
    };
    expect([here("FILES_AT_ONCE"), here("BYTES_AT_ONCE"), here("FILE_BYTES")]).toEqual([KNOWLEDGE_UPLOAD_MAX_FILES, KNOWLEDGE_UPLOAD_MAX_BYTES, KNOWLEDGE_FILE_MAX_BYTES]);
  });

  it("draws no page again more than a few times a second: with a window open it tries again after the same time", () => {
    const after = sources.flatMap(([file, text]) => [...text.matchAll(/\b(?:refreshLater|redrawLater)\([^;\n]*?(\d+)\);/g)].map((m) => [file, Number(m[1])] as const));
    expect(after.length).toBeGreaterThan(2);
    expect(after.filter(([, ms]) => ms < 300)).toEqual([]);
  });

  it("the requests page has the menu's name in every Italian sentence", () => {
    const it: Record<string, string> = JSON.parse(readFileSync(join(import.meta.dirname, "..", "static", "admin", "i18n", "it.json"), "utf8"));
    expect(it["Inbox"]).toBe("Richieste all'operatore");
    expect(Object.values(it).filter((text) => /\binbox\b/i.test(text))).toEqual([]);
  });

  it("whoever reads Overview may read the MCP servers", () => {
    for (const [role, may] of Object.entries(ROLE_PERMISSIONS)) if (may.includes("analytics:read")) expect(may, role).toContain("config:read");
  });
});
