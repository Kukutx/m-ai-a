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

for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25, framed: true }], ["1366", { w: 1366, h: 768 }], ["1024", { w: 1024, h: 768 }]]) test(`a clerk answers a request with the steps beside it, ${size}`, async ({ browser, baseURL, request }) => {
  await frame(request, !!o.framed);
  const cid = await add(["Come richiedo la palestra comunale?", "Serve una domanda di assegnazione dello spazio, entro il 30 giugno, con lo statuto dell'associazione, la copertura assicurativa e il calendario delle attività.", "Possiamo chiederla anche ad anno iniziato?", "La guida non lo dice: può rispondere l'ufficio sport."], 5);
  const page = await desk(browser, baseURL, { ...o, role: "agent" }); await go(page, `inbox?tab=waiting&c=${cid}`); await shot(page, `a-${size}-0-prima`);
  const c = clock(); const stop = await film(page, `a-${size}`, { every: 200 });
  await openHelp(page); c.press("Aiuto"); await shot(page, `a-${size}-1-aperto`);
  log("   start:", await page.locator(".help-start").innerText());
  const ms = await ask(page, "come rispondo a questa richiesta?", { slow: true }); c.press("Invio on the question"); await tell(page, "come rispondo a questa richiesta?", ms); await shot(page, `a-${size}-2-risposta`);
  for (const n of await names(page)) log("     name", n);
  await tryIt("Prendi in carico", async () => { await page.getByRole("button", { name: "Prendi in carico" }).last().click(); c.press("Prendi in carico"); await page.waitForTimeout(900); await shot(page, `a-${size}-3-in-carico`); });
  for (const n of await names(page)) log("     name", n);
  await tryIt("write", async () => { const box = page.locator(".ib-composer textarea"); await box.click(); c.press("the box"); await box.pressSequentially("Buongiorno, sì: può fare domanda anche ad anno iniziato, se resta spazio libero.", { delay: 15 }); await shot(page, `a-${size}-4-scritta`); });
  for (const n of await names(page)) log("     name", n);
  await tryIt("Invia", async () => { await page.getByRole("button", { name: /^Invia$/ }).last().click(); c.press("Invia"); await page.waitForTimeout(900); await shot(page, `a-${size}-5-inviata`); });
  const ms2 = await ask(page, "e quando ho finito?"); c.press("Invio on the follow-up"); await tell(page, "e quando ho finito?", ms2); await shot(page, `a-${size}-6-seguito`);
  for (const n of await names(page)) log("     name", n);
  await tryIt("Segna come risolta", async () => { await page.getByRole("button", { name: "Segna come risolta" }).last().click(); c.press("Segna come risolta"); await page.waitForTimeout(1200); await shot(page, `a-${size}-7-risolta`); });
  await page.locator(".help-close").click(); c.press("Chiudi"); await page.waitForTimeout(600); await shot(page, `a-${size}-8-chiuso`);
  await stop(); await page.context().close();
});

