// The new console when the session ends on its own (React, preview at /console/, e2e/preview.js): a dialog holds a
// typed note, the server refuses the next call as for an expired session, the sign-in covers the page, the same
// person signs in again, and the dialog is still open with the note; the focus is back in it. The sign-in over the
// page passes axe (WCAG 2.2 AA) and takes the keyboard. While it is open, a move in the browser's history, Tab and
// the side menu's shortcut (on a phone) stay with it, and nothing that opens later is reachable. Another person signing in on it starts afresh: nothing of the
// last one's page is left, and none of their calls is sent again.
import AxeBuilder from "@axe-core/playwright";
import { allowConsoleError, clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

const PROMPT = "You have changes that are not saved. Leave without saving them?";
const NOTE = "Checked with the front desk";

/** Signs in with an admin key (the seeded one by default) on the sign-in shown now (the page, or the one over it). */
async function withKey(page, key = seed(preview.state).adminKey) {
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key);
  await field.press("Enter");
}

/**
 * In the gallery, with the sign-in steps next in the history (a page of the console to move to, in the same tab), a
 * readiness check's Confirm holds a typed note; its Confirm is then refused as for a session that ended, and the
 * sign-in covers the page.
 */
async function noteThenEnded(page) {
  await page.goto("/console/gallery");
  await withKey(page);
  await page.getByRole("link", { name: "Sign-in steps" }).click();
  await expect(page).toHaveURL(/\/console\/gallery\/sign-in$/);
  await page.goBack();
  await page.getByRole("button", { name: "Confirm…" }).first().click();
  const confirm = page.getByRole("dialog", { name: /^Confirm:/ });
  await confirm.getByRole("textbox", { name: "Note (optional)", exact: true }).fill(NOTE);
  allowConsoleError(page, /status of 401 .*\/readiness\/confirm/);
  await page.route("**/readiness/confirm", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }), { times: 1 });
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  return { confirm, again };
}

/**
 * Forward in the browser, settled: a move the console refuses comes back at once (a second popstate). Back is the
 * same move the other way (one handler in the router); in the gallery the page before is outside the console.
 */
const forward = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let pops = 0;
        const settled = () => {
          removeEventListener("popstate", seen);
          done();
        };
        const seen = () => ++pops === 2 && settled();
        addEventListener("popstate", seen);
        setTimeout(settled, 1500);
        history.forward();
      }),
  );

/** Two frames: whatever a key press opens has been drawn. */
const drawn = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

test("the session ends while a note is typed: signing in again keeps the dialog and the note", async ({ page }) => {
  await page.goto("/console/gallery");
  await withKey(page);
  await page.getByRole("button", { name: "Confirm…" }).first().click();
  const confirm = page.getByRole("dialog", { name: /^Confirm:/ });
  const note = confirm.getByRole("textbox", { name: "Note (optional)", exact: true });
  await note.fill("Checked with the front desk");

  // The next call is refused as a session the server no longer knows; the session itself stays valid for the key.
  allowConsoleError(page, /status of 401 .*\/readiness\/confirm/);
  await page.route("**/readiness/confirm", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }), { times: 1 });
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();

  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  await expect(again.getByText("Your session ended. Sign in again to go on: what you typed is kept.").or(again.locator("#signin-key")).first()).toBeVisible();
  // The page under it is out of reach: inert (screen readers, pointer and keyboard, live regions included), and the
  // keyboard stays in the sign-in.
  await expect.poll(() => confirm.evaluate((el) => el.closest("[inert]") !== null)).toBe(true);
  await expect(again.evaluate((el) => el.closest("[inert]") !== null)).resolves.toBe(false);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    await expect(again.locator(":focus")).toHaveCount(1);
  }
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

  await withKey(page);
  await expect(again).toBeHidden();
  await expect(confirm).toBeVisible();
  await expect(note).toHaveValue("Checked with the front desk");
  // The focus is back in the dialog the person was using.
  await expect(confirm.locator(":focus")).toHaveCount(1);
});

