import { allowConsoleError, expect, seed, test } from "./helpers.js";

// The visitor's identity (1.0.55): the session names an anonymous visitor by a tag of the browser's id, never the id
// itself; tabs of one browser share the session kept there, and the server refusing the session one tab still holds
// leaves the one another tab keeps in place.

const QUESTION = "How do I add the assistant to my website?";
const key = (name) => `m-ai-a:${seed().widgetId}:${name}`;
const stored = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key("session"));
const startsSession = (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/v1/sessions";

async function openChat(page) {
  await page.goto(`/demo?widget=${seed().widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  return panel;
}

async function ask(panel, answers) {
  const input = panel.getByRole("textbox");
  await input.fill(QUESTION);
  await input.press("Enter");
  await expect(panel.locator(".ga-msg-assistant")).toHaveCount(answers, { timeout: 15_000 });
  await expect(panel.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });
  await expect(panel.getByRole("button", { name: "Interrompi la risposta" })).toHaveCount(0, { timeout: 20_000 });
}

test("the session names the visitor by a tag, and a session refused in one tab leaves the one another tab keeps", async ({ page }) => {
  const a = await openChat(page);
  await ask(a, 1);
  const anon = await page.evaluate((k) => localStorage.getItem(k), key("anon"));
  const first = await stored(page);
  expect(anon).toBeTruthy();
  expect(first.subject.id).toMatch(/^anon:[0-9a-f]{32}$/);
  expect(first.subject.id).not.toContain(anon);

  // The kept session is about to end when a second tab opens: that tab starts the next one and keeps it, while the
  // first tab still holds the earlier one. (Two sessions of one visitor started in the same second are one token.)
  const { iat } = JSON.parse(Buffer.from(first.token.split(".")[1], "base64url").toString());
  await expect.poll(() => Math.floor(Date.now() / 1000), { timeout: 3_000 }).toBeGreaterThan(iat);
  await page.evaluate(([k, s]) => localStorage.setItem(k, JSON.stringify({ ...s, expiresAt: new Date(Date.now() + 30_000).toISOString() })), [key("session"), first]);
  const second = await page.context().newPage();
  const minted = second.waitForResponse(startsSession);
  await openChat(second);
  expect((await minted).status()).toBe(201);
  await expect.poll(async () => (await stored(second))?.token).not.toBe(first.token);
  const kept = await stored(second);
  expect(kept.subject.id).toBe(first.subject.id);

  // The server now refuses the first tab's session (it ended there). That tab goes on with the session the other one
  // keeps: no new one, and the kept one stays for every tab.
  allowConsoleError(page, /status of 401/);
  const origin = new URL(page.url()).origin;
  await page.route("**/v1/**", (route) =>
    route.request().headers().authorization === `Bearer ${first.token}`
      ? route.fulfill({ status: 401, contentType: "application/json", headers: { "access-control-allow-origin": origin }, body: JSON.stringify({ error: { code: "unauthorized", message: "session expired" } }) })
      : route.fallback(),
  );
  const started = [];
  page.on("request", (r) => r.method() === "POST" && new URL(r.url()).pathname === "/v1/sessions" && started.push(r.url()));
  await ask(a, 2);
  expect(started).toEqual([]);
  expect((await stored(page)).token).toBe(kept.token);
  expect((await stored(second)).token).toBe(kept.token);
  await second.close();
});
