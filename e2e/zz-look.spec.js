// The Help panel of the classic console looked at by eye, as five people who never read the guide. Not a test: every step is tried and told.
import AxeBuilder from "@axe-core/playwright";
import { expect, signInAs, test } from "./helpers.js";
import { add, api, clock, fill, film, FRAME, log, made, names, NO_FRAME, readable, said, shot, watch } from "./zz-look-kit.js";

test.describe.configure({ mode: "default" });
test.beforeAll(async ({ request }) => { await fill(request); });
test.beforeEach(({}, info) => { test.setTimeout(300_000); log("=================", info.title); });

const frame = (request, on) => api(request)("PATCH", "/settings/console-frame", on ? FRAME : NO_FRAME);
/** A person at their desk (or with a phone), signed in. */
async function desk(browser, baseURL, { w, h, dsf = 1, font = 16, touch = false, role = "admin", lang = "it", theme } = {}) {
  const context = await browser.newContext({ baseURL, viewport: { width: w, height: h }, deviceScaleFactor: dsf, hasTouch: touch, isMobile: touch, locale: lang === "it" ? "it-IT" : "en-GB" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => log("PAGE ERROR", e.message));
  await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: font, fixed: 13 } });
  if (theme) await page.addInitScript((t) => localStorage.setItem("m-ai-a-admin-theme", t), theme);
  await signInAs(page, role, { lang });
  return page;
}
const go = async (page, hash) => { await page.goto(`/admin/#/${hash}`); await page.reload(); await expect(page.locator("section.page:not(.pending):not([aria-busy])")).toBeVisible({ timeout: 20000 }); await page.waitForTimeout(700); };
const helpButton = async (page) => { const side = page.locator(".side .help-open"); return (await side.isVisible()) ? side : page.locator(".mobilebar .help-open"); };
const openHelp = async (page) => { const b = await helpButton(page); await b.click(); await page.waitForTimeout(700); };
const ask = async (page, q, { slow = false } = {}) => {
  const box = page.locator("#help-q"); await box.click(); if (slow) await box.pressSequentially(q, { delay: 45 }); else await box.fill(q);
  const t = Date.now(); await box.press("Enter"); await expect(page.locator(".help-waiting")).toHaveCount(0); const ms = Date.now() - t; await page.waitForTimeout(250); return ms;
};
/** Tried and told, whatever happens. */
const tryIt = async (what, fn) => { try { return await fn(); } catch (e) { log("   COULD NOT:", what, "-", e.message.split("\n")[0]); } };
const tell = async (page, q, ms) => { log(`   «${q}» ${ms} ms -> ${await said(page)}`); };


// The rail icons, where each stands.
const icons = (page) => page.evaluate(() => [...document.querySelectorAll(".side .nav-item .icon")].filter((x) => x.checkVisibility()).map((x) => Math.round(x.getBoundingClientRect().y)));
const at = (page, q) => page.evaluate((s) => { const el = [...document.querySelectorAll(s)].find((x) => x.checkVisibility()); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, scroll: scrollY, inner: innerHeight }; }, q);
/** The cure looked at: the windows keep to the page's room while Help is open. */
const beside = (page) => page.evaluate(() => { const x = Math.round(document.querySelector("#help-panel").getBoundingClientRect().right); const s = document.createElement("style"); s.id = "mock"; s.textContent = `dialog[open]{left:${x}px;max-width:calc(100vw - ${x + 32}px)}dialog::backdrop{left:${x}px}`; document.head.append(s); return x; });
const lift = (page) => page.evaluate(() => document.getElementById("mock")?.remove());

test("a press where the button is, with a real mouse", async ({ browser, baseURL, request }) => {
  for (const framed of [true, false]) {
    await frame(request, framed); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); const f = framed ? "-cornice" : "";
    for (const view of ["settings", "knowledge", "inbox"]) {
      await go(page, view); const b = await at(page, ".side .help-open"); log("  ", view, framed ? "with the frame" : "", "the button", b, "whole in the window:", b.y + b.h <= b.inner);
      const [x, y] = [b.x + 45, Math.min(b.y + b.h / 2, b.inner - 3)]; await page.mouse.move(x, y); const seen = await watch(page); await page.mouse.click(x, y); await page.waitForTimeout(700); await seen(); log("   scrolled by", (await at(page, ".help-panel")).scroll - b.scroll); await shot(page, `m-${view}${f}-1`);
      const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y)?.closest("button,a,textarea,[role=separator],.help-panel,.side"); return e ? `${e.tagName} ${e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 30)}` : "nothing"; }, [x, y]);
      const u2 = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y)?.closest("button,a,textarea,[role=separator],.help-panel,.side"); return e ? `${e.tagName} ${e.getAttribute("aria-label") ?? e.textContent.trim().slice(0, 30)}` : "nothing"; }, [b.x + 18, y]);
      log("   under the same point now:", under, "| under the icon's point:", u2);
      await page.mouse.click(b.x + 18, y); await page.waitForTimeout(700); log("   pressed again on the icon's point: help", await page.locator(".help-panel").isVisible(), "menu", await page.evaluate(() => document.documentElement.dataset.side)); await shot(page, `m-${view}${f}-2-di-nuovo`);
      if (await page.locator(".help-panel").isVisible()) { await page.locator(".help-close").click(); await page.waitForTimeout(400); }
      await page.evaluate(() => localStorage.removeItem("m-ai-a-admin-side"));
    }
    await page.context().close();
  }
});

