// Throw-away: folding the steps in a window that scrolls, focus, and the menu Help folds (classic console).
import { mkdirSync } from "node:fs";
import { expect, openPage, signInAs, test } from "./helpers.js";
const say = (...x) => console.log("REV5", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
mkdirSync("shots", { recursive: true });
const state = (page) => page.evaluate(() => { const d = document.querySelector("dialog[open]"), b = [...d.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)), s = b.sort((x, y) => y.clientHeight - x.clientHeight)[0]; return { top: Math.round(d.getBoundingClientRect().top), h: d.offsetHeight, scroll: s ? Math.round(s.scrollTop) : null, max: s ? s.scrollHeight - s.clientHeight : null, focus: document.activeElement?.tagName + "." + (document.activeElement?.name || document.activeElement?.className || ""), open: d.querySelector(".help-steps")?.open, toggles: window.__t }; });
for (const [w, hh] of [[1366, 560], [390, 640]])
  test(`steps folded in a window that scrolls ${w}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hh });
    await signInAs(page, "admin", { lang: "it" });
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.evaluate(() => { window.__t = 0; document.addEventListener("toggle", (e) => e.target.matches?.(".help-steps") && window.__t++, true); window.addEventListener("error", (e) => console.log("winerr " + e.message)); });
    await page.evaluate(() => (location.hash = "#/assistants"));
    await expect(page.locator('section.page:not(.pending)[data-route^="#/assistants"]')).toBeVisible();
    await page.evaluate(() => (location.hash = "#/knowledge"));
    await expect(page.locator('section.page:not(.pending)[data-route^="#/knowledge"]')).toBeVisible();
    await page.locator(w > 900 ? ".side .help-open" : ".mobilebar .help-open").click();
    const b = page.locator("#help-q"); await b.fill("come aggiungo un sito alle fonti"); await b.press("Enter");
    await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
    say(w, "answer:", (await page.locator(".help-turn").last().innerText()).replace(/\s+/g, " ").slice(0, 500));
    if (w < 900) await page.locator(".help-panel .help-close").click();
    await page.locator("section.page:not(.pending)").getByRole("button", { name: "Aggiungi una fonte" }).first().click();
    await expect(page.locator("dialog[open] .help-steps > summary")).toBeVisible();
    say(w, "at first", await state(page));
    const sum = page.locator("dialog[open] .help-steps > summary");
    await sum.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(200); say(w, "Enter once", await state(page));
    if ((await state(page)).open) { await page.keyboard.press("Enter"); await page.waitForTimeout(200); }
    say(w, "folded", await state(page));
    const fields = page.locator("dialog[open]").locator("input:visible,textarea:visible,select:visible");
    const n = await fields.count(); const last = fields.nth(n - 1); await last.scrollIntoViewIfNeeded(); await last.focus(); await page.waitForTimeout(200);
    const before = await state(page); say(w, "last field", n, before);
    // What is in the window changes: a line more at its foot, then a line less.
    for (const more of [60, 0, 200, 0]) { await page.evaluate((px) => { const d = document.querySelector("dialog[open]"); let x = d.querySelector("#rev-x"); if (!x) { x = document.createElement("div"); x.id = "rev-x"; (d.querySelector(".dlg-body") ?? d).append(x); } x.style.height = px + "px"; }, more); await page.waitForTimeout(200); say(w, `grown ${more}`, await state(page)); }
    await page.setViewportSize({ width: w, height: hh + 120 }); await page.waitForTimeout(300); say(w, "window taller", await state(page));
    await page.screenshot({ path: `shots/r5-${w}.png` });
    say(w, "errors", errors);
  });
test("the menu Help folds: focus and the way by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  const f = () => page.evaluate(() => ({ focus: document.activeElement?.className || document.activeElement?.id || document.activeElement?.tagName, side: document.documentElement.dataset.side ?? null, lent: document.documentElement.hasAttribute("data-lent"), y: Math.round(document.querySelector(".side .help-open").getBoundingClientRect().y) }));
  const open = page.locator(".side .help-open"); await open.focus(); say("menu before", await f());
  await page.keyboard.press("Enter"); await page.waitForTimeout(400); say("menu Help open", await f());
  await page.keyboard.press("Escape"); await page.waitForTimeout(400); say("menu Esc", await f());
  await page.keyboard.press("Enter"); await page.waitForTimeout(300); await page.locator(".side .side-fold").focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(400); say("menu opened by its own button beside Help", await f());
  await page.locator(".help-panel .help-close").click(); await page.waitForTimeout(400); say("menu Help closed", await f());
  await page.locator(".side .side-fold").click(); await page.waitForTimeout(400); say("menu folded by hand", await f());
  await open.click(); await page.waitForTimeout(400); say("menu Help on a folded one", await f());
  await page.locator(".help-panel .help-close").click(); await page.waitForTimeout(400); say("menu closed, still folded", await f());
  await page.reload(); await page.waitForTimeout(800); say("menu after a reload", await f());
});
test("on a phone, each role reads steps it can follow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, "admin", { lang: "it" });
  for (const [view, q] of [["team", "togliere l'accesso a un collega che non lavora più"], ["widgets", "come cambio i colori della chat"], ["knowledge", "aggiornare una fonte"], ["assistants", "cambiare il tono dell'assistente"], ["evals", "come eseguo un test"], ["conversations", "correggere una risposta sbagliata"]]) {
    await page.evaluate((to) => (location.hash = `#/${to}`), view); await expect(page.locator(`section.page:not(.pending)[data-route^="#/${view}"]`)).toBeVisible();
    await page.locator(".mobilebar .help-open").click(); const b = page.locator("#help-q"); await b.fill(q); await b.press("Enter"); await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
    say("phone", view, (await page.locator(".help-turn").last().innerText()).replace(/\s+/g, " ").slice(0, 420)); await page.locator(".help-panel .help-close").click();
  }
});
