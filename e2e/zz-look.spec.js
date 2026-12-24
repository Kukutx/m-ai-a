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



const panel = (page) => page.locator("#help-panel, .help-panel").first();
const crop = async (page, name) => { const b = await panel(page).boundingBox(); await page.screenshot({ path: `look/${name}.jpg`, type: "jpeg", quality: 84, caret: "hide", clip: b }); log("crop", name); };
const fresh = async (page) => { const n = page.locator(".help-new"); if (await n.isVisible()) await n.click(); await page.waitForTimeout(250); };
/** The window open now: where it is, its steps, its first field, what is cut. */
const win = (page) => page.evaluate(() => {
  const d = document.querySelector("dialog[open]"); if (!d) return "no window"; const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`; };
  const st = d.querySelector(".help-steps"); const f = [...d.querySelectorAll("input,select,textarea")].find((x) => x.checkVisibility() && x.type !== "hidden"); const foot = [...d.querySelectorAll("button")].filter((x) => x.checkVisibility()).at(-1);
  const seen = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && (e.contains(t) || t.contains(e)); };
  const tx = st?.querySelector(".help-text");
  return { dialog: R(d), steps: st ? { box: R(st), open: st.open, scrolls: tx ? tx.scrollHeight - tx.clientHeight : null, says: st.innerText.replace(/\n+/g, " | ") } : null, field: R(f), fieldSeen: seen(f), last: `${foot?.innerText} ${R(foot)}`, lastSeen: seen(foot), body: (() => { const b = d.querySelector(".dlg-body"); return b ? { box: R(b), scrolls: b.scrollHeight - b.clientHeight } : null; })() };
});
const WINDOWS = [["modifica", "widgets", "Come cambio i colori della chat?", "Modifica"], ["invita", "team", "Come aggiungo un collega?", "Invita"], ["fonte", "knowledge", "Come aggiungo un sito web?", "Aggiungi una fonte"], ["assistente", "assistants", "Come cambio il tono dell'assistente?", "Modifica"], ["ufficio", "teams", "Come creo un ufficio?", "Nuovo ufficio"], ["incorpora", "widgets", "Come metto la chat sul sito?", "Incorpora"]];

for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["1366", { w: 1366, h: 768 }]]) test(`the steps in the windows, ${size}`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, o);
  for (const [n, view, q, press] of WINDOWS) await tryIt(n, async () => {
    await go(page, view); await openHelp(page); const ms = await ask(page, q); if (size === "1366") await tell(page, q, ms); else await shot(page, `w-${size}-${n}-0`);
    await page.locator("section.page:not(.pending)").getByRole("button", { name: press, exact: true }).first().click(); await page.waitForTimeout(900); await shot(page, `w-${size}-${n}-1`); log("  ", n, await win(page));
    const st = page.locator("dialog[open] .help-steps > summary"); if (await st.count()) { await st.click(); await page.waitForTimeout(400); log("   steps closed:", await win(page)); if (n === "invita" || n === "modifica") await shot(page, `w-${size}-${n}-2-chiusi`); await st.click(); await page.waitForTimeout(200); }
    if (n === "modifica") { await page.locator("dialog[open]").getByText("Aspetto", { exact: true }).first().click(); await page.waitForTimeout(500); await shot(page, `w-${size}-${n}-3-aspetto`); log("   Aspetto:", await win(page)); }
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  });
  await page.context().close();
});

for (const [size, o] of [["390", { w: 390, h: 844, dsf: 2, font: 20, touch: true }], ["360", { w: 360, h: 640, dsf: 2, font: 20, touch: true }]]) test(`a phone, ${size}, text at 125 %`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, o); await go(page, "overview"); await openHelp(page); await shot(page, `p-${size}-1-inizio`);
  await page.locator(".help-starter").first().click(); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(500); await shot(page, `p-${size}-2-da-dove`); log("  ", await said(page));
  for (const [k, q] of [["3-colore", "vorrei un altro colore"], ["4-telefono", "e per il telefono?"], ["5-cittadino", "quando scade la tari?"], ["6-collega", "come aggiungo un collega?"]]) { const ms = await ask(page, q); await tell(page, q, ms); await shot(page, `p-${size}-${k}`); }
  log("   targets", await page.evaluate(() => [...document.querySelectorAll(".help-panel :is(button,a,summary,textarea)")].filter((x) => x.checkVisibility()).map((x) => { const r = x.getBoundingClientRect(); return `${(x.getAttribute("aria-label") ?? x.innerText ?? "").slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
  for (const [n, view, q, press] of WINDOWS.slice(0, 3)) await tryIt(n, async () => {
    await go(page, view); await shot(page, `p-${size}-w-${n}-0-pagina`); await openHelp(page); await ask(page, q); await shot(page, `p-${size}-w-${n}-1-passi`); await page.locator(".help-close").click(); await page.waitForTimeout(500);
    await page.locator("section.page:not(.pending)").getByRole("button", { name: press, exact: true }).first().click(); await page.waitForTimeout(900); await shot(page, `p-${size}-w-${n}-2-finestra`); log("  ", n, await win(page));
    const st = page.locator("dialog[open] .help-steps > summary"); if (await st.count()) { await st.click(); await page.waitForTimeout(400); await shot(page, `p-${size}-w-${n}-3-aperti`); log("   steps open:", await win(page)); } await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  });
  await page.context().close();
});

test("the second press, both sizes and roles", async ({ browser, baseURL, request }) => {
  for (const [f, o] of [["cornice", { w: 1526, h: 790, dsf: 1.25, framed: true }], ["1526", { w: 1526, h: 790, dsf: 1.25 }], ["1366", { w: 1366, h: 768 }], ["1366-agent", { w: 1366, h: 768, role: "agent" }]]) await tryIt(f, async () => {
    await frame(request, !!o.framed); const page = await desk(browser, baseURL, o); await go(page, "inbox");
    const b = await page.locator(".side .help-open").boundingBox(); const [x, y] = [b.x + 18, b.y + b.height / 2]; await page.mouse.move(x, y); const seen = await watch(page); await page.mouse.click(x, y); await page.waitForTimeout(700); await seen(); await shot(page, `s-${f}-1`);
    const a = await page.locator(".side .help-open").boundingBox(); log(`   ${f}: before`, b, "open", a); await page.mouse.click(x, y); await page.waitForTimeout(700); log("   second press: help open", await page.locator(".help-panel").isVisible(), "menu", await page.evaluate(() => document.documentElement.dataset.side ?? "whole")); await shot(page, `s-${f}-2`); await page.context().close();
  });
});

test("a colleague meets it for the first time: every page's questions and answers", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  for (const [role, views] of [["admin", ["overview", "inbox", "widgets", "team", "insights", "settings", "assistants"]], ["agent", ["inbox"]]]) {
    const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, role });
    for (const view of views) await tryIt(view, async () => {
      await go(page, view); await openHelp(page); await shot(page, `q-${role}-${view}-0`); const qs = await page.locator(".help-start .help-starter").allInnerTexts(); log(`   ${role} ${view}:`, qs);
      for (const [i, q] of qs.entries()) { await fresh(page); await page.locator(".help-start .help-starter").nth(i).click(); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(350); log(`   «${q}» -> ${await said(page)}`); await crop(page, `q-${role}-${view}-${i + 1}`); }
    });
    await page.context().close();
  }
});