for (const [size, o] of [["390", { w: 390, h: 844 }], ["360", { w: 360, h: 640 }]]) test(`a clerk with a phone, ${size}, text at 125 %`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const cid = await add(["Rimborso della mensa scolastica", "Il rimborso si chiede con il modulo che trova nella pagina dei servizi scolastici.", "Il modulo non si apre", "Può descrivere che cosa vede?"], 5);
  const page = await desk(browser, baseURL, { ...o, dsf: 2, font: 20, touch: true, role: "agent" }); await go(page, `inbox?tab=waiting&c=${cid}`); await shot(page, `at-${size}-0-prima`);
  const c = clock(); const stop = await film(page, `at-${size}`, { every: 200, width: 900 });
  await (await helpButton(page)).tap(); c.press("? in the bar"); await page.waitForTimeout(700); await shot(page, `at-${size}-1-aperto`); log("   focus", await page.evaluate(() => document.activeElement?.id || document.activeElement?.className));
  await page.locator(".help-starter").first().tap(); c.press("the first question"); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(400); await shot(page, `at-${size}-2-risposta`); await tell(page, "(starter)", 0);
  for (const n of await names(page)) log("     name", n);
  await page.locator(".help-close").tap(); c.press("×"); await page.waitForTimeout(600); await shot(page, `at-${size}-3-tornato`);
  await tryIt("Prendi in carico", async () => { await page.getByRole("button", { name: "Prendi in carico" }).last().tap(); c.press("Prendi in carico"); await page.waitForTimeout(900); await shot(page, `at-${size}-4-in-carico`); });
  const top = await page.evaluate(() => document.querySelector(".help-out")?.scrollTop);
  await (await helpButton(page)).tap(); c.press("? again, for step 3"); await page.waitForTimeout(600); await shot(page, `at-${size}-5-di-nuovo`); log("   scroll before and after reopening", top, await page.evaluate(() => document.querySelector(".help-out")?.scrollTop));
  // As with the keyboard on the screen (Android resizes what is seen): the same panel in what is left.
  await page.locator("#help-q").tap(); await page.setViewportSize({ width: o.w, height: Math.round(o.h * 0.56) }); await page.waitForTimeout(500); await shot(page, `at-${size}-6-tastiera`); await page.setViewportSize({ width: o.w, height: o.h });
  log("   targets", await page.evaluate(() => [...document.querySelectorAll("#help-panel :is(button,a,summary,textarea)")].filter((x) => x.checkVisibility()).map((x) => { const r = x.getBoundingClientRect(); return `${(x.getAttribute("aria-label") ?? x.innerText).slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
  await stop(); await page.context().close();
});

test("an administrator wants another colour, 1526", async ({ browser, baseURL, request }) => {
  await frame(request, true);
  const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "overview"); const c = clock(); const stop = await film(page, "b-1526", { every: 200 });
  await openHelp(page); c.press("Aiuto");
  let ms = await ask(page, "vorrei un altro colore", { slow: true }); c.press("Invio"); await tell(page, "vorrei un altro colore", ms); await shot(page, "b-1526-1-forse");
  await tryIt("open the first part", async () => { await page.locator(".help-turn").last().locator(".help-part summary").first().click(); c.press("the first of the parts offered"); await page.waitForTimeout(500); await shot(page, "b-1526-2-forse-aperta"); await tell(page, "(opened)", 0); });
  ms = await ask(page, "voglio cambiare colore alla chat del sito"); c.press("Invio"); await tell(page, "voglio cambiare colore alla chat del sito", ms); await shot(page, "b-1526-3-risposta");
  await tryIt("Apri Widget", async () => { await page.locator(".help-pages a").last().click(); c.press("Apri Widget"); await page.waitForTimeout(1200); await shot(page, "b-1526-4-widget"); });
  for (const n of await names(page)) log("     name", n);
  await tryIt("Modifica", async () => { await page.locator("section.page:not(.pending)").getByRole("button", { name: "Modifica" }).first().click(); c.press("Modifica (the pencil)"); await page.waitForTimeout(1200); await shot(page, "b-1526-5-modifica"); log("   the steps while the editor is open:", await readable(page)); });
  for (const n of await names(page)) log("     name", n);
  await tryIt("ask while the editor is open", async () => { await page.locator("#help-q").click({ timeout: 2500 }); log("   the question box can be used"); });
  await page.keyboard.press("Escape"); await page.waitForTimeout(700); await page.keyboard.press("Escape"); await page.waitForTimeout(500); await shot(page, "b-1526-6-dopo-esc"); log("   after Esc twice: help is", await page.locator("#help-panel").isVisible());
  if (!(await page.locator("#help-panel").isVisible())) await openHelp(page);
  ms = await ask(page, "e per il telefono?"); c.press("Invio"); await tell(page, "e per il telefono?", ms); await shot(page, "b-1526-7-telefono");
  ms = await ask(page, "e il logo?"); c.press("Invio"); await tell(page, "e il logo?", ms); await shot(page, "b-1526-8-logo");
  await stop(); await page.context().close();
});

test("the steps beside the windows they open, 1526 and 1366", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 });
  for (const [n, view, q, press] of [["invita", "team", "Come aggiungo un collega?", "Invita"], ["fonte", "knowledge", "Come aggiungo un sito web?", "Aggiungi una fonte"], ["incorpora", "widgets", "Come metto la chat sul sito?", "Incorpora"], ["sospendi", "widgets", "come spengo la chat", "Sospendi"], ["modello", "models", "Come collego un modello?", "Collega un modello"], ["canale", "channels", "Come collego WhatsApp o Telegram?", "Nuovo canale"], ["ufficio", "teams", "Come creo un ufficio?", "Nuovo ufficio"], ["assistente", "assistants", "Come cambio il tono dell'assistente?", "Modifica"]]) {
    await page.setViewportSize({ width: 1526, height: 790 }); await go(page, view); if (!(await page.locator("#help-panel").isVisible())) await openHelp(page); const ms = await ask(page, q); await tell(page, q, ms); for (const x of await names(page)) log("     name", x);
    await tryIt(press, async () => { await page.locator("section.page:not(.pending)").getByRole("button", { name: press, exact: true }).first().click(); await page.waitForTimeout(1100); await shot(page, `f-1526-${n}`); log("   ", press, "open:", await readable(page)); for (const x of await names(page)) log("     name", x); });
    if (n === "invita") { await page.setViewportSize({ width: 1366, height: 768 }); await page.waitForTimeout(500); await shot(page, `f-1366-${n}`); await page.setViewportSize({ width: 1920, height: 1000 }); await page.waitForTimeout(500); await shot(page, `f-1920-${n}`); }
  }
  await page.context().close();
});

test("an operator asks what only an administrator does, and a citizen's question", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, role: "agent" }); await go(page, "inbox"); await openHelp(page);
  for (const [i, q] of ["come aggiungo un collega?", "vorrei cambiare i colori della chat", "come cambio il logo?", "chi è l'amministratore?", "come cancello una conversazione", "quanto spendiamo"].entries()) { const ms = await ask(page, q); await tell(page, q, ms); if (i < 2 || i === 3) await shot(page, `c-1526-${i + 1}`); }
  await page.locator(".help-new").click();
  for (const [i, q] of ["quando scade la tari?", "orari dell'ufficio anagrafe", "come faccio la carta d'identità", "vorrei prenotare un appuntamento", "ho perso lo spid"].entries()) { const ms = await ask(page, q); await tell(page, q, ms); if (i < 3) await shot(page, `d-1526-${i + 1}`); }
  await page.context().close();
});

test("somebody who does not know what to ask: all topics", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  for (const role of ["admin", "agent"]) {
    const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, role }); await go(page, role === "admin" ? "overview" : "inbox"); const c = clock(); await openHelp(page); c.press("Aiuto");
    const list = page.locator(".help-start .help-topics"); await list.locator("> summary").click(); c.press("Tutti gli argomenti"); await page.waitForTimeout(400);
    log("   ", role, await page.evaluate(() => { const o = document.querySelector(".help-out"); return { topics: document.querySelectorAll(".help-start .help-topic").length, groups: [...document.querySelectorAll(".help-start .help-topics h3")].map((x) => x.textContent), seen: o.clientHeight, whole: o.scrollHeight, screens: +(o.scrollHeight / o.clientHeight).toFixed(1) }; }));
    await shot(page, `e-${role}-1-elenco`); await page.locator(".help-out").evaluate((el) => (el.scrollTop = 520)); await page.waitForTimeout(200); await shot(page, `e-${role}-2-elenco-giu`);
    const third = list.locator(".help-topic").nth(9); log("   chosen:", await third.innerText()); await third.click(); c.press("a topic"); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(400); await shot(page, `e-${role}-3-scelto`); await tell(page, "(topic)", 0);
    log("   ways back to the list on screen:", await page.evaluate(() => [...document.querySelectorAll("#help-panel :is(button,summary,a)")].filter((x) => x.checkVisibility()).map((x) => x.getAttribute("aria-label") ?? x.innerText)));
    await page.locator(".help-new").click(); c.press("Nuova domanda"); await page.waitForTimeout(500); log("   the list is open again:", await list.getAttribute("open"), "scroll", await page.locator(".help-out").evaluate((el) => el.scrollTop)); await shot(page, `e-${role}-4-nuova-domanda`);
    await page.context().close();
  }
});

test("long things: three questions in a row, a long question, a long part", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "overview"); await openHelp(page);
  for (const q of ["Da dove comincio?", "Che cosa mostrano questi numeri?", "Qual è la differenza tra assistente e widget?"]) { const ms = await ask(page, q); await tell(page, q, ms); }
  await shot(page, "g-1-terza"); log("   scroll", await page.evaluate(() => { const o = document.querySelector(".help-out"); return [o.scrollTop, o.scrollHeight, o.clientHeight]; }));
  await page.locator(".help-out").evaluate((el) => (el.scrollTop = 0)); await page.waitForTimeout(200); await shot(page, "g-2-la-prima");
  const turn = page.locator(".help-turn").first(); await tryIt("Leggi nella guida", async () => { await turn.locator(".help-from > summary").click(); await page.waitForTimeout(200); await shot(page, "g-3-leggi"); await turn.locator(".help-part > summary").first().click(); await page.waitForTimeout(300); await shot(page, "g-4-parte"); await tryIt("whole", async () => { await turn.locator(".help-whole").first().click({ timeout: 1500 }); await page.waitForTimeout(300); await shot(page, "g-5-parte-intera"); }); });
  const long = "Buongiorno, ieri una collega dell'ufficio scuola mi ha detto che nella chat del sito compare ancora l'orario vecchio della segreteria, quello di settembre, e che due genitori si sono lamentati perché sono venuti di mattina e hanno trovato chiuso: io ho già corretto la pagina del sito, ma la chat continua a rispondere con l'orario sbagliato, come faccio a farle leggere quello nuovo?";
  await page.locator("#help-q").fill(long); await page.waitForTimeout(200); await shot(page, "g-6-domanda-lunga"); const ms = await ask(page, long); await tell(page, "(long)", ms); await shot(page, "g-7-risposta-lunga");
  await go(page, "team"); await openHelp(page); await ask(page, "Che cosa può fare ogni ruolo?"); await page.waitForTimeout(300); await shot(page, "g-8-ruoli"); await tell(page, "Che cosa può fare ogni ruolo?", 0);
  log("   runs past the panel:", await page.evaluate(() => [...document.querySelectorAll("#help-panel .body, #help-panel .help-out")].map((x) => [x.className, x.scrollWidth - x.clientWidth]).filter(([, n]) => n > 0)));
  await page.setViewportSize({ width: 1366, height: 768 }); await page.waitForTimeout(400); await shot(page, "g-9-ruoli-1366");
  await page.context().close();
});

test("the page as Help opens and closes: what moves", async ({ browser, baseURL, request }) => {
  for (const framed of [true, false]) {
    await frame(request, framed); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 });
    for (const [w, h] of framed ? [[1526, 790]] : [[1920, 1000], [1526, 790], [1366, 768], [1024, 768], [768, 1024]]) for (const view of [`inbox?tab=waiting&c=${made.ids[1]}`, "conversations", "widgets", "knowledge", "team", "insights", "settings"]) {
      if (framed && !/inbox|settings|conversations/.test(view)) continue;
      const short = view.split("?")[0]; const tag = `${short}-${w}${framed ? "-cornice" : ""}`;
      await page.setViewportSize({ width: w, height: h }); await go(page, view); const table = () => page.evaluate(() => { const card = [...document.querySelectorAll("section.page:not(.pending) .card")].find((x) => x.querySelector("table")); return { th: [...(card?.querySelectorAll("th") ?? [])].filter((x) => x.checkVisibility() && x.getBoundingClientRect().width > 2).map((x) => x.innerText.trim() || "·"), past: card ? card.scrollWidth - card.clientWidth : null, cols: [...document.querySelectorAll(".ib>*")].filter((x) => x.checkVisibility()).map((x) => Math.round(x.getBoundingClientRect().width)), text: (() => { const m = document.querySelector("section.page:not(.pending)"); return Math.round(m.getBoundingClientRect().width); })() }; });
      log(`--- ${tag}`); const before = await table(); const filmed = /inbox|widgets/.test(short) && w !== 1920; await shot(page, `h-${tag}-chiuso`);
      let stop = filmed ? await film(page, `h-${tag}-apre`) : null; let seen = await watch(page); await (await helpButton(page)).click(); await page.waitForTimeout(700); await seen(); await stop?.(); await shot(page, `h-${tag}-aperto`); const during = await table();
      log("    table", before, "->", during);
      stop = filmed ? await film(page, `h-${tag}-chiude`) : null; seen = await watch(page); await page.locator(".help-close").click(); await page.waitForTimeout(600); await seen(); await stop?.(); const after = await table(); if (JSON.stringify(after) !== JSON.stringify(before)) log("    NOT as before", after);
    }
    await page.context().close();
  }
});

test("the panel on the right instead, the same pages", async ({ browser, baseURL, request }) => {
  for (const framed of [true, false]) {
    await frame(request, framed); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 });
    for (const [w, h] of framed ? [[1526, 790]] : [[1526, 790], [1366, 768]]) for (const view of [`inbox?tab=waiting&c=${made.ids[1]}`, "widgets", "team"]) for (const folds of [true, false]) {
      const short = view.split("?")[0]; const tag = `${short}-${w}${framed ? "-cornice" : ""}-${folds ? "menu-a-icone" : "menu-intero"}`;
      await page.setViewportSize({ width: w, height: h }); await go(page, view);
      await page.addStyleTag({ content: "@media (min-width:901px){.layout:has(>.help-panel:not([hidden])){grid-template-columns:var(--side-w) minmax(0,1fr) var(--help-w)!important}.help-panel{order:9;border-right:0!important;border-left:1px solid var(--border)}}" });
      log(`--- right ${tag}`); const seen = await watch(page); await openHelp(page); await seen(); if (!folds) { await page.locator(".side-fold").click(); await page.waitForTimeout(500); }
      await tryIt("ask", () => ask(page, short === "inbox" ? "come rispondo a questa richiesta?" : short === "team" ? "Come aggiungo un collega?" : "Come cambio i colori della chat?")); await shot(page, `r-${tag}`);
      log("    columns", await page.evaluate(() => [...document.querySelectorAll(".ib>*")].filter((x) => x.checkVisibility()).map((x) => Math.round(x.getBoundingClientRect().width))));
    }
    await page.context().close();
  }
});

test("the keyboard alone, and what is read out", async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25, role: "agent" }); await go(page, `inbox?tab=waiting&c=${made.ids[2]}`);
  await page.evaluate(() => { window.__live = []; const t0 = performance.now(); new MutationObserver((ms) => { for (const m of ms) { const host = (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest("[aria-live],[role=status],[role=alert]"); const s = host?.textContent.trim(); if (s && host.getAttribute("aria-live") !== "off" && window.__live.at(-1)?.[1] !== s) window.__live.push([Math.round(performance.now() - t0), s.slice(0, 260)]); } }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
  const at = () => page.evaluate(() => { const e = document.activeElement; return `${e.tagName.toLowerCase()} «${(e.getAttribute("aria-label") ?? e.innerText ?? e.placeholder ?? "").trim().slice(0, 44)}»${e.closest("#help-panel") ? " [help]" : ""}`; });
  let n = 0; for (; n < 60; n++) { await page.keyboard.press("Tab"); if (await page.evaluate(() => document.activeElement?.classList.contains("help-open"))) break; } log(`   ${n + 1} Tab presses to Aiuto`); await shot(page, "k-1-tasto");
  await page.keyboard.press("Enter"); await page.waitForTimeout(800); log("   Enter ->", await at()); await page.keyboard.type("come rispondo a questa richiesta?"); await page.keyboard.press("Enter"); await expect(page.locator(".help-waiting")).toHaveCount(0); await page.waitForTimeout(600); log("   the answer is there, the focus on", await at());
  log("   Tab from there:"); for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); log("     ", await at()); } await shot(page, "k-2-dopo-tab");
  await page.locator("#help-q").focus(); log("   Shift+Tab from the box:"); for (let i = 0; i < 5; i++) { await page.keyboard.press("Shift+Tab"); log("     ", await at()); if (i === 0) await shot(page, "k-3-indietro"); }
  log("   can the answer be scrolled by keyboard:", await page.evaluate(() => { const o = document.querySelector(".help-out"); return { tabindex: o.getAttribute("tabindex"), scrolls: o.scrollHeight > o.clientHeight }; }));
  await page.locator(".help-new").focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(500); log("   Nuova domanda ->", await at()); await page.keyboard.press("Shift+Tab"); await shot(page, "k-4-argomenti"); log("   Shift+Tab ->", await at()); await page.keyboard.press("Shift+Tab"); log("   Shift+Tab ->", await at()); await shot(page, "k-5-domanda"); await page.keyboard.press("Enter"); await page.waitForTimeout(900); log("   Enter on it ->", await at()); await shot(page, "k-6-risposta");
  await page.keyboard.press("Escape"); await page.waitForTimeout(400); log("   Esc ->", await at(), "open:", await page.locator("#help-panel").isVisible());
  log("   read out:"); for (const [t, s] of await page.evaluate(() => window.__live)) log("     ", t, "ms", s);
  await openHelp(page); log("   the panel as a screen reader has it:\n" + (await page.locator("#help-panel").ariaSnapshot()));
  await page.context().close();
});

test("beside the notice of a new version, narrower windows, dark, and contrast", async ({ browser, baseURL, request }) => {
  await frame(request, false); const { version } = await (await request.get("/readyz")).json(); const notes = { version, sections: [{ heading: "Novità", items: ["**Aiuto.** Risponde passo per passo."] }] };
  for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["768", { w: 768, h: 1024 }], ["390", { w: 390, h: 844, dsf: 2, font: 20, touch: true }], ["1526-buio", { w: 1526, h: 790, dsf: 1.25, theme: "dark" }]]) {
    const page = await desk(browser, baseURL, { ...o, role: "agent" }); await page.route("**/v1/admin/me/whats-new", (r) => r.fulfill({ json: { version, current: notes, unseen: [notes] } }));
    await go(page, `inbox?tab=waiting&c=${made.ids[3]}`); await shot(page, `n-${size}-1-avviso`); await openHelp(page); await shot(page, `n-${size}-2-aperto`); await ask(page, "come rispondo a questa richiesta?"); await shot(page, `n-${size}-3-risposta`); for (const n of await names(page)) log("     name", size, n);
    const axe = await new AxeBuilder({ page }).include("#help-panel").analyze(); log("   axe", size, axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)); await page.context().close();
  }
});

test("in English", async ({ browser, baseURL, request }) => {
  await frame(request, false);
  for (const [size, o] of [["1526", { w: 1526, h: 790, dsf: 1.25 }], ["390", { w: 390, h: 844, dsf: 2, font: 20, touch: true }]]) {
    const page = await desk(browser, baseURL, { ...o, lang: "en" }); await go(page, "widgets"); await openHelp(page); await shot(page, `en-${size}-1-start`); log("   start:", await page.locator(".help-start").innerText());
    for (const [i, q] of ["how do I change the colour", "and on the phone?", "when is the council tax due", "how do I add a colleague"].entries()) { const ms = await ask(page, q); await tell(page, q, ms); await shot(page, `en-${size}-${i + 2}`); for (const n of await names(page)) log("     name", n); }
    await page.locator(".help-new").click(); await page.locator(".help-start .help-topics > summary").click(); await page.waitForTimeout(300); await shot(page, `en-${size}-6-topics`); if (size === "1526") log(await page.locator(".help-start .help-topics").innerText());
    await page.context().close();
  }
});

test("the words of all the topics, against the screen of their page", async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1526, h: 790, dsf: 1.25 }); await go(page, "overview"); await openHelp(page);
  const topics = await page.locator(".help-start .help-topic").allTextContents(); log("   ", topics.length, "topics");
  for (const [i, t] of topics.entries()) await tryIt(t, async () => {
    if (i && i % 14 === 0) await page.waitForTimeout(62_000);
    await ask(page, t); const link = page.locator(".help-turn").last().locator(".help-pages a").first(); if (await link.count()) { await link.click(); await page.waitForTimeout(1100); }
    log(`   ${t}`); for (const n of await names(page)) if (!/words, in sight/.test(n)) log("      ", n);
  });
  await page.context().close();
});
