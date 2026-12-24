// The second look at the new console (1.0.59), on a phone and on a laptop: nothing moves under the finger (the filters
// open over the list, a newer version is said in the frame), the support line is two short ones, an answer reads as in the chat,
// what support access cannot open says so, and what is not a page's main act is an icon beside its title.
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, nextKeyField, seed, settled, test, withTestDatabase } from "./helpers.js";
import { preview } from "./preview.js";
import { upgradable } from "./upgrade.js";

const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1526, height: 780 };
const CUSTOMER = "Example Public Library and Archive Service";
const TITLE = `Parking permit ${Date.now()}`;
const QUESTION = "Do I need **both** papers? [1]";
const ANSWER = `You need **two papers** [1]:\n\n- an identity card\n- the car's papers\n\n<img src=x onerror="window.__md = 1"> stays text.`;
const made = {};
const id = (prefix) => `${prefix}_E2ENL${randomBytes(8).toString("hex").toUpperCase()}`;

test.beforeEach(() => clearSignInLimits(preview.database));

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(preview.state).adminKey}` }, data });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Second look ${Date.now()}`, mainLanguage: "en" });
  made.widget = (await admin("POST", "/widgets", { name: `Second look site ${Date.now()}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "en" })).widget;
  made.conversation = id("conv");
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
    const at = new Date();
    await sql`INSERT INTO conversations ${sql({ id: made.conversation, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: TITLE, created_at: at, updated_at: at })}`;
    for (const [i, [role, content]] of [["user", QUESTION], ["assistant", ANSWER]].entries())
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: made.conversation, role, content, status: "complete", created_at: new Date(at.getTime() - 60_000 + i * 1000) })}`;
  }, preview.database);
});
test.afterAll(async ({ request }) => {
  const headers = { authorization: `Bearer ${seed(preview.state).adminKey}` };
  if (made.conversation) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${made.conversation}`, preview.database);
  if (made.widget) await request.delete(`/v1/admin/widgets/${made.widget.id}`, { headers });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers });
});

/** Signed in on `path`, at a screen's size, its text at `text` times the usual. */
async function open(page, path, size, text = 1) {
  await page.setViewportSize(size);
  if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await settled(page, async () => {
    await field.press("Enter");
    await expect(field).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/** The console as the provider's support access sees it: `/me` names the operator, as in a support session. */
async function asSupport(page) {
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    await route.fulfill({ response: res, json: { ...(await res.json()), type: "support", id: "usr_op1", name: "Example Operator", email: null, publicName: null, visitorName: null } });
  });
  await page.route("**/v1/admin/me/support-session", (route) =>
    route.fulfill({
      json: { grantId: "spg_1", scope: "write", sites: null, operator: { id: "usr_op1", name: "Example Operator" }, provider: "Example Provider", tenantName: CUSTOMER, expiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString() },
    }),
  );
}

const boxes = async (locators) => Object.fromEntries(await Promise.all(Object.entries(locators).map(async ([name, l]) => [name, await l.boundingBox()])));
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
/** What makes the page scroll sideways, by its element and its words; nothing when it does not. */
const tooWide = (page) =>
  page.evaluate(() => {
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= wide) return [];
    const out = [...document.querySelectorAll("body *")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > wide + 0.5);
    return out.length ? out.map((el) => `${el.tagName} ${el.textContent.slice(0, 40)}`) : ["something without a box of its own"];
  });
/** Whether the page does not show through a panel: its ground has no transparency. */
const solid = (panel) =>
  panel.evaluate((el) => {
    const c = document.createElement("canvas").getContext("2d");
    c.fillStyle = getComputedStyle(el).backgroundColor;
    c.fillRect(0, 0, 1, 1);
    return c.getImageData(0, 0, 1, 1).data[3] === 255;
  });
const card = (page) => page.getByRole("listitem").filter({ hasText: TITLE });

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("the filters open over the list, which stays where it is; a press elsewhere only closes them", async ({ page }) => {
    await open(page, "/console/conversations", PHONE, 1.25);
    await expect(card(page)).toBeVisible();
    const heading = page.getByRole("heading", { level: 1 });
    const button = page.getByRole("button", { name: /^Filters/ });
    const before = await boxes({ card: card(page), heading, button });
    await button.click();
    const period = page.getByRole("combobox", { name: "Last activity" });
    await expect(period).toBeVisible();
    expect(await boxes({ card: card(page), heading, button })).toEqual(before);
    // Over the page: a press on the field reaches the field.
    expect(await period.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
    })).toBe(true);
    expect(await noSideScroll(page)).toBe(true);
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);

    // A press on the page closes the panel and does nothing else.
    await heading.click();
    await expect(period).toBeHidden();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // With the keyboard: the first filter has the focus, and Escape gives it back to the button.
    await button.press("Enter");
    await expect(period).toBeVisible();
    await expect(page.locator("main select:focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(period).toBeHidden();
    await expect(button).toBeFocused();

    // One chosen: the button says how many, and the panel takes them off in one step.
    await button.click();
    await period.selectOption({ index: 1 });
    await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
    await expect(period).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
    await expect(period).toHaveValue(await period.locator("option").first().getAttribute("value"));
  });

  for (const text of [1.5, 2])
    test(`the open filters cover neither their button nor its number, and do not move as one is chosen, the text at ${text * 100} %`, async ({ page }) => {
      await open(page, "/console/conversations", PHONE, text);
      const button = page.getByRole("button", { name: /^Filters/ });
      // Its place in the bar, whatever the page is scrolled to.
      const place = () => button.evaluate((el) => [el.offsetLeft > 0, el.offsetTop]);
      const closed = await place();
      await button.click();
      const period = page.getByRole("combobox", { name: "Last activity" });
      const before = await period.boundingBox();
      const seen = () =>
        button.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
        });
      expect(await seen()).toBe(true);
      await period.selectOption({ index: 1 });
      await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
      expect(await seen()).toBe(true);
      expect(await period.boundingBox()).toEqual(before);
      expect(await noSideScroll(page)).toBe(true);
      // Closed with one on, the button is still in its place: beside the search, or under it.
      await page.keyboard.press("Escape");
      await expect(period).toBeHidden();
      expect(await place()).toEqual(closed);
      expect(await noSideScroll(page)).toBe(true);
    });

  test("the support line is short: whose console, until when, the way out, and the whole sentence on a press", async ({ page }) => {
    await asSupport(page);
    await open(page, "/console/overview", PHONE, 1.25);
    const line = page.getByRole("region", { name: "Support access" });
    await expect(line).toContainText(CUSTOMER);
    expect((await line.boundingBox()).height).toBeLessThanOrEqual(PHONE.height * 0.08);
    const more = line.getByRole("button", { name: new RegExp(CUSTOMER) });
    const leave = line.getByRole("button", { name: "Leave" });
    for (const target of [more, leave]) expect((await target.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Said whole to a screen reader without a press.
    await expect(line.locator("p")).toContainText("Every page you open and every change is in the customer's audit log.");
    const heading = page.getByRole("heading", { level: 1 });
    const before = await heading.boundingBox();
    await more.click();
    const whole = page.getByRole("dialog", { name: "Support access" });
    await expect(whole).toContainText(`Support access to ${CUSTOMER}`);
    await expect(whole).toContainText("You act as Example Operator for Example Provider");
    expect(await solid(whole)).toBe(true);
    await expect.poll(async () => { const p = await whole.boundingBox(); return Math.abs(p.x - (PHONE.width - p.x - p.width)); }).toBeLessThanOrEqual(1);
    expect(await noSideScroll(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(whole).toBeHidden();
    await expect(more).toBeFocused();
    expect(await heading.boundingBox()).toEqual(before);
  });

  for (const width of [320, 360, 390])
    for (const text of [1, 1.25, 2])
      test(`the support line says it is support and until when, ${width} px wide with the text at ${text * 100} %`, async ({ page }) => {
        await asSupport(page);
        await open(page, "/console/overview", { width, height: 740 }, text);
        const line = page.getByRole("region", { name: "Support access" });
        const until = line.locator("[data-slot=support-until]");
        await expect(until).toHaveText(/^Support ends at\s\d.*\d/);
        await expect(until).toBeInViewport({ ratio: 1 });
        // Whole: none of its words is cut, and it stands under the name, inside the line and off its edge.
        expect(await until.evaluate((el) => el.scrollWidth <= el.clientWidth && getComputedStyle(el).textOverflow !== "ellipsis")).toBe(true);
        const [name, time, row] = [await line.getByText(CUSTOMER, { exact: true }).boundingBox(), await until.boundingBox(), await line.boundingBox()];
        expect(time.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
        expect(row.y + row.height - (time.y + time.height)).toBeGreaterThanOrEqual(6);
        const leave = await line.getByRole("button", { name: "Leave" }).boundingBox();
        expect(leave.x).toBeGreaterThanOrEqual(time.x + time.width);
        expect(leave.x + leave.width).toBeLessThanOrEqual(width);
        // The «·» stands between the two on one line, and before neither on two.
        const dot = await until.evaluate((el) => {
          const [support, ends] = el.firstElementChild.children;
          const at = ends.getBoundingClientRect().left + parseFloat(getComputedStyle(ends, "::before").left);
          return { one: Math.abs(support.getBoundingClientRect().top - ends.getBoundingClientRect().top) < 2, seen: at >= el.getBoundingClientRect().left || getComputedStyle(el).overflowX === "visible" };
        });
        expect(dot.seen).toBe(dot.one);
        // And nothing under the line makes the page scroll sideways, once its figures are there.
        await expect(page.getByRole("heading", { level: 2, name: "Conversations per day" })).toBeVisible();
        expect(await tooWide(page)).toEqual([]);
      });

  // The greeting changes with the hour: a long first name is wider than the page at any of them. The two buttons are there
  // whatever this database holds: a visitor waits for a person, and no widget is on a site yet. So is the longest line of what
  // needs attention, whose last word has an icon beside it: nobody is told of new requests.
  test("a greeting with a long name and the buttons under it are no wider than the page, 320 px wide with the text at 200 %", async ({ page }) => {
    const name = "Wolfeschlegelsteinhausen";
    await page.route("**/v1/admin/me", async (route) => {
      const res = await route.fetch();
      if (!res.ok()) return route.fulfill({ response: res });
      await route.fulfill({ response: res, json: { ...(await res.json()), type: "user", id: "usr_long", name, email: "person@example.org" } });
    });
    await page.route("**/v1/admin/overview?*", async (route) => {
      const res = await route.fetch();
      if (!res.ok()) return route.fulfill({ response: res });
      const overview = await res.json();
      await route.fulfill({ response: res, json: { ...overview, attention: { ...overview.attention, waitingHandoffs: 2, nobodyAlerted: true } } });
    });
    await page.route("**/v1/admin/widgets", async (route) => {
      const res = await route.fetch();
      await route.fulfill(res.ok() ? { response: res, json: [] } : { response: res });
    });
    await open(page, "/console/overview", { width: 320, height: 740 }, 2);
    const greeting = page.getByRole("heading", { level: 2, name });
    await expect(greeting).toBeVisible();
    const box = await greeting.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    for (const name of ["Go to the requests", "Quick setup", "nobody gets alerts of new requests"]) await expect(page.getByRole("link", { name })).toBeVisible();
    expect(await tooWide(page)).toEqual([]);
  });

  test("a newer version: an icon in the bar, a panel with the two choices, and nothing already there moves", async ({ page }) => {
    const server = await upgradable(page);
    await open(page, "/console/overview", { width: 360, height: 740 }, 1.25);
    const bar = page.locator("header").first();
    const held = { heading: page.getByRole("heading", { level: 1 }), menu: page.getByRole("button", { name: "Open the menu" }), help: bar.getByRole("button", { name: "Help" }), bar };
    const before = await boxes(held);
    server.version = "99.0.0";
    await server.later();
    const icon = bar.getByRole("button", { name: "New version" });
    await expect(icon).toBeInViewport({ ratio: 1 });
    await expect(page.locator("[data-slot=update][role=status]")).toHaveText("An updated version of the console is available.");
    expect(await boxes(held)).toEqual(before);
    const target = await icon.boundingBox();
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
    expect(target.x + target.width).toBeLessThanOrEqual(before.help.x + 1);
    await dotOffTheArrows(icon);
    expect(await noSideScroll(page)).toBe(true);

    await icon.click();
    const panel = page.getByRole("dialog", { name: "An updated version of the console is available." });
    await expect(panel.getByRole("button", { name: "Reload" })).toBeInViewport({ ratio: 1 });
    expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
    expect(await solid(panel)).toBe(true);
    // As far from one side of the screen as from the other, where it could be narrower too.
    for (const size of [PHONE, { width: 360, height: 740 }]) {
      await page.setViewportSize(size);
      await expect.poll(async () => { const p = await panel.boundingBox(); return Math.abs(p.x - (size.width - p.x - p.width)); }).toBeLessThanOrEqual(1);
    }
    // Closed without a choice: it is still there, with the focus.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(icon).toBeFocused();
    await icon.click();
    await panel.getByRole("button", { name: "Later" }).click();
    await expect(icon).toHaveCount(0);
    await expect(page.locator("main#main")).toBeFocused();
    expect(await boxes(held)).toEqual(before);
    await server.later();
    await expect(icon).toHaveCount(0);
  });

  test("the menu's button keeps its focus ring off the brand", async ({ page }) => {
    await open(page, "/console/overview", PHONE);
    const gap = await page.getByRole("button", { name: "Open the menu" }).evaluate((el) => {
      const next = el.nextElementSibling.querySelector("img, svg, span") ?? el.nextElementSibling;
      return next.getBoundingClientRect().left - el.getBoundingClientRect().right;
    });
    // The ring stands 2 px off the button and is 2 px wide.
    expect(gap).toBeGreaterThanOrEqual(4);
  });

  for (const text of [1, 1.25])
    test(`a finger just beside a card's menu still means the menu, the text at ${text * 100} %`, async ({ page }) => {
      await open(page, "/console/conversations", PHONE, text);
      const beside = await card(page).getByRole("button", { name: /^More actions/ }).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
        return [[x, r.top - 1], [x, r.bottom + 1], [r.left - 1, y], [r.right + 1, y]].map(([x, y]) => el.contains(document.elementFromPoint(x, y)));
      });
      expect(beside).toEqual([true, true, true, true]);
    });

  for (const path of ["overview", "usage"])
    test(`Export is an icon beside the title: ${path}`, async ({ page }) => {
      await open(page, `/console/${path}`, PHONE, 1.25);
      const [title, icon] = [await page.getByRole("heading", { level: 1 }).boundingBox(), await page.getByRole("button", { name: "Export" }).boundingBox()];
      expect(Math.min(icon.width, icon.height)).toBeGreaterThanOrEqual(44);
      expect(icon.width).toBeLessThanOrEqual(60);
      expect(icon.y).toBeLessThan(title.y + title.height);
      expect(icon.x + icon.width).toBeGreaterThan(PHONE.width - 40);
    });

  test("a title of one word is whole beside the icon, or has the row to itself: the text at 150 %", async ({ page }) => {
    await open(page, "/console/conversations", PHONE, 1.5);
    const heading = page.getByRole("heading", { level: 1 });
    expect(await heading.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return words.getClientRects().length;
    })).toBe(1);
    const exporting = page.getByRole("button", { name: "Export" });
    expect((await exporting.boundingBox()).y).toBeGreaterThan((await heading.boundingBox()).y);
    // Alone on its row it has room for its word.
    await expect(exporting.getByText("Export")).toBeVisible();
  });

  for (const [width, beside] of [[288, true], [287, false]])
    test(`Export is ${beside ? "an icon beside the title" : "in words under it"} at ${width} px`, async ({ page }) => {
      await open(page, "/console/conversations", { width, height: 740 });
      const heading = page.getByRole("heading", { level: 1 });
      const exporting = page.getByRole("button", { name: "Export" });
      const [title, button] = [await heading.boundingBox(), await exporting.boundingBox()];
      expect(button.y < title.y + title.height).toBe(beside);
      await expect(exporting.getByText("Export")).toBeVisible({ visible: !beside });
      expect(await heading.evaluate((el) => {
        const words = document.createRange();
        words.selectNodeContents(el);
        return words.getClientRects().length;
      })).toBe(1);
      expect(await noSideScroll(page)).toBe(true);
    });

  test.describe("in Italian, 360 px wide", () => {
    test.use({ locale: "it-IT" });
    for (const path of ["overview", "conversations", "usage"])
      test(`the line above the title is one line beside the icon: ${path}`, async ({ page }) => {
        await open(page, `/console/${path}`, { width: 360, height: 740 }, 1.25);
        const above = page.locator("h1").locator("xpath=preceding-sibling::p");
        const words = await above.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return { lines: range.getClientRects().length, end: range.getBoundingClientRect().right };
        });
        expect(words.lines).toBe(1);
        expect(words.end).toBeLessThanOrEqual((await page.getByRole("button", { name: "Esporta" }).boundingBox()).x - 4);
      });
  });

  test("Knowledge: the title is not broken for an icon, and Test search is one beside Add knowledge", async ({ page }) => {
    await open(page, "/console/knowledge", PHONE, 1.25);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("padding-inline-end", "0px");
    const [search, add] = [page.getByRole("button", { name: "Test search" }), page.getByRole("button", { name: "Add knowledge" }).first()];
    const [icon, main] = [await search.boundingBox(), await add.boundingBox()];
    expect(Math.min(icon.width, icon.height)).toBeGreaterThanOrEqual(44);
    expect(icon.width).toBeLessThanOrEqual(60);
    expect(Math.abs(icon.y + icon.height / 2 - (main.y + main.height / 2))).toBeLessThanOrEqual(1);
  });

  test("the whole card opens its conversation, the menu stays its own, and Export is an icon beside the title", async ({ page }) => {
    await open(page, "/console/conversations", PHONE, 1.25);
    const heading = page.getByRole("heading", { level: 1 });
    const exporting = page.getByRole("button", { name: "Export" });
    const [title, icon] = [await heading.boundingBox(), await exporting.boundingBox()];
    expect(Math.min(icon.width, icon.height)).toBeGreaterThanOrEqual(44);
    expect(icon.width).toBeLessThanOrEqual(60);
    expect(icon.y).toBeLessThan(title.y + title.height);
    // The title keeps clear of it.
    expect(await heading.evaluate((el) => parseFloat(getComputedStyle(el).paddingInlineEnd))).toBeGreaterThanOrEqual(icon.width);
    await exporting.click();
    await expect(page.getByRole("dialog", { name: "Export" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const menu = card(page).getByRole("button", { name: /^More actions/ });
    await menu.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    // The card's corner, far from its title.
    const box = await card(page).boundingBox();
    await card(page).click({ position: { x: box.width - 12, y: box.height - 8 } });
    await expect(page.getByRole("dialog", { name: TITLE })).toBeVisible();
  });
});

test("an answer in a conversation reads as in the chat; what the visitor wrote and any markup stay text", async ({ page }) => {
  await open(page, "/console/conversations", LAPTOP);
  await page.getByRole("button", { name: TITLE, exact: true }).click();
  const thread = page.getByRole("dialog", { name: TITLE });
  await expect(thread.locator("strong")).toHaveText("two papers");
  await expect(thread.locator("sup")).toHaveText("[1]");
  await expect(thread.locator("ul li").filter({ hasText: /^(an identity card|the car's papers)$/ })).toHaveCount(2);
  await expect(thread).toContainText('<img src=x onerror="window.__md = 1"> stays text.');
  await expect(thread.locator("img")).toHaveCount(0);
  await expect(thread).toContainText(QUESTION);
  await expect(thread).not.toContainText("**two papers**");
  expect(await page.evaluate(() => window.__md)).toBeUndefined();
});

test("an answer cut to its first lines is its words alone: a table and a block of code take no more than two lines", async ({ page }) => {
  const at = new Date().toISOString();
  const rated = (i, answer) => ({ conversationId: `c${i}`, messageId: `m${i}`, question: `Question ${i}`, answer, comment: null, createdAt: at });
  const TABLE = "The **prices** [1]:\n\n| Paper | Price |\n|---|---|\n| Card | 22 |\n| Copy | 5 |\n| Stamp | 16 |\n\nSee [the page](https://www.example.org/prices).";
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), quotesWithheld: undefined, downvoted: [rated(1, TABLE), rated(2, "```\none\ntwo\nthree\nfour\n```"), rated(3, "[The page](https://www.example.org/a) says it.")] } });
  });
  await open(page, "/console/insights", LAPTOP);
  const rows = page.locator('main [data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Answers rated not helpful" }) });
  const prices = rows.locator("p").filter({ hasText: "Paper · Price" });
  await expect(prices).toContainText("The prices:");
  // Its lines stay lines, and none of the few that show is empty.
  expect((await prices.evaluate((el) => el.innerText)).split("\n").slice(0, 3)).toEqual(["The prices:", "Paper · Price", "Card · 22"]);
  await expect(rows).not.toContainText(/[|*`[]/);
  await expect(rows.getByRole("link")).toHaveCount(0);
  await expect(rows.locator("table, pre")).toHaveCount(0);
  for (const cut of [prices, rows.locator("p").filter({ hasText: /^one/ })])
    expect(await cut.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(2.1);
});

/**
 * Where every item of the side menu is, but for the notice's own; «Help» by its start, since an icon beside it takes some of
 * its end, and the account without the words the notice adds to it.
 */
const items = (page) =>
  page.locator('[data-slot="sidebar-container"]').evaluate((menu) =>
    [...menu.querySelectorAll("a, button")]
      .filter((el) => el.checkVisibility() && !el.matches("[data-slot=update-button]") && !el.closest("[data-update=row]"))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const name = (el.getAttribute("aria-label") ?? el.textContent).replace(/\s·\sNew version$/, "");
        return [name, r.x, r.y, r.height, ...(name === "Help" ? [] : [r.width])];
      }),
  );

for (const [name, size, text, form] of [
  ["with room over its foot", { width: 1526, height: 1200 }, 1, "row"],
  ["with none", LAPTOP, 1, null],
  ["with none, the text at 125 %", LAPTOP, 1.25, null],
  ["taller than the window", { width: 1526, height: 480 }, 1, "icon"],
])
  test(`a newer version at the foot of the open side menu ${name}: no item moves`, async ({ page }) => {
    const server = await upgradable(page);
    await open(page, "/console/overview", size, text);
    const side = page.locator('[data-slot="sidebar-container"]');
    const notice = side.locator("[data-slot=update-button], [data-update=row] button").first();
    const row = side.locator("[data-update=row]");
    const heading = page.getByRole("heading", { level: 1 });
    await heading.hover();
    await settled(page, async () => {});
    const before = [await items(page), await heading.boundingBox()];
    expect(before[0].length).toBeGreaterThan(5);
    server.version = "99.0.0";
    await server.later();
    await expect(notice).toHaveCount(1);
    if (form) await expect(row).toHaveCount(form === "row" ? 1 : 0);
    await dotOffTheArrows(notice);
    // The menu's foot is in this window, and the notice with it; in a lower one, where it comes to when scrolled.
    if (form === "row") await expect(notice).toBeInViewport({ ratio: 1 });
    expect([await items(page), await heading.boundingBox()]).toEqual(before);
    // The kit reads the footer's first list as the one of «Help».
    await expect(side.locator('[data-slot="sidebar-footer"] [data-sidebar="menu"]').first().getByRole("button", { name: "Help" })).toHaveCount(1);
    await notice.scrollIntoViewIfNeeded();
    await expect(notice).toBeInViewport({ ratio: 1 });
    if (await row.count()) {
      await expect(notice).toHaveAccessibleName("New version. An updated version of the console is available.");
      expect((await new AxeBuilder({ page }).include('[data-slot="sidebar-footer"]').analyze()).violations).toEqual([]);
      await side.getByRole("button", { name: "Later" }).click();
    } else {
      await notice.click();
      await page.getByRole("dialog", { name: "An updated version of the console is available." }).getByRole("button", { name: "Later" }).click();
    }
    await expect(notice).toHaveCount(0);
    await expect(page.locator("main#main")).toBeFocused();
  });

/**
 * Every control of the offer in sight has the words it shows together in its name, for whoever speaks them to press it
 * (WCAG 2.5.3; axe leaves this rule off). `wordy`: how many of them show words; the others are icons.
 */
async function namedAsSeen(page, wordy) {
  let axe = new AxeBuilder({ page }).withRules(["label-content-name-mismatch"]);
  for (const part of ["[data-update=row]", "[data-slot=update-button]", '[role=menuitem][aria-label^="New version"]']) if (await page.locator(part).count()) axe = axe.include(part);
  const { violations, passes } = await axe.analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => n.html))).toEqual([]);
  expect(passes.flatMap((v) => v.nodes)).toHaveLength(wordy);
}

/** The new version's dot stands clear of the icon's lines, which stay whole (as the classic console's dotOffTheArrows). */
async function dotOffTheArrows(control) {
  const at = await control.evaluate((el) => {
    const r = el.querySelector("[data-slot=update-dot]").getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    const clear = [...el.querySelectorAll("svg path")].map((path) => {
      const m = path.getScreenCTM();
      const points = Array.from({ length: 201 }, (_, i) => path.getPointAtLength((path.getTotalLength() * i) / 200).matrixTransform(m));
      return Math.min(...points.map((p) => Math.hypot(p.x - x, p.y - y))) - (parseFloat(getComputedStyle(path).strokeWidth) * m.a) / 2 - r.width / 2;
    });
    const ring = getComputedStyle(el.querySelector("[data-slot=update-dot]")).boxShadow;
    return { wide: Math.round(r.width), clear: Math.min(...clear), ring: /[1-9]\d*px/.test(ring) };
  });
  expect(at.wide).toBe(6);
  expect(at.ring).toBe(false);
  expect(at.clear, JSON.stringify(at)).toBeGreaterThanOrEqual(1);
}

/** The menu folded, the pointer off it. */
async function fold(page) {
  await page.locator('[data-slot="sidebar-fold"]').click();
  await page.getByRole("heading", { level: 1 }).hover();
  await settled(page, async () => {});
}
const account = (page) => page.locator('[data-slot="sidebar-footer"] button[aria-haspopup="menu"]');
const badge = (page) => page.locator('[data-slot="sidebar-container"] [data-slot="update-badge"]').filter({ visible: true });
/** The person as a user who answers requests and is away for visitors. */
async function asAway(page) {
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    await route.fulfill({ response: res, json: { ...(await res.json()), type: "user", id: "usr_away", name: "Example Person", email: "person@example.org" } });
  });
  await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: { answers: true, away: true } }));
}

for (const size of [LAPTOP, { width: 1280, height: 800 }])
  test(`a newer version in the folded side menu, ${size.width} x ${size.height}: a badge on the account's picture, in the window, and nothing moves`, async ({ page }) => {
    const server = await upgradable(page);
    await open(page, "/console/overview", size);
    await fold(page);
    // With the page at its top, where the menu is at the window's.
    const places = async () => {
      await page.evaluate(() => scrollTo(0, 0));
      await settled(page, async () => {});
      return [await items(page), await account(page).locator("[data-slot=avatar]").boundingBox()];
    };
    const before = await places();
    expect(before[0].length).toBeGreaterThan(5);
    const name = await account(page).evaluate((el) => el.textContent);
    server.version = "99.0.0";
    await server.later();
    await expect(badge(page)).toBeInViewport({ ratio: 1 });
    expect(await places()).toEqual(before);
    // No entry of its own, and one announcement.
    await expect(page.locator('[data-slot="sidebar-container"]').locator("[data-slot=update-button], [data-update]")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "An updated version of the console is available." })).toHaveCount(1);
    expect(await account(page).evaluate((el) => el.textContent)).toBe(`${name} ·\u00a0New version`);
    await expect(account(page)).toHaveAccessibleName(/·\sNew version$/);
    await account(page).hover();
    await expect(page.getByRole("tooltip")).toContainText(/New version$/);
    expect((await new AxeBuilder({ page }).include('[data-slot="sidebar-footer"]').analyze()).violations).toEqual([]);

    // Opened while it is offered, the row or the icon has it, and the account's menu no entry; folded again, the badge.
    await page.locator('[data-slot="sidebar-fold"]').click();
    await page.getByRole("heading", { level: 1 }).hover();
    await expect(badge(page)).toHaveCount(0);
    const open_ = page.locator('[data-slot="sidebar-container"]').locator("[data-slot=update-button], [data-update=row] button").first();
    await expect(open_).toHaveCount(1);
    await account(page).click();
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /New version/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await fold(page);
    await expect(badge(page)).toHaveCount(1);
    expect(await places()).toEqual(before);
    await expect(badge(page)).toBeInViewport({ ratio: 1 });

    // Put off in the open menu, it is gone here too.
    await page.locator('[data-slot="sidebar-fold"]').click();
    await page.getByRole("heading", { level: 1 }).hover();
    if ((await open_.getAttribute("data-slot")) === "update-button") await open_.click();
    await page.getByRole("button", { name: "Later" }).click();
    await fold(page);
    await expect(badge(page)).toHaveCount(0);
    expect(await places()).toEqual(before);
  });

