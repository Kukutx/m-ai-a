/**
 * The names of before 1.0.45 (embed-assistant in any spelling, and the short name ea) are no longer read since 1.0.54:
 * no file of the repository writes them, except the ones listed here with the reason. A new place fails this test.
 * The same pattern as the release check of the tools repository (old-names-check).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "..", "..", "..");
const OLD = /[Ee][Mm][Bb][Ee][Dd][-_. ]?[Aa][Ss][Ss][Ii][Ss][Tt][Aa][Nn][Tt]|(^|[^A-Za-z0-9_])([Ee][Aa][-_]|ea[A-Z])/m;
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|sh|sql|html|css|tpl|php|txt|example|toml)$|(^|\/)(Dockerfile|Caddyfile)[^/]*$/;
const SKIP = new Set(["node_modules", "dist", ".git", "coverage", "test-results", "playwright-report", ".turbo"]);

/** Files that may still write an old name, and why. */
const ALLOWED: Record<string, string> = {
  "CHANGELOG.md": "history",
  "apps/server/migrations/001_init.sql": "history: a migration already applied is never edited",
  ".github/workflows/deploy.yml": "deploy-gate fallback for a server set up before 1.0.45, until the last one is moved (docs/operations.md)",
  ".github/workflows/operations.yml": "the same fallback for status and backup",
  ".github/workflows/release.yml": "the image under the old name, which such a server pulls, until it is moved",
  "apps/server/src/actions/actions.ts": "the action headers of before 1.0.45, removed by their own change",
  "docs/tools.md": "the same action headers",
  "apps/server/src/lib/crypto.ts": "the key derivation of before 1.0.45, removed by its own change",
  "docs/guide/en/website-integration.md": "the table that says what replaces each old name in a page",
  "docs/guide/it/integrazione-sito.md": "the same table, in Italian",
  "docs/theming.md": "what the tokens and attributes were before 1.0.45",
  "apps/server/test/wireNames.test.ts": "tests that the old names are refused",
  "apps/server/test/sso.test.ts": "tests that the old keys, sessions and sign-in state are refused",
  "apps/server/test/smoke.test.ts": "tests that the old type declarations address answers 404",
  "apps/server/test/oldNames.test.ts": "this test",
  "packages/widget/test/wireNames.test.ts": "tests that a page written for the old names gets nothing",
  "packages/widget/test/launcherLook.test.ts": "takes the old names out of the 1.0.46 snapshot",
  "packages/widget/test/fixtures/loader-1.0.46.json": "the widget as 1.0.46 drew it",
};

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else {
      const rel = relative(REPO, path).replace(/\\/g, "/");
      if (TEXT.test(rel)) out.push(rel);
    }
  }
  return out;
}

describe("names of before 1.0.45", () => {
  it("are written only where the list says why", () => {
    const found = files(REPO).filter((f) => !(f in ALLOWED) && OLD.test(readFileSync(join(REPO, f), "utf8")));
    expect(found).toEqual([]);
  });

  it("are found by the pattern in each spelling, and not in words that only contain the letters", () => {
    for (const s of ["embed-assistant", "embed_assistant", "EmbedAssistant", "EMBED_ASSISTANT", "Embed Assistant", "--ea-bg", "data-ea-x", "ea_admin_", "EA-Signature", "eaWidget"]) {
      expect(OLD.test(s), s).toBe(true);
    }
    for (const s of ["idea-board", "area_code", "embedding", "ga_admin_", "MEDIA_TYPE", "readerA"]) expect(OLD.test(s), s).toBe(false);
  });
});
