// The new console's menu lists every page of the classic console's menu (lib/pages.js), built here or not, so a page
// added there is never missing here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_PAGE, GROUPS } from "../src/shell/nav";

const PAGES_JS = join(import.meta.dirname, "..", "..", "server", "static", "admin", "lib", "pages.js");

/** Pages of the classic menu deliberately left out of this one, each with its reason. None today. */
const LEFT_OUT: Record<string, string> = {};

/** The page ids in the classic menu's groups: `[label, ["id", …]]` inside `export const GROUPS = () => [ … ];`. */
function classicMenu(): string[] {
  const src = readFileSync(PAGES_JS, "utf8");
  const block = /export const GROUPS = \(\) => \[([\s\S]*?)\r?\n\];/.exec(src)?.[1];
  if (!block) throw new Error("lib/pages.js: GROUPS not found");
  return [...block.matchAll(/\[(?:null|tx\("[^"]*"\)),\s*\[([^\]]*)\]\]/g)].flatMap((m) => [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!));
}

describe("the menu", () => {
  it("lists every page of the classic console's menu", () => {
    const classic = classicMenu();
    expect(classic.length).toBeGreaterThan(10);
    const here = [...GROUPS.flatMap((g) => g.pages.map((p) => p.id)), ACCOUNT_PAGE.id];
    const missing = classic.filter((id) => !here.includes(id) && !(id in LEFT_OUT));
    expect(missing).toEqual([]);
    for (const id of Object.keys(LEFT_OUT)) expect(classic, `${id} is no longer in the classic menu: drop it from LEFT_OUT`).toContain(id);
  });

  it("shows Channels in Deploy, between Widgets and Webhooks, for roles that read the configuration", () => {
    const deploy = GROUPS.find((g) => g.pages.some((p) => p.id === "widgets"))!;
    expect(deploy.pages.map((p) => p.id)).toEqual(["widgets", "channels", "webhooks"]);
    // Built: its folder is in pages/ (pages/channels/page.ts).
    expect(deploy.pages[1]).toMatchObject({ title: "Channels", perm: "config:read", built: true });
  });
});
