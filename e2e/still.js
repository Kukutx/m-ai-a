// A page that stands still (1.0.57): once settled, no part of it moves by itself, and pressing a control moves no
// other. Two measures that undo each other (a script that measures and resizes, a line that wraps and unwraps) shake a
// page at some widths only, which one picture never shows.

/** Every place the elements under `scope` take over the next `frames` frames: [] when none moves, else the first few that do. */
export const moving = (page, scope = "body", frames = 60) =>
  page.evaluate(
    async ([scope, frames]) => {
      const root = document.querySelector(scope);
      const all = [root, ...root.querySelectorAll("*")];
      const place = (el) => {
        const b = el.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10) / 10).join(" ");
      };
      const first = all.map(place);
      const moved = new Map();
      for (let i = 0; i < frames; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        all.forEach((el, k) => {
          const now = place(el);
          if (now !== first[k] && !moved.has(k)) moved.set(k, `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}": ${first[k]} -> ${now}`);
        });
      }
      return [...moved.values()].slice(0, 6);
    },
    [scope, frames],
  );

/** The buttons under `scope` that move something while held down (and let go beside them, so nothing is clicked); not those that open a menu. */
export async function movingWhilePressed(page, scope = "body") {
  const out = [];
  for (const button of await page.locator(scope).getByRole("button").all()) {
    if (!(await button.isVisible()) || !(await button.isEnabled()) || (await button.getAttribute("aria-haspopup"))) continue;
    await button.scrollIntoViewIfNeeded();
    const before = await places(page, scope);
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(200);
    const after = await places(page, scope);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    const name = ((await button.getAttribute("aria-label")) ?? (await button.textContent()) ?? "").trim();
    if (after.join() !== before.join()) out.push(name);
    await page.waitForTimeout(200);
  }
  return out;
}

const places = (page, scope) =>
  page.evaluate((scope) => [...document.querySelector(scope).querySelectorAll("*")].map((el) => Object.values(el.getBoundingClientRect().toJSON()).map(Math.round).join(" ")), scope);
