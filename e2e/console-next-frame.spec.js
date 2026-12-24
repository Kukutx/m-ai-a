// The installation's frame in the new console (preview at /console/, e2e/preview.js; 1.0.55): off, the console is as
// without it; on, a band above the box, the box on the picture as wide as the page less its gutters, a footer after it,
// on a computer; on a phone with the text at 125 % the bar at the top is the band, with no picture and no box. Never on
// the sign-in page. The frame's look is @m-ai-a/tokens/frame.css, the classic console's too.
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { barStates } from "./frame-bar.js";
import { upgradable } from "./upgrade.js";

const origin = `http://localhost:${preview.port}`;
const key = () => seed(preview.state).adminKey;
/** 8 by 8 pixels, generated: a plain colour for the logos, a plain pattern for the picture. */
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAJ0lEQVR4nGO8du+JiADvmw+f0UjGV+8+MmADTG8+fGZgYMAkB1QHALDvOK1flvhXAAAAAElFTkSuQmCC";
const ON = {
  enabled: true,
  background: PICTURE,
  backgroundWidth: 120,
  bandLogo: LOGO,
  bandLogoName: "Example City",
  bandLogo2: LOGO,
  bandLogo2Name: "Example Mark",
  footerText: "A project of",
  footerLogo: LOGO,
  footerLogoName: "Example Foundation",
};
const OFF = { ...Object.fromEntries(Object.keys(ON).map((k) => [k, null])), enabled: false };

const OPENER = /^(Open the menu|Apri il menu)$/;
const SIGN_OUT = /^(Sign out|Esci)$/;
/** The account card of a sign-in with a key: the key's name, then what it is and its role. */
const KEY_ACCOUNT = /(Key|Chiave) ·/;

async function setFrame(request, data) {
  const res = await request.fetch(`${origin}/v1/admin/settings/console-frame`, { method: "PATCH", headers: { authorization: `Bearer ${key()}`, origin }, data });
  expect(res.status(), await res.text()).toBe(200);
}

async function signIn(page) {
  await page.goto(`${origin}/console/overview`);
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The page is no wider than the window: nothing to scroll sideways. */
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const box = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON());

test.beforeEach(() => clearSignInLimits(preview.database));
test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext();
  await setFrame(api, OFF);
  await api.dispose();
});

test("off, the console is as without the frame; on, a band, the box on the picture and a footer, never on the sign-in page", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setFrame(request, OFF);
  await signIn(page);
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-console-frame");
  await expect(page.locator(".cf-band, .cf-foot, .cf-box, .cf-phone-bar")).toHaveCount(0);
  const plain = await box(page, '[data-slot="sidebar-wrapper"]');

  // Loaded again, still signed in: the server's page brings the frame.
  await setFrame(request, ON);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(html).toHaveAttribute("data-console-frame", "app");
  const band = page.locator("header.cf-band");
  await expect(band).toBeVisible();
  await expect(band.getByRole("img", { name: "Example City" })).toBeVisible();
  await expect(band.getByRole("img", { name: "Example Mark" })).toBeVisible();
  // The band carries the organisation's name: the menu does not repeat it.
  await expect(page.locator('[data-slot="sidebar-header"]')).toBeHidden();
  const b = await box(page, "header.cf-band");
  const framed = await box(page, ".cf-box");
  expect(b.top).toBe(0);
  // The box: below the band by the gap, inside the gutters, no wider than the console without the frame (from 1280 px
  // the gutters are 2rem and the gap 1.5rem, frame.css).
  expect(framed.top).toBeCloseTo(b.bottom + 24, 0);
  expect(framed.left).toBeCloseTo(32, 0);
  expect(framed.width).toBeLessThanOrEqual(plain.width);
  expect(await noSideScroll(page)).toBe(true);
  // The menu runs inside the box, from its top.
  const menu = await box(page, '[data-slot="sidebar-container"]');
  expect(menu.left).toBeGreaterThanOrEqual(framed.left);
  expect(menu.top).toBeCloseTo(framed.top + 1, 0);
  // The picture is the page's background around the box.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).toContain("/auth/frame/background");
  // The footer comes after the box: its text and logo, then the version, in the page's flow.
  const foot = page.locator("footer.cf-foot");
  await foot.scrollIntoViewIfNeeded();
  await expect(foot).toContainText("A project of");
  await expect(foot.getByRole("img", { name: "Example Foundation" })).toBeVisible();
  await expect(foot.locator(".cf-foot-meta")).toContainText(/(Version|Versione) \d+\.\d+\.\d+/);
  expect((await box(page, "footer.cf-foot")).top).toBeGreaterThanOrEqual((await box(page, ".cf-box")).bottom);
  // Scrolled into a long page, the menu's column reaches the window's bottom: the box's colour there, not the picture.
  await expect.poll(() => page.evaluate(() => document.querySelector(".cf-box").getBoundingClientRect().bottom + window.scrollY)).toBeGreaterThan(1200);
  await page.evaluate(() => window.scrollTo(0, 200));
  const column = await page.evaluate(() => {
    const menu = document.querySelector('[data-slot="sidebar-container"]').getBoundingClientRect();
    const el = document.elementFromPoint(menu.left + menu.width / 2, window.innerHeight - 8);
    const column = el?.closest('[data-slot="sidebar"]');
    return { inMenu: !!column, painted: !!column && getComputedStyle(column).backgroundColor !== "rgba(0, 0, 0, 0)" };
  });
  expect(column).toEqual({ inMenu: true, painted: true });
  // One banner and one footer for screen readers: the band and the frame's footer (the phone bar is hidden here).
  await expect(page.getByRole("banner")).toHaveCount(1);
  await expect(page.getByRole("contentinfo")).toHaveCount(1);

  // Signing out: the sign-in page has no frame.
  await page.getByRole("button", { name: KEY_ACCOUNT }).click();
  await page.getByRole("menuitem", { name: SIGN_OUT }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^(Sign in|Accedi)$/ })).toBeVisible();
  await expect(html).not.toHaveAttribute("data-console-frame");
  await expect(page.locator(".cf-band, .cf-foot, .cf-box")).toHaveCount(0);
});

