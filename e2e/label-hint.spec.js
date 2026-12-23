// A field's «?» beside its name (lib/ui.js field() with details and no hint) follows the name's last word, also when a
// long name takes more lines, instead of sitting at the far edge between the lines (admin.css .label-line); it is
// centred on its line's text and does not make the line taller. A page's help line (helpLine, look.css) the same.
import { everyTarget } from "./hint-targets.js";
import { expect, openPage, signIn, test } from "./helpers.js";

test.use({ viewport: { width: 1366, height: 768 } });

/**
 * Where the «?» sits against the end of the text before it: the gap after the last word, the offset from its line's
 * middle, and how much taller the «?» makes the line.
 */
const place = (line) =>
  line.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el.firstElementChild);
    const rects = [...r.getClientRects()].filter((x) => x.width > 0);
    const last = rects.at(-1);
    const button = el.querySelector(".hint-more");
    const q = button.getBoundingClientRect();
    const height = el.getBoundingClientRect().height;
    button.style.display = "none";
    const without = el.getBoundingClientRect().height;
    button.style.display = "";
    return {
      lines: new Set(rects.map((x) => Math.round(x.top))).size,
      gap: Math.round(q.left - last.right),
      offset: Math.round((q.top + q.height / 2 - (last.top + last.height / 2)) * 10) / 10,
      taller: Math.round((height - without) * 10) / 10,
      inside: q.right <= el.getBoundingClientRect().right + 0.5,
    };
  });

/** What is off in a «?»'s place. */
const off = (where, p) => [
  ...(p.gap < 2 || p.gap > 10 ? [`${where}: ${p.gap} px after the last word`] : []),
  ...(Math.abs(p.offset) > 2 ? [`${where}: ${p.offset} px from the middle of its line`] : []),
  ...(p.taller > 1 ? [`${where}: makes its line ${p.taller} px taller`] : []),
];

test("a field's «?» follows the last word of its name, on one line or more", async ({ page }) => {
  await signIn(page);
  await openPage(page, "actions");
  await page.getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog", { name: "New action" });
  const line = dialog.locator("label .label-line").filter({ hasText: "URL" });
  const short = await place(line);
  expect(short.lines).toBe(1);
  const wrong = off("short name", short);
  // The page's help line above the list, under the same rule.
  wrong.push(...off("help line", await place(page.locator("section.page:not(.pending) .help-block>.hint-line").first())));
  // A name as long as a translation can make it.
  await line.evaluate((el) => {
    el.querySelector(":scope>span").textContent =
      "The address of the service to call, where {name} placeholders take the arguments' values and the other arguments go to the query string or the body (URL)";
  });
  const long = await place(line);
  expect(long.lines).toBeGreaterThan(1);
  wrong.push(...off("long name", long));
  expect(long.inside).toBe(true);
  expect(wrong).toEqual([]);
  // The «?» still opens its text.
  await line.getByRole("button", { name: "Read more" }).click();
  await expect(line.getByRole("button", { name: "Read more" })).toHaveAttribute("aria-expanded", "true");
});

test("with a mouse every «?» answers on 24 × 24 px and takes no click from what is beside it, its circle as small as before", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, { lang: "it" });
  const all = await everyTarget(page);
  expect(all.length).toBeGreaterThan(30);
  // Not more than that either: beside a field the click is the field's.
  expect(all.filter((t) => t.width < 24 || t.height < 24 || t.width > 26 || t.height > 26 || t.taken.length)).toEqual([]);
  expect(new Set(all.map((t) => t.circle))).toEqual(new Set([18]));
});