test("while the session is ended, a move in the history and Tab stay with the sign-in, and nothing that opens later is reachable", async ({ page }) => {
  const { confirm, again } = await noteThenEnded(page);
  const gallery = /\/console\/gallery$/;

  // Forward: refused without a word (no question about the note over the sign-in), the page and its address as they
  // were.
  await forward(page);
  await expect(page).toHaveURL(gallery);
  await expect(page.getByText(PROMPT)).toHaveCount(0);
  await expect(again).toBeVisible();
  await expect(again.evaluate((el) => el.closest("[aria-hidden='true']") === null)).resolves.toBe(true);

  // Whatever opens later over the page is out of reach as well.
  const late = await page.evaluate(async () => {
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = "<button>Late</button>";
    await new Promise((done) => setTimeout(done, 0));
    const out = el.hasAttribute("inert");
    el.remove();
    return out;
  });
  expect(late).toBe(true);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    await expect(again.locator(":focus")).toHaveCount(1);
  }

  // The same person signs in again: the note is there, and moves go again (Forward asks about the note, as before).
  await withKey(page);
  await expect(again).toBeHidden();
  await expect(confirm.getByRole("textbox", { name: "Note (optional)", exact: true })).toHaveValue(NOTE);
  await page.evaluate(() => history.forward());
  await expect(page.getByText(PROMPT)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(gallery);
  await expect(confirm.getByRole("textbox", { name: "Note (optional)", exact: true })).toHaveValue(NOTE);
});

test("on a phone, the side menu's shortcut opens nothing over the sign-in", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/console/usage");
  await withKey(page);
  // Signed in, the shortcut opens the menu (the side menu's drawer on a phone).
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(page.getByRole("heading", { name: "Usage", level: 1 })).toBeVisible();
  await page.keyboard.press("Control+b");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // The next call (another period's figures) is refused as for a session that ended.
  allowConsoleError(page, /status of 401 .*\/v1\/admin\/usage/);
  await page.route("**/v1/admin/usage?*", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }), { times: 1 });
  await page.getByRole("radio", { name: "7 days" }).click();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  await expect(again.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Control+b");
  await drawn(page);
  // The sign-in is the only dialog: nothing opened, reachable or not.
  await expect(page.locator("[role='dialog']")).toHaveCount(1);
  await expect(again.evaluate((el) => el.closest("[aria-hidden='true']") === null)).resolves.toBe(true);
});

test("another person signing in on it starts afresh: nothing of the last one's page is left or sent again", async ({ page, request }) => {
  const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
  const made = await request.post("/v1/admin/keys", { headers: admin, data: { name: "Second admin", scopes: ["admin"] } });
  expect(made.status(), await made.text()).toBe(201);
  const { key: second, apiKey } = await made.json();
  const calls = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/v1/")) calls.push({ method: r.method(), path: new URL(r.url()).pathname, theirs: (r.headers().authorization ?? "").includes(second) });
  });

  // The second admin types a note; their key is revoked elsewhere, so the server refuses their Confirm.
  await page.goto("/console/gallery");
  await withKey(page, second);
  await page.getByRole("button", { name: "Confirm…" }).first().click();
  const confirm = page.getByRole("dialog", { name: /^Confirm:/ });
  await confirm.getByRole("textbox", { name: "Note (optional)", exact: true }).fill(NOTE);
  expect((await request.delete(`/v1/admin/keys/${apiKey.id}`, { headers: admin })).status()).toBe(204);
  allowConsoleError(page, /status of 401/);
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();

  // The first admin signs in on it: the page drawn afresh for them, without the other's dialog or note.
  const from = calls.length;
  await withKey(page);
  await expect(again).toBeHidden();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm…" }).first()).toBeVisible();
  const typed = () => page.evaluate((note) => Array.from(document.querySelectorAll("input, textarea"), (el) => el.value).some((v) => v.includes(note)), NOTE);
  expect(await typed()).toBe(false);
  await expect(page.getByText(PROMPT)).toHaveCount(0);
  // Nothing of theirs is sent again: not their Confirm, not their key.
  await drawn(page);
  const since = calls.slice(from);
  expect(since.filter((c) => c.theirs).map((c) => `${c.method} ${c.path}`)).toEqual([]);
  expect(since.filter((c) => c.method === "POST" && c.path.endsWith("/readiness/confirm"))).toEqual([]);
});