test("plain words of an office", async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "overview"); await openHelp(page); let k = 0;
  for (const q of ["cosa devo fare adesso", "a cosa serve questo programma", "come funziona", "voglio cambiare il colore", "e per il telefono?", "vorrei mettere il nostro stemma", "la chat non risponde bene", "come rispondo a un cittadino", "dove vedo le domande della gente", "quando scade la tari?", "orari dell'ufficio anagrafe", "ciao", "aiuto", "non capisco", "grazie", "chi può vedere le conversazioni", "come spengo tutto ad agosto", "voglio che risponda più gentile"]) { await fresh(page); if (q === "e per il telefono?") await ask(page, "voglio cambiare il colore"); const ms = await ask(page, q); await tell(page, q, ms); await crop(page, `o-${String(++k).padStart(2, "0")}`); }
  await page.context().close();
  const op = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, role: "agent" }); await go(op, "inbox"); await openHelp(op); k = 0;
  for (const q of ["come aggiungo un collega?", "come cambio il logo?", "vorrei cambiare i colori della chat", "chi è l'amministratore?", "come rispondo a questa richiesta?"]) { await fresh(op); const ms = await ask(op, q); await tell(op, q, ms); await crop(op, `oa-${++k}`); }
  await op.context().close();
});

test("tablet upright, 768 and 720", async ({ browser, baseURL, request }) => {
  await frame(request, false); const cid = await add(["Rimborso della mensa scolastica", "Il rimborso si chiede con il modulo che trova nella pagina dei servizi scolastici.", "Il modulo non si apre", "Può descrivere che cosa vede?"], 5);
  for (const w of [768, 720]) { const page = await desk(browser, baseURL, { w, h: 1024, dsf: 1.25, role: "admin" }); await go(page, `inbox?tab=waiting&c=${cid}`); const seen = await watch(page); await openHelp(page); await seen(); await ask(page, "come rispondo a questa richiesta?"); await shot(page, `t-${w}-inbox`); for (const n of (await names(page)).slice(0, 5)) log("     name", n); for (const v of ["widgets", "team", "settings"]) { await go(page, v); await openHelp(page); await shot(page, `t-${w}-${v}`); log("   past the page's edge:", v, await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)); } await page.context().close(); }
});

