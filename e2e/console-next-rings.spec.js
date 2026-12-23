// Analisi's rings: small at the top right by the figure's name (as the classic tiles' icons), by its value in a tile too
// narrow for a long word, its «?» and a ring beside them (two to a row on a phone, six on a laptop); never hidden, never
// over the name, whose words stay whole, and never against its «?»; none on a share of 0, which reads as a radio button
// (pages/insights/InsightsPage.tsx).
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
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

const WORDS = {
  en: { ringed: ["Resolved by the assistant", "Answered from knowledge"], empty: "Satisfaction" },
  // The longest word of a name («dall'assistente») is on its second line, with the «?» after it.
  it: { ringed: ["Risolte dall'assistente", "Risposte basate sulle fonti"], empty: "Soddisfazione" },
};

/** The period's figures, whatever the database holds: two shares above 0, and one of 0. */
const shares = (page) =>
  page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const resolution = { engaged: 10, resolved: 7, rate: 0.7, handedOff: 1, downvoted: 2, noKnowledge: 0 };
    await route.fulfill({ response: res, json: { ...body, conversations: 10, questions: 20, unanswered: 8, satisfaction: 0, feedbackUp: 0, feedbackDown: 2, resolution } });
  });

/** What is off with each ringed figure's ring, and with the «?» after its name. */
const rings = (page, names, byValue) =>
  page.evaluate(({ names, byValue }) => {
    const wrong = [];
    let seen = 0;
    for (const card of document.querySelectorAll("main .tile-grid [data-slot=card]")) {
      const name = card.querySelector("[data-slot=card-description]");
      // The name's own words: a «?» may follow them.
      const title = names.find((n) => name?.textContent.trim().startsWith(n));
      if (!title) continue;
      seen++;
      const drawn = [...card.querySelectorAll("[data-slot=progress-ring]")].filter((x) => x.checkVisibility());
      const ring = drawn[0];
      if (drawn.length !== 1) {
        wrong.push(`«${title}»: ${drawn.length} rings`);
        continue;
      }
      const r = ring.getBoundingClientRect();
      const header = card.querySelector("[data-slot=card-header]");
      const hs = getComputedStyle(header);
      const right = header.getBoundingClientRect().right - parseFloat(hs.paddingRight);
      const words = [];
      const walk = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode())
        for (const m of n.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(n, m.index);
          range.setEnd(n, m.index + m[0].length);
          words.push({ word: m[0], rects: [...range.getClientRects()].filter((x) => x.width) });
        }
      const beside = byValue ? card.querySelector("[data-slot=card-title]").getBoundingClientRect() : words[0]?.rects[0];
      if (Math.abs(r.right - right) > 2) wrong.push(`«${title}»: ring ${Math.round(right - r.right)} px from the right`);
      if (beside && (r.top > beside.bottom || r.bottom < beside.top)) wrong.push(`«${title}»: ring not beside ${byValue ? "the value" : "the name's first line"}`);
      if (r.width > 32) wrong.push(`«${title}»: ring ${Math.round(r.width)} px wide`);
      for (const w of words) {
        if (new Set(w.rects.map((x) => Math.round(x.top))).size > 1) wrong.push(`«${title}»: «${w.word}» broken inside`);
        if (w.rects.some((x) => x.right > r.left + 0.5 && x.left < r.right - 0.5 && x.bottom > r.top + 0.5 && x.top < r.bottom - 0.5))
          wrong.push(`«${title}»: «${w.word}» under the ring`);
      }
      const help = card.querySelector("[data-slot=field-help]")?.getBoundingClientRect();
      if (!help) continue;
      const apart = Math.max(help.left - r.right, r.left - help.right, help.top - r.bottom, r.top - help.bottom);
      if (apart < 4) wrong.push(`«${title}»: ${Math.round(apart * 10) / 10} px between its «?» and the ring`);
      if (help.right > right + 0.5) wrong.push(`«${title}»: its «?» ${Math.round(help.right - right)} px over the tile's margin`);
    }
    return { seen, wrong };
  }, { names, byValue });

for (const [width, height, text, by, lang] of [
  [390, 844, 1.25, "value", "en"],
  [360, 780, 1, "value", "it"],
  [390, 844, 1, "value", "it"],
  [390, 844, 1.25, "value", "it"],
  [768, 1024, 1, "name", "en"],
  [950, 700, 1, "name", "it"],
  [1024, 768, 1, "name", "en"],
  [1366, 768, 1, "name", "it"],
  [1526, 780, 1, "value", "it"],
  [1920, 1080, 1, "name", "en"],
  [2576, 1354, 1, "name", "en"],
]) {
  test(`${width} px, text at ${text * 100} %, ${lang}: Analisi's rings at the right, by the ${by}`, async ({ page }) => {
    test.setTimeout(120_000);
    const { ringed, empty: none } = WORDS[lang];
    await page.addInitScript((l) => localStorage.setItem("m-ai-a-console-lang", l), lang);
    await page.setViewportSize({ width, height });
    if (text !== 1)
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
    await signIn(page);
    await shares(page);
    await openFromMenu(page, "insights");
    const { seen, wrong } = await rings(page, ringed, by === "value");
    expect(seen, "ringed figures were measured").toBe(ringed.length);
    expect(wrong).toEqual([]);
    const empty = page.locator("main .tile-grid [data-slot=card]").filter({ hasText: none });
    await expect(empty).toContainText("0%");
    await expect(empty.locator("[data-slot=progress-ring]")).toHaveCount(0);
  });
}