test("on a phone with the text at 125 %, the bar at the top is the band: no picture, no box in a box", async ({ browser, request }) => {
  await setFrame(request, ON);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  try {
    await signIn(page);
    await expect(page.locator("html")).toHaveAttribute("data-console-frame", "app");
    await expect(page.locator("header.cf-band")).toBeHidden();
    const bar = page.locator("header.cf-phone-bar");
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("button", { name: OPENER })).toBeVisible();
    await expect(bar.getByRole("img", { name: "Example City" })).toBeVisible();
    // The bar has the band's colour (the theme's own here), one row high.
    const colours = await bar.evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.background = "var(--cf-band)";
      document.body.append(probe);
      const band = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { bar: getComputedStyle(el).backgroundColor, band };
    });
    expect(colours.bar).toBe(colours.band);
    expect((await box(page, "header.cf-phone-bar")).height).toBeLessThan(80);
    // No picture, and the box is the whole page: no margin, border or corner.
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).toBe("none");
    const framed = await box(page, ".cf-box");
    expect(framed.left).toBe(0);
    expect(framed.width).toBe(390);
    expect(await page.locator(".cf-box").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    expect(await noSideScroll(page)).toBe(true);
    // The footer after the content.
    await page.locator("footer.cf-foot").scrollIntoViewIfNeeded();
    await expect(page.locator("footer.cf-foot")).toContainText("A project of");
    expect(await noSideScroll(page)).toBe(true);
  } finally {
    await context.close();
  }
});

// A narrow window (a phone, or a computer zoomed to 200 %): the menu button on the band keeps a ring and an icon that read.
for (const scheme of ["light", "dark"]) {
  test(`at 390 px, ${scheme}: the menu button's focus ring and its icon on hover read on the band`, async ({ page, request }, testInfo) => {
    await setFrame(request, ON);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await expect(page.locator("html")).toHaveAttribute("data-console-frame", "app");
    const bar = page.locator("header.cf-phone-bar");
    await expect(bar).toBeVisible();
    await barStates(page, bar, bar.getByRole("button", { name: OPENER }), testInfo, `nuova-390-${scheme}`);
  });
}

for (const [width, text] of [[390, 1], [360, 1.25]])
  test(`on, at ${width} px with the text at ${text * 100} %: a newer version's icon moves neither the frame's logo nor «Help»`, async ({ page, request }) => {
    await setFrame(request, ON);
    const server = await upgradable(page);
    if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: 16 } });
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    const bar = page.locator("header.cf-phone-bar");
    const held = { bar, logo: bar.locator(".cf-bar-logo"), menu: bar.getByRole("button", { name: OPENER }), help: bar.getByRole("button", { name: /^(Help|Guida|Aiuto)$/ }), heading: page.getByRole("heading", { level: 1 }) };
    const places = async () => Object.fromEntries(await Promise.all(Object.entries(held).map(async ([name, l]) => [name, await l.boundingBox()])));
    await expect(held.logo).toBeVisible();
    const before = await places();
    server.version = "99.0.0";
    await server.later();
    const icon = bar.locator("[data-slot=update-button]");
    await expect(icon).toBeInViewport({ ratio: 1 });
    expect(await places()).toEqual(before);
    const own = await icon.boundingBox();
    expect(own.x + own.width).toBeLessThanOrEqual(before.logo.x + 1);
    expect(await noSideScroll(page)).toBe(true);
  });