test("back to the list, keyboard, read out, dark, English", async ({ browser, baseURL, request }) => {
  await frame(request, false); let page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "overview");
  await page.evaluate(() => { window.__said = []; for (const el of document.querySelectorAll("[aria-live]")) new MutationObserver(() => { const t = el.textContent.trim(); if (t && window.__said.at(-1) !== t) window.__said.push(t); }).observe(el, { childList: true, subtree: true, characterData: true }); });
  await openHelp(page); await page.locator(".help-start .help-topics > summary").click(); const t = page.locator(".help-start .help-topic").nth(24); log("   topic", await t.innerText()); await t.scrollIntoViewIfNeeded(); await t.click(); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(400); await shot(page, "z-1-argomento"); await page.locator(".help-back").last().click(); await page.waitForTimeout(400); await shot(page, "z-2-tornato"); log("   back: scroll", await page.locator(".help-out").evaluate((e) => e.scrollTop), "focus", await page.evaluate(() => document.activeElement?.innerText?.slice(0, 60)));
  await ask(page, "come aggiungo un collega?"); await ask(page, "quando scade la tari?"); await ask(page, "vorrei un altro colore"); log("   read out:", await page.evaluate(() => window.__said)); await page.context().close();
  page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, theme: "dark" }); await go(page, "team"); await openHelp(page); await ask(page, "Come aggiungo un collega?"); await page.locator("section.page:not(.pending)").getByRole("button", { name: "Invita", exact: true }).first().click(); await page.waitForTimeout(800); await shot(page, "z-3-buio"); const axe = await new AxeBuilder({ page }).include("dialog[open]").analyze(); log("   axe window, dark", axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)); await page.context().close();
  page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, lang: "en" }); await go(page, "overview"); await openHelp(page); await shot(page, "en-1"); for (const [k, q] of [["2", "how do I add a colleague"], ["3", "when is the council tax due"], ["4", "how do I change the colour"]]) { const ms = await ask(page, q); await tell(page, q, ms); await crop(page, `en-${k}`); } await page.context().close();
});
