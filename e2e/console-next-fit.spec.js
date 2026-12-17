// The new console's tables fit their columns as Linear's and GitHub's lists, and the classic console's `fit` tables: a
// short column (a figure, a date, a badge) is as wide as its widest value and its heading's longest word, and the name
// column takes the rest, so a wide screen does not spread a few columns across it (shell/DataTable.tsx). Usage's tables.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openFromMenu(page, id) {
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  if (drawer) await page.getByRole("button", { name: OPENER }).click();
  const link = page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`);
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (drawer) await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
}

/** The columns after the first that are wider than their widest value and their heading's longest word. */
const loose = (page) =>
  page.evaluate(() => {
    const textWidth = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rows = new Map();
      for (const x of r.getClientRects()) if (x.width) rows.set(Math.round(x.top), (rows.get(Math.round(x.top)) ?? 0) + x.width);
      return Math.max(0, ...rows.values());
    };
    const leastWidth = (el) => {
      const probe = el.cloneNode(true);
      probe.style.cssText = "position:absolute;visibility:hidden;width:min-content;white-space:normal";
      el.parentElement.append(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w;
    };
    const out = [];
    let tables = 0;
    for (const table of document.querySelectorAll("main table")) {
      if (!table.checkVisibility()) continue;
      tables++;
      const heads = [...table.querySelectorAll(":scope>thead>tr>th")];
      heads.forEach((th, i) => {
        if (i === 0) return;
        const cells = [...table.querySelectorAll(`:scope>tbody>tr>td:nth-child(${i + 1})`)];
        const pad = parseFloat(getComputedStyle(th).paddingLeft) + parseFloat(getComputedStyle(th).paddingRight);
        const need = Math.max(leastWidth(th), ...cells.map((td) => textWidth(td) + pad));
        const width = th.getBoundingClientRect().width;
        if (width > need + 2) out.push(`«${th.textContent.trim()}»: ${Math.round(width)} px for ${Math.round(need)} px`);
      });
    }
    return { tables, out };
  });

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
  [1366, 768],
]) {
  test(`${width} px: a table's short columns are as wide as their values, the name takes the rest`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await signIn(page);
    await openFromMenu(page, "usage");
    const { tables, out } = await loose(page);
    expect(tables, "tables were measured").toBeGreaterThan(0);
    expect(out).toEqual([]);
  });
}