test("the account's menu, folded: its first entry reloads the console; one that comes while the menu is open waits for the next time", async ({ page }) => {
  const server = await upgradable(page);
  await open(page, "/console/overview", LAPTOP);
  await fold(page);
  // Comes while the menu is open: no entry moves.
  await account(page).click();
  const out = page.getByRole("menuitem", { name: "Sign out" });
  await expect(out).toBeVisible();
  await settled(page, async () => {});
  const before = await out.boundingBox();
  server.version = "99.0.0";
  await server.later();
  await expect(badge(page)).toHaveCount(1);
  expect(await out.boundingBox()).toEqual(before);
  const entry = page.getByRole("menuitem", { name: /^New version/ });
  await expect(entry).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(account(page)).toBeFocused();

  // With the keyboard: the first entry has the focus; Escape gives it back.
  await page.keyboard.press("Enter");
  await expect(entry).toBeFocused();
  await expect(page.getByRole("menuitem").first()).toHaveAccessibleName("New version. Reload. An updated version of the console is available.");
  expect((await new AxeBuilder({ page }).include("[role=menu]").analyze()).violations).toEqual([]);
  await namedAsSeen(page, 1);
  await page.keyboard.press("Escape");
  await expect(entry).toHaveCount(0);
  await expect(account(page)).toBeFocused();

  // With text that is not saved the browser asks first, and staying keeps the page.
  await page.evaluate(() => {
    window.__sameDocument = true;
    window.__ask = (e) => e.preventDefault();
    addEventListener("beforeunload", window.__ask);
  });
  await account(page).click();
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return dialog.type();
  });
  await entry.click();
  expect(await asked).toBe("beforeunload");
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  // Closed before it asked, with the focus on the account's button.
  await expect(entry).toHaveCount(0);
  await expect(account(page)).toBeFocused();
  await page.evaluate(() => removeEventListener("beforeunload", window.__ask));
  await account(page).click();
  await Promise.all([page.waitForEvent("load"), entry.click()]);
  expect(await page.evaluate(() => window.__sameDocument)).toBeUndefined();
});

