// Knowledge: what the assistant has read of a document, and leaving documents and folders of a site out of the answers.
// A small site of this test is read by a source; everything is done as a person does it, by mouse and by keyboard.
import { createServer } from "node:http";
import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, signInAs, test, withTestDatabase } from "./helpers.js";
import { goTo, openRow, pressInRow } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const words = "The office answers by phone every morning and by appointment in the afternoon.";
const form = "who can ask, by when and with which documents, and where the office is.";
const FORMS = { identity: "Electronic identity card", residence: "Change of residence", nursery: "Nursery places", meals: "School meals", register: "Register office", taxes: "Local taxes" };
const PAGES = {
  "/": ["Home", `<p>${words}</p><a href="/fees">Fees</a> <a href="/archive/2019">2019</a> <a href="/archive/2020">2020</a> <a href="/archive/2021">2021</a>`],
  "/fees": ["Fees", `<h2>Amounts</h2><table><tr><th>Document</th><th>Euro</th></tr><tr><td>Certificate</td><td>16</td></tr></table><p>${words} <b>Bring</b> a <a href="/archive/2019">receipt</a>. &lt;img src=x onerror="window.hacked=1"&gt;</p>`],
  "/archive/2019": ["Archive 2019", `<p>In 2019 the certificate cost 12 euro. ${words}</p>`],
  "/archive/2020": ["Archive 2020", `<p>In 2020 the certificate cost 14 euro. ${words}</p>`],
  "/archive/2021": ["Archive 2021", `<p>In 2021 the certificate cost 15 euro. ${words}</p>`],
  // Linked from nowhere: read only by a source that starts here.
  // One page at two addresses, linked from a start page of its own.
  "/twice/": ["Home", `<p>${words}</p><a href="/twice/hours">Hours</a> <a href="/twice/hours/">Hours</a> <a href="/twice/days">Days</a>`],
  "/twice/hours": ["Opening hours", `<p>Open from nine to noon. ${words}</p>`],
  "/twice/hours/": ["Opening hours", `<p>Open from nine to noon, not on holidays. ${words}</p>`],
  "/twice/days": ["Closing days", `<p>Closed on holidays. ${words}</p>`],
  // Pages with one text, as a site's template gives them, and pages of one subject with a text each.
  "/forms/": ["Town forms", `<p>Town forms: ${form}</p>${["identity", "residence", "nursery", "meals", "register", "taxes"].map((p) => `<a href="/forms/${p}">${FORMS[p]}</a>`).join(" ")}`],
  ...Object.fromEntries(Object.entries(FORMS).map(([p, title]) => [`/forms/${p}`, [title, `<p>${title}: ${form}</p>`]])),
  "/registry/": ["Town hall", `<p>${words}</p><a href="/registry/hours">Hours</a> <a href="/registry/fees">Fees</a> <a href="/registry/booking">Booking</a>`],
  "/registry/hours": ["Registry office: opening hours", "<p>The registry office opens from Monday to Friday, from nine to noon, and on Thursday afternoon too.</p>"],
  "/registry/fees": ["Registry office: certificate fees", "<p>A certificate of the registry office costs sixteen euro. It is paid by card at the desk, or online before coming.</p>"],
  "/registry/booking": ["Registry office: how to book", "<p>Whoever needs the registry office books a visit on the site, at least two days before, choosing the desk and the reason.</p>"],
  "/archive/": ["Archive", `<p>${words}</p><a href="/archive/2019">2019</a> <a href="/archive/2020">2020</a> <a href="/archive/2021">2021</a>`],
};
// A site with several folders, read only by a source that starts at /town/.
const TOWN = { "news/1": "News one", "news/2": "News two", "news/3": "News three", "offices/a": "Office A", "offices/b": "Office B", "offices/c": "Office C", "fees/a": "Fee A", "fees/b": "Fee B", "services/a": "Service A", "services/b": "Service B", old: "Old notice", older: "Older notice" };
PAGES["/town/"] = ["Home", `<p>${words}</p>${Object.keys(TOWN).map((path) => `<a href="/town/${path}">${path}</a>`).join(" ")}`];
for (const [path, title] of Object.entries(TOWN)) PAGES[`/town/${path}`] = [title, `<p>${title}. ${words}</p>`];

