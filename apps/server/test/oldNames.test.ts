/**
 * The names of before 1.0.45 (embed-assistant in any spelling, and the short name ea) are no longer read since 1.0.56:
 * no file of the repository writes them, except the ones scripts/old-names.mjs lists with the reason. A new place
 * fails this test; `node scripts/old-names.mjs` renames it, or lists what is left to remove by hand.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALIAS_MARK, ALLOWED, findInText, OLD, renameText, scanRepo } from "../../../scripts/old-names.mjs";

const REPO = join(import.meta.dirname, "..", "..", "..");
const matches = (s: string) => [...s.matchAll(OLD)].map((m) => m[0]);

describe("names of before 1.0.45", () => {
  it("are written only where scripts/old-names.mjs says why", () => {
    expect(scanRepo(REPO).map((f: { path: string; line: number; name: string }) => `${f.path}:${f.line}: ${f.name}`)).toEqual([]);
  });

  it("are listed only for files that exist, each with its reason", () => {
    for (const [path, why] of Object.entries(ALLOWED)) {
      expect(existsSync(join(REPO, path)), path).toBe(true);
      expect(why, path).toMatch(/\w{3,}/);
    }
  });

  it("are found in each spelling, and not in words that only contain the letters", () => {
    for (const s of ["embed-assistant", "embed_assistant", "EmbedAssistant", "embedAssistant", "EMBED_ASSISTANT", "Embed Assistant", "embed.assistant", "--ea-bg", "data-ea-x", "ea_admin_", "EA-Signature", "$EA_VERSION", "eaWidget", "eaURL", "Ea-x"]) {
      expect(matches(s), s).not.toEqual([]);
    }
    for (const s of ["idea-board", "area_code", "embedding", "ga_admin_", "MEDIA_TYPE", "readerA", "Korea-based", "tea_time", "my_ea_x", "ea", "each", "earlier"]) {
      expect(matches(s), s).toEqual([]);
    }
  });

  it("are renamed to today's names in each spelling the rules know", () => {
    const cases: [string, string][] = [
      ["window.EmbedAssistant(\"open\")", "window.MAiA(\"open\")"],
      ["window.__embedAssistantMount", "window.__mAiAMount"],
      ["EMBED_ASSISTANT_VERSION=1", "M_AI_A_VERSION=1"],
      ["POSTGRES_DB=embed_assistant", "POSTGRES_DB=m_ai_a"],
      ["ghcr.io/kukutx/embed-assistant:1.0.56", "ghcr.io/kukutx/m-ai-a:1.0.56"],
      ["the Embed Assistant console", "the m-ai-a console"],
      [".ea-launcher { color: var(--ea-accent, #000) }", ".ga-launcher { color: var(--ga-accent, #000) }"],
      ["<div data-ea-scheme=\"dark\">", "<div data-ga-scheme=\"dark\">"],
      ["ea_admin_abc ea_mcp_abc ea_cs_abc", "ga_admin_abc ga_mcp_abc ga_cs_abc"],
      ["EA-Signature: t=1 Ea-User-Id: 7", "GA-Signature: t=1 Ga-User-Id: 7"],
      ["echo $EA_VERSION", "echo $GA_VERSION"],
      ["const eaName = 1;", "const gaName = 1;"],
    ];
    for (const [before, after] of cases) {
      expect(renameText(before), before).toBe(after);
      // Nothing is left, and a second run changes nothing.
      expect(findInText(renameText(before)), before).toEqual([]);
      expect(renameText(after), after).toBe(after);
    }
  });

  it("leaves other products' names and unknown spellings, which the check lists", () => {
    expect(renameText("dnf install ea-nodejs22")).toBe("dnf install ea-nodejs22");
    expect(findInText("dnf install ea-nodejs22")).toEqual([]);
    // A spelling no rule knows stays, and is listed with its line for a hand fix.
    expect(renameText("eA-x and embed.assistant")).toBe("eA-x and embed.assistant");
    expect(findInText("ok\neA-x and embed.assistant").map((f: { line: number; name: string }) => `${f.line}:${f.name}`)).toEqual(["2:eA", "2:embed.assistant"]);
  });

  it("list an alias's leftover comment, which a rename cannot remove", () => {
    const left = "headers[`ga-${k}`] = headers[`ga-${k}`]; // alias until 1.0.48";
    expect([...left.matchAll(ALIAS_MARK)].length).toBe(1);
    expect(findInText(left).map((f: { name: string }) => f.name)).toEqual(["alias until 1.0.48"]);
  });
});