test("away and a newer version show on the folded account's picture together, one clear of the other", async ({ page }) => {
  await asAway(page);
  const server = await upgradable(page);
  await open(page, "/console/overview", LAPTOP);
  await fold(page);
  server.version = "99.0.0";
  await server.later();
  await expect(badge(page)).toBeInViewport({ ratio: 1 });
  const away = account(page).locator(".bg-warning");
  await expect(away).toBeInViewport({ ratio: 1 });
  const [mark, dot, picture] = [await badge(page).boundingBox(), await away.boundingBox(), await account(page).locator("[data-slot=avatar]").boundingBox()];
  expect(mark.y + mark.height).toBeLessThan(dot.y);
  // At the picture's upper end corner.
  expect(mark.y).toBeLessThan(picture.y);
  expect(mark.x + mark.width).toBeGreaterThan(picture.x + picture.width);
  await expect(account(page)).toHaveAccessibleName(/Away.*·\sNew version$/);
  // Under the pointer a ring of tint is round the picture: the rings of both marks have it too, no paler bite in it.
  const colours = () =>
    account(page).evaluate((el) => {
      const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const seen = (...all) => {
        for (const c of all) {
          pen.fillStyle = c;
          pen.fillRect(0, 0, 1, 1);
        }
        return [...pen.getImageData(0, 0, 1, 1).data];
      };
      const ground = document.createElement("i");
      ground.style.backgroundColor = "var(--menu-ground)";
      el.after(ground);
      const menu = getComputedStyle(ground).backgroundColor;
      ground.remove();
      const round = (part, px) => getComputedStyle(part).boxShadow.match(new RegExp(`(?:rgba?|color|oklch|oklab)\\([^)]*\\)(?= 0px 0px 0px ${px}px)`))?.[0];
      const ring = (mark) => seen("#fff", round(mark, 2));
      return { menu: seen("#fff", menu), tile: seen("#fff", menu, round(el.querySelector("[data-slot=avatar]"), 5) ?? "transparent"), badge: ring(el.querySelector("[data-slot=update-badge]")), away: ring(el.querySelector(".bg-warning")) };
    });
  await expect.poll(async () => { const c = await colours(); return [c.tile, c.badge, c.away].map(String); }).toEqual(Array(3).fill(String((await colours()).menu)));
  await account(page).hover();
  await expect.poll(async () => String((await colours()).tile)).not.toBe(String((await colours()).menu));
  await expect.poll(async () => { const c = await colours(); return Math.max(...[...c.badge, ...c.away].map((v, i) => Math.abs(v - c.tile[i % 4]))); }).toBeLessThanOrEqual(1);
});

