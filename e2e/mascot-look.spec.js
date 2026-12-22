import { answeringAssistant, expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

// The Mascot style (1.0.55), measured in the browser: a character as the button's picture with its text beside it
// (64 px), its mark in the brand-coloured header (40 px, whole) and beside the answers, the character above the greeting
// (120 px, 96 px on a phone). The pictures are the widget's own, else this installation's (WIDGET_MASCOT_*, set by
// e2e/start-server.mjs at https://images.example.test/mascot-*.svg). The demo page offers the style for any widget
// (?preset=mascot, the page's data-preset), and the widget's own settings back.
const OWN_MARK = "https://images.example.test/own-mark.svg";

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

/** The pictures: a character (tall), a mark (round); the page records which it asked for. */
async function pictures(page) {
  const asked = [];
  await page.route("https://images.example.test/**", (route) => {
    const url = route.request().url();
    asked.push(url);
    const body = /button|welcome/.test(url)
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320"><circle cx="120" cy="100" r="80" fill="#0e6674"/><rect x="40" y="190" width="160" height="130" rx="60" fill="#0e6674"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="#0e6674"/></svg>';
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body });
  });
  return asked;
}

/** What the style is made of, read in the widget's shadow root (a picture's address: its data-src while it is tinted). */
const LOOK = () => {
  const host = document.querySelector("[data-m-ai-a]");
  const root = host.shadowRoot;
  const $ = (sel) => root.querySelector(sel);
  const box = (el) => el && el.getBoundingClientRect();
  const launcher = $(".ga-launcher");
  const picture = launcher?.querySelector(".ga-look-img");
  const avatar = $(".ga-avatar");
  const welcome = $(".ga-welcome-img");
  const panel = $(".ga-panel");
  return {
    preset: host.getAttribute("data-ga-preset"),
    header: host.getAttribute("data-ga-header"),
    launcher: launcher && { capsule: launcher.classList.contains("ga-l-capsule"), picture: picture?.getAttribute("src") ?? null, size: picture ? Math.round(box(picture).width) : null },
    avatar: avatar && { own: avatar.classList.contains("ga-avatar-own"), src: avatar.querySelector("img")?.dataset.src ?? avatar.querySelector("img")?.getAttribute("src") ?? null, width: Math.round(box(avatar).width), height: Math.round(box(avatar).height), disc: getComputedStyle(avatar).backgroundColor, bar: getComputedStyle($(".ga-header")).backgroundColor },
    welcome: welcome && { src: welcome.dataset.src ?? welcome.getAttribute("src"), height: Math.round(box(welcome).height), bottom: Math.round(box(welcome).bottom), greeting: Math.round(box($(".ga-welcome h2")).top) },
    answerIcon: [...root.querySelectorAll(".ga-msg-icon")].pop()?.dataset.src ?? null,
    overflow: panel ? panel.scrollWidth - panel.clientWidth : 0,
  };
};

async function openChat(page) {
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-panel")).toHaveClass(/ga-open/);
  await expect(page.locator(".ga-welcome .ga-suggestion").first()).toBeVisible();
}