let site;
test.beforeAll(async () => {
  site = createServer((rq, rs) => {
    const page = PAGES[new URL(rq.url, "http://x").pathname];
    if (!page) return rs.writeHead(404).end();
    rs.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html lang="en"><head><title>${page[0]}</title></head><body><main><h1>${page[0]}</h1>${page[1]}</main></body></html>`);
  });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
});
test.afterAll(() => site.close());

const at = (path) => `http://127.0.0.1:${site.address().port}${path}`;
/** The site as a source, read once (or uploaded documents: `type: "manual"`); removed after `run`. */
async function withSite(request, run, more = {}) {
  const data = { name: `Pages e2e ${Date.now().toString(36)}`, type: "website", ...(more.type === "manual" ? {} : { url: at("/") }), ...more };
  const res = await request.post("/v1/admin/sources", { headers: headers(), data });
  expect(res.ok(), await res.text()).toBe(true);
  const source = await res.json();
  const now = async () => (await request.get(`/v1/admin/sources/${source.id}`, { headers: headers() })).json();
  if (data.type !== "manual") await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
  const remove = () => request.delete(`/v1/admin/sources/${source.id}`, { headers: headers() });
  try {
    await run(source, now);
  } catch (err) {
    // What failed is what one reads: after a time-out the clean-up fails too.
    await remove().catch(() => {});
    throw err;
  }
  await remove();
}
const rowOf = (page, source) => page.locator("section.page:not(.pending) tr", { hasText: source.name });
/** The open window for axe, once a notice that is still coming in has its colours. */
const accessible = async (page) => {
  await page.evaluate(() => Promise.all([...document.querySelectorAll(".toast")].flatMap((el) => el.getAnimations()).map((a) => a.finished.catch(() => {}))));
  await expectAccessible(page, { include: "dialog[open]" });
};
const openDocuments = async (page, source) => {
  await openPage(page, "knowledge");
  await rowOf(page, source).getByRole("button", { name: "Documents", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
  await expect(dialog.getByRole("row", { name: /Home/ })).toBeVisible();
  return dialog;
};

/** Presses the middle of a control with the mouse and leaves the pointer there. */
const pressAt = async (page, control) => {
  // Still and in view, as a hand finds it.
  await control.click({ trial: true });
  const box = await control.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.click(point.x, point.y);
  return point;
};
/** The row whose button is under the pointer, by its name: null when it is on none (a notice is no row). */
const rowUnder = (page, point) =>
  page.evaluate(({ x, y }) => {
    const button = document.elementFromPoint(x, y)?.closest("button,a[href],summary");
    const row = button?.closest("dialog li, dialog tr");
    return row ? (row.querySelector("strong") ?? row.cells[0]).textContent : null;
  }, point);

/** Brings a control to the lower edge of what its window shows, where a notice comes. */
const atLowerEdge = (control) =>
  control.evaluate((el) => {
    const body = el.closest(".dlg-body");
    body.scrollTop += el.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 2;
  });
/** How far the notice stands below this control, and below the head of what scrolls: negative where it is over one of them. */
const belowIt = (control) =>
  control.evaluate((el) => {
    const top = el.closest("dialog").querySelector(".toast-host").getBoundingClientRect().top;
    return Math.min(top - el.getBoundingClientRect().bottom, top - el.closest(".dlg-body").getBoundingClientRect().top - 100);
  });

/** Where the documents window stands: its place, its size and that of its search. */
const frameOf = (dialog) =>
  dialog.evaluate((el) => {
    const { top, left, width, height } = el.getBoundingClientRect();
    return [top, left, width, height, el.querySelector(".dlg-body").clientWidth].map(Math.round).join(" ");
  });
/** Where the list's rows stand, and their buttons. */
const placesOf = (dialog) =>
  dialog.evaluate((el) => [...el.querySelectorAll("tbody tr, tbody td:last-child button")].filter((x) => x.checkVisibility()).map((x) => { const r = x.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)}`; }).join(" "));
/** Sets the browser's text size, as a person does. */
const textSizes = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  return (px) => cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
};

test("a document's text is read as the assistant has it, never as the page's HTML", async ({ page, request }) => {
  await withSite(request, async (source) => {
    await signIn(page);
    const dialog = await openDocuments(page, source);
    await expect(dialog.getByText("5 documents", { exact: true })).toBeVisible();
    await dialog.getByRole("row", { name: /Fees/ }).getByRole("button", { name: /^Read/ }).click();
    await expect(dialog.getByRole("heading", { name: "Fees", level: 3 })).toBeFocused();
    const text = dialog.locator(".sp-text");
    // By section, without the title that is above already.
    await expect(text.getByRole("heading").first()).toHaveText("Amounts");
    await expect(text.getByRole("cell", { name: "16" })).toBeVisible();
    await expect(text).toContainText('<img src=x onerror="window.hacked=1">');
    expect(await text.locator("img, script").count()).toBe(0);
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
    await expect(dialog.getByRole("link", { name: "Open the original page" })).toHaveAttribute("href", /\/fees$/);
    await accessible(page);
    // Back to the list, where the person was.
    await dialog.getByRole("button", { name: "All documents" }).press("Enter");
    await expect(dialog.getByRole("row", { name: /Fees/ }).getByRole("button", { name: /^Read/ })).toBeFocused();
    // Its title opens it too. Escape goes back to the list, with the search as it was; there it closes the window.
    const search = dialog.getByRole("searchbox", { name: "Search titles and addresses" });
    await search.fill("fees");
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await dialog.getByText("Fees", { exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Fees", level: 3 })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("fees");
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});

test("the documents window keeps its place and its size, whatever it holds", async ({ page, request }) => {
  test.setTimeout(90_000);
  await withSite(request, async (source) => {
    await signIn(page);
    const textSize = await textSizes(page);
    for (const [width, height, px] of [[1920, 1080, 16], [1526, 790, 16], [1366, 768, 16], [768, 1024, 16], [390, 844, 16], [360, 780, 20]]) {
      await textSize(px);
      await page.setViewportSize({ width, height });
      await goTo(page, "knowledge");
      let go;
      const wait = new Promise((ok) => (go = ok));
      // A title far longer than the others, which a search leaves out: the columns do not follow it.
      await page.route(/\/pages\?/, async (route) => {
        await wait;
        const response = await route.fetch();
        const json = await response.json();
        for (const p of json.items) if (p.title === "Home") p.title = "Home page of the site, with the news, the notices and everything the offices publish during the year";
        // As after a year of answers: on a phone the line over the list says it on two lines, and a search leaves it out.
        Object.assign(json.cited, { answers: 12_345, citing: 1234 });
        await route.fulfill({ response, json });
      });
      await pressInRow(await openRow(rowOf(page, source)), source.name, "Documents");
      const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
      await expect(dialog.getByText("Loading…")).toBeVisible();
      const seen = { loading: await frameOf(dialog) };
      go();
      await expect(dialog.getByText("5 documents", { exact: true })).toBeVisible();
      seen.list = await frameOf(dialog);
      // Its scroll bar has its own room, there or not (these browsers draw one over the page).
      expect(await dialog.locator(".dlg-body").evaluate((el) => getComputedStyle(el).scrollbarGutter)).toBe("stable");
      const search = dialog.getByRole("searchbox", { name: "Search titles and addresses" });
      const top = async () => Math.round((await search.boundingBox()).y);
      const [searchAt, listAt] = [await top(), await dialog.locator("tbody tr").first().evaluate((el) => Math.round(el.getBoundingClientRect().top))];
      const columnsAt = () => dialog.locator("thead th").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      const columns = await columnsAt();
      for (const [words, rows] of [["archive", 3], ["archive 2019", 1], ["archive 2019 nowhere", 0], ["", 5]]) {
        await search.fill(words);
        await expect(dialog.locator("tbody tr")).toHaveCount(rows);
        seen[`«${words}»`] = await frameOf(dialog);
        expect(await top(), `the search with «${words}» at ${width}`).toBe(searchAt);
        if (rows) expect(await dialog.locator("tbody tr").first().evaluate((el) => Math.round(el.getBoundingClientRect().top)), `the list with «${words}» at ${width}`).toBe(listAt);
        expect(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight), `what the window itself could scroll at ${width}`).toBeLessThan(1);
        if (rows && width > 1200) for (const [i, left] of (await columnsAt()).entries()) expect(Math.abs(left - columns[i]), `column ${i + 1} with «${words}» at ${width}`).toBeLessThan(24);
      }
      await page.unroute(/\/pages\?/);
      await (await openRow(dialog.locator("tbody tr", { hasText: "Fees" }))).getByRole("button", { name: /^Read/ }).click();
      await expect(dialog.getByRole("heading", { name: "Fees", level: 3 })).toBeVisible();
      seen.text = await frameOf(dialog);
      await dialog.getByRole("button", { name: "Do not use this document" }).click();
      await expect(dialog.getByRole("button", { name: "Use this document again" })).toBeVisible();
      seen["text, not used"] = await frameOf(dialog);
      expect(await dialog.evaluate((el) => Math.round(el.querySelector(".sp .notice").getBoundingClientRect().left - el.querySelector(".sp-text").getBoundingClientRect().left)), `the box over the text at ${width}`).toBe(0);
      await dialog.getByRole("button", { name: "Use this document again" }).click();
      await dialog.getByRole("button", { name: "All documents" }).click();
      await dialog.getByRole("button", { name: "Do not use a folder" }).click();
      await expect(dialog.getByRole("heading", { name: "Folders not used" })).toBeVisible();
      seen.folders = await frameOf(dialog);
      await dialog.getByRole("button", { name: "All documents" }).click();
      seen.back = await frameOf(dialog);
      expect(new Set(Object.values(seen)).size, `at ${width}: ${JSON.stringify(seen)}`).toBe(1);
      await dialog.locator(".dlg-close").click();
      await expect(dialog).toHaveCount(0);
    }
  });
});

test("a document is found by any of its words, in any order, with or without accents", async ({ page, request }) => {
  await withSite(
    request,
    async (source) => {
      const titles = { rates: "Tassa sui rifiuti (TARI) 2024", card: "Carta d'identità elettronica" };
      for (const [id, title] of Object.entries(titles)) await request.put(`/v1/admin/sources/${source.id}/documents`, { headers: headers(), data: { externalId: id, title, url: `https://www.site.example/servizi/${id}`, content: `La prima rata scade a giugno. ${words}` } });
      await signIn(page);
      await openPage(page, "knowledge");
      await rowOf(page, source).getByRole("button", { name: "Documents", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
      const search = dialog.getByRole("searchbox", { name: "Search titles and addresses" });
      for (const [typed, title] of [["tari 2024", titles.rates], ["tassa rifiuti", titles.rates], ["carta identità", titles.card], ["Carta d'identita", titles.card], ["servizi card", titles.card]]) {
        await search.fill(typed);
        await expect(dialog.getByText("1 document found", { exact: true }), typed).toBeVisible();
        await expect(dialog.locator("tbody tr"), typed).toHaveText(new RegExp(title.replace(/[()]/g, "\\$&")));
      }
      // What is only in a text is not looked for here, and the empty list says so.
      for (const typed of ["prima rata", "tasse"]) {
        await search.fill(typed);
        await expect(dialog.getByText("0 documents found", { exact: true }), typed).toBeVisible();
        await expect(dialog.getByText("No document has all these words in its title or address. The text of the documents is not searched."), typed).toBeVisible();
      }
    },
    { type: "manual" },
  );
});

test("a document is left out, found among those not used, and used again", async ({ page, request }) => {
  await withSite(request, async (source, now) => {
    await signIn(page);
    const dialog = await openDocuments(page, source);
    const fees = dialog.getByRole("row", { name: /Fees/ });
    // What it means for good is behind the «?» of the line over the list, and moves nothing when the first one is out.
    const forGood = dialog.getByText("Pages not used stay out for good, also when their text or address changes.", { exact: false });
    await expect(forGood).toBeHidden();
    const [home, before] = [dialog.locator("tbody tr").last(), await placesOf(dialog)];
    await expect(home).toContainText("Home");
    await home.getByRole("button", { name: /^Do not use/ }).press("Enter");
    await expect(home.getByText("not used", { exact: true })).toBeVisible();
    expect(await placesOf(dialog), "the rows and their buttons after the first «Do not use»").toBe(before);
    await home.getByRole("button", { name: /^Use again/ }).press("Enter");
    await expect(home.getByText("in use", { exact: true })).toBeVisible();
    await fees.getByRole("button", { name: /^Do not use/ }).press("Enter");
    await expect(fees.getByText("not used", { exact: true })).toBeVisible();
    await dialog.locator(".sp-line").getByRole("button", { name: "Read more" }).click();
    await expect(forGood).toBeVisible();
    await dialog.locator(".sp-line").getByRole("button", { name: "Read more" }).click();
    await fees.getByRole("button", { name: /^Use again/ }).press("Enter");
    await fees.getByRole("button", { name: /^Do not use/ }).press("Enter");
    // The same button with its other word keeps the focus.
    await expect(fees.getByRole("button", { name: /^Use again/ })).toBeFocused();
    await expect(dialog.getByText("5 documents · 1 not used")).toBeVisible();
    const said = dialog.locator(".toast-text");
    // The notice names the page.
    await expect(said).toHaveText("The answers no longer use “Fees”.");
    // The notice covers no button of the last row once the list is at its end, on a phone and with a larger text too; on a wider screen none at all.
    const was = page.viewportSize();
    const textSize = await textSizes(page);
    for (const [width, height, px] of [[1920, 480, 16], [1366, 480, 16], [768, 480, 16], [390, 560, 16], [360, 640, 20]]) {
      await page.setViewportSize({ width, height });
      await textSize(px);
      const room = () =>
        dialog.evaluate((el) => {
          const body = el.querySelector(".dlg-body");
          body.scrollTop = body.scrollHeight;
          const shown = [...el.querySelectorAll("tbody tr")].map((r) => r.getBoundingClientRect()).filter((r) => r.height > 0);
          return el.querySelector(".toast-host").getBoundingClientRect().top - shown.at(-1).bottom;
        });
      await expect.poll(room, { message: `room between the last row and the notice at ${width}, text ${px} px` }).toBeGreaterThanOrEqual(0);
      if (width < 761) continue;
      const beside = await dialog.evaluate((el) => Math.min(...[...el.querySelectorAll("tbody td:last-child button")].filter((b) => b.checkVisibility()).map((b) => b.getBoundingClientRect().left)) - el.querySelector(".toast-host").getBoundingClientRect().right);
      expect(beside, `room beside the notice at ${width}`).toBeGreaterThan(0);
    }
    // On a tall screen too it stands in the window, just above its foot, never across its edge.
    await textSize(16);
    for (const [width, height] of [[1920, 1080], [1526, 790], [768, 1024], [700, 1024]]) {
      await page.setViewportSize({ width, height });
      await (await openRow(fees)).getByRole("button", { name: /^(Do not use|Use again)/ }).press("Enter");
      const inside = () => dialog.evaluate((el) => Math.round(el.getBoundingClientRect().bottom - el.querySelector(".toast-host").getBoundingClientRect().bottom));
      await expect.poll(inside, { message: `from the notice to the window's foot at ${width}` }).toBe(12);
    }
    // Pressed where the notice comes, a row's button goes up from under it, and the notice stays low: the list goes by under it.
    for (const [width, height, px] of [[390, 560, 16], [360, 640, 20]]) {
      await page.setViewportSize({ width, height });
      await textSize(px);
      const use = (await openRow(dialog.locator("tbody tr", { hasText: "Archive 2020" }))).getByRole("button", { name: /^(Do not use|Use again)/ });
      for (const text of [/no longer use “Archive 2020”/, /use “Archive 2020” again/]) {
        await atLowerEdge(use);
        await use.press("Enter");
        await expect(said).toHaveText(text);
        await expect.poll(() => belowIt(use), { message: `the button and the notice at ${width}, text ${px} px` }).toBeGreaterThanOrEqual(0);
      }
    }
    await textSize(16);
    await page.setViewportSize(was);
    await fees.getByRole("button", { name: /^Use again/ }).press("Enter");
    await fees.getByRole("button", { name: /^Do not use/ }).press("Enter");
    await expect(said).toHaveText("The answers no longer use “Fees”.");
    expect(await now()).toMatchObject({ documentCount: 5, leftOutPages: 1 });
    await dialog.getByRole("button", { name: "Undo" }).click();
    await expect(fees.getByText("not used", { exact: true })).toHaveCount(0);
    expect(await now()).toMatchObject({ leftOutPages: 0 });
    // From its text, too: the list behind says the same.
    await fees.getByRole("button", { name: /^Read/ }).click();
    await dialog.getByRole("button", { name: "Do not use this document" }).click();
    await expect(dialog.getByText("The answers do not use it. Its text stays up to date.")).toBeVisible();
    await expect(said).toBeVisible();
    await dialog.getByRole("button", { name: "All documents" }).click();
    // It was about the view left.
    await expect(said).toBeHidden();
    await expect(fees.getByRole("button", { name: /^Read/ })).toBeFocused();
    await dialog.getByLabel("Show", { exact: true }).selectOption({ label: "Not used" });
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await expect(fees).toBeVisible();
    await dialog.getByLabel("Show", { exact: true }).selectOption({ label: "All" });
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("archive/20");
    await expect(dialog.getByRole("row")).toHaveCount(4);
    // Only what was found is counted while one searches.
    await expect(dialog.locator(".sp-line")).toHaveText("3 documents found?", { useInnerText: true });
    // Every word, in any order.
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("2019 ARCHIVE");
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await expect(dialog.getByRole("row", { name: /Archive 2019/ })).toBeVisible();
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("nothing like it");
    await expect(dialog.getByText("No document has all these words in its title or address.", { exact: false })).toBeVisible();
    // The list of sources says how many are not used.
    await dialog.locator(".dlg-close").click();
    await expect(page.locator("section.page:not(.pending) tr", { hasText: source.name }).getByText("1 not used")).toBeVisible();
  });
});

test("two documents of a source that are the same page change together, and the notice says so", async ({ page, request }) => {
  await withSite(
    request,
    async (source, now) => {
      await signIn(page);
      const dialog = await openDocuments(page, source);
      const same = dialog.locator("tbody tr", { hasText: "Opening hours" });
      const marked = dialog.getByText("not used", { exact: true }).filter({ visible: true });
      await expect(same).toHaveCount(2);
      // The first of them grows above the second: the button pressed stays under the hand, where the window can scroll.
      const size = page.viewportSize();
      await page.setViewportSize({ width: 1366, height: 440 });
      // Not every browser keeps the place by itself.
      await dialog.locator(".dlg-body").evaluate((el) => (el.style.overflowAnchor = "none"));
      const button = same.last().getByRole("button", { name: /^(Do not use|Use again)/ });
      for (const count of [2, 0]) {
        const point = await pressAt(page, button);
        await expect(marked).toHaveCount(count);
        const box = await button.boundingBox();
        expect(Math.abs(box.y + box.height / 2 - point.y), `the button moved, ${count} not used`).toBeLessThan(2);
      }
      await page.setViewportSize(size);
      await same.first().getByRole("button", { name: /^Do not use/ }).click();
      await expect(dialog.locator(".toast-text")).toHaveText("The answers no longer use “Opening hours”. Another document of this source has the same address: changed too.");
      await expect(marked).toHaveCount(2);
      await expect(same.getByRole("button", { name: /^Use again/ })).toHaveCount(2);
      await expect(dialog.getByText("4 documents · 2 not used", { exact: true })).toBeVisible();
      expect(await now()).toMatchObject({ leftOutPages: 2 });
      await dialog.getByRole("button", { name: "Undo" }).click();
      await expect(marked).toHaveCount(0);
      await expect(dialog.getByText("4 documents", { exact: true })).toBeVisible();
      expect(await now()).toMatchObject({ leftOutPages: 0 });
    },
    { url: at("/twice/") },
  );
});

test("the documents say how often answers cite them, and which ones are never cited", async ({ page, request }) => {
  await withSite(request, async (source) => {
    const said = `e2e${Date.now().toString(36)}`;
    // Two answers cite the fees, one of them half a year ago; one cites the home page.
    await withTestDatabase(async (sql) => {
      const [{ tenant_id: tenant }] = await sql`SELECT tenant_id FROM knowledge_sources WHERE id = ${source.id}`;
      const [w] = await sql`SELECT id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
      const docs = Object.fromEntries((await sql`SELECT id, title FROM documents WHERE source_id = ${source.id}`).map((d) => [d.title, d.id]));
      for (const [i, [title, days]] of [["Fees", 0], ["Fees", 180], ["Home", 2]].entries()) {
        const id = `${said}${i}`;
        await sql`INSERT INTO conversations (id, tenant_id, widget_id, assistant_id, subject_id, subject_kind, created_at) VALUES (${id}, ${tenant}, ${w.id}, ${w.assistant_id}, ${said}, 'anonymous', now() - make_interval(days => ${days}))`;
        await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, citations, created_at)
          VALUES (${id}, ${tenant}, ${id}, 'assistant', 'x', 'complete', ${sql.json([{ index: 1, documentId: docs[title], title, url: null }])}, now() - make_interval(days => ${days}))`;
      }
    });
    try {
      await signIn(page);
      const dialog = await openDocuments(page, source);
      const cell = (name) => dialog.getByRole("row", { name }).getByRole("cell").nth(1);
      await expect(cell(/Fees/)).toHaveText(/^in 1 answerlast on \d/);
      await expect(cell(/Archive 2019/)).toHaveText(/^neveradded on \d/);
      await expect(dialog.locator(".sp-line")).toHaveText(/^5 documentsSource cited in 2 answers out of \d+\?$/);
      // The days counted, and what the figures do not say, are behind the «?».
      const days = dialog.getByText(/^Answers from .+ to .+: \d+\. Answers that cite this source: 2\. Never cited does not mean useless/);
      await expect(days).toBeHidden();
      await dialog.locator(".sp-line").getByRole("button", { name: "Read more" }).click();
      await expect(days).toBeVisible();
      await dialog.getByLabel("Answers", { exact: true }).selectOption({ label: "Last 12 months" });
      await expect(cell(/Fees/)).toHaveText(/^in 2 answers/);
      // Twelve months asked for, half a year of answers: the period says why it starts there.
      await expect(dialog.getByText(/^Answers from .+\. There are no answers before \d[^.]*\./)).toBeVisible();
      const show = dialog.getByLabel("Show", { exact: true });
      await show.selectOption({ label: "Cited, the most cited first" });
      await expect(dialog.getByRole("row")).toHaveCount(3);
      await expect(dialog.getByRole("row").nth(1)).toContainText("Fees");
      await show.selectOption({ label: "Never cited" });
      await expect(dialog.getByRole("row")).toHaveCount(4);
      await expect(dialog.getByText("Never cited does not mean useless", { exact: false })).toBeVisible();
      await accessible(page);
    } finally {
      await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE subject_id = ${said}`);
    }
  });
});

test("on a phone the choices over the documents are behind «Filters», which closes by itself without closing the window", async ({ page, request }) => {
  await withSite(request, async (source) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await goTo(page, "knowledge");
    await pressInRow(await openRow(page.locator("section.page:not(.pending) tr", { hasText: source.name })), source.name, "Documents");
    const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
    const button = dialog.getByRole("button", { name: /^Filters/ });
    const show = dialog.getByLabel("Show", { exact: true });
    await expect(button).toHaveText("Filters");
    await expect(show).toBeHidden();
    const first = dialog.locator("tbody tr").first();
    const at = () => first.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await at();
    await button.click();
    await show.selectOption({ label: "Not used" });
    await expect(button).toHaveText("Filters (1)");
    await expect(dialog.getByText("No document matches.")).toBeVisible();
    await show.selectOption({ label: "All" });
    await expect(button).toHaveText("Filters");
    await expect(first).toBeVisible();
    expect(await at(), "the list under the panel does not move").toBe(before);
    await accessible(page);
    // Escape closes the panel; the next one closes the window.
    await show.press("Escape");
    await expect(show).toBeHidden();
    await expect(button).toBeFocused();
    await expect(dialog).toBeVisible();
    await button.click();
    await button.press("Escape");
    await expect(show).toBeHidden();
    await expect(dialog).toBeVisible();
    // The keyboard past it closes it too: it would hide the rows that have the focus.
    await button.click();
    await expect(show).toBeVisible();
    await button.press("Tab");
    await expect(show).toBeHidden();
    await expect(dialog).toBeVisible();
    // A tap on the list closes it too, and opens nothing under the finger.
    await button.click();
    await dialog.locator("tbody tr").last().locator("button.row-head").click();
    await expect(show).toBeHidden();
    await expect(dialog.locator("tbody tr.open")).toHaveCount(0);
    await button.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});

test("a page left out is out in a source added later too, which says so, and in a document typed with its address", async ({ page, request }) => {
  await withSite(request, async (first) => {
    await request.post(`/v1/admin/sources/${first.id}/left-out`, { headers: headers(), data: { externalId: at("/fees") } });
    await withSite(request, async (source, now) => {
      expect(await now()).toMatchObject({ documentCount: 5, leftOutPages: 1 });
      await signIn(page);
      const dialog = await openDocuments(page, source);
      const fees = dialog.getByRole("row", { name: /Fees/ });
      await expect(fees.getByText("not used", { exact: true })).toBeVisible();
      await expect(fees.getByText("The page at this address was already left out of the answers.")).toBeVisible();
      // Which other pages it does not hold for is one tap away.
      await expect(dialog.getByText(/such as \?lang=en/)).toBeHidden();
      await dialog.locator(".sp-line").getByRole("button", { name: "Read more" }).click();
      await expect(dialog.getByText(/such as \?lang=en/)).toBeVisible();
      await accessible(page);
      await fees.getByRole("button", { name: /^Read/ }).click();
      await expect(dialog.getByText("The answers do not use it. Its text stays up to date. The page at this address was already left out of the answers.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(fees).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
    await withSite(
      request,
      async (files, now) => {
        await page.reload();
        await openPage(page, "knowledge");
        await rowOf(page, files).getByRole("button", { name: "Documents", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: `${files.name} · documents` });
        await dialog.getByLabel("Title", { exact: true }).fill("Fees");
        await dialog.getByLabel("Page address (optional)").fill(at("/fees/"));
        await dialog.getByLabel("Content", { exact: true }).fill("The certificate costs 16 euro, by phone too.");
        await dialog.getByRole("button", { name: "Save document" }).click();
        await expect(dialog.locator(".toast-text")).toHaveText("Saved, but the answers do not use it.");
        const typed = dialog.getByRole("row", { name: /Fees/ });
        await expect(typed.getByText("not used", { exact: true })).toBeVisible();
        expect(await now()).toMatchObject({ documentCount: 1, leftOutPages: 1 });
        // The notice covers no «Save document», on a phone and with a larger text too.
        const was = page.viewportSize();
        const cdp = await page.context().newCDPSession(page);
        for (const [width, height, px] of [[1366, 768, 16], [390, 844, 16], [390, 600, 16], [360, 780, 20]]) {
          await page.setViewportSize({ width, height });
          await cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
          // Saved at this size: an open window that only changes size keeps the place its notice had.
          const close = dialog.locator(".toast-close");
          if (await close.isVisible()) await close.click();
          await expect(dialog.locator(".toast-text")).toBeHidden();
          await dialog.getByLabel("Content", { exact: true }).fill(`The certificate costs 16 euro, by phone too (${width} x ${height}).`);
          await dialog.getByRole("button", { name: "Save document" }).click();
          await expect(dialog.locator(".toast-text")).toBeVisible();
          // At the form's end, and while the button is held at the foot of the window.
          const over = (atEnd) =>
            dialog.evaluate((el, atEnd) => {
              const body = el.querySelector(".dlg-body");
              body.scrollTop = atEnd ? body.scrollHeight : body.scrollHeight - body.clientHeight - 120;
              const notice = el.querySelector(".toast-host").getBoundingClientRect();
              const save = [...el.querySelectorAll("form button[type=submit]")].at(-1).getBoundingClientRect();
              // On a wide screen it stands beside the button.
              return Math.min(Math.round(notice.bottom - save.top), Math.round(notice.right - save.left));
            }, atEnd);
          for (const atEnd of [true, false]) await expect.poll(() => over(atEnd), { message: `the notice over the button at ${width}, text ${px} px, ${atEnd ? "at" : "before"} the end` }).toBeLessThanOrEqual(0);
          expect(await dialog.locator(".toast-text").evaluate((el) => el.getBoundingClientRect().width), `room for the words at ${width}, text ${px} px`).toBeGreaterThan(120);
        }
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
        await page.setViewportSize(was);
        // The way back is in the notice; the page is used again where it was left out too.
        await dialog.locator(".toast").getByRole("button", { name: "Use again" }).click();
        await expect(typed.getByText("not used", { exact: true })).toHaveCount(0);
        expect(await now()).toMatchObject({ leftOutPages: 0 });
        expect((await (await request.get(`/v1/admin/sources/${first.id}`, { headers: headers() })).json()).leftOutPages).toBe(0);
      },
      { type: "manual" },
    );
  });
});

test("a file uploaded again after it was left out says that the answers do not use it, with the way back", async ({ page, request }) => {
  await withSite(
    request,
    async (source, now) => {
      const hours = { name: "hours.txt", mimeType: "text/plain", buffer: Buffer.from("The offices open every morning at nine.") };
      const library = { name: "library.txt", mimeType: "text/plain", buffer: Buffer.from("The library lends books for a month.") };
      const sent = await (await request.post(`/v1/admin/sources/${source.id}/files`, { headers: headers(), multipart: { file: hours } })).json();
      await request.post(`/v1/admin/sources/${source.id}/left-out`, { headers: headers(), data: { documentId: sent.results[0].documentId } });
      await signIn(page);
      await openPage(page, "knowledge");
      await rowOf(page, source).getByRole("button", { name: "Upload files" }).click();
      const dialog = page.getByRole("dialog", { name: `Upload to ${source.name}` });
      await dialog.locator('input[type="file"]').setInputFiles([hours, library]);
      await dialog.locator("button[type=submit]").click();
      const row = dialog.getByRole("row", { name: /hours\.txt/ });
      await expect(row.getByText("saved, not used", { exact: true })).toBeVisible();
      await expect(row.getByText("This document had been left out of the answers, and stays out.")).toBeVisible();
      await expect(dialog.getByRole("row", { name: /library\.txt/ }).getByText("saved", { exact: true })).toBeVisible();
      await expect(dialog.getByText("The answers do not use 1 of the files read: the list above says which.")).toBeVisible();
      await accessible(page);
      expect(await now()).toMatchObject({ documentCount: 2, leftOutPages: 1 });
      // On a phone its row is open already, and says each thing once.
      const was = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(row.locator("button.row-head")).toHaveAttribute("aria-expanded", "true");
      await expect(row.getByRole("button", { name: "Use again «hours.txt»" })).toBeVisible();
      for (const said of ["saved, not used", "This document had been left out of the answers, and stays out."]) await expect(row.getByText(said, { exact: true }).filter({ visible: true })).toHaveCount(1);
      await page.setViewportSize(was);
      await row.getByRole("button", { name: "Use again «hours.txt»" }).press("Enter");
      await expect(row.getByText("The answers use it again.")).toBeFocused();
      // The foot says the same as the list.
      await expect(dialog.getByText("2 files read.")).toBeVisible();
      await expect(dialog.getByText(/The answers do not use 1/)).toHaveCount(0);
      expect(await now()).toMatchObject({ leftOutPages: 0 });
      // Read with the window closed: the message says it too, and its results have the same way back.
      await request.post(`/v1/admin/sources/${source.id}/left-out`, { headers: headers(), data: { documentId: sent.results[0].documentId } });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await rowOf(page, source).getByRole("button", { name: "Upload files" }).click();
      let answer;
      const wait = new Promise((ok) => (answer = ok));
      await page.route(`**/v1/admin/sources/${source.id}/files`, async (route) => {
        await wait;
        await route.continue();
      });
      await dialog.locator('input[type="file"]').setInputFiles([hours, library]);
      await dialog.locator("button[type=submit]").click();
      await expect(dialog).toContainText("Reading");
      const [mark, before] = [() => page.locator("section.page:not(.pending)").evaluate((el) => (el.dataset.before = "")), page.locator("[data-before]")];
      await mark();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      // The list is drawn again as the window closes, once by itself when all is read, and once more after the results.
      await expect(before).toHaveCount(0);
      await mark();
      answer();
      await expect(page.locator(".toast-text:visible")).toHaveText(`Upload to “${source.name}”: 2 of 2 files read. The answers do not use 1 of them.`);
      await expect(before).toHaveCount(0);
      await expect(rowOf(page, source).getByText("1 not used", { exact: true })).toBeVisible();
      await page.locator(".toast-action", { hasText: "See the results" }).click();
      await row.getByRole("button", { name: "Use again «hours.txt»" }).press("Enter");
      await expect(row.getByText("The answers use it again.")).toBeFocused();
      expect(await now()).toMatchObject({ leftOutPages: 0 });
      // The list behind says it too.
      await page.keyboard.press("Escape");
      await expect(rowOf(page, source).getByText("1 not used", { exact: true })).toHaveCount(0);
    },
    { type: "manual" },
  );
});

test("a file used again keeps its row as tall: the next press is on no other file", async ({ page, request }) => {
  await withSite(
    request,
    async (source) => {
      const files = ["hours.txt", "library.txt", "museum.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`${name}: the offices open every morning at nine.`) }));
      for (const file of files) {
        const sent = await (await request.post(`/v1/admin/sources/${source.id}/files`, { headers: headers(), multipart: { file } })).json();
        await request.post(`/v1/admin/sources/${source.id}/left-out`, { headers: headers(), data: { documentId: sent.results[0].documentId } });
      }
      await signIn(page);
      await openPage(page, "knowledge");
      await rowOf(page, source).getByRole("button", { name: "Upload files" }).click();
      const dialog = page.getByRole("dialog", { name: `Upload to ${source.name}` });
      await dialog.locator('input[type="file"]').setInputFiles(files);
      await dialog.locator("button[type=submit]").click();
      for (const [name, width, height] of [["hours.txt", 1526, 900], ["library.txt", 390, 844]]) {
        await page.setViewportSize({ width, height });
        const row = dialog.locator("tbody tr", { hasText: name });
        const next = () => row.evaluate((el) => Math.round(el.nextElementSibling.getBoundingClientRect().top - el.getBoundingClientRect().top));
        await row.getByRole("button", { name: `Use again «${name}»` }).click({ trial: true });
        const before = await next();
        const point = await pressAt(page, row.getByRole("button", { name: `Use again «${name}»` }));
        await expect(row.getByText("The answers use it again.")).toBeFocused();
        expect(await next(), `the next file at ${width}`).toBe(before);
        expect([null, name], `under the pointer at ${width}`).toContain(await rowUnder(page, point));
      }
      await expect(dialog.getByRole("button", { name: /^Use again/ })).toHaveCount(1);
    },
    { type: "manual" },
  );
});

test("a corrected address says how many documents are outside it, and they go only once somebody confirms", async ({ page, request }) => {
  await withSite(request, async (source, now) => {
    await signIn(page);
    await openPage(page, "knowledge");
    const row = rowOf(page, source);
    const correct = async (path) => {
      await row.getByRole("button", { name: "Edit", exact: true }).click();
      const form = page.getByRole("dialog", { name: new RegExp(`Edit.*${source.name}`) });
      await form.getByLabel("URL", { exact: true }).fill(at(path));
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await expect(form).toHaveCount(0);
    };
    const said = page.locator(".toast-text").last();
    await correct("/archive/");
    await expect(said).toHaveText("Saved. The source is being read again. 2 documents are outside the new address: they stay as they are, and are deleted only if you confirm it here after the read.");
    // Once the read has ended the message is over, under a pointer at rest too.
    await page.locator(".toast").hover();
    await expect(row.getByText("to confirm", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast")).toBeHidden({ timeout: 1000 });
    await expect(row.getByText("The address was changed and 2 documents are outside it: nothing was removed.")).toBeVisible();
    expect(await now()).toMatchObject({ documentCount: 6, shorterList: { outside: 2, toRemove: 2 } });
    // Overview says it in its own words.
    const { alerts } = await (await request.get("/v1/admin/capacity?days=7&tz=UTC", { headers: headers() })).json();
    expect(alerts.find((a) => a.code === "source_list_refused" && a.params.source === source.name)?.params).toMatchObject({ outside: 2 });
    // Wrong after all: corrected again, nothing is asked.
    await correct("/");
    await expect(said).toHaveText("Saved. The source is being read again.");
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
    expect(await now()).toMatchObject({ documentCount: 5, shorterList: null });
    // Right: what goes is shown before it goes. A read so short that the list never showed it leaves the message there.
    const list = /\/v1\/admin\/sources$/;
    await page.route(list, async (route) => {
      await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
      await route.fallback();
    });
    await correct("/archive/");
    await expect(said).toContainText("they stay as they are");
    await page.locator(".toast").hover();
    await expect(row.getByText("to confirm", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.unroute(list);
    await expect(page.locator(".toast")).toBeVisible();
    await row.getByRole("button", { name: "Delete 2 documents" }).click();
    // One name for the act, how many, and both addresses; what was said of them before is over.
    const dialog = page.getByRole("dialog", { name: "Delete 2 documents?" });
    await expect(dialog.getByText(`The address was changed from ${at("/")} to ${at("/archive/")}`)).toBeVisible();
    await expect(page.locator(".toast")).toBeHidden({ timeout: 1000 });
    await expect(dialog.getByRole("listitem")).toHaveText(["Fees", "Home"]);
    await expect(dialog.getByText("If the new address is wrong, correct it with Edit: the documents stay.")).toBeVisible();
    await accessible(page);
    await dialog.getByRole("button", { name: "Delete 2 documents" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await now()).documentCount, { timeout: 20_000 }).toBe(4);
    await expect(said).toHaveText(`2 documents deleted from “${source.name}”.`, { timeout: 20_000 });
    await expect(row.getByText("to confirm", { exact: true })).toHaveCount(0);
    expect(await now()).toMatchObject({ status: "succeeded", shorterList: null });
  });
});

test("the question before documents are deleted keeps its button in sight, and asks again when their number changed", async ({ page, request }) => {
  test.setTimeout(90_000);
  await withSite(
    request,
    async (source) => {
      const list = (n) => ({ id: `list-${n}`, items: 40, lastComplete: 40 + n, held: true, listedBy: "website", toRemove: n, outside: n - 2, oldUrl: "https://www.servizi.example.com/sportello/", titles: Array.from({ length: Math.min(n, 10) }, (_, i) => `Avviso pubblico numero ${i + 1} per la concessione di contributi alle famiglie`) });
      let shorterList = list(57);
      const over = async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        for (const s of Array.isArray(body) ? body : [body]) if (s.id === source.id) Object.assign(s, { type: "website", url: "https://www.servizi.example.com/sportello/documenti/", status: "succeeded", shorterList });
        await route.fulfill({ response, json: body });
      };
      await page.route(new RegExp(`/v1/admin/sources(/${source.id})?$`), (route) => (route.request().method() === "GET" ? over(route) : route.fallback()));
      const sent = [];
      await page.route(`**/v1/admin/sources/${source.id}/sync`, (route) => {
        sent.push(route.request().postDataJSON());
        shorterList = list(3);
        return route.fulfill({ status: 409, json: { error: { code: "conflict", message: "another list", details: { reason: "list_changed" } } } });
      });
      allowConsoleError(page, /409 \(Conflict\) .*\/sync$/);
      await signIn(page);
      const textSize = await textSizes(page);
      for (const [width, height, px] of [[360, 780, 20], [390, 844, 16], [1366, 768, 16]]) {
        shorterList = list(57);
        await textSize(px);
        await page.reload();
        await page.setViewportSize({ width, height });
        await goTo(page, "knowledge");
        await (await openRow(rowOf(page, source))).getByRole("button", { name: "Delete 57 documents" }).click();
        const dialog = page.getByRole("dialog", { name: "Delete 57 documents?" });
        await expect(dialog.getByText("2 of them are inside the new address too, but the last read did not find them.")).toBeVisible();
        await expect(dialog.getByRole("listitem")).toHaveCount(11);
        const act = dialog.getByRole("button", { name: "Delete 57 documents" });
        const { bottom, screen } = await act.evaluate((el) => ({ bottom: Math.round(el.getBoundingClientRect().bottom), screen: innerHeight }));
        expect(bottom, `the button at ${width}, text ${px} px`).toBeLessThanOrEqual(screen);
        expect(await dialog.locator(".dlg-body").evaluate((el) => el.scrollHeight - el.clientHeight), `only the list scrolls at ${width}`).toBeLessThanOrEqual(1);
        await accessible(page);
        // Another number since: nothing was deleted, and the new one is asked.
        await act.click();
        const again = page.getByRole("dialog", { name: "Delete 3 documents?" });
        await expect(again.getByText("The list changed meanwhile: your acceptance was not sent. Check the new one.")).toBeVisible();
        await expect(again.getByRole("button", { name: "Delete 3 documents" })).toBeVisible();
        await again.getByRole("button", { name: "Cancel" }).click();
      }
      expect(sent).toHaveLength(3);
      expect(sent[0]).toEqual({ acceptShorterList: { id: "list-57" } });
      await textSize(16);
    },
    { type: "manual" },
  );
});

test("the documents say that their source is being read, and offer the newer list at its end", async ({ page, request }) => {
  await withSite(request, async (source) => {
    let running = true;
    await page.route(new RegExp(`/v1/admin/sources(/${source.id})?$`), async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const s of Array.isArray(body) ? body : [body]) if (s.id === source.id && running) s.status = "running";
      await route.fulfill({ response, json: body });
    });
    await signIn(page);
    const dialog = await openDocuments(page, source);
    const line = dialog.locator(".sp-line");
    await expect(line).toContainText("Being read now…");
    const before = await placesOf(dialog);
    // Three pages gone since: the list does not change by itself.
    for (const path of ["/archive/2019", "/archive/2020", "/archive/2021"]) await request.post(`/v1/admin/sources/${source.id}/left-out`, { headers: headers(), data: { externalId: at(path) } });
    running = false;
    const update = line.getByRole("button", { name: "Update the list" });
    await expect(update).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText("not used", { exact: true })).toHaveCount(0);
    expect(await placesOf(dialog), "the rows while and after it is read").toBe(before);
    await accessible(page);
    await update.press("Enter");
    await expect(dialog.getByText("not used", { exact: true })).toHaveCount(3);
    await expect(line).toBeFocused();
    await expect(update).toHaveCount(0);
  });
});

test("documents that cannot be read say why, with the way to try again", async ({ page, request }) => {
  await withSite(request, async (source) => {
    await signIn(page);
    allowConsoleError(page, /500 \(Internal Server Error\) .*\/pages\?/);
    let broken = true;
    await page.route(/\/pages\?/, (route) => (broken ? route.fulfill({ status: 500, json: { error: { code: "internal_error", message: "x" } } }) : route.continue()));
    await openPage(page, "knowledge");
    await rowOf(page, source).getByRole("button", { name: "Documents", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
    const again = dialog.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible();
    await again.press("Enter");
    await expect(again).toBeFocused();
    broken = false;
    await again.press("Enter");
    await expect(dialog.getByRole("row", { name: /Home/ })).toBeVisible();
    const size = page.viewportSize();
    const line = async () => {
      const heights = [];
      for (const at of [{ width: 390, height: 844 }, size]) {
        await page.setViewportSize(at);
        heights.push(await dialog.locator(".sp-line").evaluate((el) => Math.round(el.getBoundingClientRect().height)));
      }
      return heights.join(" ");
    };
    const withList = await line();
    // A search that fails: no second window, and no old list under the new words.
    broken = true;
    const search = dialog.getByRole("searchbox", { name: "Search titles and addresses" });
    await search.fill("archive");
    await expect(again).toBeVisible();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await expect(dialog.locator("tbody tr").filter({ visible: true })).toHaveCount(0);
    expect(await line(), "the line over the list, with an error and without").toBe(withList);
    await expect(search).toHaveValue("archive");
    await accessible(page);
    broken = false;
    await again.press("Enter");
    await expect(dialog.locator("tbody tr")).toHaveCount(3);
    await expect(again).toHaveCount(0);
  });
});

/** Asks the test's assistant, which reads `source` too, as a visitor does: the conversation's id once it has answered. */
async function askAbout(page, request, source, question) {
  const assistantId = await withTestDatabase(async (sql) => (await sql`SELECT assistant_id FROM widgets WHERE id = ${seed().widgetId}`)[0].assistant_id);
  expect((await request.post(`/v1/admin/assistants/${assistantId}/sources`, { headers: headers(), data: { sourceId: source.id } })).ok()).toBe(true);
  const { status, id } = await page.evaluate(
    async ({ widgetId, question }) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-read-text-${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content: question }, token);
      for (let i = 0; i < 200; i++) {
        const r = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (r.status !== "queued" && r.status !== "running") return { status: r.status, id: conv.id };
        await new Promise((ok) => setTimeout(ok, 50));
      }
      return { status: "running" };
    },
    { widgetId: seed().widgetId, question },
  );
  expect(status).toBe("completed");
  return id;
}

for (const [what, start, question, cites] of [
  ["of several pages with one text the one it quotes", "/forms/", "How do I ask for the electronic identity card?", ["Electronic identity card"]],
  ["each page it quotes", "/registry/", "Registry office: opening hours, certificate fees, how to book", ["Registry office: certificate fees", "Registry office: how to book", "Registry office: opening hours"]],
])
  test(`an answer's details list first what it cites, under its numbers: ${what}`, async ({ page, request }) => {
    await withSite(
      request,
      async (source) => {
        await signIn(page);
        const asked = `${question} ${Date.now().toString(36)}`;
        const id = await askAbout(page, request, source, asked);
        const { citations } = (await (await request.get(`/v1/admin/conversations/${id}/messages`, { headers: headers() })).json()).items.at(-1);
        expect(citations.map((c) => c.title).sort()).toEqual(cites);
        await openPage(page, "conversations");
        await page.getByRole("button", { name: asked }).first().click();
        await page.locator("dialog[open]").last().getByRole("button", { name: "Details" }).click();
        const details = page.getByRole("dialog", { name: "Answer details" });
        /** The numbers and titles under a heading. */
        const under = (heading) =>
          details.getByRole("heading", { name: heading, exact: true }).evaluate((el) => [...el.nextElementSibling.children].map((li) => [li.value, li.querySelector("strong").textContent]));
        expect(await under("Cited in the answer")).toEqual(citations.map((c) => [c.index, c.title]));
        // What one looks for there comes before the measures.
        await expect(details.getByRole("heading", { level: 3 })).toHaveText(["Sources", "Tools", "Time and model", "Timeline"]);
        // What was only found is told apart: with one text on every page, another one had been found.
        if (cites.length === 1) {
          expect((await under("Found by the search, not cited in the answer")).map(([, title]) => title)).toContain("Town forms");
          await accessible(page);
        }
        // The first button leads to the page the answer cites.
        await details.getByRole("button", { name: /^Read the text/ }).first().click();
        await expect(page.getByRole("heading", { name: citations[0].title, level: 3 })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(details).toBeVisible();
        // On a phone with a larger text too, the addresses stay in the window, and the window's head in sight.
        const [size, textSize] = [page.viewportSize(), await textSizes(page)];
        await page.setViewportSize({ width: 360, height: 780 });
        await textSize(20);
        const past = (what) => details.evaluate((el, what) => (what === "body" ? el.querySelector(".dlg-body").scrollWidth - el.querySelector(".dlg-body").clientWidth : el.scrollHeight - el.clientHeight), what);
        expect(await past("body"), "wider than the window").toBeLessThan(1);
        expect(await past("window"), "what the window itself could scroll").toBeLessThan(1);
        await textSize(16);
        await page.setViewportSize(size);
        if (cites.length > 1) return;
        // A question left without an answer: what was found, with nothing said of an answer.
        await page.route("**/v1/admin/conversations/*/runs", async (route) => {
          const response = await route.fetch();
          const { items } = await response.json();
          await route.fulfill({ response, json: { items: items.map((t) => ({ ...t, status: "failed", answerMessageId: null, sources: t.sources.map((x) => ({ ...x, cited: undefined, url: `${x.url}/${"richiesta".repeat(9)}` })) })) } });
        });
        await page.reload();
        await page.getByRole("button", { name: asked }).first().click();
        await page.locator("dialog[open]").last().getByRole("button", { name: "Details" }).click();
        await expect(details.getByRole("button", { name: /^Read the text/ }).first()).toBeVisible();
        await expect(details.getByRole("heading", { name: /answer$/, level: 4 })).toHaveCount(0);
        // An address of one long word too stays in the window.
        await page.setViewportSize({ width: 360, height: 780 });
        await textSize(20);
        expect(await past("body"), "wider than the window, with a long address").toBeLessThan(1);
        await textSize(16);
      },
      { url: at(start) },
    );
  });

test("from an answer's details one reads the text of a document it used, and leaves it out there", async ({ page, request }) => {
  await withSite(request, async (source, now) => {
    await signIn(page);
    const question = `How much did the certificate cost in 2020? ${Date.now().toString(36)}`;
    await askAbout(page, request, source, question);
    await openPage(page, "conversations");
    await page.getByRole("button", { name: question }).first().click();
    const openDetails = async () => {
      await page.locator("dialog[open]").last().getByRole("button", { name: "Details" }).click();
      return page.getByRole("dialog", { name: "Answer details" });
    };
    const details = await openDetails();
    const read = details.getByRole("button", { name: "Read the text «Archive 2020»" });
    await read.click();
    const text = page.getByRole("dialog", { name: `${source.name} · documents` });
    await expect(text.getByRole("heading", { name: "Archive 2020", level: 3 })).toBeFocused();
    await expect(text.locator(".sp-text")).toContainText("In 2020 the certificate cost 14 euro.");
    await expect(text.getByText("It has changed since this answer was given.")).toHaveCount(0);
    await accessible(page);
    // One window at a time, each in the place of the one before. Escape goes back to the answer.
    const windows = page.locator("dialog[open]");
    await expect(windows).toHaveCount(3);
    await expect(windows.filter({ visible: true })).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(text).toHaveCount(0);
    await expect(windows.filter({ visible: true })).toHaveCount(1);
    await expect(read).toBeFocused();
    await read.press("Enter");
    await text.getByRole("button", { name: "Do not use this document" }).click();
    await expect(text.locator(".toast-text")).toHaveText("The answers no longer use “Archive 2020”.");
    expect(await now()).toMatchObject({ leftOutPages: 1 });
    // The other documents of its source are one press away, read then.
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: 420 });
    await text.getByRole("button", { name: "All documents" }).click();
    await expect(text.getByText("5 documents · 1 not used", { exact: true })).toBeVisible();
    // On the one just read, not on a search nobody asked for.
    const row = text.locator("tbody tr", { hasText: "Archive 2020" });
    await expect(row.getByText("not used", { exact: true })).toBeVisible();
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(text).toHaveCount(0);
    // On a phone, where the rows fold, in the middle of what shows.
    await page.setViewportSize({ width: 360, height: 480 });
    await read.press("Enter");
    await text.getByRole("button", { name: "All documents" }).click();
    await expect(row).toBeFocused();
    const off = await row.evaluate((el) => {
      const [at, view] = [el, el.closest(".dlg-body")].map((x) => x.getBoundingClientRect());
      return Math.abs((at.top + at.bottom - view.top - view.bottom) / 2);
    });
    expect(off, "px from the middle").toBeLessThan(24);
    await page.setViewportSize(size);
    await page.keyboard.press("Escape");
    await expect(text).toHaveCount(0);
    // Changed at its source since: the text is the one of now, and says so.
    const page2020 = PAGES["/archive/2020"];
    const { lastIngestedAt } = await now();
    PAGES["/archive/2020"] = ["Archive 2020", `<p>In 2020 the certificate cost 14 euro, 15 at home. ${words}</p>`];
    await request.post(`/v1/admin/sources/${source.id}/sync`, { headers: headers(), data: {} });
    await expect.poll(async () => { const s = await now(); return s.status === "succeeded" && s.lastIngestedAt !== lastIngestedAt; }, { timeout: 20_000 }).toBe(true);
    PAGES["/archive/2020"] = page2020;
    await read.press("Enter");
    await expect(text.locator(".sp-text")).toContainText("14 euro, 15 at home.");
    await expect(text.getByText("It has changed since this answer was given.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(text).toHaveCount(0);
    // Deleted while the details are open: said in its place, and when they are opened again.
    const docs = await (await request.get(`/v1/admin/sources/${source.id}/documents`, { headers: headers() })).json();
    expect((await request.delete(`/v1/admin/sources/${source.id}/documents/${docs.find((d) => d.title === "Archive 2020").id}`, { headers: headers() })).ok()).toBe(true);
    allowConsoleError(page, /404 \(Not Found\) .*\/documents\//);
    await read.press("Enter");
    await expect(details.getByText("This document was deleted meanwhile, or is no longer for you to read.")).toBeFocused();
    await page.locator("dialog[open]").last().locator(".dlg-close").click();
    await page.locator("dialog[open]").last().locator(".dlg-close").click();
    await page.getByRole("button", { name: question }).first().click();
    await expect((await openDetails()).getByText("This document is no longer in the knowledge: it was deleted or replaced since.").first()).toBeVisible();
  });
});

test("a folder of the site is left out and used again", async ({ page, request }) => {
  await withSite(request, async (source, now) => {
    await signIn(page);
    const dialog = await openDocuments(page, source);
    await dialog.getByRole("button", { name: "Do not use a folder" }).click();
    await expect(dialog.getByRole("heading", { name: "Folders not used" })).toBeFocused();
    await expect(dialog.getByText("None: the whole site is read.")).toBeVisible();
    // Typed wrong: the field says why, and nothing changes.
    allowConsoleError(page, /400 \(Bad Request\) .*\/left-out$/);
    const folder = dialog.getByLabel("Another folder");
    for (const [typed, why] of [["/", "This is the whole site"], ["https://other.example/archive/", "of another site"], ["/fees?id=3", "the address of one page"]]) {
      await folder.fill(typed);
      await folder.press("Enter");
      await expect(folder).toHaveAccessibleDescription(new RegExp(why));
    }
    await dialog.locator(".sp-folders li", { hasText: "/archive/" }).getByRole("button", { name: /^Do not use/ }).click();
    await expect(dialog.getByText("3 documents, taken out of the answers, not off the site.")).toBeVisible();
    await expect(dialog.getByText("Marked «not in use» below.")).toBeVisible();
    await accessible(page);
    await dialog.getByRole("button", { name: "All documents" }).click();
    await expect(dialog.getByRole("button", { name: "Folders not used: 1" })).toBeVisible();
    const old = dialog.getByRole("row", { name: /Archive 2019/ });
    await expect(old.getByText("The folder /archive/ is not used.")).toBeVisible();
    await expect(old.getByRole("button", { name: /^(Do not use|Use again)/ })).toHaveCount(0);
    expect(await now()).toMatchObject({ leftOutFolders: ["/archive/"], leftOutPages: 3 });
    await dialog.getByRole("button", { name: "Folders not used: 1" }).click();
    await dialog.getByRole("button", { name: /^Use again/ }).click();
    await expect(dialog.getByText("in use", { exact: true })).toBeVisible();
    expect(await now()).toMatchObject({ leftOutFolders: [], leftOutPages: 0 });
    // In order when the view is opened again.
    await dialog.getByRole("button", { name: "All documents" }).click();
    await dialog.getByRole("button", { name: "Do not use a folder" }).click();
    await expect(dialog.getByText("None: the whole site is read.")).toBeVisible();
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
  });
});

test("a folder left out or used again keeps its row: the next press is on the same one", async ({ page, request }) => {
  test.setTimeout(90_000);
  await withSite(
    request,
    async (source, now) => {
      await signIn(page);
      const dialog = await openDocuments(page, source);
      const names = () => dialog.locator(".sp-folders li strong").allTextContents();
      const news = dialog.locator(".sp-folders li", { hasText: "/town/news/" });
      const marked = (row, text) => expect(row.getByText(text, { exact: true })).toBeVisible();
      for (const [width, height] of [[1526, 900], [390, 844], [360, 640]]) {
        await page.setViewportSize({ width, height });
        await dialog.getByRole("button", { name: "Do not use a folder" }).click();
        await expect(dialog.getByText("None: the whole site is read.")).toBeVisible();
        const before = await names();
        expect(before).toEqual(["/town/news/", "/town/offices/", "/town/fees/", "/town/services/"]);
        let point = await pressAt(page, news.getByRole("button", { name: /^Do not use/ }));
        await marked(news, "not in use");
        await expect(news.getByText("3 documents, taken out of the answers, not off the site.")).toBeVisible();
        await expect(news.getByRole("button", { name: /^Use again/ })).toBeFocused();
        expect(await names(), `the rows at ${width}`).toEqual(before);
        expect([null, "/town/news/"], `under the pointer at ${width}`).toContain(await rowUnder(page, point));
        expect(await now()).toMatchObject({ leftOutFolders: ["/town/news/"] });
        // Pressed again at the same point: the same folder is back, and no other is out.
        await page.mouse.click(point.x, point.y);
        await expect(news.getByText("not in use", { exact: true })).toHaveCount(0);
        await expect(dialog.getByText("None: the whole site is read.")).toBeVisible();
        expect(await now()).toMatchObject({ leftOutFolders: [] });
        // Typed: one listed is marked where it is, another one is added under the form.
        const typed = dialog.getByLabel("Another folder");
        const send = dialog.locator(".sp-another").getByRole("button", { name: "Do not use" });
        await typed.fill("/town/news");
        await pressAt(page, send);
        await marked(news, "not in use");
        await typed.fill("/town/offices/closed");
        point = await pressAt(page, send);
        const closed = dialog.locator(".sp-folders li", { hasText: "/town/offices/closed/" });
        await marked(closed, "not in use");
        // Taken all the same, but nothing is in it: perhaps it is written wrong.
        await marked(closed, "No document in this folder for now.");
        await expect(dialog.locator(".toast-text")).toHaveText("No document is in the folder /town/offices/closed/ for now: check how it is written.");
        expect(await names()).toEqual([...before, "/town/offices/closed/"]);
        expect(await rowUnder(page, point), `under the pointer at ${width}`).toBeNull();
        // Opened again, those not used come first; used again from there, too, each keeps its row.
        await dialog.getByRole("button", { name: "All documents" }).click();
        await dialog.getByRole("button", { name: "Folders not used: 2" }).click();
        const again = ["/town/news/", "/town/offices/closed/", "/town/offices/", "/town/fees/", "/town/services/"];
        await expect.poll(names).toEqual(again);
        for (const folder of ["/town/news/", "/town/offices/closed/"]) {
          const row = dialog.locator(".sp-folders li", { hasText: folder });
          point = await pressAt(page, row.getByRole("button", { name: /^Use again/ }));
          await marked(row, "in use");
          await expect(row.getByRole("button", { name: /^Do not use/ })).toBeFocused();
          expect(await names()).toEqual(again);
          expect([null, folder], `under the pointer at ${width}`).toContain(await rowUnder(page, point));
        }
        // Pressed where the notice comes, the button goes up from under it here too.
        const services = dialog.locator(".sp-folders li", { hasText: "/town/services/" });
        for (const count of width < 761 ? [1, 0] : []) {
          await atLowerEdge(services.getByRole("button"));
          await services.getByRole("button").press("Enter");
          await expect(services.getByText("not in use", { exact: true })).toHaveCount(count);
          await expect.poll(() => belowIt(services.getByRole("button")), { message: `the folder's button and the notice at ${width}` }).toBeGreaterThanOrEqual(0);
        }
        expect(await now()).toMatchObject({ leftOutFolders: [] });
        await dialog.getByRole("button", { name: "All documents" }).click();
        // All of it is read again.
        await expect.poll(async () => { const { status, documentCount } = await now(); return `${status} ${documentCount}`; }, { timeout: 20_000 }).toBe("succeeded 13");
      }
    },
    { url: at("/town/") },
  );
});

test.describe("two presses at one point", () => {
  test.use({ hasTouch: true });
  test("leave out one folder and no other, by mouse and by finger", async ({ page, request }) => {
    await withSite(
      request,
      async (source, now) => {
        await signIn(page);
        const dialog = await openDocuments(page, source);
        for (const [width, height, finger] of [[1526, 790, false], [390, 844, true]]) {
          await page.setViewportSize({ width, height });
          await dialog.getByRole("button", { name: "Do not use a folder" }).click();
          const button = dialog.locator(".sp-folders li", { hasText: "/town/offices/" }).getByRole("button");
          await button.click({ trial: true });
          const box = await button.boundingBox();
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          for (let i = 0; i < 2; i++) await (finger ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
          await expect(dialog.locator(".toast-text")).toBeVisible();
          await expect(button).not.toHaveAttribute("aria-busy", "true");
          // Again once it is seen to have worked: it is the same folder's button still.
          await (finger ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
          await page.waitForTimeout(500);
          for (const folder of (await now()).leftOutFolders) expect(folder, `at ${width}`).toBe("/town/offices/");
          if ((await now()).leftOutFolders.length) await button.click();
          await expect.poll(async () => (await now()).leftOutFolders).toEqual([]);
          await dialog.getByRole("button", { name: "All documents" }).click();
          await expect.poll(async () => { const { status, documentCount } = await now(); return `${status} ${documentCount}`; }, { timeout: 20_000 }).toBe("succeeded 13");
        }
      },
      { url: at("/town/") },
    );
  });
});

test("a document used again keeps its row while the list shows only those not used", async ({ page, request }) => {
  test.setTimeout(90_000);
  const site = { ...PAGES };
  // Left out elsewhere before the site is read: its row says why, on two lines of a phone.
  const { id: elsewhere } = await (await request.post("/v1/admin/sources", { headers: headers(), data: { name: `Office B ${Date.now().toString(36)}`, type: "manual" } })).json();
  await request.put(`/v1/admin/sources/${elsewhere}/documents`, { headers: headers(), data: { externalId: "b", title: "Office B", url: at("/town/offices/b"), content: words } });
  await request.post(`/v1/admin/sources/${elsewhere}/left-out`, { headers: headers(), data: { externalId: "b" } });
  await withSite(
    request,
    async (source, now) => {
      const post = (path, data) => request.post(`/v1/admin/sources/${source.id}/${path}`, { headers: headers(), data });
      for (const path of ["news/1", "news/2", "offices/a", "old", "older"]) expect((await post("left-out", { externalId: at(`/town/${path}`) })).ok()).toBe(true);
      // Two of them are gone from the site: only their marks are left.
      for (const path of ["/town/old", "/town/older"]) delete PAGES[path];
      await post("sync");
      await expect.poll(async () => (await now()).documentCount, { timeout: 20_000 }).toBe(11);
      await signIn(page);
      const dialog = await openDocuments(page, source);
      await dialog.getByLabel("Show", { exact: true }).selectOption({ label: "Not used" });
      await expect(dialog.getByRole("row")).toHaveCount(7);
      const rowNamed = (title) => dialog.locator("tbody tr", { hasText: title });
      for (const [width, height, ...titles] of [[390, 844, "News one", "Office A", "Office B", "Old notice"], [1526, 900, "News one", "Office A", "Older notice"]]) {
        await page.setViewportSize({ width, height });
        for (const title of titles) {
          const gone = title.startsWith("Old");
          const row = rowNamed(title);
          await openRow(row);
          const point = await pressAt(page, row.getByRole("button", { name: /^Use again/ }));
          if (gone) {
            await expect(row.getByText("No longer at its source. If it comes back, the answers use it.").filter({ visible: true })).toHaveCount(1);
            await expect(row.getByRole("button", { name: /^(Use again|Do not use)/ })).toHaveCount(0);
          } else {
            await expect(row.getByText("in use", { exact: true }).filter({ visible: true })).toHaveCount(1);
            await expect(row.getByRole("button", { name: /^Do not use/ })).toBeFocused();
          }
          await expect(dialog.locator("tbody tr")).toHaveCount(6);
          expect([null, title], `under the pointer at ${width}`).toContain(await rowUnder(page, point));
          if (!gone) await row.getByRole("button", { name: /^Do not use/ }).click();
          await expect(row.getByText("in use", { exact: true })).toHaveCount(0);
        }
      }
      // Asked for again, the list is in order.
      await page.setViewportSize({ width: 1526, height: 900 });
      await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("town");
      await expect(dialog.locator("tbody tr")).toHaveCount(4);
      expect(await now()).toMatchObject({ leftOutPages: 4 });
    },
    { url: at("/town/") },
  );
  await request.delete(`/v1/admin/sources/${elsewhere}`, { headers: headers() });
  Object.assign(PAGES, site);
});

test("a read that ends by itself moves neither the columns of the sources nor the row in hand", async ({ page, request }) => {
  test.setTimeout(90_000);
  await withSite(
    request,
    async (one) => {
      await withSite(
        request,
        async (two) => {
          const url = "https://www.servizi.example.com/sportello/documenti/";
          let ended;
          // As wide as a date gets.
          const widest = new Date(2026, 11, 28, 22, 8).toISOString();
          await page.route(/\/v1\/admin\/sources$/, async (route) => {
            if (route.request().method() !== "GET") return route.fallback();
            const response = await route.fetch();
            const list = await response.json();
            const says = { type: "website", url, shorterList: { id: "list-7", items: 40, lastComplete: 47, held: true, listedBy: "website", toRemove: 7, outside: 7, oldUrl: "https://www.servizi.example.com/", titles: ["Avviso"] } };
            for (const s of list) s.lastIngestedAt = null; // the first date of the list comes with the end of this read
            Object.assign(list.find((s) => s.id === one.id), says, ended ? { status: "succeeded", lastIngestedAt: widest, leftOutPages: 1234 } : { status: "running", lastIngestedAt: null });
            await route.fulfill({ response, json: list });
          });
          await page.route(`**/v1/admin/sources/${one.id}/sync`, (route) => {
            ended = false;
            return route.fulfill({ status: 202, json: {} });
          });
          await signIn(page);
          await openPage(page, "knowledge");
          const read = rowOf(page, one);
          const hand = rowOf(page, two).getByRole("button", { name: "Edit", exact: true });
          const columns = () => page.locator("section.page:not(.pending) .ks-list thead th").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
          for (const width of [1920, 1526, 1366, 768]) {
            ended = false;
            await page.setViewportSize({ width, height: 560 });
            await page.reload();
            await expect(read.getByText("updating", { exact: true })).toBeVisible();
            const were = await columns();
            await hand.hover();
            const { y } = await hand.boundingBox();
            ended = true;
            await expect(read.getByText("to confirm", { exact: true })).toBeVisible({ timeout: 10_000 });
            for (const [i, left] of (await columns()).entries()) expect(Math.abs(left - were[i]), `column ${i + 1} at ${width}`).toBeLessThan(1);
            expect(Math.abs((await hand.boundingBox()).y - y), `the row in hand at ${width}`).toBeLessThan(2);
            if (width < 1000) continue;
            // Read again: its place waits for what it says at the end.
            const height = () => read.evaluate((el) => Math.round(el.getBoundingClientRect().height));
            const tall = await height();
            await read.getByRole("button", { name: "Sync", exact: true }).click();
            await expect(read.getByText("updating", { exact: true })).toBeVisible();
            expect(Math.abs((await height()) - tall), `the row being read at ${width}`).toBeLessThan(2);
          }
        },
        { type: "manual", name: `Sportello polifunzionale ${Date.now().toString(36)}` },
      );
    },
    { type: "manual", name: `Servizi sociali ${Date.now().toString(36)}` },
  );
});

test("the list of sources keeps a long reason in its card, and the actions in view", async ({ page, request }) => {
  await withSite(
    request,
    async (one) => {
      await withSite(
        request,
        async (two) => {
          const url = "https://www.servizi.example.com/sportello/documenti";
          const more = { type: "website", url, lastIngestedAt: new Date().toISOString(), lastError: `sync: ${url} answered with a page the reader found no text in` };
          await page.route(/\/v1\/admin\/sources(\?.*)?$/, async (route) => {
            if (route.request().method() !== "GET") return route.fallback();
            const response = await route.fetch();
            const list = await response.json();
            for (const s of list) {
              if (s.id === one.id) Object.assign(s, more, { status: "failed", syncError: { code: "needs_javascript", url }, leftOutPages: 1234 });
              if (s.id === two.id) Object.assign(s, more, { status: "succeeded", syncNotes: [{ code: "pages_cut", params: { count: 2, linked: true, url } }] });
            }
            await route.fulfill({ response, json: list });
          });
          await signIn(page);
          for (const width of [2560, 1920, 1600, 1526, 1366]) {
            await page.setViewportSize({ width, height: 1080 });
            await openPage(page, "knowledge");
            await expect(rowOf(page, two).getByText("were not reached, so nothing was removed", { exact: false })).toBeVisible();
            for (const source of [two, one]) {
              const seen = await rowOf(page, source).evaluate((row) => {
                const card = row.closest(".card").getBoundingClientRect();
                const buttons = [...row.querySelectorAll("td.row button")].filter((b) => b.checkVisibility()).map((b) => b.getBoundingClientRect());
                const [reason, details] = [row.cells[2].querySelector(".status-line>.small:not(.muted)"), row.cells[2].querySelector("details")].map((el) => el.getBoundingClientRect());
                return { past: Math.round(Math.max(...buttons.map((b) => b.right)) - card.right), name: Math.round(row.cells[0].getBoundingClientRect().width), lines: Math.round(reason.height / 18), wide: Math.round(reason.width), under: Math.round(details.top - reason.bottom) };
              });
              const said = `${source === one ? "failed" : "in part"} at ${width}: ${JSON.stringify(seen)}`;
              expect(seen.past, said).toBeLessThan(0);
              if (source === one) expect(await rowOf(page, one).getByText("1,234 not used", { exact: true }).evaluate((el) => { const text = document.createRange(); text.selectNodeContents(el); return text.getClientRects().length; }), said).toBe(1);
              expect(seen.lines, said).toBeGreaterThan(1);
              expect(seen.wide, said).toBeLessThan(560);
              expect(seen.wide, said).toBeGreaterThan(240);
              expect(seen.under, said).toBeGreaterThanOrEqual(0);
              if (width > 1600) expect(seen.name, said).toBeGreaterThan(240);
            }
            // The longest of its columns' names, the Italian one, stays on one line.
            const lines = await page.locator("section.page:not(.pending) .ks-list th").nth(4).evaluate((el) => {
              el.textContent = "Ultimo aggiornamento";
              const text = document.createRange();
              text.selectNodeContents(el);
              return new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size;
            });
            expect(lines, `lines of a column's name at ${width}`).toBe(1);
          }
        },
        { type: "manual", name: `Sportello polifunzionale ${Date.now().toString(36)}` },
      );
    },
    { type: "manual", name: `Servizi sociali ${Date.now().toString(36)}` },
  );
});

test("a role that only reads sees the texts and what is not used, and changes nothing", async ({ page, request }) => {
  await withSite(request, async (source) => {
    const docs = await (await request.get(`/v1/admin/sources/${source.id}/documents`, { headers: headers() })).json();
    await request.post(`/v1/admin/sources/${source.id}/left-out`, { headers: headers(), data: { documentId: docs.find((d) => d.title === "Fees").id } });
    await signInAs(page, "viewer");
    const dialog = await openDocuments(page, source);
    await expect(dialog.getByRole("row", { name: /Fees/ }).getByText("not used", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Do not use|Use again|More actions/ })).toHaveCount(0);
    await dialog.getByRole("row", { name: /Fees/ }).getByRole("button", { name: /^Read/ }).click();
    await expect(dialog.getByText("The answers do not use it.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /this document/ })).toHaveCount(0);
    // A source that becomes one for some while the list of sources is open: its documents are not shown any more.
    await dialog.locator(".dlg-close").click();
    await request.patch(`/v1/admin/sources/${source.id}`, { headers: headers(), data: { access: ["users"] } });
    allowConsoleError(page, /404 \(Not Found\) .*\/pages\?/);
    await rowOf(page, source).getByRole("button", { name: "Documents", exact: true }).click();
    await expect(page.locator("dialog[open]").getByText("The documents of this source are not for you to read, or the source was deleted meanwhile.")).toBeVisible();
    await page.locator("dialog[open] .dlg-close").click();
    // Read again, the list does not offer them; who works on the source has them.
    await page.reload();
    await expect(rowOf(page, source)).toBeVisible();
    await expect(rowOf(page, source).getByRole("button", { name: "Documents", exact: true })).toHaveCount(0);
  });
});
