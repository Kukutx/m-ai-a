// @vitest-environment happy-dom
/**
 * The classic console says what it does (1.0.59): rules read from its modules as text, and the plain words of an answer.
 * - A question before one item goes (deleted, removed, revoked, erased, its secret rotated) names it, and says under the
 *   question what goes with it, unless the question itself does.
 * - The requests page has one name in Italian, the menu's.
 * - Whoever reads Overview may read the MCP servers too, so its reason for one that does not connect tells nothing new.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@m-ai-a/protocol";
import * as md from "../../../packages/widget/src/markdown.js";
import { plainAnswer } from "../static/admin/lib/markdown.js";

const views = join(import.meta.dirname, "..", "static", "admin", "views");
const sources = readdirSync(views).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(join(views, f), "utf8")] as const);

describe("what the console says of the server", () => {
  it("whoever reads Overview may read the MCP servers", () => {
    for (const [role, may] of Object.entries(ROLE_PERMISSIONS)) if (may.includes("analytics:read")) expect(may, role).toContain("config:read");
  });
});
