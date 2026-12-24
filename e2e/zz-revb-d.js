// (d) A customer who has worked with 1.0.57 for months, before and after the upgrade: the same people, the same data.
import { SITE, call, card, classicIn, db, end, go, install, main, neighbours, nextIn, person, ports, ready, say, serve, session, sleep, stop } from "./zz-revb-lib.js";
const FROM = process.env.M2_FROM_DIR;
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 1500);
await neighbours();
await install({ dir: FROM });
await serve({ dir: FROM });
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
const src = await call("POST", "/sources", { name: "comune.example", type: "website", url: SITE, maxPages: 50, syncIntervalHours: 168 });
const make = async (name, sites, privacyUrl) => {
  const a = await call("POST", "/assistants", { name, sourceIds: [src.id], greeting: "Buongiorno, come posso aiutarti?", mainLanguage: "it", disclaimer: "Risponde un assistente di intelligenza artificiale: può sbagliare.", handoff: { enabled: true, message: "Passo la richiesta a un operatore.", url: null, label: null } });
  const w = await call("POST", "/widgets", { assistantId: a.id, name, allowedOrigins: sites, defaultLocale: "it", ...(privacyUrl ? { theme: { privacyUrl } } : {}) });
  return w.widget ?? w;
};
const one = await make("Sportello del cittadino", ["https://www.comune.example", "https://assistant.example.org"], `${SITE}/privacy`);
const two = await make("Biblioteca", ["https://biblioteca.comune.example"], null);
await call("POST", "/model-connections", { name: "Modello di prova", provider: "openai-compatible", baseUrl: `http://127.0.0.1:${ports.model}/v1`, model: "modello-prova", apiKey: "non-un-segreto-0123456789", aliases: ["standard", "fast"] });
const olga = await session("owner", "Olga Prova").catch((e) => (say("owner", e.message), null));
const oreste = await session("agent", "Oreste Prova").catch((e) => (say("operator", e.message), null));
await sleep(8000);
{
  // Real questions, then the months: the same rows with other days.
  const p = await person("d-visitatore", "1366");
  for (const w of [one, one]) {
    await p.step("asks", async () => {
      await p.page.goto(`/demo?widget=${w.id}&locale=it`);
      await p.page.waitForTimeout(1200);
      const launcher = p.page.locator("[data-m-ai-a]").getByRole("button").first();
      if ((await launcher.getAttribute("aria-expanded")) !== "true") await launcher.click();
      const box = p.page.getByRole("textbox").last();
      await box.fill("Quando è aperto l'anagrafe?");
      await box.press("Enter");
      await p.page.locator(".ga-msg-assistant").last().waitFor();
      await p.page.waitForTimeout(1500);
    });
    await p.page.context().clearCookies();
    await p.page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
  }
  await p.close();
}
for (const table of ["conversations", "usage_ledger"])
  await db((sql) => sql.unsafe(`INSERT INTO ${table} SELECT (jsonb_populate_record(t, jsonb_build_object('id', ${table === "conversations" ? "left(t.id, 6) || md5(t.id || n)" : "null"}, 'created_at', t.created_at - n * interval '9 hours', 'updated_at', t.created_at - n * interval '9 hours')${table === "usage_ledger" ? " - 'id' || jsonb_build_object('day', (t.created_at - n * interval '9 hours')::date)" : ""})).* FROM ${table} t, generate_series(1, 240) n`)).catch((e) => say(`! months in ${table}:`, e.message));
const look = async (tag, view, who) => {
  const p = await person(`d-${tag}`, view, { session: who?.token, cookie: who?.cookie });
  const { page } = p;
  await p.step("classic", async () => {
    await page.goto("/admin/#/overview");
    if (who) await ready(page); else await classicIn(page);
    await p.shot("01-panoramica");
    await p.shot("02-panoramica-intera", null, { full: true });
    say(`${tag} ${view}: card`, (await card(page).count()) ? await text(card(page)) : "NONE");
    const k = await main(page).locator(".kpi").first().boundingBox();
    say(`${tag} ${view}: the first figure at y ${Math.round(k.y)} of ${page.viewportSize().height}`);
    await go(page, "widgets");
    await p.shot("03-widget");
  });
  await p.step("new", async () => {
    await page.goto("/console/overview");
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    await page.waitForTimeout(2500);
    await p.shot("11-nuova");
    await p.shot("12-nuova-intera", null, { full: true });
  });
  await p.close();
};
await look("prima", "1526", olga);
await look("prima-operatore", "1526", oreste);
await stop();
await serve();
await look("dopo", "1526", olga);
await look("dopo", "390", olga);
await look("dopo-operatore", "1526", oreste);
say("setup:", await call("GET", "/setup"));
// They look for what is missing, then delete the examples.
{
  const p = await person("d-elimina", "1526", { session: olga?.token, film: true });
  const { page } = p;
  const dialog = () => page.locator("dialog[open]").last();
  await p.step("finds the site without a notice", async () => {
    await page.goto("/admin/#/overview");
    await ready(page);
    const privacy = card(page).getByRole("link", { name: "Collega l'informativa privacy" });
    if (await privacy.count()) {
      await p.press("Collega l'informativa privacy", privacy, { then: () => dialog().waitFor() });
      await page.waitForTimeout(700);
      await p.shot("01-privacy");
      say("the window:", (await text(dialog())).slice(0, 200));
      await page.keyboard.press("Escape");
      await go(page, "overview");
    }
    await p.press("Elimina gli esempi", main(page).getByRole("button", { name: "Elimina gli esempi" }), { then: () => dialog().waitFor() });
    await p.shot("02-domanda");
    const t = Date.now();
    await p.press("confirms", dialog().getByRole("button", { name: "Elimina gli esempi" }), { then: () => page.locator("dialog[open]").waitFor({ state: "detached" }) });
    await main(page).locator(".examples-offer").waitFor({ state: "detached" });
    say("deleted in", Date.now() - t, "ms");
    await p.shot("03-dopo");
    await go(page, "widgets");
    await p.shot("04-widget-dopo");
    say("widgets left:", (await call("GET", "/widgets")).map((w) => w.name));
  });
  await call("PATCH", `/widgets/${two.id}`, { theme: { ...(two.theme ?? {}), privacyUrl: `${SITE}/privacy` } }).catch((e) => say("patch", e.message));
  await p.step("all done", async () => {
    await go(page, "assistants");
    await go(page, "overview");
    await p.shot("05-tutto-fatto");
    say("all done: card", (await card(page).count()) ? await text(card(page)) : "NONE");
  });
  await p.close();
}
await end();
