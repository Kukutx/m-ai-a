// The «?» beside a name or a line (static/admin/admin.css .hint-more): what each answers on, for a finger
// (touch-targets-phone.spec.js) and for a mouse (label-hint.spec.js).
import { expect, showCategories } from "./helpers.js";

/** An address of the console, drawn whole. */
export async function open(page, view) {
  await page.goto(`/admin/#/${view}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/${view}"]`);
  await expect(shown).toBeVisible();
  // What a page adds after it shows; a page may ask again now and then, so no longer than this.
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
  return shown;
}

/** Every «?» on screen (of the dialog, when one is open): the size of its target, and what it takes taps from. */
const targets = () => {
  const scope = document.querySelector("dialog[open]") ?? document.querySelector("section.page:not(.pending)");
  const seen = (el) => el.getClientRects().length > 0 && el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true });
  const controls = [...scope.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,summary")].filter(seen);
  return controls
    .filter((el) => el.matches(".hint-more"))
    .map((q) => {
      q.scrollIntoView({ block: "center" });
      const b = q.getBoundingClientRect();
      const [x, y] = [b.left + b.width / 2, b.top + b.height / 2];
      const own = (dx, dy) => q.contains(document.elementFromPoint(x + dx, y + dy));
      const reach = (dx, dy) => {
        let n = 0;
        while (n < 60 && own(dx * (n + 1), dy * (n + 1))) n++;
        return n;
      };
      const taken = controls
        .filter((el) => el !== q && !el.contains(q))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          for (let dx = Math.max(Math.ceil(r.left - x) + 1, -40); dx < Math.min(r.right - x - 1, 40); dx += 2)
            for (let dy = Math.max(Math.ceil(r.top - y) + 1, -40); dy < Math.min(r.bottom - y - 1, 40); dy++) if (own(dx, dy)) return true;
          return false;
        })
        .map((el) => `${el.tagName.toLowerCase()} ${el.className}`);
      return { of: q.parentElement.textContent.trim().slice(0, 50), circle: Math.round(b.width), width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1, taken };
    });
};

/** The «?» of the pages with most of them, and of the widget editor's sections. */
export async function everyTarget(page) {
  const all = [];
  for (const view of ["settings", "hours", "actions", "playbooks", "webhooks", "knowledge", "audit"]) {
    await open(page, view);
    all.push(...(await page.evaluate(targets)));
  }
  for (const [view, name] of [
    ["actions", "Nuova azione"],
    ["widgets", /Nuovo widget/],
  ]) {
    const shown = await open(page, view);
    await shown.getByRole("button", { name }).first().click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    const sections = dialog.locator(".sf-nav [role=tab]");
    for (let i = 0; i < Math.max(1, await sections.count()); i++) {
      if (await sections.count()) {
        await showCategories(dialog);
        await sections.nth(i).click();
      }
      await dialog.locator("details").evaluateAll((els) => els.forEach((el) => (el.open = true)));
      all.push(...(await page.evaluate(targets)));
    }
  }
  return all;
}
