// A server upgraded while a console's tab is open, stood in for: GET /readyz names another version, and a console's page
// loaded from then on names it too on its <html>, as the new server's does (apps/server/src/http/consolePage.ts).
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
