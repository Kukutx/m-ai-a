// The example's three questions in every order, a tab looked at again as a browser tells it, and what is left once in use.
import { ORIGIN, SITE, call, card, classicIn, db, demoWidget, end, go, install, main, neighbours, nextIn, person, ready, say, serve, session, sleep, stop } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 900);
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();
const see = (page, state) => page.evaluate((v) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); Object.defineProperty(document, "hidden", { configurable: true, get: () => v === "hidden" }); document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); }, state);
await neighbours({ slow: 400 });
await install();
await serve();
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
await sleep(4000);
for (const order of [[1], [0, 1, 2], [2, 1], [1, 0], [0, 2, 1]]) {
  const p = await person(`j-domande-${order.join("")}`, "1366");
  await p.step("order", async () => {
    await p.page.goto(`/demo?widget=${demoWidget}`);
    await p.page.locator("#ask button").nth(2).waitFor();
    for (const n of order) {
      await p.page.locator("#ask button").nth(n).click();
      await p.page.waitForTimeout(3200);
      const said = await text(p.page.locator(".ga-msg-assistant").last());
      say(`order ${order.map((x) => x + 1).join(" then ")}: question ${n + 1} ->`, /Non ho trovato/.test(said) ? "NOTHING FOUND" : "answered", "|", said.slice(0, 110));
    }
    await p.shot("fine");
  });
  await p.close();
}
{
  const p = await person("j-rapida", "1526", { film: true });
  const { page } = p;
  await p.step("quick setup from the new console and back", async () => {
    await nextIn(page);
    // Where the steps that stay in this console lead.
    for (const name of ["Autorizza il tuo sito", "Collega l'informativa privacy", "Ricevi le prime domande"]) {
      const link = nextCard(page).getByRole("link", { name });
      say(`«${name}»:`, await link.getAttribute("href"), await link.getAttribute("target"));
      if ((await link.getAttribute("target")) === "_blank") continue;
      await link.click();
      await page.waitForTimeout(1500);
      say(`new «${name}» leads to`, page.url(), "| controls:", await page.locator("main a, main button").allInnerTexts(), "| «Apri la prova»:", await page.getByText("Apri la prova").count());
      if (name === "Ricevi le prime domande") {
        await p.shot("00-widget-nuova");
        await page.locator("main tbody tr, main li").first().click().catch(() => {});
        await page.waitForTimeout(1200);
        say("after a press on the widget's row:", page.url(), (await page.locator("main").innerText()).replace(/\s*\n\s*/g, " | ").slice(0, 700));
        await p.shot("00b-widget-riga");
      }
      await page.goto("/console/overview");
      await nextCard(page).waitFor();
    }
    const where = () => nextCard(page).locator("li").evaluateAll((els) => els.map((e) => { const t = e.querySelector("a,strong"); const b = t.getBoundingClientRect(); return `${e.dataset.step} ${Math.round(b.x)},${Math.round(b.y)}`; }));
    say("steps at, before:", await where());
    await page.evaluate(() => (window.__moves.length = 0));
    const [q] = await Promise.all([page.context().waitForEvent("page"), p.press("Configurazione rapida (new)", nextCard(page).getByRole("link", { name: /Configurazione rapida/ }))]);
    await q.locator("dialog[open]").waitFor({ timeout: 15000 });
    await see(page, "hidden");
    await q.waitForTimeout(600);
    const d = q.locator("dialog[open]").last();
    await d.getByRole("radio").nth(1).check();
    await d.locator("input[inputmode=url]").fill(SITE);
    await d.getByRole("button", { name: "Crea", exact: true }).click();
    await q.waitForTimeout(2500);
    await q.screenshot({ path: `${process.env.REVB_OUT}/j-rapida-1526-01-crea.png` });
    say("after Crea:", (await q.locator("dialog[open]").last().innerText()).replace(/\s*\n\s*/g, " | ").slice(0, 700));
    if (!(await q.locator(".rd-item").count())) {
      const again = q.locator("dialog[open]").last().locator("input[type=password], input").first();
      say("asked again for:", await again.evaluate((e) => [e.type, e.name, e.labels?.[0]?.innerText]).catch(() => "?"));
      const { adminKey } = await import("./zz-revb-lib.js");
      await again.fill(adminKey);
      await again.press("Enter");
      await q.locator(".rd-item").first().waitFor({ timeout: 15000 });
      await q.screenshot({ path: `${process.env.REVB_OUT}/j-rapida-1526-02-creato.png` });
    }
    say("while the site is read:", (await call("GET", "/setup")).steps.map((s) => `${s.id} ${s.done}`), "sources", (await call("GET", "/sources")).map((x) => [x.name, x.status, x.documentCount]));
    await q.close();
    await page.bringToFront();
    await see(page, "visible");
    await sleep(3000);
    await p.shot("03-tornata");
    say("back on the new console's page, nothing pressed:", await text(nextCard(page)));
    say("steps at, after:", await where());
    await p.moves("new, steps read again");
    await page.reload();
    await page.waitForTimeout(2000);
    await p.shot("04-dopo-f5");
    say("after F5:", await text(nextCard(page)));
    const del = page.getByRole("button", { name: "Elimina gli esempi" });
    await del.click();
    await page.getByRole("dialog").waitFor();
    await page.evaluate(() => (window.__moves.length = 0));
    await page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    await p.shot("05-eliminati");
    say("new, deleted: focus on", await page.evaluate(() => { const a = document.activeElement; return `${a.nodeName} «${(a.innerText || "").trim().slice(0, 40)}»`; }), "| said:", await page.locator("[role=status],[aria-live]").allInnerTexts());
    await p.moves("new, deletion");
  });
  await p.close();
}

