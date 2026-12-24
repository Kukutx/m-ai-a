// (c) Who may do only some of the steps, then the sizes, the keyboard and what a screen reader hears.
import AxeBuilder from "@axe-core/playwright";
import { call, card, classicIn, end, go, install, main, neighbours, nextIn, person, ready, say, serve, session, sleep } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1500);
await neighbours();
await install();
await serve();
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();

// The sizes first, as the key's owner on the first day.
for (const [view, lang] of [["1526", "it-IT"], ["1366", "it-IT"], ["1920", "it-IT"], ["768", "it-IT"], ["390", "it-IT"], ["360", "it-IT"], ["1526", "en-GB"], ["360", "en-GB"]]) {
  const p = await person(`c-misure-${lang.slice(0, 2)}`, view, { lang });
  const { page } = p;
  const del = lang === "it-IT" ? "Elimina gli esempi" : "Delete the examples";
  await p.step("classic", async () => {
    await classicIn(page);
    await p.shot("01-panoramica");
    const c = card(page);
    await p.shot("02-intera", null, { full: true });
    const b = await c.boundingBox();
    const tiles = await main(page).locator(".kpi").first().boundingBox();
    say(`${view} ${lang} classic: card ${Math.round(b.height)} px high from y ${Math.round(b.y)}; the first figure at y ${Math.round(tiles.y)} of a window of ${page.viewportSize().height}`);
    if (Number(view) < 800) say(`${view} touch:`, await c.locator("a,button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
    await main(page).getByRole("button", { name: del }).click();
    await page.locator("dialog[open]").waitFor();
    await p.shot("03-domanda");
    await page.keyboard.press("Escape");
    if (lang === "en-GB") for (const v of ["widgets", "knowledge"]) (await go(page, v), await p.shot(`04-${v}`));
  });
  await p.step("new", async () => {
    await nextIn(page);
    await p.shot("11-nuova");
    await p.shot("12-nuova-intera", null, { full: true });
    const c = nextCard(page);
    const b = await c.boundingBox();
    say(`${view} ${lang} new: card ${Math.round(b.height)} px high from y ${Math.round(b.y)} of a window of ${page.viewportSize().height}`);
    if (Number(view) < 800) say(`${view} touch new:`, await c.locator("a,button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
    await page.getByRole("button", { name: del }).click();
    await page.getByRole("dialog").waitFor();
    await p.shot("13-nuova-domanda");
    await page.keyboard.press("Escape");
  });
  await p.close();
}

// The keyboard and a screen reader, 1526.
{
  const p = await person("c-tastiera", "1526", { film: true });
  const { page } = p;
  const focus = () => page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); const r = a.getBoundingClientRect(); return `${a.nodeName} «${(a.getAttribute("aria-label") || a.innerText || a.value || "").trim().replace(/\s+/g, " ").slice(0, 50)}» at ${Math.round(r.x)},${Math.round(r.y)} ring ${s.outlineStyle === "none" ? "none" : `${s.outlineWidth} ${s.outlineColor}`} ${s.boxShadow === "none" ? "" : "shadow"}`; });
  await p.step("classic keyboard", async () => {
    await classicIn(page);
    say("heard, classic card:\n" + (await card(page).ariaSnapshot()));
    await page.locator("#page-title").evaluate((e) => { e.tabIndex = -1; e.focus(); });
    for (let i = 0; i < 17; i++) (await page.keyboard.press("Tab"), say(`tab ${i + 1}:`, await focus()));
    const del = main(page).getByRole("button", { name: "Elimina gli esempi" });
    await del.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await p.shot("01-anello-elimina");
    await page.keyboard.press("Enter");
    await page.locator("dialog[open]").waitFor();
    await page.waitForTimeout(300);
    say("dialog opens on", await focus());
    await p.shot("02-domanda-tastiera");
    say("heard, classic question:\n" + (await page.locator("dialog[open]").ariaSnapshot()));
    say("described by:", await page.locator("dialog[open]").evaluate((d) => [d.getAttribute("aria-labelledby"), d.getAttribute("aria-describedby"), d.getAttribute("role")]));
    for (let i = 0; i < 4; i++) (await page.keyboard.press("Tab"), say(`in the question, tab ${i + 1}:`, await focus()));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    say("closed, back on", await focus());
    const axe = await new AxeBuilder({ page }).include("section.page:not(.pending)").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    say("axe classic:", axe.violations.map((v) => `${v.id} ${v.impact} ${v.nodes.length} ${v.nodes[0]?.target}`));
  });
  await p.step("new keyboard", async () => {
    await nextIn(page);
    say("heard, new card:\n" + (await nextCard(page).ariaSnapshot()));
    await nextCard(page).locator("a").first().focus();
    for (let i = 0; i < 10; i++) (await page.keyboard.press("Tab"), say(`new tab ${i + 1}:`, await focus()));
    const del = page.getByRole("button", { name: "Elimina gli esempi" });
    await del.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await p.shot("11-nuova-anello");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(300);
    say("new dialog opens on", await focus());
    say("heard, new question:\n" + (await page.getByRole("dialog").ariaSnapshot()));
    for (let i = 0; i < 4; i++) (await page.keyboard.press("Tab"), say(`new question, tab ${i + 1}:`, await focus()));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    say("new closed, back on", await focus());
    const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    say("axe new:", axe.violations.map((v) => `${v.id} ${v.impact} ${v.nodes.length} ${v.nodes[0]?.target}`));
  });
  await p.close();
}

// The roles: a first day where only the key and these people exist, then with the owner's own things.
const people = {};
for (const [role, name] of [["owner", "Olga Prova"], ["admin", "Ada Prova"], ["editor", "Elia Prova"], ["analyst", "Nino Prova"], ["agent", "Oreste Prova"], ["operator", "Oreste Prova"], ["viewer", "Vera Prova"]])
  people[role] = await session(role, name).catch((e) => (say("role", role, e.message.slice(0, 160)), null));
for (const [role, who] of Object.entries(people)) {
  if (!who) continue;
  for (const view of role === "editor" || role === "operator" ? ["1526", "390"] : ["1526"]) {
    const p = await person(`c-${role}`, view, { session: who.token });
    const { page } = p;
    await p.step("overview", async () => {
      await page.goto("/admin/#/overview");
      await ready(page);
      await p.shot("01-panoramica");
      const c = card(page);
      say(`${role}: card`, (await c.count()) ? await text(c) : "NONE", "| links:", (await c.count()) ? await c.locator("a,button").allInnerTexts() : []);
      if (!(await c.count())) return;
      // Each link: where it leads and whether there is something to press there.
      const hrefs = await c.locator("a").evaluateAll((els) => els.map((e) => [e.innerText, e.getAttribute("href")]));
      for (const [name, href] of hrefs) {
        await page.goto(`/admin/${href}`);
        await page.waitForTimeout(700);
        await ready(page);
        const buttons = (await main(page).locator("button.primary, a.primary").allInnerTexts()).join(", ");
        say(`${role}: «${name}» leads to ${href}: ${await main(page).locator("#page-title").innerText()}; main buttons: ${buttons || "none"}; dialog: ${await page.locator("dialog[open]").count()}`);
        if (role === "editor" && view === "1526") await p.shot(`02-${href.replace(/\W+/g, "-")}`);
        await page.keyboard.press("Escape");
      }
    });
    if (view === "1526")
      await p.step("new", async () => {
        await page.goto("/console/overview");
        await page.getByRole("heading", { level: 1 }).first().waitFor();
        await page.waitForTimeout(1500);
        await p.shot("11-nuova");
        const c = nextCard(page);
        say(`${role} new: card`, (await c.count()) ? await text(c) : "NONE", "| links:", (await c.count()) ? await c.locator("a,button").allInnerTexts() : []);
      });
    await p.close();
  }
}
await end();
