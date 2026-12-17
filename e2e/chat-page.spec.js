// The chat page (1.0.55): a widget's chat as a page of its own at /c/{widget}, on the chat page's own host (here
// 127.0.0.1, CHAT_PAGE_URL in start-server.mjs; the console is on localhost). Opened directly it works as the widget
// does; a site among the widget's allowed websites frames it and chats in it; any other site's frame is refused by the
// browser; the console's address sends people to the page's host; the console turns it on and gives its address.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, answeringAssistant, expect, openPage, seed, signIn, test } from "./helpers.js";

const PORT = process.env.E2E_PORT ?? 8788;
const PAGE = `http://127.0.0.1:${PORT}`;
const MAIN = `http://localhost:${PORT}`;
const ALLOWED = "http://intranet.example.test";
const REFUSED = "http://elsewhere.example.test";
const Q = "How do I renew my identity card?";

/** A screenshot for the look review, where E2E_SHOTS says (none otherwise). */
async function shot(page, name) {
  if (!process.env.E2E_SHOTS) return;
  mkdirSync(process.env.E2E_SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}.png`) });
}

/** A page of `origin` that frames the chat page, as an intranet or a content system would. */
const hostPage = (page, origin, widgetId) =>
  page.route(`${origin}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Intranet</title><style>body{margin:0;font:16px system-ui;display:grid;grid-template-columns:1fr 400px;height:100vh}` +
        `main{padding:24px}iframe{border:0;border-left:1px solid #ccc;width:400px;height:100%}</style></head><body><main><h1>Services</h1><p>Our forms and offices.</p></main>` +
        `<iframe src="${PAGE}/c/${widgetId}" title="Assistant"></iframe></body></html>`,
    }),
  );

let town;
let widget;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
  widget = await town.widget(request, undefined, { allowedOrigins: [ALLOWED], features: { chatPage: true } });
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

// The framing sites here are stubs that Chromium counts as public, and the chat page is on 127.0.0.1: its local network
// checks would block both frames before the server answers. Live, the sites and the chat page's host are both public,
// so these checks never apply; without them, what refuses a frame here is the page's own frame-ancestors, as live.
test.use({
  viewport: { width: 1366, height: 768 },
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: ["--disable-features=LocalNetworkAccessChecks"] },
});

