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

async function showCategories(dialog) {
  await expect(dialog.locator(".sf-nav")).toHaveCount(1);
  if (await dialog.locator(".sf-nav").isVisible()) return;
  await dialog.locator(".sf-pick").click();
  await expect(dialog.locator(".sf-nav")).toBeVisible();
}
async function openCategoryIn(dialog, name) {
  await showCategories(dialog);
  await dialog.locator(".sf-nav").getByRole("tab", { name: new RegExp(`^${name}`) }).click();
}

for (const [size, o] of [["390", { w: 390, h: 844, dsf: 2, font: 20, touch: true }], ["360", { w: 360, h: 640, dsf: 2, font: 20, touch: true }]]) test(`with a finger, ${size}`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, o); const dlg = page.locator("dialog[open]");
  await tryIt("open", async () => { await go(page, "overview"); await page.locator(".mobilebar .help-open").tap(); await page.waitForTimeout(250); await shot(page, `k-${size}-1`); await page.waitForTimeout(1200); await shot(page, `k-${size}-2`); });
  await tryIt("invite", async () => {
    await go(page, "team"); await page.locator(".mobilebar .help-open").tap(); await page.waitForTimeout(600); await ask(page, "Come aggiungo un collega?"); await page.locator(".help-close").tap(); await page.waitForTimeout(500);
    await page.locator("section.page:not(.pending)").getByRole("button", { name: "Invita", exact: true }).first().tap(); await page.waitForTimeout(900);
    const line = page.locator("dialog[open] .help-steps > summary"); const b = await line.boundingBox(); const [x, y] = [b.x + 60, b.y + b.height / 2];
    for (const n of [1, 2]) { await page.touchscreen.tap(x, y); await page.waitForTimeout(500); log(`   tap ${n} at ${Math.round(y)}: open`, await page.locator("dialog[open] .help-steps").evaluate((d) => d.open), "line at", await line.boundingBox()); await shot(page, `k-${size}-invita-${n}`); }
  });
  await tryIt("preview", async () => {
    await go(page, "widgets"); await page.locator("section.page:not(.pending)").getByText("Demo widget", { exact: true }).first().tap(); await page.waitForTimeout(500); await page.locator("section.page:not(.pending)").getByRole("button", { name: "Modifica", exact: true }).filter({ visible: true }).first().tap(); await page.waitForTimeout(900); await openCategoryIn(dlg, "Aspetto"); await page.waitForTimeout(400);
    log("   Anteprima:", await dlg.getByText(/^Anteprima/i).evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, e.checkVisibility(), Math.round(r.y), Math.round(r.height)]; }))); await dlg.locator(".dlg-body").evaluate((b) => { b.scrollTop = b.scrollHeight; }); await page.waitForTimeout(400); await shot(page, `k-${size}-anteprima`);
  });
  await page.context().close();
});

for (const role of ["editor", "viewer", "analyst"]) test(`first question, ${role}`, async ({ browser, baseURL, request }) => {
  await frame(request, false); const page = await desk(browser, baseURL, { w: 1366, h: 768, role }); await go(page, "overview"); await openHelp(page); await shot(page, `r-${role}-0`); log(`   ${role}:`, await page.locator(".help-starter").allInnerTexts());
  await page.locator(".help-starter").first().click(); await page.waitForTimeout(900); log("  ", await said(page)); await shot(page, `r-${role}-1`); await page.context().close();
});
