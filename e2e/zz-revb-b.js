// (b) Whoever wants to try the examples first and then be rid of them; then the example sites, a list that changes, and
// «Tienili». Classic console filmed, then the new one.
import { ORIGIN, call, card, classicIn, end, go, install, main, neighbours, nextIn, person, ready, root, say, serve, sleep } from "./zz-revb-lib.js";
const OUT = process.env.REVB_OUT;
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1800);
const named = () => { const a = document.activeElement; return `${a?.nodeName} «${(a?.getAttribute("aria-label") || a?.innerText || "").trim().slice(0, 60)}»`; };
await neighbours();
await install();
await serve();
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });

async function tries(view) {
  const p = await person("b", view, { film: true });
  const { page } = p;
  const dialog = () => page.locator("dialog[open]").last();
  await p.step("tries", async () => {
    await classicIn(page);
    say("the offer has these controls:", await main(page).locator(".examples-offer").locator("a,button").allInnerTexts());
    say("the mark on the overview: titles", await main(page).locator(".examples-offer").evaluate((e) => e.innerText));
    // To try the example there is only the menu.
    if (view === "360" || view === "390") await p.press("opens the menu", page.getByRole("button", { name: /menu/i }).first());
    await p.press("Widget in the menu", page.locator('.nav [data-view="widgets"]'), { then: async () => { await page.waitForFunction(() => /^#\/widgets/.test(location.hash)); await ready(page); } });
    await p.shot("01-widget");
    const badge = main(page).locator("tbody .badge", { hasText: "Esempio" }).first();
    say("the mark: title", await badge.getAttribute("title"), "tabindex", await badge.getAttribute("tabindex"), "size", await badge.boundingBox());
    if (view === "360" || view === "390") await p.press("opens the row", main(page).locator("tbody tr").first());
    await p.shot("02-riga");
    await p.press("… of the row", main(page).locator("tbody tr").first().getByRole("button", { name: /Altre azioni|Altro/ }).or(main(page).locator("tbody tr").first().getByRole("button").last()).first());
    await p.shot("03-menu");
    say("menu:", await page.getByRole("menuitem").allInnerTexts());
    const [demo] = await Promise.all([page.context().waitForEvent("page"), p.press("Apri la prova", page.getByRole("menuitem", { name: /prova/i }).first())]);
    await demo.waitForLoadState();
    await demo.waitForTimeout(1500);
    await demo.screenshot({ path: `${OUT}/b-${view}-04-pagina-di-prova.png` });
    const launcher = demo.locator("[data-m-ai-a]").getByRole("button").first();
    if ((await launcher.getAttribute("aria-expanded")) !== "true") (await launcher.click(), p.presses++);
    const box = demo.getByRole("textbox").last();
    await box.fill("Come aggiungo l'assistente al mio sito?");
    await box.press("Enter");
    p.presses++;
    await demo.locator(".ga-msg-assistant").last().waitFor({ timeout: 20000 });
    await demo.waitForTimeout(2500);
    await demo.screenshot({ path: `${OUT}/b-${view}-05-risposta.png` });
    say(`b-${view} ${p.at()}s answer of the example, press ${p.presses}:`, await text(demo.locator(".ga-msg-assistant").last()));
    await demo.close();
  });
  await p.step("deletes", async () => {
    await go(page, "overview");
    await page.evaluate(() => (window.__moves.length = 0));
    await p.shot("06-panoramica");
    const del = main(page).getByRole("button", { name: "Elimina gli esempi" });
    const at = await del.boundingBox();
    say("the button is at y", at?.y, "of a window of", page.viewportSize().height);
    await p.press("Elimina gli esempi", del, { then: () => dialog().waitFor() });
    await p.shot("07-domanda");
    say("question:", await text(dialog()), "| focus on", await page.evaluate(named));
    if (view !== "1526") return void (await page.keyboard.press("Escape"));
    await p.press("Elimina gli esempi (confirms)", dialog().getByRole("button", { name: "Elimina gli esempi" }));
    await sleep(120);
    await p.shot("08-subito-dopo");
    await page.waitForTimeout(1500);
    await p.shot("09-dopo");
    say("after:", await text(main(page).locator(".card").first()), "| focus on", await page.evaluate(named), "| live:", await page.locator("[role=status]").allInnerTexts());
    await p.moves("deletion");
    await go(page, "widgets");
    await p.shot("10-widget-vuoti");
    await go(page, "assistants");
    await p.shot("11-assistenti-vuoti");
    await go(page, "knowledge");
    await p.shot("12-fonti-vuote");
  });
  await p.close();
}
await tries("360");
await tries("1526");
{
  const o = await call("GET", "/overview?days=7");
  say("overview counts after the deletion of the examples: conversations", o.current?.conversations, "questions", o.current?.questions);
}

// The example sites, on request; one used, one changed under the question.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { DB } from "./zz-revb-lib.js";
const gallery = () => execFileSync(process.execPath, [join(root, "apps", "server", "dist", "cli", "seed.js"), "--demo-gallery"], { env: { ...process.env, NODE_ENV: "production", DATABASE_URL: DB, PUBLIC_BASE_URL: ORIGIN, SECRET_KEY: "e2e-only-secret-key-not-for-real-use-0123456789" }, stdio: "pipe", encoding: "utf8" });
say("gallery:", gallery().slice(0, 300));
let widgets = await call("GET", "/widgets");
await call("PATCH", `/widgets/${widgets[2].id}`, { name: "Il nostro sito", allowedOrigins: ["https://www.comune.example"] });
let n = 4;
for (const view of ["1526", "360"]) {
  const p = await person("b-siti", view);
  const { page } = p;
  const dialog = () => page.locator("dialog[open]").last();
  await p.step("sites classic", async () => {
    await classicIn(page);
    await p.shot("01-panoramica", null, { full: true });
    await go(page, "widgets");
    await p.shot("02-widget");
    await go(page, "evals");
    await p.shot("03-test");
    await go(page, "overview");
    await main(page).getByRole("button", { name: "Elimina gli esempi" }).click();
    await dialog().waitFor();
    await p.shot("04-domanda");
    const body = dialog().locator(".dlg-body");
    const size = await dialog().evaluate((d) => [d, ...d.querySelectorAll("*")].filter((x) => x.scrollHeight > x.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(x).overflowY)).map((x) => ({ c: x.className, window: x.clientHeight, inside: x.scrollHeight }))[0]);
    say(`question at ${view}:`, size);
    await dialog().evaluate((d) => { for (const x of [d, ...d.querySelectorAll("*")]) if (x.scrollHeight > x.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(x).overflowY)) x.scrollTop = x.scrollHeight; });
    await p.shot("05-domanda-in-fondo");
    const w = widgets[n++];
    await call("PATCH", `/widgets/${w.id}`, { name: `Il nostro sito ${n}` });
    const t = Date.now();
    await dialog().getByRole("button", { name: "Elimina gli esempi" }).click();
    await page.getByText("Nel frattempo qualcosa è cambiato").waitFor();
    say(`refused after ${Date.now() - t} ms; focus on`, await page.evaluate(named));
    await p.shot("06-rifiutata");
    await page.keyboard.press("Escape");
  });
  await p.step("sites new", async () => {
    await nextIn(page);
    await page.getByRole("button", { name: "Elimina gli esempi" }).click();
    await page.getByRole("dialog").waitFor();
    await p.shot("11-nuova-domanda");
    const w = widgets[n++];
    await call("PATCH", `/widgets/${w.id}`, { name: `Il nostro sito ${n}` });
    await page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" }).click();
    await page.getByText("Nel frattempo qualcosa è cambiato").waitFor();
    await p.shot("12-nuova-rifiutata");
    say("new: focus after refusal", await page.evaluate(named));
    await page.keyboard.press("Escape");
  });
  await p.close();
}
{
  const p = await person("b-tienili", "1526", { film: true });
  const { page } = p;
  await p.step("keep", async () => {
    await classicIn(page);
    const keep = main(page).getByRole("button", { name: "Tienili" });
    say("Tienili: title", await keep.getAttribute("title"), "colour", await keep.evaluate((e) => getComputedStyle(e).color));
    await p.press("Tienili", keep);
    await page.waitForTimeout(1200);
    await p.shot("01-dopo-tienili");
    say("after Tienili: offer", await main(page).locator(".examples-offer").count(), "| focus on", await page.evaluate(named), "| setup says offered:", (await call("GET", "/setup")).examples?.offered);
    await p.moves("tienili");
    // Is there another way back to deleting them at once?
    for (const v of ["settings", "widgets", "assistants", "audit"]) {
      await go(page, v);
      say(`«Elimina gli esempi» on ${v}:`, await main(page).getByText(/Elimina gli esempi/).count(), "«esempi»:", (await main(page).innerText()).match(/.{0,40}[Ee]sempi\b.{0,40}/g)?.slice(0, 3));
      if (v === "audit") await p.shot("02-registro");
    }
    await nextIn(page);
    say("new console: offer", await page.getByRole("button", { name: "Elimina gli esempi" }).count());
  });
  await p.close();
}
await end();
