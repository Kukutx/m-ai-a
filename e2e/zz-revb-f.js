// What the first job did not see: the example's own questions, the new console at the other sizes, by keyboard, by
// role, with the fourteen sites and after «Tienili».
import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { DB, ORIGIN, call, classicIn, demoWidget, end, go, install, main, neighbours, nextIn, person, ready, root, say, serve, session, sleep } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1800);
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();
const OUT = process.env.REVB_OUT;
await neighbours();
await install();
await serve();
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });

for (const [lang, locale] of [["it-IT", "it"], ["en-GB", "en"]]) {
  const p = await person(`f-domande-${locale}`, "1526", { lang });
  const { page } = p;
  await p.step("the example's own questions", async () => {
    await page.goto(`/demo?widget=${demoWidget}&locale=${locale}`);
    await page.waitForTimeout(1500);
    await page.locator(".ga-launcher").first().click();
    await page.waitForTimeout(1500);
    await p.shot("01-aperta");
    const asked = await page.locator(".ga-suggestion").allInnerTexts();
    say(`${locale}: suggests`, asked);
    for (const [i, q] of asked.entries()) {
      const box = page.getByRole("textbox").last();
      if (i === 0) await page.locator(".ga-suggestion").first().click();
      else (await box.fill(q), await box.press("Enter"));
      await page.waitForFunction((n) => { const f = (r) => [...r.querySelectorAll("*")].flatMap((e) => (e.shadowRoot ? f(e.shadowRoot) : e.classList?.contains("ga-msg-assistant") ? [e] : [])); return f(document).length > n; }, i, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(3000);
      say(`${locale}: «${q}» ->`, (await text(page.locator(".ga-msg-assistant").last())).slice(0, 500));
      await p.shot(`02-risposta-${i + 1}`);
    }
  });
  await p.close();
}

for (const [view, lang] of [["1526", "it-IT"], ["1920", "it-IT"], ["390", "it-IT"], ["1526", "en-GB"], ["360", "en-GB"]]) {
  const p = await person(`f-nuova-${lang.slice(0, 2)}`, view, { lang });
  const { page } = p;
  const del = lang === "it-IT" ? "Elimina gli esempi" : "Delete the examples";
  await p.step("new", async () => {
    await nextIn(page);
    await p.shot("11-panoramica");
    await p.shot("12-intera", null, { full: true });
    const b = await nextCard(page).boundingBox();
    say(`${view} ${lang} new: card ${Math.round(b.height)} px high from y ${Math.round(b.y)} of ${page.viewportSize().height}`);
    if (Number(view) < 800) say(`${view} touch new:`, await nextCard(page).locator("a,button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
    await page.getByRole("button", { name: del }).click();
    await page.getByRole("dialog").waitFor();
    await p.shot("13-domanda");
    await page.keyboard.press("Escape");
    for (const v of ["widgets", "knowledge"]) {
      await page.goto(`/console/${v}`);
      await page.waitForTimeout(1800);
      await p.shot(`14-${v}`);
    }
  });
  await p.close();
}
const focus = (page) => page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); const r = a.getBoundingClientRect(); return `${a.nodeName} «${(a.getAttribute("aria-label") || a.innerText || a.value || "").trim().replace(/\s+/g, " ").slice(0, 50)}» at ${Math.round(r.x)},${Math.round(r.y)} ring ${s.outlineStyle === "none" ? "none" : `${s.outlineWidth} ${s.outlineColor}`} ${s.boxShadow === "none" ? "" : "shadow"}`; });
{
  const p = await person("f-tastiera", "1526", { film: true });
  const { page } = p;
  await p.step("new keyboard", async () => {
    await nextIn(page);
    say("heard, new card:\n" + (await nextCard(page).ariaSnapshot()));
    await nextCard(page).locator("a").first().focus();
    say("first:", await focus(page));
    for (let i = 0; i < 11; i++) (await page.keyboard.press("Tab"), say(`new tab ${i + 1}:`, await focus(page)));
    const del = page.getByRole("button", { name: "Elimina gli esempi" });
    await del.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await p.shot("11-anello");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(300);
    say("new dialog opens on", await focus(page));
    say("heard, new question:\n" + (await page.getByRole("dialog").ariaSnapshot()));
    for (let i = 0; i < 4; i++) (await page.keyboard.press("Tab"), say(`new question, tab ${i + 1}:`, await focus(page)));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    say("new closed, back on", await focus(page));
    const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    say("axe new:", axe.violations.map((v) => `${v.id} ${v.impact} ${v.nodes.length} ${v.nodes[0]?.target}`));
  });
  await p.close();
}
for (const [role, name] of [["editor", "Elia Prova"], ["viewer", "Vera Prova"], ["agent", "Oreste Prova"]]) {
  const who = await session(role, name).catch((e) => (say("role", role, e.message.slice(0, 200)), null));
  if (!who?.cookie) continue;
  const p = await person(`f-${role}`, "1526", { cookie: who.cookie });
  const { page } = p;
  await p.step("role in the new console", async () => {
    await page.goto("/console/overview");
    await page.locator("main [data-slot=card]").first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await p.shot("11-nuova");
    const c = nextCard(page);
    say(`${role} new: at`, page.url(), "card", (await c.count()) ? await text(c) : "NONE", "| links:", (await c.count()) ? await c.locator("a,button").allInnerTexts() : []);
  });
  await p.close();
}

