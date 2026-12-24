// What the page does while it opens (this version and 1.0.57), the example in the installation's language, and the new
// console's way through Quick setup and back.
import { SITE, call, card, classicIn, demoWidget, end, go, install, main, neighbours, nextIn, person, ready, say, serve, sleep, stop } from "./zz-revb-lib.js";
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 900);
const nextCard = (page) => page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^(Primi passi|Getting started|Esempi$|Examples$)/ }) }).first();
await neighbours({ slow: 900 });
const opens = async (tag) => {
  const p = await person(`g-apre-${tag}`, "1526", { film: true });
  const { page } = p;
  await p.step("opens", async () => {
    await nextIn(page);
    await p.seen("new, after the sign-in");
    for (let i = 1; i <= 2; i++) (await page.reload(), await page.waitForTimeout(2500), await p.seen(`new, reload ${i}`), await p.moves(`new, reload ${i}`));
    await page.getByRole("link", { name: /^(Conversazioni|Conversations)/ }).first().click();
    await page.waitForTimeout(1500);
    await p.seen("away");
    await page.getByRole("link", { name: /^(Panoramica|Overview)/ }).first().click();
    await page.waitForTimeout(2000);
    await p.seen("new, back from Conversazioni");
    await classicIn(page);
    await page.waitForTimeout(1200);
    await p.seen("classic, first");
    await page.reload();
    await page.waitForTimeout(2500);
    await p.seen("classic, reload");
    await p.moves("classic, reload");
  });
  await p.close();
};
if (process.env.M2_FROM_DIR) {
  await install({ dir: process.env.M2_FROM_DIR });
  await serve({ dir: process.env.M2_FROM_DIR });
  await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
  await opens("1057");
  await stop();
}
// The example, in an English and in an Italian installation, asked what it was made to answer.
for (const [language, questions] of [["en", ["How do I embed the assistant?", "How do signed-in users work?", "Which AI models are supported?"]], ["it", ["Come si inserisce l'assistente in un sito?", "Come funzionano gli utenti autenticati?", "Quali modelli di IA sono supportati?"]]]) {
  await install();
  await serve();
  await call("PUT", "/settings/installation", { language, organization: language === "it" ? "Comune di Esempio" : "Example City" });
  const p = await person(`g-esempio-${language}`, "1526", { lang: language === "it" ? "it-IT" : "en-GB" });
  const { page } = p;
  await p.step("asks the example", async () => {
    await page.goto(`/demo?widget=${demoWidget}`);
    await page.waitForTimeout(1500);
    say(`${language}: questions on the demo page:`, await page.locator("#ask button").allInnerTexts().catch(() => []));
    await page.locator(".ga-launcher").first().click();
    await page.waitForTimeout(1500);
    say(`${language}: the chat opens with:`, (await page.locator(".ga-panel").innerText()).replace(/\s*\n\s*/g, " | ").slice(0, 600));
    await p.shot("01-aperta");
    for (const q of questions) {
      const box = page.getByRole("textbox").last();
      await box.fill(q);
      await box.press("Enter");
      await page.waitForTimeout(3500);
      say(`${language}: «${q}» ->`, (await text(page.locator(".ga-msg-assistant").last())).slice(0, 400));
    }
    await p.shot("02-risposte");
  });
  await p.close();
  if (language === "en") await stop();
}
await opens("dopo");
{
  const p = await person("g-rapida-nuova", "1526", { film: true });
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
    await q.waitForTimeout(600);
    const d = q.locator("dialog[open]").last();
    await d.getByRole("radio").nth(1).check();
    await d.locator("input[inputmode=url]").fill(SITE);
    await d.getByRole("button", { name: "Crea", exact: true }).click();
    await q.waitForTimeout(2500);
    await q.screenshot({ path: `${process.env.REVB_OUT}/g-rapida-nuova-1526-01-crea.png` });
    say("after Crea:", (await q.locator("dialog[open]").last().innerText()).replace(/\s*\n\s*/g, " | ").slice(0, 700));
    if (!(await q.locator(".rd-item").count())) {
      const again = q.locator("dialog[open]").last().locator("input[type=password], input").first();
      say("asked again for:", await again.evaluate((e) => [e.type, e.name, e.labels?.[0]?.innerText]).catch(() => "?"));
      const { adminKey } = await import("./zz-revb-lib.js");
      await again.fill(adminKey);
      await again.press("Enter");
      await q.locator(".rd-item").first().waitFor({ timeout: 15000 });
      await q.screenshot({ path: `${process.env.REVB_OUT}/g-rapida-nuova-1526-02-creato.png` });
    }
    say("while the site is read:", (await call("GET", "/setup")).steps.map((s) => `${s.id} ${s.done}`), "sources", (await call("GET", "/sources")).map((x) => [x.name, x.status, x.documentCount]));
    await q.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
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
await end();
