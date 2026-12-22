// The installation's frame in the classic console (1.0.55): off, the console is as without it; on, a band above the
// box, the box on the picture with the menu inside it, a footer after it, the Inbox still fitting the window; on a phone
// with the text at 125 % the bar at the top is the band, with no picture and no box, the Inbox as tall as without the
// frame, and a footer text of the longest length wraps instead of widening the page. Saving the organization's look keeps the frame; signing out leaves no
// frame on the sign-in page. Settings → Console frame saves it.
import { allowConsoleError, expect, openPage, seed, signIn, test, title } from "./helpers.js";
import { openCards } from "./dialog-actions.js";
import { barStates } from "./frame-bar.js";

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

const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
async function setFrame(request, data) {
  const res = await admin(request, "PATCH", "/settings/console-frame", data);
  expect(res.status(), await res.text()).toBe(200);
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const rect = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON());

test.describe.configure({ mode: "serial" });
test.afterAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL });
  await setFrame(api, OFF);
  await api.dispose();
});

test("off, nothing of the frame; on, band, box and footer, the Inbox fits, and saving the organization's look keeps it", async ({ page, request }) => {
  await setFrame(request, OFF);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-console-frame");
  await expect(page.locator(".cf-band, .cf-foot")).toHaveCount(0);
  const plain = await rect(page, "#app > .layout");

  await setFrame(request, ON);
  await page.reload();
  await expect(title(page)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-console-frame", "classic");
  const band = page.locator("header.cf-band");
  await expect(band).toBeVisible();
  await expect(band.getByRole("img", { name: "Example City" })).toBeVisible();
  await expect(page.locator("footer.cf-foot")).toContainText("A project of");
  // The box: the console's own layout, inside the window less its gutters, the menu inside it.
  const layout = await rect(page, "#app > .layout");
  expect(layout.x).toBeGreaterThan(plain.x);
  expect(layout.x + layout.width).toBeLessThan(plain.x + plain.width);
  const side = await rect(page, "#app > .layout .side");
  expect(side.x).toBeGreaterThanOrEqual(layout.x);
  expect(await noSideScroll(page)).toBe(true);

  // The Inbox fills the window under the band: its bottom edge (the reply box's place) in view, near the box's own, which is
  // at the window's bottom.
  await openPage(page, "inbox");
  const inbox = await rect(page, "section.page:not(.pending)");
  const boxed = await rect(page, "#app > .layout");
  expect(Math.abs(boxed.bottom - 900)).toBeLessThanOrEqual(1);
  expect(inbox.bottom).toBeLessThanOrEqual(900);
  expect(inbox.bottom).toBeGreaterThan(boxed.bottom - 40);

  // The organization's look saved in Settings: the frame stays (PATCH /settings answers no frame).
  await openPage(page, "settings");
  const look = page.locator("form:has(input[name='brand.name'])");
  await look.locator("input[name='brand.name']").fill("Example Office");
  await look.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".side .brand, .cf-band").first()).toContainText("Example Office");
  await expect(page.locator("html")).toHaveAttribute("data-console-frame", "classic");
  await expect(band).toBeVisible();
  await look.locator("input[name='brand.name']").fill("");
  await look.getByRole("button", { name: "Save", exact: true }).click();

  // Signing out: the sign-in page never has the frame.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/admin/");
  await expect(page.locator(".login")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-console-frame");
  await expect(page.locator(".cf-band, .cf-foot")).toHaveCount(0);
});

for (const width of [320, 390]) {
  test(`on a ${width} px phone with large text: the band is the bar at the top, no picture, no box, a long footer wraps`, async ({ page, request }) => {
    await setFrame(request, OFF);
    await page.setViewportSize({ width, height: 800 });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signIn(page);
    // The Inbox keeps its height on a phone: as tall as without the frame (the menu is in a drawer: by its address).
    const inboxHeight = async () => {
      await page.goto("/admin/#/inbox");
      await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/inbox/);
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      return (await rect(page, "section.page:not(.pending)")).height;
    };
    const plainInbox = await inboxHeight();
    await setFrame(request, { ...ON, footerText: "Un progetto di esempio con un testo lungo".padEnd(120, "x"), footerLogoName: "Example Foundation".padEnd(60, "y") });
    await page.reload();
    await expect(title(page)).toBeVisible();
    expect(await inboxHeight()).toBe(plainInbox);
    await page.goto("/admin/#/overview");
    await expect(title(page)).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-console-frame", "classic");
    await expect(page.locator("header.cf-band")).toBeHidden();
    const bar = page.locator(".mobilebar");
    await expect(bar).toBeVisible();
    await expect(bar.locator("img.cf-bar-logo")).toBeVisible();
    const colours = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      return { bar: getComputedStyle(document.querySelector(".mobilebar")).backgroundColor, body: getComputedStyle(document.body).backgroundImage, band: css.getPropertyValue("--cf-band").trim() };
    });
    expect(colours.body).toBe("none");
    expect(colours.bar).not.toBe("rgba(0, 0, 0, 0)");
    const layout = await rect(page, "#app > .layout");
    expect(layout.x).toBe(0);
    await page.locator("footer.cf-foot").scrollIntoViewIfNeeded();
    await expect(page.locator("footer.cf-foot")).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  });
}