// The example sites, two of them changed under the question; then «Tienili», in the new console.
const seedCli = () => execFileSync(process.execPath, [join(root, "apps", "server", "dist", "cli", "seed.js"), "--demo-gallery"], { env: { ...process.env, NODE_ENV: "production", DATABASE_URL: DB, PUBLIC_BASE_URL: ORIGIN, SECRET_KEY: "e2e-only-secret-key-not-for-real-use-0123456789" }, stdio: "pipe", encoding: "utf8" });
seedCli();
const widgets = await call("GET", "/widgets");
let n = 3;
for (const view of ["1526", "360"]) {
  const p = await person("f-siti", view);
  const { page } = p;
  await p.step("sites new", async () => {
    await nextIn(page);
    await p.shot("10-panoramica");
    await page.getByRole("button", { name: "Elimina gli esempi" }).click();
    const d = page.getByRole("dialog");
    await d.waitFor();
    await p.shot("11-domanda");
    const size = () => d.evaluate((x) => [x, ...x.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => ({ window: e.clientHeight, inside: e.scrollHeight }))[0]);
    say(`new question at ${view}:`, await size());
    await d.evaluate((x) => { for (const e of [x, ...x.querySelectorAll("*")]) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; });
    await p.shot("11b-domanda-in-fondo");
    const w = widgets[n++];
    await call("PATCH", `/widgets/${w.id}`, { name: `Il nostro sito ${n}`, allowedOrigins: ["https://www.comune.example"] });
    await d.getByRole("button", { name: "Elimina gli esempi" }).click();
    await page.getByText("Nel frattempo qualcosa è cambiato").waitFor();
    await p.shot("12-rifiutata");
    say("new: focus after refusal", await focus(page));
    await page.keyboard.press("Escape");
  });
  await p.close();
}
{
  const p = await person("f-tienili", "1526", { film: true });
  const { page } = p;
  await p.step("keep new", async () => {
    await nextIn(page);
    await page.waitForTimeout(500);
    await page.evaluate(() => (window.__moves.length = 0));
    await p.press("Tienili", page.getByRole("button", { name: "Tienili" }));
    await page.waitForTimeout(1500);
    await p.shot("01-dopo-tienili");
    say("new after Tienili: focus", await focus(page), "| offer", await page.getByRole("button", { name: "Elimina gli esempi" }).count(), "| status:", await page.locator("[role=status],[aria-live]").allInnerTexts());
    await p.moves("new tienili");
    await nextIn(page);
    say("after a reload: offer", await page.getByRole("button", { name: "Elimina gli esempi" }).count());
    for (const v of ["widgets", "assistants", "settings"]) {
      await page.goto(`/console/${v}`);
      await page.waitForTimeout(1500);
      say(`new «Elimina gli esempi» on ${v}:`, await page.getByText("Elimina gli esempi").count(), "«Esempio»:", await page.getByText("Esempio", { exact: true }).count());
    }
  });
  await p.close();
}
await end();
