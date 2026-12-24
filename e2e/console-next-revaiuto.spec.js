// Throw-away: what the Help panel does in the new console, told line by line (REV …).
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { APP } from "./menu-place.js";
const say = (...x) => console.log("REV new:", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
const origin = `http://localhost:${preview.port}`;
test.beforeEach(() => clearSignInLimits(preview.database));
const enter = async (page) => { const f = await nextKeyField(page); await f.fill(seed(preview.state).adminKey); await f.press("Enter"); await expect(f).toBeHidden(); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); };
const width = (page) => page.evaluate((s) => [Math.round(document.querySelector(s).getBoundingClientRect().width), Object.keys(localStorage).filter((k) => /menu|side/.test(k)).map((k) => `${k}=${localStorage.getItem(k)}`)], APP.side);
const help = (page) => page.locator(APP.side).getByRole("button", { name: "Aiuto", exact: true });
test("menu and sign out", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.setViewportSize({ width: 1400, height: 800 }); await page.goto(`${origin}/console/overview`); await enter(page);
  say("before", await width(page));
  await help(page).click(); await page.waitForTimeout(500); say("help open", await width(page));
  await page.getByRole("button", { name: /Espandi il menu|Apri il menu/ }).first().click(); await page.waitForTimeout(500); say("opened by the person", await width(page));
  await page.setViewportSize({ width: 1396, height: 800 }); await page.waitForTimeout(500); say("4 px narrower", await width(page));
  const panel = page.locator("#help-panel");
  const q = panel.getByLabel("La tua domanda"); await q.fill("Come si apre"); await q.press("Enter"); await expect(panel.getByRole("heading", { level: 4 })).toBeVisible(); say("Come si apre →", (await panel.locator("[data-turn]").last().innerText()).replace(/\s+/g, " "));
  await q.fill("zqxsegreto come aggiungo un collega"); await q.press("Enter"); await page.waitForTimeout(700);
  say("storage", (await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href]))).includes("zqxsegreto"));
  await page.reload(); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await page.waitForTimeout(400); say("reload", await width(page), "panel", await panel.count());
  await help(page).click(); await q.fill("zqxsegreto uno"); await q.press("Enter"); await page.waitForTimeout(600);
  await page.locator(APP.card).click(); await page.getByRole("menuitem", { name: "Esci" }).click();
  await expect(page.locator("#signin-key")).toBeAttached(); say("signed out: text", (await page.content()).includes("zqxsegreto"), "panel", await panel.count());
  await enter(page); await page.waitForTimeout(500); say("next person: panel", await panel.count(), "text", (await page.content()).includes("zqxsegreto"), "menu", await width(page));
});
