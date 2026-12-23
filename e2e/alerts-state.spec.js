// What administrators see of the alerts with the console closed (1.0.56): in «Utenti e accesso» one line for each person
// who may answer requests, and in the Overview's «Da controllare» one line when a request would be heard by nobody. The
// server's part is in apps/server/test/alertsState.test.ts; here its answers are given, so no other test changes them.
import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const person = async (request, name, role) => {
  const res = await request.post("/v1/admin/users", { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { email: `${name.split(" ")[0].toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`, name, role } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).id;
};
/** The list of people as the server gives it, with `alertsOn` for those of `state` and for nobody else. */
const alertsAre = (page, state) =>
  page.route(/\/v1\/admin\/users$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const people = (await response.json()).map(({ alertsOn: _, ...u }) => (u.id in state ? { ...u, alertsOn: state[u.id] } : u));
    return route.fulfill({ response, json: people });
  });

test("Team says of each person who may answer whether alerts are on; on a laptop and on a phone with larger text", async ({ page, request }) => {
  const [on, off, viewer] = [await person(request, "Ada Example", "agent"), await person(request, "Bruno Example", "agent"), await person(request, "Vera Example", "viewer")];
  await alertsAre(page, { [on]: true, [off]: false });
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  await openPage(page, "team");
  const status = (id) => page.locator(`section.page:not(.pending) tr[data-user="${id}"] td[data-label="Stato"]`);
  await expect(status(on)).toContainText("Avvisi con la console chiusa: attivi");
  await expect(status(off)).toContainText("Avvisi con la console chiusa: non attivi");
  await expect(status(viewer)).toContainText("invitato");
  await expect(status(viewer)).not.toContainText("Avvisi");
  await expectAccessible(page, { include: `tr[data-user="${on}"]` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "20px"));
  await openRow(page.locator(`section.page:not(.pending) tr[data-user="${on}"]`));
  await expect(status(on)).toContainText("Avvisi con la console chiusa: attivi");
  await expect(status(on)).toBeVisible();
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, "page wider than the screen").toBeLessThanOrEqual(width);
});

test("the Overview says that nobody would be told of a request, and opens the people; nothing when somebody would", async ({ page }) => {
  let nobody = true;
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const response = await route.fetch();
    const o = await response.json();
    return route.fulfill({ response, json: { ...o, attention: { ...o.attention, nobodyAlerted: nobody } } });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "overview");
  const line = page.locator("section.page:not(.pending) ul.attention li", { hasText: "Con la console chiusa nessuno riceve avvisi di nuove richieste" });
  await expect(line).toHaveCount(1);
  await expect(line).toContainText("Chi risponde può attivarli dal proprio dispositivo");
  // What to do is read whole on a phone with larger text too.
  const { width, height } = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "20px"));
  const [whole, shown] = await line.locator(".clamp").evaluate((el) => [el.scrollHeight, el.clientHeight]);
  expect(whole, "the advice is cut").toBeLessThanOrEqual(shown);
  await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  await page.setViewportSize({ width, height });
  await line.getByRole("link").click();
  await expect(page).toHaveURL(/#\/team$/);
  nobody = false;
  await openPage(page, "overview");
  await expect(page.locator("section.page:not(.pending) h2", { hasText: "Da controllare" })).toBeVisible();
  await expect(line).toHaveCount(0);
});
