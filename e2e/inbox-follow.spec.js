// The Inbox follows the request open as it happens (1.0.55): what the person writes and a colleague's take-over show at
// once, from the server's stream (GET /v1/admin/conversations/{id}/events) and not at the next read; after a drop it
// opens again from the last event read; without the stream (an older server) it reads every 2.5 s as before.
import { allowConsoleError, expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const TITLE = "Il certificato di residenza è pronto?";
const made = [];

test.afterAll(async () => {
  if (made.length) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(made)}`);
});

/** A person on the test site asking for someone from the office: their chat's id and token. */
async function visitor(page) {
  const v = await page.evaluate(
    async ({ widgetId }) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-inbox-follow-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
      const conv = await post("/v1/conversations", {}, token);
      return { id: conv.id, token };
    },
    { widgetId: seed().widgetId },
  );
  made.push(v.id);
  const at = new Date(Date.now() - 3 * 60_000);
  await withTestDatabase((sql) => sql`UPDATE conversations SET title = ${TITLE}, handoff_at = ${at}, handoff_notified_at = ${at} WHERE id = ${v.id}`);
  return v;
}

/** Taken over by the test's key (as a helpdesk bridge would), so the page opened is drawn once. */
async function keyTakesOver(page, id, name) {
  const res = await page.request.post(`/v1/admin/conversations/${id}/assign`, { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { displayName: name, force: true } });
  expect(res.status(), await res.text()).toBe(200);
}

/** The request open in the Inbox. */
async function openAt(page, id) {
  const hash = `#/inbox?tab=waiting&c=${id}`;
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await expect(shown.locator(".ib-thread")).toBeVisible();
  return shown;
}

/** The request open in the Inbox, taken over by whoever is signed in: its page. */
async function takenOver(page, id) {
  const hash = `#/inbox?tab=waiting&c=${id}`;
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await shown.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
  await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Resolve");
  return shown;
}

/**
 * Milliseconds from the person sending `text` to the open request showing it (null: not within `ms`), measured in
 * the page.
 */
const writes = (page, v, text, ms) =>
  page.evaluate(
    async ({ id, token, text, ms }) => {
      const shown = () => [...document.querySelectorAll("main > section.page:not(.pending) .ib-thread .ib-msg.visitor")].some((m) => m.textContent.includes(text));
      const seen = new Promise((ok) => {
        const watch = new MutationObserver(() => shown() && (watch.disconnect(), ok(performance.now())));
        watch.observe(document.querySelector("main"), { childList: true, subtree: true, characterData: true });
        setTimeout(() => (watch.disconnect(), ok(null)), ms);
      });
      const from = performance.now();
      const res = await fetch(`/v1/conversations/${id}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ content: text }) });
      if (res.status !== 201) return `status ${res.status}`;
      const at = await seen;
      return at === null ? null : Math.round(at - from);
    },
    { id: v.id, token: v.token, text, ms },
  );

test("what the person writes shows at once in the request open, and a colleague's take-over is said at once", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "owner");
  const v = await visitor(page);
  const opened = page.waitForResponse((r) => r.url().includes(`/v1/admin/conversations/${v.id}/events`) && r.status() === 200);
  const shown = await takenOver(page, v.id);
  await opened;
  // Each well before the next read (15 s while the stream is open).
  for (const text of ["Buongiorno, è pronto?", "Lo passo a ritirare oggi.", "Grazie!"]) {
    const ms = await writes(page, v, text, 1500);
    console.log(`shown after ${ms} ms: ${text}`);
    expect(ms, text).not.toBeNull();
    expect(ms, text).toBeLessThan(1000);
  }
  await expect(shown.locator(".ib-thread .ib-msg.visitor")).toHaveCount(3);
  // A colleague takes it over while a reply is being written: said above the conversation at once, not at the list's
  // next refresh (8 s), and what is written stays where it is.
  await shown.locator(".ib-input").fill("Sto controllando, un attimo");
  await keyTakesOver(page, v.id, "Giulia");
  await expect(shown.locator(".notice.warn").getByRole("button", { name: "Show the latest" })).toBeVisible({ timeout: 1500 });
  await expect(shown.locator(".ib-input")).toBeFocused();
  await expect(shown.locator(".ib-input")).toHaveValue("Sto controllando, un attimo");
  await shown.locator(".ib-input").fill("");
});

test("after a drop the request open goes on from the last event read", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "owner");
  const v = await visitor(page);
  await keyTakesOver(page, v.id, "Giulia");
  // Where the server's stream starts now (an opaque position, 1.0.55), read from its first line.
  const last = await page.evaluate(
    async ({ id, key }) => {
      const abort = new AbortController();
      const res = await fetch(`/v1/admin/conversations/${id}/events`, { headers: { authorization: `Bearer ${key}`, accept: "text/event-stream" }, signal: abort.signal });
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      while (!text.includes("\n\n")) text += (await reader.read()).value ?? "";
      abort.abort();
      return /^id: (.+)$/m.exec(text)[1];
    },
    { id: v.id, key: seed().adminKey },
  );
  expect(last).toMatch(/^p1[\w-]{48}$/);
  // The first stream says where it starts and ends at once (a drop); the next ones reach the server.
  const asked = [];
  await page.route(`**/v1/admin/conversations/${v.id}/events`, async (route) => {
    asked.push(route.request().headers()["last-event-id"] ?? null);
    if (asked.length === 1) return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" }, body: `: ready\nid: ${last}\n\n` });
    return route.continue();
  });
  await openAt(page, v.id);
  await expect.poll(() => asked.length, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
  // Opened again from the last position read, the one the drop said.
  expect(asked.slice(0, 2)).toEqual([null, last]);
  const ms = await writes(page, v, "Ci sono ancora?", 1500);
  expect(ms, "shown after the drop").not.toBeNull();
  expect(ms).toBeLessThan(1000);
});

test("a page in the place of the stream (a proxy's) ends nothing: it is asked again and goes on", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "owner");
  const v = await visitor(page);
  await keyTakesOver(page, v.id, "Giulia");
  const pages = [401, 403, 404];
  await page.route(`**/v1/admin/conversations/${v.id}/events`, (route) => {
    const status = pages.shift();
    return status ? route.fulfill({ status, contentType: "text/html", body: "<h1>Try again later</h1>" }) : route.continue();
  });
  allowConsoleError(page, new RegExp(`status of 40[134] .*/v1/admin/conversations/${v.id}/events`));
  const opened = page.waitForResponse((r) => r.url().includes(`/v1/admin/conversations/${v.id}/events`) && r.status() === 200, { timeout: 20_000 });
  await openAt(page, v.id);
  await opened;
  const ms = await writes(page, v, "Mi sentite adesso?", 1500);
  expect(ms, "shown as it is written").not.toBeNull();
  expect(ms).toBeLessThan(1000);
});

test("without the stream (an older server) the request open is read every 2.5 s as before", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "owner");
  const v = await visitor(page);
  await keyTakesOver(page, v.id, "Giulia");
  let asked = 0;
  await page.route(`**/v1/admin/conversations/${v.id}/events`, (route) => {
    asked++;
    return route.fulfill({ status: 404, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: { code: "not_found", message: "not found" } }) });
  });
  allowConsoleError(page, new RegExp(`status of 404 .*/v1/admin/conversations/${v.id}/events`));
  let reads = 0;
  page.on("request", (r) => r.url().includes(`/v1/admin/conversations/${v.id}/messages`) && reads++);
  await openAt(page, v.id);
  // Written after the first read again (2.5 s after opening, either way): the next one comes 2.5 s later.
  await expect.poll(() => reads, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
  const ms = await writes(page, v, "Mi sente qualcuno?", 4500);
  console.log(`without the stream: shown after ${ms} ms`);
  expect(ms, "shown by the 2.5 s read").not.toBeNull();
  // Asked once, not again and again.
  expect(asked).toBe(1);
});