// In use with nobody signed in but the key: what is left, and where it is said.
{
  const list = await call("GET", "/widgets");
  const w = list.find((x) => x.allowedOrigins?.some((o) => /comune\.example/.test(o)));
  const v = await person("j-visitatore", "1366");
  await v.step("asks", async () => {
    await v.page.goto(`/demo?widget=${w.id}&locale=it`);
    await v.page.waitForTimeout(1500);
    const launcher = v.page.locator(".ga-launcher").first();
    if ((await launcher.getAttribute("aria-expanded")) !== "true") await launcher.click();
    await v.page.waitForTimeout(1200);
    const ask = v.page.getByRole("button", { name: /^Fai una domanda/ }).first();
    if (await ask.count()) await ask.click();
    const box = v.page.getByRole("textbox").last();
    await box.fill("Quando è aperto l'anagrafe?");
    await box.press("Enter");
    await v.page.waitForTimeout(3000);
  });
  await v.close();
  const p = await person("j-in-uso", "1366");
  await p.step("in use", async () => {
    await classicIn(p.page);
    await p.shot("01-primo-giorno");
    await db((sql) => sql.unsafe(`INSERT INTO conversations SELECT (jsonb_populate_record(t, jsonb_build_object('id', left(t.id, 6) || md5(t.id || 'x'), 'created_at', t.created_at - interval '30 hours', 'updated_at', t.created_at - interval '30 hours'))).* FROM conversations t WHERE t.widget_id = '${w.id}'`));
    const s = await call("GET", "/setup");
    say("setup: in use", s.inUse, "left:", s.steps.filter((x) => !x.done).map((x) => x.id));
    await p.page.reload();
    await ready(p.page);
    await p.shot("02-in-uso");
    say("classic, in use:", (await text(main(p.page))).slice(0, 900), "| to check:", await main(p.page).locator(".card").filter({ hasText: "Da controllare" }).first().innerText());
    await nextIn(p.page);
    await p.shot("03-in-uso-nuova");
  });
  await p.close();
}
await end();