test("a newer version's row gives way to the icon in a window that gets lower, and comes back with the room", async ({ page }) => {
  const server = await upgradable(page);
  await open(page, "/console/overview", { width: 1526, height: 1200 });
  await page.getByRole("heading", { level: 1 }).hover();
  const side = page.locator('[data-slot="sidebar-container"]');
  const row = side.locator("[data-update=row]");
  server.version = "99.0.0";
  await server.later();
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1526, height: 480 });
  await expect(row).toHaveCount(0);
  await expect(side.getByRole("button", { name: "New version", exact: true })).toHaveCount(1);
  await page.setViewportSize({ width: 1526, height: 1200 });
  await expect(row).toBeInViewport({ ratio: 1 });
});

test("a newer version in a menu with room for its row and no more: the row stays as the window changes by a pixel", async ({ page }) => {
  const server = await upgradable(page);
  await open(page, "/console/overview", { width: 1526, height: 1200 });
  await page.getByRole("heading", { level: 1 }).hover();
  const spare = await page.locator('[data-slot="sidebar-footer"]').evaluate((el) => {
    const style = getComputedStyle(el);
    const gap = parseFloat(style.rowGap) || 0;
    const tall = (part) => part.getBoundingClientRect().height;
    const blank = tall(el) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - [...el.children].reduce((sum, part) => sum + tall(part) + gap, -gap);
    return blank - tall(el.querySelector('[data-slot="sidebar-fold"]')) - gap;
  });
  expect(spare).toBeGreaterThan(10);
  const height = 1200 - Math.floor(spare) + 4;
  await page.setViewportSize({ width: 1526, height });
  server.version = "99.0.0";
  await server.later();
  const row = page.locator('[data-slot="sidebar-container"] [data-update=row]');
  await expect(row).toBeInViewport({ ratio: 1 });
  for (const by of [1, 0, 1]) {
    await page.setViewportSize({ width: 1526, height: height + by });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await settled(page, async () => {});
    await expect(row).toHaveCount(1);
  }
});

