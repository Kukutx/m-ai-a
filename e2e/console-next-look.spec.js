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

for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["1366", { w: 1366, h: 768 }], ["1024", { w: 1024, h: 768 }], ["768", { w: 768, h: 1024 }], ["390", { w: 390, h: 844, dsf: 2, font: 20, touch: true }], ["360", { w: 360, h: 640, dsf: 2, font: 20, touch: true }]]) test(`five people, ${size}`, async ({ browser }) => {
  const page = await desk(browser, o); const c = clock(); await go(page, "widgets");
  const stop = size === "1526" ? await film(page, `nuova-${size}`, { every: 150 }) : null;
  const seen = await watch(page); await openHelp(page); c.press("Aiuto"); await seen(); await shot(page, `nuova-${size}-1-inizio`); log("   start:", await page.locator("#help-panel").innerText());
  await ask(page, "vorrei un altro colore"); await shot(page, `nuova-${size}-2-colore`); for (const n of await names(page)) log("     name", n);
  await ask(page, "e per il telefono?"); await shot(page, `nuova-${size}-3-telefono`);
  await ask(page, "come aggiungo un collega"); await shot(page, `nuova-${size}-4-collega`);
  await tryIt("Apri Utenti e accesso", async () => { const [tab] = await Promise.all([page.context().waitForEvent("page", { timeout: 4000 }), page.locator("#help-panel a").last().click()]); await tab.waitForLoadState(); await tab.waitForTimeout(1500); log("   opens another tab:", tab.url().replace(origin, ""), "help there:", await tab.locator("#help-panel").isVisible().catch(() => false)); await tab.screenshot({ path: `look/nuova-${size}-5-altra-scheda.jpg`, type: "jpeg", quality: 80 }); await tab.close(); });
  await ask(page, "quando scade la tari?"); await shot(page, `nuova-${size}-6-niente`);
  await page.getByRole("button", { name: "Nuova domanda" }).click(); await page.waitForTimeout(400); await page.locator("#help-panel summary").filter({ hasText: "Tutti gli argomenti" }).click(); await page.waitForTimeout(300); await shot(page, `nuova-${size}-7-argomenti`);
  if (size === "1526") {
    await go(page, "knowledge"); await openHelp(page); await ask(page, "come aggiungo un sito web"); await tryIt("Aggiungi una fonte", async () => { await page.locator("main").getByRole("button", { name: /Aggiungi/ }).first().click(); await page.waitForTimeout(900); await shot(page, "nuova-1526-8-finestra"); log("   the steps while it is open:", await readable(page), await page.evaluate(() => { const d = document.querySelector("[role=dialog]"); return d ? d.getBoundingClientRect().toJSON() : null; })); for (const n of await names(page)) log("     name", n); });
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
    const seen2 = await watch(page); await tryIt("close", () => page.locator("#help-panel").getByRole("button", { name: "Chiudi" }).click()); await page.waitForTimeout(600); await seen2();
    log((await page.locator("#help-panel").count()) ? "   panel kept" : "   panel gone");
  }
  const axe = await tryIt("axe", async () => { if (!(await page.locator("#help-panel").isVisible())) await openHelp(page); return new AxeBuilder({ page }).include("#help-panel").analyze(); }); if (axe) log("   axe", axe.violations.map((v) => `${v.id}: ${v.nodes.length}`));
  log("   targets", await page.evaluate(() => [...document.querySelectorAll("#help-panel :is(button,a,summary,textarea)")].filter((x) => x.checkVisibility()).slice(0, 14).map((x) => { const r = x.getBoundingClientRect(); return `${(x.getAttribute("aria-label") ?? x.innerText).slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
  await stop?.(); await page.context().close();
});

test("in English", async ({ browser }) => {
  const page = await desk(browser, { w: 1526, h: 790, dsf: 1.25, lang: "en" }); await go(page, "widgets"); await openHelp(page); await shot(page, "nuova-en-1-start"); for (const [i, q] of ["how do I change the colour", "and on the phone?", "when is the council tax due"].entries()) { await ask(page, q); await shot(page, `nuova-en-${i + 2}`); } await page.context().close();
});