test("Mascot: the installation's character on the button with its text, its mark in the brand-coloured header and beside the answers, the character above the greeting", async ({ page }) => {
  const asked = await pictures(page);
  const w = await town.widget(page.request, { preset: "mascot", launcherLabel: "Ask the town" }, { name: "Mascot look" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/demo?widget=${w.id}`);
  await expect(page.locator(".ga-launcher")).toBeVisible();
  await expect.poll(async () => (await page.evaluate(LOOK)).launcher).toMatchObject({ capsule: true, size: 64, picture: expect.stringMatching(/\/mascot-button(-moving)?\.svg$/) });
  await expect(page.getByRole("button", { name: "Ask the town", exact: true })).toBeVisible();
  expect(asked.some((u) => u.endsWith("/mascot-button.svg") || u.endsWith("/mascot-button-moving.svg"))).toBe(true);

  await openChat(page);
  await expect(page.locator(".ga-avatar.ga-avatar-own img")).toHaveAttribute("src", /./);
  await expect.poll(async () => (await page.evaluate(LOOK)).welcome?.height).toBe(120);
  const start = await page.evaluate(LOOK);
  expect(start).toMatchObject({ preset: "mascot", header: "solid", avatar: { own: true, src: "https://images.example.test/mascot-mark.svg", width: 40, height: 40 } });
  // The mark on the disc in the panel's colour (1.0.54), not on the bar in the accent: a mark drawn in the accent stays visible.
  expect(start.avatar.disc).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  expect(start.avatar.disc).not.toBe(start.avatar.bar);
  expect(start.welcome.src).toBe("https://images.example.test/mascot-welcome.svg");
  // Above the greeting, not beside it.
  expect(start.welcome.greeting).toBeGreaterThanOrEqual(start.welcome.bottom);
  expect(start.overflow).toBeLessThanOrEqual(0);

  await page.locator(".ga-welcome .ga-suggestion").first().click();
  await expect(page.locator(".ga-msg-assistant > .ga-actions").first()).toBeVisible();
  expect((await page.evaluate(LOOK)).answerIcon).toBe("https://images.example.test/mascot-mark-small.svg");
});

test("the widget's own pictures win over the installation's; another style shows none of them", async ({ page }) => {
  await pictures(page);
  const own = await town.widget(page.request, { preset: "mascot", headerIconUrl: OWN_MARK, welcomeStyle: "bubble" }, { name: "Mascot own mark" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/demo?widget=${own.id}`);
  await openChat(page);
  await expect(page.locator(".ga-avatar.ga-avatar-own img")).toHaveAttribute("src", /./);
  const mine = await page.evaluate(LOOK);
  expect(mine.avatar.src).toBe(OWN_MARK);
  // The start it chose (the greeting as a message) stays: no picture above it.
  expect(mine.welcome).toBeNull();

  const plain = await town.widget(page.request, { preset: "institutional" }, { name: "Institutional, no mascot" });
  await page.goto(`/demo?widget=${plain.id}`);
  await openChat(page);
  const other = await page.evaluate(LOOK);
  expect(other.preset).toBe("institutional");
  expect(other.launcher.picture ?? "").not.toMatch(/mascot/);
  expect(other.avatar.own).toBe(false);
  expect(other.welcome).toBeNull();
});

test("the demo page's look switch asks any widget for the Mascot style, and back to its own settings", async ({ page }) => {
  await pictures(page);
  const w = await town.widget(page.request, {}, { name: "Look switch" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/demo?widget=${w.id}`);
  const bar = page.locator("#looks");
  await expect(bar).toBeVisible();
  await expect(bar.locator("a[aria-current=true]")).toHaveText("As set");
  // The host carries the design once the chat UI has drawn it (on opening).
  await openChat(page);
  expect(await page.evaluate(LOOK)).toMatchObject({ preset: "default", welcome: null });

  await bar.getByRole("link", { name: "Mascot" }).click();
  await expect(page).toHaveURL(/[?&]preset=mascot(&|$)/);
  await expect(page).toHaveURL(new RegExp(`[?&]widget=${w.id}(&|$)`));
  await expect(bar.locator("a[aria-current=true]")).toHaveText("Mascot");
  await expect.poll(async () => (await page.evaluate(LOOK)).launcher).toMatchObject({ capsule: true, size: 64, picture: expect.stringMatching(/\/mascot-button(-moving)?\.svg$/) });
  await openChat(page);
  await expect.poll(async () => (await page.evaluate(LOOK)).welcome?.height).toBe(Math.round(Math.min(120, Math.max(72, 768 * 0.16))));
  expect(await page.evaluate(LOOK)).toMatchObject({ preset: "mascot", header: "solid", avatar: { own: true, src: "https://images.example.test/mascot-mark.svg" } });

  await bar.getByRole("link", { name: "As set" }).click();
  await expect(page).not.toHaveURL(/preset=/);
  await openChat(page);
  expect(await page.evaluate(LOOK)).toMatchObject({ preset: "default", welcome: null });
});

test("on a phone with large text (390 px at 125 %) the character is 96 px above the greeting, nothing wider than the screen", async ({ page }) => {
  await pictures(page);
  const w = await town.widget(page.request, { preset: "mascot", launcherLabel: "Ask the town" }, { name: "Mascot phone" });
  await page.setViewportSize({ width: 312, height: 675 });
  await page.goto(`/demo?widget=${w.id}&preset=mascot`);
  await expect(page.locator(".ga-launcher")).toBeVisible();
  // The page and its look switch fit the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(312);
  const launcher = await page.locator(".ga-launcher").boundingBox();
  expect(launcher.x + launcher.width).toBeLessThanOrEqual(312);
  await openChat(page);
  await expect.poll(async () => (await page.evaluate(LOOK)).welcome?.height).toBe(96);
  const look = await page.evaluate(LOOK);
  expect(look.welcome.greeting).toBeGreaterThanOrEqual(look.welcome.bottom);
  expect(look.overflow).toBeLessThanOrEqual(0);
  expect(look.avatar).toMatchObject({ own: true, width: 40, height: 40 });
});

test("the console: Style → Mascot starts on the welcome page; back to another style, the start it had is put back and saved", async ({ page, request }) => {
  await pictures(page);
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const w = await town.widget(request, { preset: "institutional", welcomeStyle: "bubble" }, { name: "Mascot console" });
  const theme = async () => (await (await request.get(`/v1/admin/widgets/${w.id}`, { headers })).json()).theme;
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Mascot console" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]").last();
  await openCategory(page, "Appearance");
  const style = form.locator('[name="theme.preset"]');
  const start = form.locator('[name="theme.welcomeStyle"]');
  await expect(start).toHaveValue("bubble");
  // The installation has a welcome picture (start-server.mjs): Mascot shows it on the welcome page.
  await style.selectOption("mascot");
  await expect(start).toHaveValue("hero");
  await style.selectOption("default");
  await expect(start).toHaveValue("bubble");
  // A start chosen by hand while Mascot is on stays when the style changes.
  await style.selectOption("mascot");
  await start.selectOption("bubble");
  await start.selectOption("hero");
  await style.selectOption("default");
  await expect(start).toHaveValue("hero");
  await start.selectOption("bubble");
  await form.getByRole("button", { name: "Save" }).click();
  // Saved (the style changed from institutional), with the start the widget had.
  await expect.poll(async () => (await theme()).preset ?? "default").toBe("default");
  expect((await theme()).welcomeStyle).toBe("bubble");
});
