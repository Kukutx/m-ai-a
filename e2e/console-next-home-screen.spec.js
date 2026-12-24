// The new console on a phone's Home screen (1.0.60): the browser finds a manifest and icons it accepts, and it opens on
// its own first page. The classic one: e2e/console-home-screen.spec.js.
import { expect, test } from "./helpers.js";
import { readManifest } from "./manifest.js";

// The full Chromium: the headless shell knows nothing of installing.
test.use({ channel: "chromium" });

test("the browser can add the new console as an app of its own", async ({ page }) => {
  await page.goto("/console/");
  const { manifest, errors } = await readManifest(page);
  expect(errors).toEqual([]);
  expect(manifest).toMatchObject({ id: "/console/", start_url: "/console/", display: "standalone" });
  const icon = await page.request.get(await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"));
  expect(icon.headers()["content-type"]).toBe("image/png");
});
