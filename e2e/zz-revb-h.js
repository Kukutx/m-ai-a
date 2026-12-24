// (d) again, as a customer really is: people who sign in with their own accounts, both sites with their privacy notice;
// then one site without it. Before and after the upgrade, for each role.
import { SITE, call, card, classicIn, db, end, go, install, main, neighbours, person, ports, ready, say, serve, session, sleep, stop } from "./zz-revb-lib.js";
const FROM = process.env.M2_FROM_DIR;
const text = async (l) => ((await l.innerText().catch(() => "")) || "").replace(/\s*\n\s*/g, " | ").slice(0, 900);
await neighbours();
await install({ dir: FROM });
await serve({ dir: FROM });
await call("PUT", "/settings/installation", { language: "it", organization: "Comune di Esempio" });
const src = await call("POST", "/sources", { name: "comune.example", type: "website", url: SITE, maxPages: 50, syncIntervalHours: 168 });
const make = async (name, sites) => {
  const a = await call("POST", "/assistants", { name, sourceIds: [src.id], greeting: "Buongiorno, come posso aiutarti?", mainLanguage: "it", disclaimer: "Risponde un assistente di intelligenza artificiale: può sbagliare.", handoff: { enabled: true, message: "Passo la richiesta a un operatore.", url: null, label: null } });
  const w = await call("POST", "/widgets", { assistantId: a.id, name, allowedOrigins: sites, defaultLocale: "it", theme: { privacyUrl: `${SITE}/privacy` } });
  return w.widget ?? w;
};
const one = await make("Sportello del cittadino", ["https://www.comune.example", "https://assistant.example.org"]);
const two = await make("Biblioteca", ["https://biblioteca.comune.example"]);
await call("POST", "/model-connections", { name: "Modello di prova", provider: "openai-compatible", baseUrl: `http://127.0.0.1:${ports.model}/v1`, model: "modello-prova", apiKey: "non-un-segreto-0123456789", aliases: ["standard", "fast"] });
const who = {};
for (const [role, name] of [["owner", "Olga Prova"], ["editor", "Elia Prova"], ["viewer", "Vera Prova"], ["agent", "Oreste Prova"]]) who[role] = await session(role, name);
await sleep(5000);
{
  const p = await person("h-visitatore", "1366");
  for (let i = 0; i < 3; i++) {
    await p.step("asks", async () => {
      await p.page.goto(`/demo?widget=${one.id}&locale=it`);
      await p.page.waitForTimeout(1200);
      const launcher = p.page.locator(".ga-launcher").first();
      if ((await launcher.getAttribute("aria-expanded")) !== "true") await launcher.click();
      const box = p.page.getByRole("textbox").last();
      await box.fill("Quando è aperto l'anagrafe?");
      await box.press("Enter");
      await p.page.locator(".ga-msg-assistant").last().waitFor();
      await p.page.waitForTimeout(1200);
    });
    await p.page.context().clearCookies();
    await p.page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
  }
  await p.close();
}
await db((sql) => sql.unsafe(`INSERT INTO conversations SELECT (jsonb_populate_record(t, jsonb_build_object('id', left(t.id, 6) || md5(t.id || n), 'created_at', t.created_at - n * interval '9 hours', 'updated_at', t.created_at - n * interval '9 hours'))).* FROM conversations t, generate_series(1, 160) n`)).catch((e) => say("! months:", e.message));
const look = async (tag, role, view, both = false) => {
  const p = await person(`h-${tag}-${role}`, view, { session: who[role].token, cookie: who[role].cookie });
  const { page } = p;
  await p.step("classic", async () => {
    await page.goto("/admin/#/overview");
    await ready(page);
    await p.shot("01-panoramica");
    const k = await main(page).locator(".kpi").first().boundingBox();
    const c = card(page);
    say(`${tag} ${role} ${view}: first figure at y ${Math.round(k.y)} of ${page.viewportSize().height}; card`, (await c.count()) ? await text(c) : "NONE", "| links", (await c.count()) ? await c.locator("a,button").allInnerTexts() : []);
  });
  if (both)
    await p.step("new", async () => {
      await page.goto("/console/overview");
      await page.locator("main .tile-grid").waitFor();
      await page.waitForTimeout(2000);
      await p.shot("11-nuova");
      const y = await page.locator("main .tile-grid").boundingBox();
      say(`${tag} ${role} ${view} new: first figure at y ${Math.round(y.y)} of ${page.viewportSize().height}`);
      await p.seen("opening");
    });
  await p.close();
};
const round = async (tag) => {
  await look(tag, "owner", "1526", true);
  await look(tag, "owner", "390", true);
  await look(tag, "editor", "1526");
  await look(tag, "viewer", "1526");
};
await round("prima");
await stop();
await serve();
await round("dopo");
say("setup:", (await call("GET", "/setup")).steps.map((s) => `${s.id} ${s.done}`));
// The library's site has its notice in the page's own foot: no link in the chat, on purpose.
await call("PATCH", `/widgets/${two.id}`, { theme: { ...(two.theme ?? {}), privacyUrl: null } }).catch((e) => say("patch", e.message));
await round("senza-link");
await look("senza-link", "owner", "1366");
await look("senza-link", "viewer", "390");
{
  const p = await person("h-tienili", "1526", { session: who.owner.token, film: true });
  await p.step("keeps", async () => {
    await p.page.goto("/admin/#/overview");
    await ready(p.page);
    await p.press("Tienili", main(p.page).getByRole("button", { name: "Tienili" }));
    await p.page.waitForTimeout(1000);
    await p.shot("01-dopo");
    say("after Tienili: card", (await card(p.page).count()) ? await text(card(p.page)) : "NONE", "| any way to put the card away:", await card(p.page).locator("button").allInnerTexts());
  });
  await p.close();
}
await end();
