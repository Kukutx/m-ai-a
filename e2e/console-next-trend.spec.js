// The trend of Overview's card, on the screen: its legend has the card's whole width under the title, a mark stands with the
// first line of the name it belongs to, and the box of a day marks only the figures the chart draws, all aligned.
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

for (const [width, height, text] of [
  [390, 844, 1],
  [390, 844, 1.25],
  [768, 1024, 1],
  [1526, 864, 1],
])
  test(`${width} px, text at ${text * 100} %: the legend of a trend, and the marks of its names and of a day's figures`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: 13 } });
    await page.route("**/v1/admin/overview?*", async (route) => {
      const response = await route.fetch();
      const { daily, ...rest } = await response.json();
      await route.fulfill({ response, json: { ...rest, daily: daily.map((day, i) => ({ ...day, conversations: 9 + i, resolved: 4, handoffs: 2 })) } });
    });
    await page.goto("/console/overview");
    const field = await nextKeyField(page);
    await field.fill(seed(preview.state).adminKey);
    await field.press("Enter");
    await expect(field).toBeHidden();
    const card = page.locator('main [data-slot="card"]:has([data-slot="trend-chart"])');
    await card.locator('[data-slot="trend-chart"] [role="group"]').focus();
    await expect(card.locator('[data-slot="trend-tip"]')).toBeVisible();
    // A name of any length: one that breaks in two lines keeps its mark on the first.
    for (const names of ["as they are", "long"]) {
      if (names === "long")
        await card.locator('[data-slot="trend-legend"] li, [data-slot="trend-tip"] > div:not(:first-child)').evaluateAll((rows) => rows.forEach((row) => row.append(` ${"and more words ".repeat(12)}`)));
      const wrong = await card.evaluate((card, long) => {
        const out = [];
        const near = (a, b) => Math.abs(a - b) <= 1;
        const box = (el) => el.getBoundingClientRect();
        const words = (row) => {
          const range = document.createRange();
          range.setStartAfter(row.querySelector("span"));
          range.setEndAfter(row.lastChild);
          return [...range.getClientRects()].filter((r) => r.width);
        };
        const header = card.querySelector("[data-slot=card-header]");
        const [title, period, legend] = ["card-title", "card-action", "trend-legend"].map((slot) => box(card.querySelector(`[data-slot=${slot}]`)));
        const { paddingLeft, paddingRight, rowGap } = getComputedStyle(header);
        const room = box(header).width - parseFloat(paddingLeft) - parseFloat(paddingRight);
        if (!near(legend.width, room)) out.push(`the legend is ${legend.width} wide in ${room}`);
        const above = Math.max(title.bottom, period.bottom);
        if (!near(legend.top, above + parseFloat(rowGap))) out.push(`the legend starts ${legend.top - above} under what is over it`);
        for (const row of card.querySelectorAll("[data-slot=trend-legend] li, [data-slot=trend-tip] > div:not(:first-child)")) {
          const [mark, lines] = [box(row.querySelector("span")), words(row)];
          if (long && new Set(lines.map((r) => Math.round(r.top))).size < 2) out.push(`«${row.textContent.slice(0, 20)}» does not break`);
          if (!near(mark.top + mark.height / 2, lines[0].top + lines[0].height / 2)) out.push(`the mark of «${row.textContent.slice(0, 20)}» is ${mark.top + mark.height / 2 - lines[0].top - lines[0].height / 2} from the middle of its first line`);
        }
        const day = [...card.querySelectorAll("[data-slot=trend-tip] > div:not(:first-child)")];
        const starts = day.map((row) => Math.round(words(row)[0].left));
        if (new Set(starts).size !== 1) out.push(`the day's figures start at ${starts.join(", ")}`);
        const marked = day.map((row) => getComputedStyle(row.querySelector("span")).backgroundColor !== "rgba(0, 0, 0, 0)").join(" ");
        if (marked !== "true true false") out.push(`marks before the day's figures: ${marked}`);
        return out;
      }, names === "long");
      expect(wrong, names).toEqual([]);
    }
  });
