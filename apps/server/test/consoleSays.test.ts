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

  it("whoever reads Overview may read the MCP servers", () => {
    for (const [role, may] of Object.entries(ROLE_PERMISSIONS)) if (may.includes("analytics:read")) expect(may, role).toContain("config:read");
  });
});
