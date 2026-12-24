// The first question left as it is proposed; what moves when a step becomes done; the new console's way through Quick setup.
import { SITE, call, card, classicIn, db, end, go, install, main, neighbours, nextIn, person, ready, say, serve, sleep } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1200);
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();
await neighbours({ slow: 1500 });
await install();
await serve();
{
  const p = await person("e-nuova-primo", "1526", { film: true });
  await p.step("new console, very first page", async () => {
    await nextIn(p.page);
    await p.shot("01-nuova-prima-pagina");
    say("new console, first page:", await text(p.page.locator("main")));
  });
  await p.close();
}
{
  const p = await person("e-lingua", "1526", { film: true });
  const { page } = p;
  await p.step("left as proposed", async () => {
    await classicIn(page);
    const first = page.locator("section.first-run");
    say("proposed:", await first.locator("select").evaluate((s) => s.selectedOptions[0].text), await first.locator("input").inputValue());
    await p.press("Salva e inizia, nothing changed", first.locator("button[type=submit]"), { then: async () => { await first.waitFor({ state: "detached" }); await ready(page); } });
    await page.waitForTimeout(800);
    await p.shot("01-dopo-senza-scegliere");
    say("console now:", await page.evaluate(() => document.documentElement.lang), await text(main(page)));
    say("installation:", await call("GET", "/settings/installation").then((v) => [v.language, v.organization, v.firstRun]));
  });
  await p.close();
}
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
const places = (c) => c.locator("[data-step]").evaluateAll((els) => els.map((e) => { const t = e.querySelector("a,strong"); const r = t.getBoundingClientRect(); return [e.dataset.step, Math.round(r.x), Math.round(r.y)]; }));
const open = {};
for (const view of ["1526", "1366", "390"]) {
  const c = await person("e-classica", view), n = await person("e-nuova", view);
  open[view] = { c, n };
  await c.step("before", async () => { await classicIn(c.page); open[view].cb = await places(card(c.page)); });
  await n.step("before", async () => { await nextIn(n.page); open[view].nb = await places(nextCard(n.page)); open[view].text = await text(nextCard(n.page)); });
}
// The new console's button to Quick setup.
{
  const { n } = open["1526"];
  const { page } = n;
  await n.step("quick setup from the new console", async () => {
    const [classic] = await Promise.all([page.context().waitForEvent("page", { timeout: 6000 }).catch(() => null), n.press("Configurazione rapida (new)", nextCard(page).getByRole("link", { name: /Configurazione rapida/ }))]);
    const q = classic ?? page;
    say("opens", classic ? "another tab" : "the same tab");
    await q.locator("dialog[open]").waitFor({ timeout: 15000 });
    await q.waitForTimeout(600);
    await q.screenshot({ path: `${process.env.REVB_OUT}/e-nuova-1526-02-configurazione.png` });
    const d = q.locator("dialog[open]").last();
    await d.getByRole("radio").nth(1).check();
    await d.locator("input[inputmode=url]").fill(SITE);
    await d.getByRole("button", { name: "Crea", exact: true }).click();
    await d.locator(".rd-item").first().waitFor();
    const s = await call("GET", "/setup");
    say("while the site is read:", s.steps, "sources", (await call("GET", "/sources")).map((x) => [x.name, x.status, x.documentCount]));
    await d.locator("button").first().click();
    if (classic) await classic.close();
    else await nextIn(page);
    await page.bringToFront();
    await sleep(1500);
    await n.shot("03-tornata");
    say("back on the new console's page:", await text(nextCard(page)));
  });
}
await sleep(12000);
for (const view of ["1526", "1366", "390"]) {
  const { c, n, cb, nb } = open[view];
  await c.step("after", async () => { await c.page.reload(); await ready(c.page); say(`${view} classic, titles before:`, cb, "after:", await places(card(c.page))); await c.shot("05-un-passo-fatto"); });
  await n.step("after", async () => { await n.page.reload(); await nextIn(n.page); say(`${view} new, titles before:`, nb, "after:", await places(nextCard(n.page))); await n.shot("05-un-passo-fatto"); });
  await c.close();
  await n.close();
}
// A second press of the period: does the card stay where it was, or come and go?
{
  const p = await person("e-periodo", "1526", { film: true });
  const { page } = p;
  await p.step("period", async () => {
    await classicIn(page);
    await page.waitForTimeout(500);
    await page.evaluate(() => (window.__moves.length = 0));
    await p.press("30 giorni", main(page).getByRole("button", { name: "30 giorni" }).or(main(page).getByText("30 giorni", { exact: true })).first(), { then: () => ready(page) });
    await page.waitForTimeout(600);
    await p.moves("classic, 30 days");
    await nextIn(page);
    await page.waitForTimeout(1200);
    await p.moves("new, opening the overview");
    await p.press("30 giorni (new)", page.getByText("30 giorni", { exact: true }).first());
    await page.waitForTimeout(1500);
    await p.moves("new, 30 days");
  });
  await p.close();
}
await end();