test("a newer version that takes room from «Help» waits until the pointer has left the menu", async ({ page }) => {
  const server = await upgradable(page);
  await open(page, "/console/overview", { width: 1526, height: 480 });
  const side = page.locator('[data-slot="sidebar-container"]');
  const help = side.getByRole("button", { name: "Help" });
  await help.hover();
  const before = await help.boundingBox();
  server.version = "99.0.0";
  await server.later();
  await expect(page.locator("[data-slot=update][role=status]")).toHaveText("An updated version of the console is available.");
  await expect(side.getByRole("button", { name: /^New version/ })).toHaveCount(0);
  expect(await help.boundingBox()).toEqual(before);
  await page.getByRole("heading", { level: 1 }).hover();
  const notice = side.getByRole("button", { name: /^New version/ });
  await expect(notice).toHaveCount(1);
  await notice.scrollIntoViewIfNeeded();
  await expect(notice).toBeInViewport({ ratio: 1 });
});

test("inside a customer's console: nothing leads to what support access cannot open, and an address says why", async ({ page }) => {
  await asSupport(page);
  // No model yet: the first steps are there whatever the other tests have made.
  await page.route("**/v1/admin/models", (route) => route.fulfill({ json: [] }));
  await open(page, "/console/overview", LAPTOP);
  // The whole sentence, as before, on a laptop.
  await expect(page.getByRole("region", { name: "Support access" }).getByText("You act as Example Operator for Example Provider", { exact: false }).first()).toBeVisible();
  // What is no link here has the look of its neighbours: the figures' names, and the first steps'.
  const looks = (names, colour) => names.evaluateAll((all, colour) => [...new Set(all.map((el) => {
    const style = getComputedStyle(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode().parentElement);
    return colour ? `${style.fontWeight} ${style.color}` : style.fontWeight;
  }))], colour);
  const figures = page.locator("main [data-slot=card-description]");
  await expect(figures.first()).toBeVisible();
  expect(await looks(figures, true)).toHaveLength(1);
  const steps = page.locator(".setup-steps li > div");
  await expect(steps).toHaveCount(5);
  expect(await looks(steps, false)).toHaveLength(1);
  const menu = page.getByRole("navigation", { name: "Pages" });
  await expect(menu.getByRole("link", { name: "Knowledge" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
  await menu.getByRole("link", { name: "Knowledge" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Test search" })).toHaveCount(0);

  // Nothing beside the title: on a phone it keeps no room for an icon.
  await page.setViewportSize(PHONE);
  await page.goto("/console/usage");
  const usage = page.getByRole("heading", { level: 1, name: "Usage" });
  await expect(usage).toHaveCSS("padding-inline-end", "0px");
  await page.setViewportSize(LAPTOP);

  await page.goto("/console/settings");
  await expect(page.getByText("Your support access does not include this page")).toBeVisible();
  await expect(page.getByText("Only the customer's own people open it.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Retry|Try again/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Go to the start" }).click();
  await expect(page).toHaveURL(/\/console\/overview/);
});
