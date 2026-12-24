// The Help panel of the new console looked at by eye. Not a test: every step is tried and told.
import AxeBuilder from "@axe-core/playwright";
import { expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { clock, film, log, names, readable, said, shot, watch } from "./zz-look-kit.js";

const origin = `http://localhost:${preview.port}`;
test.beforeEach(({}, info) => { test.setTimeout(240_000); log("================= new:", info.title); });
async function desk(browser, { w, h, dsf = 1, font = 16, touch = false, lang = "it" }) {
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1366, height: 768 }, deviceScaleFactor: dsf, hasTouch: touch, isMobile: touch }); const page = await context.newPage(); page.setDefaultTimeout(8000); page.on("pageerror", (e) => log("PAGE ERROR", e.message));
  await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: font, fixed: 13 } });
  await page.addInitScript((l) => localStorage.setItem("m-ai-a-console-lang", l), lang); await page.goto(`${origin}/console/overview`); const f = await nextKeyField(page); await f.fill(seed(preview.state).adminKey); await f.press("Enter"); await expect(f).toBeHidden(); await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(900);
  return page;
}
const go = async (page, view) => { await page.goto(`${origin}/console/${view}`); await expect(page.locator("main h1").first()).toBeVisible({ timeout: 20000 }); await page.waitForTimeout(1200); };
const button = (page) => page.getByRole("button", { name: /^(Aiuto|Help)$/ }).locator("visible=true").first();
const openHelp = async (page) => { await button(page).click(); await page.waitForTimeout(700); };
const ask = async (page, q) => { const b = page.locator("#help-panel").getByRole("textbox"); await b.fill(q); const t = Date.now(); const got = page.waitForResponse((r) => r.url().endsWith("/help/ask")); await b.press("Enter"); await got; const ms = Date.now() - t; await page.waitForTimeout(500); log(`   «${q}» ${ms} ms -> ${await said(page)}`); };
const tryIt = async (what, fn) => { try { return await fn(); } catch (e) { log("   COULD NOT:", what, "-", e.message.split("\n")[0]); } };


for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["1366", { w: 1366, h: 768 }]]) test(`opening and closing, every frame, ${size}`, async ({ browser }) => {
  const page = await desk(browser, o); await go(page, "knowledge"); await page.mouse.move(700, 600);
  for (const k of ["apre", "chiude"]) { const stop = await film(page, `n-${size}-${k}`); const seen = await watch(page); await page.waitForTimeout(60); if (k === "apre") await button(page).click(); else await page.locator("#help-panel").getByRole("button", { name: "Chiudi" }).click(); await page.waitForTimeout(700); log("  ", k); await seen(); await stop(); }
  await openHelp(page); await ask(page, "come aggiungo un sito web");
  await tryIt("window", async () => { await page.locator("main").getByRole("button", { name: /Aggiungi/ }).first().click(); await page.waitForTimeout(900); await shot(page, `w-nuova-${size}-ora`);
    log("  ", await page.evaluate(() => { const x = Math.round(document.querySelector("#help-panel").getBoundingClientRect().right); const d = document.querySelector("[role=dialog]"); const over = [...document.querySelectorAll("body *")].filter((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.position === "fixed" && r.width >= innerWidth - 1 && r.height >= innerHeight - 1 && !e.contains(d) && !e.querySelector("#help-panel"); }); for (const e of over) e.style.left = `${x}px`; d.style.left = `${Math.round((innerWidth + x) / 2)}px`; return { x, over: over.length, dialog: JSON.stringify(d.getBoundingClientRect()) }; })); await page.waitForTimeout(400); await shot(page, `w-nuova-${size}-accanto`); });
  await page.context().close();
});
