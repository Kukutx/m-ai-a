import { seed } from "./helpers.js";

/** Opens the seeded widget in Italian with the assistant's `name`, `theme` and the request for a person on. */
export async function openWithHeader(page, { name, theme = {} }) {
  const { widgetId } = seed();
  await page.route(/\/v1\/widgets\/[^/]+\/config(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.theme = { ...body.theme, ...theme };
    body.assistant = { ...body.assistant, name };
    body.handoff = { ...body.handoff, enabled: true };
    await route.fulfill({ response: res, json: body });
  });
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  await page.locator(".ga-header h2").filter({ hasText: name }).waitFor();
}

/**
 * The header's title: its room (px, the header's alone, whatever the font), the lines its words need there (laid out
 * word by word in its own font, in 96 % of the room so that a name on the edge counts as not fitting), the lines shown
 * and whether it is cut.
 */
export const titleSeen = (page) =>
  page.locator(".ga-header h2").evaluate((h2) => {
    const cs = getComputedStyle(h2);
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let needs = 1;
    let run = "";
    for (const word of h2.textContent.trim().split(/\s+/)) {
      const next = run ? `${run} ${word}` : word;
      if (ctx.measureText(next).width <= h2.clientWidth * 0.96) run = next;
      else [needs, run] = [needs + 1, word];
    }
    return { room: h2.clientWidth, needs, shown: Math.round(h2.clientHeight / parseFloat(cs.lineHeight)), cut: h2.scrollHeight > h2.clientHeight + 1 };
  });

/** Opens History from the "More" menu; the header's buttons then in view, by name. */
export async function openHistory(page) {
  await page.locator(".ga-header [aria-haspopup=menu]").click();
  await page.locator(".ga-menu-item").filter({ hasText: "Conversazioni" }).click();
  await page.locator(".ga-header h2").filter({ hasText: "Conversazioni" }).waitFor();
  return page.locator(".ga-header").evaluate((hd) => [...hd.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => b.getAttribute("aria-label")));
}

/** Each item of the open menu: its words on one line, and the menu's width. */
export const menuSeen = (page) =>
  page.locator(".ga-menu").evaluate((menu) => {
    const firstLine = (item) => {
      const text = [...item.querySelectorAll("span")].map((s) => s.firstChild).find((n) => n?.nodeType === 3 && n.textContent.trim());
      if (!text) return true;
      const range = document.createRange();
      range.selectNodeContents(text);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size === 1;
    };
    return { width: Math.round(menu.getBoundingClientRect().width), items: [...menu.querySelectorAll(".ga-menu-item")].filter((i) => !i.hidden).map((i) => [i.textContent.trim().slice(0, 24), firstLine(i)]) };
  });