test("opened directly, the chat fills the page and answers", async ({ page }) => {
  await page.goto(`${PAGE}/c/${widget.id}`);
  await expect(page).toHaveTitle("Town assistant");
  const panel = page.locator(".ga-panel.ga-inline");
  await expect(panel).toBeVisible();
  // On a laptop a column of readable width (52rem) in the middle, the window's whole height, square, without the inline
  // frame's border; nothing scrolls sideways.
  const box = await panel.boundingBox();
  expect(box).toMatchObject({ x: (1366 - 832) / 2, y: 0, width: 832, height: 768 });
  expect(await panel.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // No button: the chat is open, and has no × to close it.
  await expect(page.locator(".ga-launcher")).toHaveCount(0);
  await shot(page, "laptop-1366-start");
  await page.getByRole("button", { name: Q }).click();
  await expect(page.locator(".ga-msg").last()).toContainText("book an appointment", { timeout: 20_000 });
  await expect(page.getByRole("textbox").last()).toBeInViewport();
  await shot(page, "laptop-1366-answer");
});

test("the console's address sends people to the page's own host", async ({ page }) => {
  await page.goto(`${MAIN}/c/${widget.id}`);
  await expect(page).toHaveURL(`${PAGE}/c/${widget.id}`);
  await expect(page.locator(".ga-panel.ga-inline")).toBeVisible();
});

test("an allowed website frames it, and the chat works inside the frame", async ({ page }) => {
  await hostPage(page, ALLOWED, widget.id);
  await page.goto(`${ALLOWED}/services`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator(".ga-panel.ga-inline")).toBeVisible();
  await frame.getByRole("button", { name: Q }).click();
  await expect(frame.locator(".ga-msg").last()).toContainText("book an appointment", { timeout: 20_000 });
  await shot(page, "laptop-1366-framed-allowed");
});

test("any other website's frame is refused by the browser: nothing of the chat loads there", async ({ page }) => {
  allowConsoleError(page, /frame-ancestors/);
  const loads = [];
  const said = [];
  page.on("request", (r) => r.url().includes("/widget/loader.js") && loads.push(r.url()));
  page.on("console", (m) => said.push(m.text()));
  await hostPage(page, REFUSED, widget.id);
  // The server answers the frame, with the allowed websites only; the browser then refuses to show it, and says why.
  const answered = page.waitForResponse(`${PAGE}/c/${widget.id}`);
  await page.goto(`${REFUSED}/services`);
  const res = await answered;
  expect(res.status()).toBe(200);
  expect(res.headers()["content-security-policy"]).toMatch(new RegExp(`; frame-ancestors ${ALLOWED.replaceAll(".", "\\.")}$`));
  const child = () => page.frames().find((f) => f !== page.mainFrame());
  await expect.poll(() => child()?.url() ?? "").toMatch(/^chrome-error:/);
  await expect.poll(() => said.some((m) => m.includes("frame-ancestors"))).toBe(true);
  await expect(page.frameLocator("iframe").locator(".ga-panel")).toHaveCount(0);
  expect(loads).toEqual([]);
  await shot(page, "laptop-1366-framed-refused");
});

test("a widget without its chat page has none: the address says the chat is not available", async ({ page, request }) => {
  allowConsoleError(page, /status of 404/);
  const off = await town.widget(request, undefined, { allowedOrigins: [ALLOWED] });
  const r = await page.goto(`${PAGE}/c/${off.id}`);
  expect(r.status()).toBe(404);
  await expect(page.getByText("This chat is not available.")).toBeVisible();
  // Nothing else of the server answers on the page's host: not the console, not the API.
  expect((await page.request.get(`${PAGE}/admin/`)).status()).toBe(404);
  expect((await page.request.get(`${PAGE}/v1/widgets/${widget.id}/config`)).status()).toBe(404);
});

test("the console turns it on and gives its address, with Copy and Open", async ({ page, request }) => {
  const w = await town.widget(request, undefined, { name: "Chat page e2e", allowedOrigins: [ALLOWED] });
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator(`tr[data-widget="${w.id}"]`).getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: /^Edit / });
  await dialog.getByRole("tablist", { name: "Settings categories" }).getByRole("tab", { name: /^Embed code/ }).click();
  const box = dialog.getByRole("checkbox", { name: "Chat page" });
  await expect(box).not.toBeChecked();
  await box.check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  // The readiness check opens after a save while something blocks the widget (here: no model): closed to go on.
  await page.getByRole("dialog", { name: /^Readiness of / }).getByRole("button", { name: "Close" }).first().click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const saved = await request.get(`/v1/admin/widgets/${w.id}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
  expect((await saved.json()).features.chatPage).toBe(true);
  await page.locator(`tr[data-widget="${w.id}"]`).getByRole("button", { name: "Edit" }).click();
  await dialog.getByRole("tablist", { name: "Settings categories" }).getByRole("tab", { name: /^Embed code/ }).click();
  await expect(dialog.getByRole("checkbox", { name: "Chat page" })).toBeChecked();
  await expect(dialog.locator(".sf-chat-page pre")).toHaveText(`${PAGE}/c/${w.id}`);
  await expect(dialog.locator(".sf-chat-page")).toContainText("Your allowed websites can also show it in a frame.");
  await expect(dialog.locator(".sf-chat-page").getByRole("link", { name: "Open" })).toHaveAttribute("href", `${PAGE}/c/${w.id}`);
  await dialog.locator(".sf-chat-page").scrollIntoViewIfNeeded();
  await shot(page, "laptop-1366-console-embed");
});
