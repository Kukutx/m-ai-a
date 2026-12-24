// Throw-away: the same in the new console.
import { mkdirSync } from "node:fs";
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { APP } from "./menu-place.js";
const origin = `http://localhost:${preview.port}`;
const say = (...x) => console.log("REV5n", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
mkdirSync("shots", { recursive: true });
test.beforeEach(() => clearSignInLimits(preview.database));
const state = (page) => page.evaluate(() => { const d = document.querySelector("[data-slot=dialog-content]"), b = [d, ...d.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)), s = b.sort((x, y) => y.clientHeight - x.clientHeight)[0]; return { top: Math.round(d.getBoundingClientRect().top), h: d.offsetHeight, scroll: s ? Math.round(s.scrollTop) : null, max: s ? s.scrollHeight - s.clientHeight : null, focus: document.activeElement?.tagName + "." + (document.activeElement?.id || document.activeElement?.name || ""), open: d.querySelector("details")?.open }; });
for (const [w, hh] of [[1366, 520], [390, 560]])
  test(`steps folded in a dialog that scrolls ${w}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hh });
    await page.goto(`${origin}/console/knowledge`);
    const f = await nextKeyField(page); await f.fill(seed(preview.state).adminKey); await f.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    const panel = page.locator("#help-panel"); const help = page.getByRole("button", { name: "Help", exact: true }).locator("visible=true").first();
    await help.click(); await panel.getByRole("textbox").fill("how do I add a website to the sources"); await panel.getByRole("textbox").press("Enter");
    await expect(panel.locator("[data-turn]").last().locator("ol").first()).toBeVisible();
    if (w < 1024) await panel.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("main").getByRole("button", { name: "Add knowledge" }).first().click();
    const dialog = page.getByRole("dialog"); const sum = dialog.locator("details > summary").first(); await expect(sum).toBeVisible(); await page.waitForTimeout(500);
    say(w, "at first", await state(page));
    await sum.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(200); say(w, "Enter once", await state(page));
    if ((await state(page)).open) { await page.keyboard.press("Enter"); await page.waitForTimeout(200); } say(w, "folded", await state(page));
    const fields = dialog.locator("input:visible,textarea:visible,button:visible"); const last = fields.nth((await fields.count()) - 1); await last.scrollIntoViewIfNeeded(); await last.focus(); await page.waitForTimeout(200); say(w, "last field", await state(page));
    for (const more of [60, 0, 200, 0]) { await page.evaluate((px) => { const d = document.querySelector("[data-slot=dialog-content]"); const s = [d, ...d.querySelectorAll("form,div")].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && !e.closest("details")) ?? d; let x = d.querySelector("#rev-x"); if (!x) { x = document.createElement("div"); x.id = "rev-x"; s.append(x); } x.style.height = px + "px"; x.style.flex = "none"; }, more); await page.waitForTimeout(200); say(w, `grown ${more}`, await state(page)); }
    await page.setViewportSize({ width: w, height: hh + 160 }); await page.waitForTimeout(300); say(w, "window taller", await state(page));
    await page.screenshot({ path: `shots/r5n-${w}.png` }); say(w, "errors", errors);
  });
test("the menu Help folds: focus", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/console/overview`);
  const k = await nextKeyField(page); await k.fill(seed(preview.state).adminKey); await k.press("Enter"); await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const f = () => page.evaluate((side) => { const s = document.querySelector(side), h = [...s.querySelectorAll("button")].find((b) => /Help/.test(b.getAttribute("aria-label") ?? b.textContent)); return { focus: (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || document.activeElement?.tagName || "").slice(0, 40), lent: !!document.querySelector("[data-lent]"), w: Math.round(s.getBoundingClientRect().width), y: h ? Math.round(h.getBoundingClientRect().y) : null }; }, APP.side);
  const help = page.locator(APP.side).getByRole("button", { name: "Help", exact: true });
  await help.focus(); say("menu before", await f()); await page.keyboard.press("Enter"); await page.waitForTimeout(500); say("menu Help open", await f());
  await page.keyboard.press("Escape"); await page.waitForTimeout(500); say("menu Esc", await f());
  await page.keyboard.press("Enter"); await page.waitForTimeout(400); await page.locator(APP.side).getByRole("button", { name: "Expand the menu" }).click(); await page.waitForTimeout(400); say("menu opened by its own button", await f());
  await page.locator("#help-panel").getByRole("button", { name: "Close", exact: true }).click(); await page.waitForTimeout(400); say("menu Help closed", await f());
  await page.locator(APP.side).getByRole("button", { name: "Collapse the menu" }).click(); await page.waitForTimeout(400); say("menu folded by hand", await f());
  await help.click(); await page.waitForTimeout(400); await page.locator("#help-panel").getByRole("button", { name: "Close", exact: true }).click(); await page.waitForTimeout(400); say("menu Help came and went, still folded", await f());
});