test("on a phone the bar keeps one order, its logo before Help: at first, after saving the look, reloaded, in another language, signed in again", async ({ page, request }) => {
  await setFrame(request, ON);
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page);
  const bar = page.locator(".mobilebar");
  const order = async (when) => {
    await expect(bar.locator("img.cf-bar-logo"), when).toBeVisible();
    await expect(bar.locator(".help-open"), when).toBeVisible();
    expect(await bar.evaluate((el) => [...el.children].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((x) => ["brand", "cf-bar-logo", "help-open"].find((c) => x.matches(`.${c}`)) ?? "menu")), when).toEqual(["menu", "brand", "cf-bar-logo", "help-open"]);
  };
  await order("at first");
  await page.goto("/admin/#/settings");
  await openCards(page);
  const look = page.locator("form:has(input[name='brand.name'])");
  for (const name of ["Example Office", ""]) {
    await look.locator("input[name='brand.name']").fill(name);
    await look.getByRole("button", { name: "Save", exact: true }).click();
    await expect(bar.locator(".brand")).toContainText(name || "M-AI-A");
    await order(`after saving «${name}»`);
  }
  await page.reload();
  await order("reloaded");
  await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "it"));
  await page.reload();
  await expect(bar.getByRole("button", { name: "Aiuto" })).toBeVisible();
  await order("in Italian");
  await page.evaluate(() => (sessionStorage.clear(), localStorage.setItem("m-ai-a-admin-lang", "en")));
  await signIn(page);
  await order("signed in again");
});

// A narrow window (a phone, or a computer zoomed to 200 %): the menu button on the band keeps a ring and an icon that read.
for (const scheme of ["light", "dark"]) {
  test(`at 390 px, ${scheme}: the menu button's focus ring and its icon on hover read on the band`, async ({ page, request }, testInfo) => {
    await setFrame(request, ON);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 800 });
    await signIn(page);
    await expect(page.locator("html")).toHaveAttribute("data-console-frame", "classic");
    const bar = page.locator(".mobilebar");
    await expect(bar).toBeVisible();
    await barStates(page, bar, bar.locator("button.btn").first(), testInfo, `classico-390-${scheme}`);
  });
}

// A real phone: a touch screen, where the console's buttons are 44 px and the bar only 2 px taller.
test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  test("at 390 px, light: the menu button's focus ring stays whole on the band", async ({ page, request }, testInfo) => {
    await setFrame(request, ON);
    await page.emulateMedia({ colorScheme: "light" });
    await signIn(page);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "a touch screen's layout").toBe(true);
    const bar = page.locator(".mobilebar");
    await expect(bar).toBeVisible();
    await barStates(page, bar, bar.locator("button.btn").first(), testInfo, "classico-390-tocco-light");
  });
});

test("Settings → Console frame: turned on with a picture and a logo, then off again", async ({ page, request }) => {
  allowConsoleError(page, /status of 400 .*\/settings\/console-frame/);
  await setFrame(request, OFF);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await openPage(page, "settings");
  const card = page.locator("section.set-frame");
  await expect(card.getByRole("heading", { name: "Console frame" })).toBeVisible();
  const form = card.locator("form");
  await form.getByRole("checkbox", { name: "Show the frame" }).check();
  const png = (b64) => ({ name: "example.png", mimeType: "image/png", buffer: Buffer.from(b64.split(",")[1], "base64") });
  await form.locator("input[type=file][name=background]").setInputFiles(png(PICTURE));
  await form.locator("input[type=file][name=bandLogo]").setInputFiles(png(LOGO));
  // A logo without its name is refused by the server and the field says so.
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.locator(".notice.error")).toContainText("a logo needs its name");
  await form.locator("input[name=bandLogoName]").fill("Example City");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-console-frame", "classic");
  await expect(page.locator("header.cf-band").getByRole("img", { name: "Example City" })).toBeVisible();
  // A band colour white text does not read on: said at once, and refused.
  await form.locator("summary", { hasText: "Advanced settings" }).click();
  await form.locator("input[name=bandColor]").fill("#7fdbff");
  await expect(form.getByText(/White text on this colour reaches/)).toBeVisible();
  await form.locator("input[name=bandColor]").fill("");
  await form.getByRole("checkbox", { name: "Show the frame" }).uncheck();
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-console-frame");
  await expect(page.locator(".cf-band")).toHaveCount(0);
});
