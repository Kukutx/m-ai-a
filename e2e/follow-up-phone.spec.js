// One way for one thing on a phone (1.0.58), 360 px wide with the text at 100 and at 125 %: «Filters» is the same control
// on every page that has them, the export is an icon at the end of the title's line, the first control starts at the same
// distance from the title, nothing is said twice, and what is pressed is as large as a finger.
import { randomUUID } from "node:crypto";
import { expect, seed, signIn, signInAs, test, withTestDatabase } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const shown = (page) => page.locator("section.page:not(.pending)");
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const SIZES = [
  ["100 %", 16],
  ["125 %", 20],
];

async function phone(page, px = 16, role = null) {
  await page.setViewportSize({ width: 360, height: 800 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
  await (role ? signInAs(page, role, { lang: "it" }) : signIn(page, { lang: "it" }));
}

async function open(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(shown(page)).toHaveAttribute("data-route", new RegExp(`^#/${view.replace(/[?].*/, "")}`));
  await expect(shown(page).locator(".loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** A second channel and a second assistant in the lists, so both can be chosen. */
async function twoOfEach(page) {
  for (const list of ["widgets", "assistants"])
    await page.route(`**/v1/admin/${list}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const items = await response.json();
      await route.fulfill({ response, json: [...items, { ...items[0], id: "00000000-0000-4000-8000-0000000000a1", name: "Sportello unico" }] });
    });
}

/** A conversation that waits for a person, with a title of one line. */
async function oneRequest(title) {
  const id = `conv_${randomUUID().replace(/-/g, "")}`;
  await withTestDatabase((sql) => sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, handoff_at, handoff_notified_at)
    SELECT ${id}, tenant_id, assistant_id, id, ${`anon:${id}`}, 'anonymous', ${title}, now(), now() FROM widgets WHERE id = ${seed().widgetId}`);
  return { id, remove: () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${id}`) };
}

/** Whether a point `dy` above and under the middle of `el` presses it. */
const reach = (el, dy = 20) => {
  const r = el.getClientRects()[0];
  const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
  return [-dy, dy].map((d) => el.contains(document.elementFromPoint(x, y + d)));
};

for (const [size, px] of SIZES) {
  test(`«Filters» is one control on every page: as high and as far to the right, its panel over the list, which does not move, at ${size}`, async ({ page }) => {
    await twoOfEach(page);
    const waiting = await oneRequest("Orari");
    try {
      await phone(page, px);
      const seen = {};
      for (const view of ["inbox", "conversations", "insights", "audit"]) {
        await open(page, view);
        const button = shown(page).getByRole("button", { name: "Filtri", exact: true });
        await expect(button, view).toHaveAttribute("aria-expanded", "false");
        const list = shown(page).locator(view === "inbox" ? ".ib-item" : ".card, .stat, .stats > *").filter({ visible: true }).first();
        const before = await list.boundingBox();
        const { height, right, style } = await button.evaluate((el) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { height: r.height, right: Math.round(r.right), style: [Math.round(r.width), s.fontSize, s.fontWeight, s.color, s.backgroundColor, s.borderTopColor, s.paddingLeft, getComputedStyle(el, "::after").width].join(" ") };
        });
        expect(height, view).toBeGreaterThanOrEqual(44);
        seen[view] = `${right} ${style}`;
        await button.click();
        await expect(button, view).toHaveAttribute("aria-expanded", "true");
        const field = shown(page).locator(".filter-panel select, .ib-filters select").first();
        await expect(field, view).toBeVisible();
        expect(await list.boundingBox(), `${view}: the list moved`).toEqual(before);
        expect(await field.evaluate((el) => el.contains(document.elementFromPoint(el.getBoundingClientRect().left + 20, el.getBoundingClientRect().top + 20))), `${view}: the panel is covered`).toBe(true);
        await page.keyboard.press("Escape");
        await expect(field, view).toBeHidden();
      }
      expect(new Set(Object.values(seen)).size, JSON.stringify(seen, null, 1)).toBe(1);
    } finally {
      await waiting.remove();
    }
  });

  test(`«Filters»: the tap that closes its panel opens nothing under the finger; from the keyboard it leads into the panel, at ${size}`, async ({ page }) => {
    await twoOfEach(page);
    const waiting = [];
    for (let i = 0; i < 8; i++) waiting.push(await oneRequest(`Orari ${i}`));
    let opened = 0;
    page.on("request", (r) => /\/v1\/admin\/conversations\/conv_/.test(r.url()) && opened++);
    const button = () => shown(page).getByRole("button", { name: "Filtri", exact: true });
    try {
      await phone(page, px);
      await open(page, "conversations");
      await button().click();
      await expect(button()).toHaveAttribute("aria-expanded", "true");
      // A row in sight under the panel.
      const [x, y] = await shown(page).evaluate((p) => {
        const under = p.querySelector(".filter-panel").getBoundingClientRect().bottom + 14;
        const r = [...p.querySelectorAll(".cv-list tbody tr")].map((row) => row.getBoundingClientRect()).find((r) => r.top > under && r.top + 30 < innerHeight);
        return [r.left + r.width / 3, r.top + 20];
      });
      await page.touchscreen.tap(x, y);
      await expect(button()).toHaveAttribute("aria-expanded", "false");
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(opened).toBe(0);
      await page.touchscreen.tap(x, y);
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      expect(opened).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);

      for (const view of ["conversations", "insights", "audit"]) {
        await open(page, view);
        await button().focus();
        await page.keyboard.press("Enter");
        await expect(shown(page).locator(".filter-panel select").first(), view).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(button(), view).toBeFocused();
        await expect(button(), view).toHaveAttribute("aria-expanded", "false");
      }
      // The activity log's search says what it finds, as the others do.
      const search = shown(page).getByRole("searchbox");
      await expect(search).toHaveAttribute("placeholder", "Cerca per nome o ID");
      expect((await search.boundingBox()).height).toBeLessThan(60);
      await expect(shown(page).locator(".filter-short > .filter-name")).toBeHidden();
    } finally {
      for (const one of waiting) await one.remove();
    }
  });

  test(`the first control starts at the same distance from the title, and an export takes no row, at ${size}`, async ({ page }) => {
    const waiting = await oneRequest("Orari");
    try {
      await phone(page, px);
      const gaps = {};
      for (const view of ["inbox", "conversations", "overview", "insights"]) {
        await open(page, view);
        gaps[view] = await shown(page).evaluate((p) => {
          const title = p.querySelector("h1").getBoundingClientRect().bottom;
          // What stands on the title's own line (the export) is not under it; the period, on the head's second line, is.
          const tops = [...p.querySelectorAll("button, input, select")].filter((el) => el.checkVisibility() && !el.closest(".notice, .getting-started")).map((el) => el.getBoundingClientRect().top).filter((top) => top >= title);
          return Math.round(Math.min(...tops) - title);
        });
      }
      expect(new Set(Object.values(gaps)).size, JSON.stringify(gaps)).toBe(1);
      for (const view of ["conversations", "overview"]) {
        await open(page, view);
        const out = shown(page).getByRole("button", { name: "Esporta", exact: true }).first();
        const [a, b] = [await out.boundingBox(), await shown(page).locator("h1").boundingBox()];
        expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2), `${view}: beside the title`).toBeLessThan(4);
        expect(Math.min(a.width, a.height), view).toBeGreaterThanOrEqual(44);
      }
    } finally {
      await waiting.remove();
    }
  });

  test(`a widget's settings: the category's name once, the mark of a change beside the name of the category it is in, at ${size}`, async ({ page }) => {
    await phone(page, px);
    await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
    const dialog = page.locator("dialog[open]");
    const pick = dialog.locator(".sf-pick");
    await expect(pick).toHaveText("Generale");
    const drawn = (name) => dialog.locator(".sf-side, .sf-main").getByText(name, { exact: true }).evaluateAll((all) => all.filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 2 && !el.closest(".sr-only")).length);
    expect(await drawn("Generale")).toBe(1);
    // No empty strip where the heading was: the first box starts where another category's first words do.
    const from = () => dialog.locator(".sf-panel:visible").evaluate((p) => Math.round([...p.querySelectorAll(".sf-head > p, .sf-body > *")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height)[0].getBoundingClientRect().top - p.closest(".sf").querySelector(".sf-side").getBoundingClientRect().bottom));
    const first = await from();
    await dialog.locator('.sf-panel:visible input[name="name"]').fill("Sito del turismo");
    await expect(pick.locator(":scope > .sf-mark")).toHaveText("•");
    const choose = async (name) => {
      await pick.click();
      await dialog.locator(".sf-nav").getByRole("tab", { name }).click();
    };
    // The category's name on one line, and under it the whole of what waits in another one.
    const whole = () => pick.evaluate((el) => {
      const [name, other] = [el.querySelector(".sf-pick-name"), el.querySelector(".sf-pick-other")];
      return [Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight)), other.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1, other.scrollWidth <= other.clientWidth];
    });
    await choose(/^Aspetto/);
    await expect(pick.locator(":scope > .sf-mark")).toHaveText("");
    await expect(pick.locator(".sf-pick-others")).toHaveText("Non salvato: Generale");
    await expect(pick).toHaveAccessibleName(/^Aspetto.*Generale: modificata/);
    expect(await drawn("Aspetto")).toBe(1);
    expect(Math.abs((await from()) - first)).toBeLessThanOrEqual(2);
    expect(await whole()).toEqual([1, true, true]);
    // A change here adds its mark and moves nothing.
    const at = await pick.boundingBox();
    await dialog.locator(".sf-panel:visible select").first().selectOption({ index: 1 });
    await expect(pick.locator(":scope > .sf-mark")).toHaveText("•");
    expect(await pick.boundingBox()).toEqual(at);
    expect(await whole()).toEqual([1, true, true]);
    await choose(/^Pulsante e invito/);
    expect((await whole()).slice(0, 2)).toEqual([1, true]);
    // The tap that leaves a field opens the menu, on the words too.
    await choose(/^Generale/);
    await dialog.locator('.sf-panel:visible input[name="name"]').pressSequentially(" 2");
    const words = await pick.locator(".sf-pick-other").boundingBox();
    await page.touchscreen.tap(words.x + words.width / 2, words.y + words.height / 2);
    await expect(dialog.locator(".sf-nav")).toBeVisible();
  });

  test(`the reply box in a low window: in use it has the row to itself, its buttons under it, at ${size}`, async ({ page }) => {
    const waiting = await oneRequest("Orari");
    try {
      await phone(page, px);
      await page.goto(`/admin/#/inbox?tab=waiting&groups=all&c=${waiting.id}`);
      const box = shown(page).locator(".ib-composer .ib-input");
      await expect(box).toBeVisible();
      await page.setViewportSize({ width: 360, height: 420 });
      await box.fill("Buongiorno, posso darle un appuntamento giovedì alle 10.\nPorti con sé la carta scaduta.");
      const at = await shown(page).locator(".ib-composer").evaluate((c) => {
        const s = getComputedStyle(c);
        const [input, send] = [c.querySelector(".ib-input"), c.querySelector("[type=submit]")].map((el) => el.getBoundingClientRect());
        return { room: c.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), width: input.width, bottom: input.bottom, send: send.top };
      });
      expect(at.width).toBeGreaterThan(at.room - 2);
      expect(at.send).toBeGreaterThanOrEqual(at.bottom);
      // The button is where it was once the box is left: nothing moves under the finger.
      const send = shown(page).locator(".ib-composer [type=submit]");
      const before = await send.boundingBox();
      await box.evaluate((el) => el.blur());
      expect(await send.boundingBox()).toEqual(before);
    } finally {
      await waiting.remove();
    }
  });
}

test("a filter that opens the page again leaves the panel open, with the focus where it was; it says how many are on", async ({ page }) => {
  await twoOfEach(page);
  await phone(page);
  await open(page, "insights");
  await shown(page).getByRole("button", { name: "Filtri", exact: true }).click();
  await shown(page).getByRole("combobox", { name: "Canale" }).selectOption(seed().widgetId);
  await expect(shown(page).getByRole("button", { name: "Filtri (1)", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(shown(page).getByRole("combobox", { name: "Canale" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shown(page).getByRole("button", { name: "Filtri (1)", exact: true })).toBeFocused();
  // The activity log: what it counts, a period as one.
  await open(page, "audit");
  await shown(page).getByRole("button", { name: "Filtri", exact: true }).click();
  await shown(page).getByLabel("Dal", { exact: true }).fill("2026-12-01");
  await shown(page).getByLabel("Al", { exact: true }).fill("2026-12-22");
  await expect(shown(page).getByRole("button", { name: "Filtri (1)", exact: true })).toBeVisible();
});

test("a filter chosen, then the phone's Back: the panel is closed when the page opens again", async ({ page }) => {
  const waiting = await oneRequest("Orari");
  try {
    await phone(page);
    await open(page, "overview");
    await open(page, "conversations");
    await shown(page).getByRole("button", { name: "Filtri", exact: true }).click();
    await shown(page).getByRole("combobox", { name: "Ultima attività" }).selectOption({ index: 1 });
    await expect(shown(page).getByRole("button", { name: "Filtri (1)", exact: true })).toHaveAttribute("aria-expanded", "true");
    await page.goBack();
    await expect(shown(page)).toHaveAttribute("data-route", /^#\/overview/);
    await open(page, "conversations");
    await expect(shown(page).getByRole("button", { name: "Filtri", exact: true })).toHaveAttribute("aria-expanded", "false");
  } finally {
    await waiting.remove();
  }
});

test("the pinned «Salva» is wider than the fields that pass under it", async ({ page }) => {
  await phone(page);
  await open(page, "hours");
  await shown(page).getByText("Secondo un orario settimanale").click();
  const bar = shown(page).locator(".save-bar.sticky").filter({ visible: true });
  await expect(bar).toHaveCSS("position", "sticky");
  const [b, f] = [await bar.boundingBox(), await shown(page).locator(".card select").filter({ visible: true }).first().boundingBox()];
  expect(f.x - b.x).toBeGreaterThanOrEqual(4);
  const card = await shown(page).locator(".card:has(.save-bar.sticky)").first().boundingBox();
  expect(b.x).toBeGreaterThanOrEqual(card.x);
  expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width);
});

test("MCP servers: the page's name once, and an opened row says its error once", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/mcp-servers", { headers: headers(), data: { name: `once${Date.now().toString(36).slice(-6)}`, title: "Prenotazioni", url: "http://127.0.0.1:9/mcp" } })).json();
  try {
    await phone(page);
    await open(page, "mcp");
    await expect(shown(page).getByRole("heading", { name: /Server MCP/ })).toHaveCount(1);
    const row = shown(page).locator(`tr[data-id="${made.id}"]`);
    await openRow(row);
    const why = (await row.locator(".row-head .bad, .row-head-line").filter({ visible: true }).first().textContent()).trim();
    expect(why.length).toBeGreaterThan(20);
    await expect(row.getByText(why, { exact: true }).filter({ visible: true })).toHaveCount(1);
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${made.id}`, { headers: headers() });
  }
});

test("Conversations: no empty strip under a title of one line, and the whole row opens it", async ({ page }) => {
  const waiting = await oneRequest("Orari");
  try {
    await phone(page);
    await open(page, "conversations");
    const row = shown(page).locator("tbody tr", { hasText: "Orari" }).first();
    const lines = await row.locator(".cell-btn").evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize));
    expect(lines, "the title is as tall as its line").toBeLessThan(1.8);
    const box = await row.boundingBox();
    await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6);
    await expect(page.locator("dialog[open]")).toBeVisible();
    // Its link to the request, for a finger.
    const link = page.locator("dialog[open]").getByRole("link", { name: "Apri nelle richieste" });
    expect(await link.evaluate(reach)).toEqual([true, true]);
  } finally {
    await waiting.remove();
  }
});

test("Overview: what needs a person is pressed anywhere on its line", async ({ page }) => {
  const waiting = await oneRequest("Orari");
  try {
    await phone(page);
    await open(page, "overview");
    const line = shown(page).locator(".attention > li:has(> a)").first();
    await line.scrollIntoViewIfNeeded();
    const box = await line.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await line.click({ position: { x: box.width - 6, y: box.height - 6 } });
    await expect(page).not.toHaveURL(/#\/overview/);
  } finally {
    await waiting.remove();
  }
});

test("Requests: a view with none says so in the page's own word", async ({ page }) => {
  await page.route("**/v1/admin/conversations?*", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await phone(page);
  await open(page, "inbox?tab=resolved&groups=all");
  await expect(shown(page).getByText("Nessuna richiesta.", { exact: true })).toBeVisible();
  await expect(shown(page).getByText("Nessuna conversazione.")).toHaveCount(0);
});

test("alerts are offered once: no struck bell beside the line that offers them, the bell once it is closed", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "default" }));
  const waiting = await oneRequest("Orari");
  try {
    await phone(page, 16, "agent");
    await open(page, "inbox?tab=waiting");
    const offer = shown(page).locator(".ib-alerts-offer");
    const bell = shown(page).locator(".ib-bell");
    await expect(offer).toBeVisible();
    await expect(bell).toBeHidden();
    // «Seleziona», alone on the views' line, ends where the cards do.
    const [pick, card] = [await shown(page).locator(".ib-pick .icon").boundingBox(), await shown(page).locator(".ib-item").first().boundingBox()];
    expect(Math.abs(pick.x + pick.width - card.x - card.width)).toBeLessThanOrEqual(3);
    await offer.getByRole("button", { name: "Chiudi" }).click();
    await expect(bell).toBeVisible();
  } finally {
    await waiting.remove();
  }
});
