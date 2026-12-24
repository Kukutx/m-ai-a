// Throw-away: what the Help panel does in the classic console, told line by line (REV …).
import { mkdirSync } from "node:fs";
import { adminKeyForm, expect, openPage, seed, signInAs, test, title } from "./helpers.js";
const say = (...x) => console.log("REV", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
mkdirSync("shots", { recursive: true });
const ask = async (page, q) => { const b = page.locator("#help-q"); await b.fill(q); await b.press("Enter"); await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0); };
const storage = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href, document.cookie]));
const side = (page) => page.evaluate(() => [document.documentElement.dataset.side ?? "open", Math.round(document.querySelector(".side-col").getBoundingClientRect().width), localStorage.getItem("m-ai-a-admin-side")]);
const openHelp = (page) => page.locator(".side .help-open").click();

test("1 look questions of an agent on a page they open", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "agent", { lang: "it" });
  await openPage(page, "hours");
  say("agent sees on hours:", (await page.locator("section.page").innerText()).replace(/\s+/g, " ").slice(0, 400));
  await openHelp(page);
  await ask(page, "siamo aperti sabato?");
  say("answer:", (await page.locator(".help-turn").last().innerText()).replace(/\s+/g, " "));
  await page.screenshot({ path: "shots/orari-agente.png" });
  await openPage(page, "widgets");
  say("agent on widgets sees Embed:", await page.locator("section.page:not(.pending)").getByText("Incorpora", { exact: true }).count());
  await ask(page, "dove vedo il codice della chat");
  say("answer:", (await page.locator(".help-turn").last().innerText()).replace(/\s+/g, " "));
});

test("2 a heading of the provider's guide", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  await openHelp(page);
  for (const q of ["Come si apre", "Clienti"]) { await ask(page, q); say(q, "→", (await page.locator(".help-turn").last().innerText()).replace(/\s+/g, " ")); }
  await page.screenshot({ path: "shots/ruolo-vuoto.png" });
});

test("3 the menu that folds", async ({ page, context }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await signInAs(page, "admin", { lang: "it" });
  say("before", await side(page));
  const h = async () => page.evaluate(() => Math.round(document.querySelector("#page-title").getBoundingClientRect().top));
  const y0 = await h();
  await openHelp(page); await page.waitForTimeout(400);
  say("help open", await side(page), "title moved down by", (await h()) - y0);
  await page.locator(".side-fold").click(); await page.waitForTimeout(400);
  say("opened by the person", await side(page));
  await page.setViewportSize({ width: 1396, height: 800 }); await page.waitForTimeout(500);
  say("window 4 px narrower", await side(page));
  await page.setViewportSize({ width: 1396, height: 700 }); await page.waitForTimeout(500);
  say("window lower", await side(page));
  await page.locator(".help-close").click(); await page.waitForTimeout(400);
  say("help closed", await side(page));
  await openHelp(page); await page.waitForTimeout(400);
  await page.reload(); await expect(title(page)).toBeVisible(); await page.waitForTimeout(400);
  say("reloaded with help open", await side(page), "panel", await page.locator(".help-panel").count());
  await openHelp(page); await page.waitForTimeout(300);
  const other = await context.newPage(); await other.goto("/admin/"); 
  say("another tab's storage", await other.evaluate(() => localStorage.getItem("m-ai-a-admin-side"))); await other.close();
  await page.setViewportSize({ width: 1800, height: 800 }); await page.waitForTimeout(500);
  say("wide window, help open", await side(page));
  await page.setViewportSize({ width: 850, height: 800 }); await page.waitForTimeout(500);
  await page.locator(".help-close").click(); await page.setViewportSize({ width: 1400, height: 800 }); await page.waitForTimeout(500);
  say("closed while narrow, then wide", await side(page));
  await page.locator(".side-fold").click(); await page.waitForTimeout(400);
  say("folded by the person", await side(page));
  await openHelp(page); await page.waitForTimeout(300); await page.locator(".help-close").click(); await page.waitForTimeout(400);
  say("help opened and closed on a folded menu", await side(page));
  await page.reload(); await expect(title(page)).toBeVisible(); say("reload", await side(page));
});

test("4 sign out, somebody else in the same tab", async ({ page }) => {
  const SECRET = "zqxsegreto come aggiungo un collega";
  const seen = []; page.on("request", (r) => { if (decodeURIComponent(r.url()).includes("zqxsegreto")) seen.push(r.url()); });
  await page.goto("/admin/");
  await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "it")); await page.reload();
  const enter = async (key) => { const f = await adminKeyForm(page); await f.locator("input").fill(key); await f.locator('button[type="submit"]').click(); await expect(title(page)).toBeVisible(); };
  const admin = seed().adminKey;
  await enter(admin);
  await openHelp(page); await ask(page, SECRET); await expect(page.locator(".help-turn")).toHaveCount(1);
  say("storage holds the question:", (await storage(page)).includes("zqxsegreto"), "in an address:", seen.length);
  // An answer on its way while signing out.
  let free; const gate = new Promise((r) => (free = r));
  await page.route("**/help/ask", async (route) => { await gate; await route.continue().catch(() => {}); });
  await page.locator("#help-q").fill("zqxsegreto seconda"); await page.locator("#help-q").press("Enter");
  await page.locator("details.account summary").click(); await page.getByRole("button", { name: "Esci" }).click();
  await expect(page.locator(".login")).toBeVisible();
  say("after sign out: panel", await page.locator(".help-panel").count(), "text", (await page.content()).includes("zqxsegreto"), "storage", (await storage(page)).includes("zqxsegreto"));
  await enter(admin); free(); await page.waitForTimeout(800); await page.unroute("**/help/ask");
  await openHelp(page); await page.waitForTimeout(500);
  say("next person: turns", await page.locator(".help-turn").count(), "text", (await page.content()).includes("zqxsegreto"), "new button hidden", await page.locator(".help-new").isHidden());
  // A session that ends by itself with the conversation open.
  await ask(page, SECRET);
  await page.route("**/v1/admin/**", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }));
  await page.locator("#help-q").fill("altra"); await page.locator("#help-q").press("Enter"); await page.waitForTimeout(1200);
  await page.screenshot({ path: "shots/sessione-finita.png" });
  say("session ended by itself: text", (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 500));
  await page.unroute("**/v1/admin/**");
});

test("5 the notice of a version", async ({ page }) => {
  const notes = { version: "9.9.9", sections: [{ heading: "Novità", items: ["**Prova.** Una riga."] }] };
  await page.route("**/v1/admin/me/whats-new", (r) => r.fulfill({ json: { version: "9.9.9", current: notes, unseen: [notes] } }));
  for (const role of ["admin", "agent", "viewer", "editor"]) { await page.unrouteAll(); await page.route("**/v1/admin/me/whats-new", (r) => r.fulfill({ json: { version: "9.9.9", current: notes, unseen: [notes] } })); await signInAs(page, role, { lang: "it" }); await page.goto("/admin/"); await page.waitForTimeout(900); say("notice", role, page.url().split("#")[1] ?? "(no page in the address)", await page.locator(".whats-new").count()); }
});