for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["1366", { w: 1366, h: 768 }], ["1024", { w: 1024, h: 768 }]]) test(`windows beside the panel, looked at, ${size}`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, o);
  for (const [n, view, q, press] of [["modifica", "widgets", "Come cambio i colori della chat?", "Modifica"], ["invita", "team", "Come aggiungo un collega?", "Invita"], ["fonte", "knowledge", "Come aggiungo un sito web?", "Aggiungi una fonte"]]) {
    await go(page, view); await openHelp(page); await ask(page, q);
    await tryIt(press, async () => { await page.locator("section.page:not(.pending)").getByRole("button", { name: press, exact: true }).first().click(); await page.waitForTimeout(1000); if (n === "modifica") { await page.locator("dialog[open]").getByText("Aspetto", { exact: true }).first().click(); await page.waitForTimeout(500); } await shot(page, `w-${size}-${n}-ora`); log("  ", press, "from", await beside(page)); await page.waitForTimeout(500); await shot(page, `w-${size}-${n}-accanto`); log("   ", await readable(page)); await lift(page); });
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  }
  await page.context().close();
});

test("the icons that stay where they are, looked at", async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "inbox");
  const a = await icons(page); await openHelp(page); const b = await icons(page); log("   icons before", a, "with Help", b, "moved", a.map((v, i) => (b[i] ?? 0) - v)); await page.locator(".help-close").click(); await page.waitForTimeout(500);
  await page.addStyleTag({ content: `[data-side="rail"] .side .nav-group:has(>.nav-label){border-top:0;position:relative}[data-side="rail"] .side .nav-group:has(>.nav-label)::before{content:"";position:absolute;inset:.55rem 0 auto;border-top:1px solid var(--border)}[data-side="rail"] .side .nav-label{height:calc(1lh + 4px);margin:0;padding:2px 10px 2px}` });
  const stop = await film(page, "fermo-apre"); await openHelp(page); await stop(); const c = await icons(page); log("   with the cure: moved", a.map((v, i) => (c[i] ?? 0) - v)); await shot(page, "i-fermo-aperto");
  const stop2 = await film(page, "fermo-chiude"); await page.locator(".help-close").click(); await page.waitForTimeout(600); await stop2(); await page.context().close();
});

test("a tablet upright: the page beside or above the panel, looked at", async ({ browser, baseURL, request }) => {
  await frame(request, false); const cid = await add(["Rimborso della mensa scolastica", "Il rimborso si chiede con il modulo che trova nella pagina dei servizi scolastici.", "Il modulo non si apre", "Può descrivere che cosa vede?"], 5);
  const page = await desk(browser, baseURL, { w: 768, h: 1024, dsf: 1.25, role: "agent" }); await go(page, `inbox?tab=waiting&c=${cid}`); await openHelp(page); await ask(page, "come rispondo a questa richiesta?"); await shot(page, "t-768-ora");
  for (const n of await names(page)) log("     name", n);
  for (const [k, css] of [["accanto", ".help-panel{width:340px!important}.layout{padding-right:340px}"], ["sotto", ".help-panel{inset:auto 0 0 0!important;width:auto!important;height:42dvh!important;border-left:0;border-top:1px solid var(--border)}.layout{padding-bottom:42dvh}"]]) {
    const tag = await page.addStyleTag({ content: css }); await page.waitForTimeout(500); await shot(page, `t-768-${k}`); log("  ", k); for (const n of await names(page)) log("     name", n); await tag.evaluate((x) => x.remove());
  }
  await page.context().close();
});

test("three topics of the settings page", async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "settings"); await openHelp(page); await page.locator(".help-start .help-topics > summary").click();
  for (const topic of ["Cambiare il logo e i colori della console", "Decidere per quanto tempo si conservano le conversazioni", "Cancellare i dati di una persona"]) await tryIt(topic, async () => {
    if (await page.locator(".help-new").isVisible()) await page.locator(".help-new").click(); await page.locator(".help-start .help-topic", { hasText: topic }).click(); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(400); await tell(page, topic, 0); for (const n of await names(page)) log("     name", n); await shot(page, `z-${topic.split(" ").at(-1)}`);
  });
  await page.context().close();
});
