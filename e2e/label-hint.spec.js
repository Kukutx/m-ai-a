// A field's «?» beside its name (lib/ui.js field() with details and no hint) follows the name's last word, also when a
// long name takes more lines, instead of sitting at the far edge between the lines (admin.css .label-line).
import { expect, openPage, signIn, test } from "./helpers.js";

test.use({ viewport: { width: 1366, height: 768 } });

/** Where the «?» sits against the end of the name: the gap after the last word and the offset from its line's middle. */
const place = (line) =>
  line.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el.querySelector(":scope>span"));
    const rects = [...r.getClientRects()].filter((x) => x.width > 0);
    const last = rects.at(-1);
    const q = el.querySelector(".hint-more").getBoundingClientRect();
    return {
      lines: new Set(rects.map((x) => Math.round(x.top))).size,
      gap: Math.round(q.left - last.right),
      offset: Math.round(q.top + q.height / 2 - (last.top + last.height / 2)),
      inside: q.right <= el.getBoundingClientRect().right + 0.5,
    };
  });

test("a field's «?» follows the last word of its name, on one line or more", async ({ page }) => {
  await signIn(page);
  await openPage(page, "actions");
  await page.getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog", { name: "New action" });
  const line = dialog.locator("label .label-line").filter({ hasText: "URL" });
  const short = await place(line);
  expect(short.lines).toBe(1);
  expect(short.gap).toBeGreaterThanOrEqual(2);
  expect(short.gap).toBeLessThanOrEqual(10);
  expect(Math.abs(short.offset)).toBeLessThanOrEqual(4);
  // A name as long as a translation can make it.
  await line.evaluate((el) => {
    el.querySelector(":scope>span").textContent =
      "The address of the service to call, where {name} placeholders take the arguments' values and the other arguments go to the query string or the body (URL)";
  });
  const long = await place(line);
  expect(long.lines).toBeGreaterThan(1);
  expect(long.gap).toBeGreaterThanOrEqual(2);
  expect(long.gap).toBeLessThanOrEqual(10);
  expect(Math.abs(long.offset)).toBeLessThanOrEqual(4);
  expect(long.inside).toBe(true);
  // The «?» still opens its text.
  await line.getByRole("button", { name: "Read more" }).click();
  await expect(line.getByRole("button", { name: "Read more" })).toHaveAttribute("aria-expanded", "true");
});
