// After the cures: the first screen, the card at every size, the example tried from it, «Tienili» and the deletion with
// what is said, Settings, the roles, and an installation in use with steps left. Both consoles.
import { ORIGIN, SITE, adminKey, call, card, classicIn, codeOf, db, end, go, install, main, neighbours, nextIn, person, ports, ready, say, serve, session, sleep, stop } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1500);
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();
const OUT = process.env.REVB_OUT;
const focus = (page) => page.evaluate(() => { const a = document.activeElement; return `${a.nodeName} «${(a.getAttribute("aria-label") || a.innerText || "").trim().replace(/\s+/g, " ").slice(0, 50)}»`; });
const spoken = (page) => page.locator("[role=status],[role=alert],[aria-live]").evaluateAll((els) => els.filter((e) => e.textContent.trim()).map((e) => { const r = e.getBoundingClientRect(); return `${e.textContent.trim().slice(0, 90)} @${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`; }));
const places = (l) => l.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim().split("\n")[0].slice(0, 18)} ${Math.round(r.x)},${Math.round(r.y)}`; }));
await neighbours();
await install();
await serve();
for (const [lang, view] of [["en-GB", "1526"], ["it-IT", "360"], ["it-IT", "1526"]]) {
  const p = await person(`i-primo-${lang.slice(0, 2)}`, view, { lang });
  const { page } = p;
  await p.step("first screen", async () => {
    await classicIn(page);
    await p.shot("01-classica");
    const first = main(page).locator("form").filter({ has: page.locator('input[name="organization"]') }).first();
    say(`${lang} ${view}: console in`, await page.evaluate(() => document.documentElement.lang), "| proposed:", await first.locator("select").evaluate((s) => s.selectedOptions[0].text), "| name:", await first.locator('input[name="organization"]').inputValue(), "| hint:", await first.locator('input[name="organization"]').getAttribute("placeholder"));
    if (view === "1526" && lang === "it-IT") {
      await first.locator("button").last().click();
      await page.waitForTimeout(500);
      await p.shot("02-senza-nome");
      say("saved with no name: message", await first.locator('input[name="organization"]').evaluate((e) => e.validationMessage), "| focus", await focus(page));
      await nextIn(page).catch((e) => say("new first run:", e.message.slice(0, 120)));
      await p.shot("03-nuova");
      await classicIn(page);
      const again = main(page).locator("form").filter({ has: page.locator('input[name="organization"]') }).first();
      await again.locator('input[name="organization"]').fill("Comune di Esempio");
      await again.locator("button").last().click();
      await page.waitForTimeout(2500);
      await p.shot("04-iniziata");
      say("begun: console in", await page.evaluate(() => document.documentElement.lang), "settings", await call("GET", "/settings/installation").then((x) => [x.language, x.organization]));
    }
  });
  await p.close();
}
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
for (const [view, lang] of [["1526", "it-IT"], ["1366", "it-IT"], ["768", "it-IT"], ["390", "it-IT"], ["360", "it-IT"], ["1366", "en-GB"], ["360", "en-GB"]]) {
  const p = await person(`i-scheda-${lang.slice(0, 2)}`, view, { lang });
  const { page } = p;
  await p.step("card", async () => {
    await classicIn(page);
    await p.shot("01-classica");
    const k = await main(page).locator(".kpi").first().boundingBox();
    const c = await card(page).boundingBox();
    say(`${view} ${lang} classic: card ${Math.round(c.height)} from y ${Math.round(c.y)}; first figure y ${Math.round(k.y)} of ${page.viewportSize().height}`);
    await nextIn(page);
    await p.shot("11-nuova");
    const g = await page.locator("main .tile-grid").boundingBox();
    const n = await nextCard(page).boundingBox();
    say(`${view} ${lang} new: card ${Math.round(n.height)} from y ${Math.round(n.y)}; first figure y ${Math.round(g.y)} of ${page.viewportSize().height}`);
    if (Number(view) < 800) {
      say(`${view} touch classic/new:`, await nextCard(page).locator("a,button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim().split("\n")[0]} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
      await nextCard(page).screenshot({ path: `${OUT}/i-scheda-${lang.slice(0, 2)}-${view}-12-nuova-scheda.png` });
    }
  });
  await p.close();
}
{
  const p = await person("i-prova", "1526", { film: true });
  const { page } = p;
  await p.step("tries the example from the card", async () => {
    await classicIn(page);
    const [demo] = await Promise.all([page.context().waitForEvent("page"), p.press("Prova l'esempio", card(page).getByRole("link", { name: "Prova l'esempio" }))]);
    await demo.waitForLoadState();
    await demo.waitForTimeout(1500);
    say("the page:", demo.url().replace(ORIGIN, ""), "| title", await demo.title(), "| questions:", await demo.locator("#ask button").allInnerTexts(), "| text:", (await demo.locator("body").innerText()).replace(/\s*\n\s*/g, " | ").slice(0, 500));
    await demo.screenshot({ path: `${OUT}/i-prova-1526-01-pagina.png` });
    await demo.locator("#ask button").first().click();
    p.presses++;
    await demo.waitForTimeout(3500);
    await demo.screenshot({ path: `${OUT}/i-prova-1526-02-risposta.png` });
    say(`answer at ${p.at()} s, press ${p.presses}:`, (await text(demo.locator(".ga-msg-assistant").last())).slice(0, 400));
    for (const q of ["Come funzionano gli utenti autenticati?", "Qualcosa che qui non c'è: il meteo di domani?"]) {
      const box = demo.getByRole("textbox").last();
      await box.fill(q);
      await box.press("Enter");
      await demo.waitForTimeout(3000);
      say(`«${q}» ->`, (await text(demo.locator(".ga-msg-assistant").last())).slice(0, 200));
    }
    await demo.close();
    await page.reload();
    await ready(page);
    await p.shot("03-panoramica-dopo");
    say("classic Overview after the tries:", (await text(main(page))).slice(0, 1500));
    await go(page, "conversations").catch(() => {});
    await p.shot("04-conversazioni");
    say("Conversazioni:", (await text(main(page))).slice(0, 500));
    await nextIn(page);
    await p.shot("05-nuova-dopo");
    say("new Overview after the tries:", (await text(page.locator("main"))).slice(0, 1500));
  });
  await p.close();
}
// The roles, before anything is done, in both consoles.
const people = {};
for (const [role, name] of [["owner", "Olga Prova"], ["admin", "Ada Prova"], ["editor", "Elia Prova"], ["analyst", "Aldo Prova"], ["viewer", "Vera Prova"], ["agent", "Oreste Prova"]]) people[role] = await session(role, name).catch((e) => (say("role", role, e.message.slice(0, 160)), null));
for (const role of ["admin", "editor", "analyst", "viewer", "agent"]) {
  if (!people[role]) continue;
  const p = await person(`i-${role}`, "1366", { session: people[role].token, cookie: people[role].cookie });
  const { page } = p;
  await p.step("role", async () => {
    await page.goto("/admin/#/overview");
    await ready(page);
    await p.shot("01-classica");
    const c = card(page);
    say(`${role} classic:`, (await c.count()) ? await text(c) : "NONE", "| can press", (await c.count()) ? await c.locator("a,button").allInnerTexts() : []);
    await page.goto("/console/overview");
    await page.locator("main .tile-grid").waitFor();
    await page.waitForTimeout(1200);
    await p.shot("11-nuova");
    const n = nextCard(page);
    say(`${role} new:`, (await n.count()) ? await text(n) : "NONE", "| can press", (await n.count()) ? (await n.locator("a,button").allInnerTexts()).map((x) => x.split("\n")[0]) : [], "| greeting:", (await text(page.locator("main"))).slice(120, 420));
  });
  await p.close();
}
// In use with steps left: their own site, visitors on two days, no model, no privacy notice, nobody to answer.
{
  const src = await call("POST", "/sources", { name: "comune.example", type: "website", url: SITE, maxPages: 50, syncIntervalHours: 168 });
  const a = await call("POST", "/assistants", { name: "Sportello", sourceIds: [src.id], greeting: "Buongiorno", mainLanguage: "it", handoff: { enabled: true, message: "Passo la richiesta a un operatore.", url: null, label: null } });
  const w = await call("POST", "/widgets", { assistantId: a.id, name: "Sportello", allowedOrigins: ["https://www.comune.example", ORIGIN], defaultLocale: "it" });
  const id = (w.widget ?? w).id;
  await sleep(3000);
  const v = await person("i-visitatore", "1366");
  await v.step("asks", async () => {
    await v.page.goto(`/demo?widget=${id}&locale=it`);
    await v.page.waitForTimeout(1200);
    const launcher = v.page.locator(".ga-launcher").first();
    if ((await launcher.getAttribute("aria-expanded")) !== "true") await launcher.click();
    const box = v.page.getByRole("textbox").last();
    await box.fill("Quando è aperto l'anagrafe?");
    await box.press("Enter");
    await v.page.waitForTimeout(3000);
  });
  await v.close();
  const look = async (tag) => {
    for (const view of ["1366", "360"]) {
      const p = await person(`i-${tag}`, view, { session: people.owner.token, cookie: people.owner.cookie });
      await p.step(tag, async () => {
        await p.page.goto("/admin/#/overview");
        await ready(p.page);
        await p.shot("01-classica", null, { full: view === "360" });
        say(`${tag} ${view} classic:`, (await text(main(p.page))).slice(0, 1500));
        await p.page.goto("/console/overview");
        await p.page.locator("main .tile-grid").waitFor();
        await p.page.waitForTimeout(1500);
        await p.shot("11-nuova", null, { full: view === "360" });
        if (view === "1366") say(`${tag} new:`, (await text(p.page.locator("main"))).slice(0, 1500));
      });
      await p.close();
    }
  };
  const left = async () => { const s = await call("GET", "/setup"); say("setup: in use", s.inUse, "left:", s.steps.filter((x) => !x.done).map((x) => x.id)); };
  await left();
  await look("un-giorno");
  await db((sql) => sql.unsafe(`INSERT INTO conversations SELECT (jsonb_populate_record(t, jsonb_build_object('id', left(t.id, 6) || md5(t.id || 'x'), 'created_at', t.created_at - interval '30 hours', 'updated_at', t.created_at - interval '30 hours'))).* FROM conversations t WHERE t.widget_id = '${id}'`));
  await left();
  await look("in-uso");
}
// «Tienili» and Settings: classic here, then the new console on a fresh installation.
{
  const p = await person("i-tienili", "1526", { film: true, session: people.owner.token, cookie: people.owner.cookie });
  const { page } = p;
  await p.step("classic keeps, then deletes in Settings", async () => {
    await page.goto("/admin/#/overview");
    await ready(page);
    await page.evaluate(() => (window.__moves.length = 0));
    await p.press("Tienili", card(page).getByRole("button", { name: "Tienili" }));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/i-tienili-1526-01-detto.png` });
    say("classic, kept: focus", await focus(page), "| said", await spoken(page));
    for (let i = 0, t = Date.now(); i < 60; i++) { if (!(await page.getByText("Gli esempi restano").isVisible().catch(() => false))) { say(`the line is there for ${((Date.now() - t) / 1000).toFixed(1)} s more`); break; } await sleep(250); }
    await p.moves("classic, kept");
    await go(page, "settings");
    await p.shot("02-impostazioni-inizio");
    const c = main(page).locator(".set-examples");
    say("Settings: cards in order", await main(page).locator("h2").allInnerTexts(), "| the card at y", Math.round((await c.boundingBox()).y), await text(c));
    await c.scrollIntoViewIfNeeded();
    await p.shot("03-impostazioni-esempi");
    const open = main(page).locator(".set-examples summary");
    if (await open.count()) await open.click();
    await p.press("Elimina gli esempi (Settings)", c.getByRole("button", { name: "Elimina gli esempi" }));
    await page.locator("dialog[open]").waitFor();
    await p.shot("04-domanda");
    say("question:", await text(page.locator("dialog[open]")));
    await p.press("Elimina gli esempi (question)", page.locator("dialog[open]").getByRole("button", { name: "Elimina gli esempi" }));
    await page.waitForTimeout(700);
    await p.shot("05-eliminati");
    say("classic, deleted in Settings: focus", await focus(page), "| said", await spoken(page), "| at", page.url().replace(ORIGIN, ""), "scrolled", await page.evaluate(() => Math.round(scrollY)), "| card", await main(page).locator(".set-examples").count());
  });
  await p.close();
}
await stop();
await install();
await serve();
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
for (const view of ["1526", "360"]) {
  if (view === "360") (await stop(), await install(), await serve(), await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" }));
  const p = await person("i-tienili-nuova", view, { film: true });
  const { page } = p;
  await p.step("new keeps, then deletes in Settings", async () => {
    await nextIn(page);
    await page.evaluate(() => (window.__moves.length = 0));
    await p.press("Tienili", nextCard(page).getByRole("button", { name: "Tienili" }));
    await page.waitForTimeout(1200);
    await p.shot("01-detto");
    say(`new ${view}, kept: focus`, await focus(page), "| said", await spoken(page));
    await p.moves("new, kept");
    await nextCard(page).screenshot({ path: `${OUT}/i-tienili-nuova-${view}-02-scheda.png` });
    await page.goto("/console/settings");
    const s = page.locator("main section, main [data-slot=card]").filter({ has: page.getByRole("heading", { name: "Esempi" }) }).last();
    await s.waitFor();
    say(`new ${view} Settings: sections`, await page.locator("main h2, main h3").allInnerTexts(), "| at y", Math.round((await s.boundingBox()).y), await text(s));
    await s.scrollIntoViewIfNeeded();
    await p.shot("03-impostazioni");
    await page.evaluate(() => (window.__moves.length = 0));
    await p.press("Elimina gli esempi (Settings)", s.getByRole("button", { name: "Elimina gli esempi" }));
    await page.getByRole("dialog").waitFor();
    await p.shot("04-domanda");
    await p.press("Elimina gli esempi (question)", page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" }));
    await page.waitForTimeout(1500);
    await p.shot("05-eliminati");
    say(`new ${view}, deleted in Settings: focus`, await focus(page), "| said", await spoken(page));
    await p.moves("new, deleted in Settings");
  });
  await p.close();
}
await end();
