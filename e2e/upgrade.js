// A server upgraded while a console's tab is open, stood in for: GET /readyz names another version, and a console's page
// loaded from then on names it too on its <html>, as the new server's does (apps/server/src/http/consolePage.ts).
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";

/** The consoles' pages loaded from now on name the version `named()` gives; null: the server's own. */
async function pagesName(page, named) {
  await page.route(/\/(?:admin|console)\/[^.]*$/, async (route) => {
    const version = named();
    if (!version || route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = await response.text();
    expect(body).toMatch(/<html\b[^>]* data-console-version="/);
    await route.fulfill({ response, body: body.replace(/ data-console-version="[^"]*"/, ` data-console-version="${version}"`) });
  });
}

/** A page the browser kept from before an upgrade and brings back: it names an older version than the server's. */
export const keptPage = (page) => pagesName(page, () => "0.0.1");

/** Call before the page loads. `version`: what the server says from now on (null: its own). Time runs, and can jump. */
export async function upgradable(page) {
  await page.clock.install();
  const server = { version: null, answered: 0 };
  await page.route("**/readyz", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: server.version ? { ...json, version: server.version } : json });
    server.answered++;
  });
  await pagesName(page, () => server.version);
  /**
   * Five minutes later, with the next check answered and taken in. A jump made while a check waits for its answer would
   * also pass the time the page gives a request that hangs.
   */
  server.later = async () => {
    await expect.poll(() => server.answered).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    const before = server.answered;
    await page.clock.fastForward("05:00");
    await expect.poll(() => server.answered).toBeGreaterThan(before);
    await page.waitForTimeout(200);
  };
  return server;
}

/** What the classic console says of it. */
export const OFFER = "An updated version of the console is available.";

/**
 * `come` brings the offer of a newer console, `shows` is the control of it that is then in sight: every other button and
 * link of the classic console's frame, the page and its place stay where they were, to the pixel.
 */
export async function offerMovesNothing(page, come, shows) {
  const places = () =>
    page.evaluate(() => {
      const at = {};
      const parts = document.querySelectorAll(":is(.side,.mobilebar) :is(button,a,summary),.mobilebar,.side,main,section.page:not(.pending) h1,section.page:not(.pending) .content>*");
      [...parts].filter((el) => !el.closest(".update-row,.update-open") && el.getClientRects().length).forEach((el, i) => {
        const r = el.getBoundingClientRect();
        // «Help» gives part of its line to the icon beside it; its own icon and word stay.
        const help = el.matches(".help-open") && r.width > 60;
        at[`${i} ${el.tagName.toLowerCase()} ${el.className.split?.(" ")[0] ?? ""}`] = [r.left, r.top, help ? 0 : r.width, r.height].map((n) => Math.round(n * 10) / 10).join(" ");
      });
      return { at, scroll: scrollY, wide: document.documentElement.scrollWidth - innerWidth };
    });
  await expect(page.locator(".loading")).toHaveCount(0);
  // (A phone's drawer that closes is on its way for a moment.)
  await expect.poll(() => page.locator(".side").evaluate((el) => el.getAnimations().length)).toBe(0);
  const before = await places();
  await come();
  await expect(shows).toBeVisible();
  // Its fade over.
  await expect.poll(() => shows.evaluate((el) => el.getAnimations().length + (el.parentElement?.getAnimations().length ?? 0))).toBe(0);
  expect(await places()).toEqual(before);
}

/**
 * Every control of the offer in sight has the words it shows together in its name, for whoever speaks them to press it
 * (WCAG 2.5.3; axe leaves this rule off). `wordy`: how many of them show words; the others are icons.
 */
export async function namedAsSeen(page, wordy) {
  let axe = new AxeBuilder({ page }).withRules(["label-content-name-mismatch"]);
  for (const part of [".update-row", ".help-entry>.update-open", ".mobilebar .update-open", ".update-entry", ".update-panel"]) if (await page.locator(part).count()) axe = axe.include(part);
  const { violations, passes } = await axe.analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => n.html))).toEqual([]);
  expect(passes.flatMap((v) => v.nodes)).toHaveLength(wordy);
}

/** The dot stands clear of the icon's lines, which stay whole: the arrows still say «reload». */
export async function dotOffTheArrows(control) {
  const at = await control.locator(".update-mark").evaluate((mark) => {
    const [box, dot] = [mark.getBoundingClientRect(), getComputedStyle(mark, "::after")];
    const wide = parseFloat(dot.width);
    const [x, y] = [box.right - parseFloat(dot.right) - wide / 2, box.top + parseFloat(dot.top) + wide / 2];
    const path = mark.querySelector("path");
    const m = path.getScreenCTM();
    const line = (parseFloat(getComputedStyle(path).strokeWidth) * m.a) / 2;
    const ends = Array.from({ length: 401 }, (_, i) => path.getPointAtLength((path.getTotalLength() * i) / 400).matrixTransform(m));
    // What is drawn around the dot (a ring) counts as the dot.
    const ring = Math.max(0, ...(dot.boxShadow.match(/-?[\d.]+px/g) ?? []).map(parseFloat));
    return { wide, clear: Math.min(...ends.map((p) => Math.hypot(p.x - x, p.y - y))) - line - wide / 2 - ring };
  });
  expect(at.wide).toBeGreaterThanOrEqual(5);
  expect(at.clear, JSON.stringify(at)).toBeGreaterThanOrEqual(1);
}
