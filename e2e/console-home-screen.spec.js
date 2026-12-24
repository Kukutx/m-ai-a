// The console on a phone's Home screen (1.0.60): the browser finds a manifest and icons it accepts, with the
// organization's name; opened from there it starts on the requests for who answers them; on an iPhone, where a browser
// gives no notifications, the alerts panel says how to add it. The icons' drawing: apps/server/test/consoleApp.test.ts.
// Only a real phone shows the icon on its Home screen and the notifications that arrive there.
import { clearSignInLimits, expect, expectAccessible, seed, signInAs, test, title } from "./helpers.js";
import { readManifest } from "./manifest.js";

// The full Chromium: the headless shell knows nothing of installing.
test.use({ channel: "chromium" });

test.beforeEach(() => clearSignInLimits());

const NAME = "Ente di Esempio";
const settings = (request, brand) => request.patch("/v1/admin/settings", { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { brand } });

test("the browser can add the console as an app, with the organization's name", async ({ page, request }) => {
  expect((await settings(request, { name: NAME })).status()).toBe(200);
  try {
    // Before anyone signs in, as a phone finds it.
    await page.goto("/admin/");
    const { manifest, errors } = await readManifest(page);
    expect(errors).toEqual([]);
    expect(manifest).toMatchObject({ name: NAME, display: "standalone", start_url: "/admin/#/app" });
    const icon = page.locator('link[rel="apple-touch-icon"]');
    const size = await icon.evaluate(async (link) => {
      const img = new Image();
      img.src = link.href;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    });
    expect(size).toEqual([180, 180]);
  } finally {
    expect((await settings(request, { name: null })).status()).toBe(200);
  }
});

test("opened from there, it starts on the requests for who answers them", async ({ page }) => {
  await signInAs(page, "agent");
  await page.goto("about:blank");
  await page.goto("/admin/#/app");
  await expect(page).toHaveURL(/#\/inbox$/);
  await expect(page.locator('section.page:not(.pending)[data-route="#/inbox"]')).toBeVisible();
});

test("and on the first page for who does not", async ({ page }) => {
  await signInAs(page, "analyst");
  await page.goto("about:blank");
  await page.goto("/admin/#/app");
  await expect(page).toHaveURL(/#\/overview$/);
  await expect(title(page)).toBeVisible();
});

test("signing in there, with a password, goes on to the requests", async ({ page, request, baseURL }) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const [email, password] = [`home-${Date.now()}@example.com`, "una frase lunga per la prova 42"];
  const user = await (await request.post("/v1/admin/users", { headers, data: { email, name: "Ada Example", role: "agent" } })).json();
  const link = await (await request.post(`/v1/admin/users/${user.id}/password-link`, { headers, data: { purpose: "invite", send: false } })).json();
  const token = new URL(link.url.replace("#/", "")).searchParams.get("token");
  expect((await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password } })).status()).toBe(200);
  // As the icon opens it the first time: nobody is signed in.
  await page.goto("/admin/#/app");
  await page.locator(".login input[type=email]").first().fill(email);
  await page.locator('.login input[autocomplete="current-password"]').fill(password);
  await page.locator(".login form").first().locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/#\/inbox$/);
  await expect(page.locator('section.page:not(.pending)[data-route="#/inbox"]')).toBeVisible();
});

test.describe("on an iPhone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  });

  test("the alerts panel says the two steps instead of a button that cannot work", async ({ page }) => {
    // As in Safari there, outside the Home screen.
    await page.addInitScript(() => delete window.Notification);
    await signInAs(page, "agent", { lang: "it" });
    await page.goto("/admin/#/inbox");
    await page.locator("section.page:not(.pending) .ib-bell").click();
    const panel = page.getByRole("dialog").locator(".alerts-panel");
    await expect(panel.getByRole("listitem")).toHaveText(["Tocca Condividi nel browser (può essere dietro «···»).", "Scegli «Aggiungi alla schermata Home»."]);
    await expect(panel).not.toContainText("Questo browser non può mostrare notifiche");
    await expect(panel.getByRole("button")).toHaveCount(0);
    await expectAccessible(page, { include: "dialog[open]" });
    // The same in My account.
    await page.keyboard.press("Escape");
    await page.goto("/admin/#/account");
    await expect(page.locator("section.page:not(.pending) .alerts-panel").getByRole("listitem")).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
