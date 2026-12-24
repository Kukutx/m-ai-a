// Knowledge: what the assistant has read of a document, and leaving documents and folders of a site out of the answers.
// A small site of this test is read by a source; everything is done as a person does it, by mouse and by keyboard.
import { createServer } from "node:http";
import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, signInAs, test, withTestDatabase } from "./helpers.js";
import { goTo, openRow, pressInRow } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const words = "The office answers by phone every morning and by appointment in the afternoon.";
const PAGES = {
  "/": ["Home", `<p>${words}</p><a href="/fees">Fees</a> <a href="/archive/2019">2019</a> <a href="/archive/2020">2020</a> <a href="/archive/2021">2021</a>`],
  "/fees": ["Fees", `<h2>Amounts</h2><table><tr><th>Document</th><th>Euro</th></tr><tr><td>Certificate</td><td>16</td></tr></table><p>${words} <b>Bring</b> a <a href="/archive/2019">receipt</a>. &lt;img src=x onerror="window.hacked=1"&gt;</p>`],
  "/archive/2019": ["Archive 2019", `<p>In 2019 the certificate cost 12 euro. ${words}</p>`],
  "/archive/2020": ["Archive 2020", `<p>In 2020 the certificate cost 14 euro. ${words}</p>`],
  "/archive/2021": ["Archive 2021", `<p>In 2021 the certificate cost 15 euro. ${words}</p>`],
  // Linked from nowhere: read only by a source that starts here.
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
  try {
    await run(source, now);
  } finally {
    await request.delete(`/v1/admin/sources/${source.id}`, { headers: headers() });
  }
}
const rowOf = (page, source) => page.locator("section.page:not(.pending) tr", { hasText: source.name });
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
    await expectAccessible(page, { include: "dialog[open]" });
    // Back to the list, where the person was.
    await dialog.getByRole("button", { name: "All documents" }).press("Enter");
    await expect(dialog.getByRole("row", { name: /Fees/ }).getByRole("button", { name: /^Read/ })).toBeFocused();
  });
});

test("a document is left out, found among those not used, and used again", async ({ page, request }) => {
  await withSite(request, async (source, now) => {
    await signIn(page);
    const dialog = await openDocuments(page, source);
    const fees = dialog.getByRole("row", { name: /Fees/ });
    // What it means for good is said once something is out.
    const forGood = dialog.getByText("Pages not used stay out for good, also when their text or address changes.");
    await expect(forGood).toBeHidden();
    await fees.getByRole("button", { name: /^Do not use/ }).press("Enter");
    await expect(fees.getByText("not used", { exact: true })).toBeVisible();
    await expect(forGood).toBeVisible();
    // The same button with its other word keeps the focus.
    await expect(fees.getByRole("button", { name: /^Use again/ })).toBeFocused();
    await expect(dialog.getByText("5 documents · 1 not used")).toBeVisible();
    const said = dialog.locator(".toast-text");
    await expect(said).toHaveText("The answers no longer use it. Its text stays up to date.");
    // The notice covers no button of the last row once the list is at its end, on a phone and with a larger text too.
    const was = page.viewportSize();
    const cdp = await page.context().newCDPSession(page);
    const textSize = (px) => cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
    for (const [width, height, px] of [[1366, 480, 16], [390, 560, 16], [360, 640, 20]]) {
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
    }
    await textSize(16);
    await page.setViewportSize(was);
    expect(await now()).toMatchObject({ documentCount: 5, leftOutPages: 1 });
    await dialog.getByRole("button", { name: "Undo" }).click();
    await expect(fees.getByText("not used", { exact: true })).toHaveCount(0);
    expect(await now()).toMatchObject({ leftOutPages: 0 });
    // From its text, too: the list behind says the same.
    await fees.getByRole("button", { name: /^Read/ }).click();
    await dialog.getByRole("button", { name: "Do not use this document" }).click();
    await expect(dialog.getByText("The answers do not use it. Its text stays up to date.")).toBeVisible();
    await dialog.getByRole("button", { name: "All documents" }).click();
    await expect(fees.getByRole("button", { name: /^Read/ })).toBeFocused();
    await dialog.getByLabel("Show", { exact: true }).selectOption({ label: "Not used" });
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await expect(fees).toBeVisible();
    await dialog.getByLabel("Show", { exact: true }).selectOption({ label: "All" });
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("archive/20");
    await expect(dialog.getByRole("row")).toHaveCount(4);
    // Every word, in any order.
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("2019 ARCHIVE");
    await expect(dialog.getByRole("row")).toHaveCount(2);
    await expect(dialog.getByRole("row", { name: /Archive 2019/ })).toBeVisible();
    await dialog.getByRole("searchbox", { name: "Search titles and addresses" }).fill("nothing like it");
    await expect(dialog.getByText("No document matches.")).toBeVisible();
    // The list of sources says how many are not used.
    await dialog.locator(".dlg-close").click();
    await expect(page.locator("section.page:not(.pending) tr", { hasText: source.name }).getByText("1 not used")).toBeVisible();
  });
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
      await expect(dialog.getByText(/^Answers from .+ to .+: \d+\. Answers that cite this source: 2\.$/)).toBeVisible();
      await dialog.getByLabel("Answers", { exact: true }).selectOption({ label: "Last 12 months" });
      await expect(cell(/Fees/)).toHaveText(/^in 2 answers/);
      // Twelve months asked for, half a year of answers: the period says why it starts there.
      await expect(dialog.getByText(/^Answers from .+\. There are no answers before \d[^.]*\.$/)).toBeVisible();
      const show = dialog.getByLabel("Show", { exact: true });
      await show.selectOption({ label: "Cited, the most cited first" });
      await expect(dialog.getByRole("row")).toHaveCount(3);
      await expect(dialog.getByRole("row").nth(1)).toContainText("Fees");
      await show.selectOption({ label: "Never cited" });
      await expect(dialog.getByRole("row")).toHaveCount(4);
      await expect(dialog.getByText("Never cited does not mean useless", { exact: false })).toBeVisible();
      await expectAccessible(page, { include: "dialog[open]" });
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
    await expectAccessible(page, { include: "dialog[open]" });
    // Escape closes the panel; the next one closes the window.
    await show.press("Escape");
    await expect(show).toBeHidden();
    await expect(button).toBeFocused();
    await expect(dialog).toBeVisible();
    await button.click();
    await button.press("Escape");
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
      await dialog.locator(".help-block.sp-count").getByRole("button").click();
      await expect(dialog.getByText(/such as \?lang=en/)).toBeVisible();
      await expectAccessible(page, { include: "dialog[open]" });
      await fees.getByRole("button", { name: /^Read/ }).click();
      await expect(dialog.getByText("The answers do not use it. Its text stays up to date. The page at this address was already left out of the answers.")).toBeVisible();
      await dialog.getByRole("button", { name: "All documents" }).press("Escape");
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
        await expect(dialog.locator(".toast-text")).toHaveText("Saved, but it stays out of the answers.");
        const typed = dialog.getByRole("row", { name: /Fees/ });
        await expect(typed.getByText("not used", { exact: true })).toBeVisible();
        expect(await now()).toMatchObject({ documentCount: 1, leftOutPages: 1 });
        // The notice covers no «Save document», on a phone and with a larger text too.
        const was = page.viewportSize();
        const cdp = await page.context().newCDPSession(page);
        for (const [width, height, px] of [[1366, 768, 16], [390, 844, 16], [360, 780, 20]]) {
          await page.setViewportSize({ width, height });
          await cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
          const over = () =>
            dialog.evaluate((el) => {
              const notice = el.querySelector(".toast-host").getBoundingClientRect();
              const save = [...el.querySelectorAll("form button[type=submit]")].at(-1).getBoundingClientRect();
              return Math.round(notice.bottom - save.top);
            });
          await expect.poll(over, { message: `the notice over the button at ${width}, text ${px} px` }).toBeLessThanOrEqual(0);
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
      await expectAccessible(page, { include: "dialog[open]" });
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
    await expect(said).toHaveText("Saved. The source is being read again. 2 documents are outside the new address: they stay in use, and are removed only if you confirm it here after the read.");
    await expect(row.getByText("to confirm", { exact: true })).toBeVisible({ timeout: 20_000 });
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
    // Right: what goes is shown before it goes.
    await correct("/archive/");
    await expect(row.getByText("to confirm", { exact: true })).toBeVisible({ timeout: 20_000 });
    await row.getByRole("button", { name: "Confirm the removal" }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByText("The address was changed and 2 documents are outside it. The next sync removes the documents of the pages it no longer finds.")).toBeVisible();
    await expect(dialog.getByText("2 documents will be removed.")).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText(["Fees", "Home"]);
    await expectAccessible(page, { include: "dialog[open]" });
    await dialog.getByRole("button", { name: "Remove and sync" }).click();
    await expect.poll(async () => (await now()).documentCount, { timeout: 20_000 }).toBe(4);
    await expect(row.getByText("to confirm", { exact: true })).toHaveCount(0);
    expect(await now()).toMatchObject({ status: "succeeded", shorterList: null });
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
    await expect(dialog.getByText("3 documents, removed by the next sync.")).toBeVisible();
    await expect(dialog.getByText("Marked «not in use» below.")).toBeVisible();
    await expectAccessible(page, { include: "dialog[open]" });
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
        await expect(news.getByText("3 documents, removed by the next sync.")).toBeVisible();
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
        await marked(dialog.locator(".sp-folders li", { hasText: "/town/offices/closed/" }), "not in use");
        expect(await names()).toEqual([...before, "/town/offices/closed/"]);
        expect(await rowUnder(page, point), `under the pointer at ${width}`).toBeNull();
        // Opened again, those not used come first; used again from there, too, each keeps its row.
        await dialog.getByRole("button", { name: "All documents" }).click();
        await dialog.getByRole("button", { name: "Folders not used: 2" }).click();
        const again = ["/town/news/", "/town/offices/closed/", "/town/offices/", "/town/fees/", "/town/services/"];
        expect(await names()).toEqual(again);
        for (const folder of ["/town/news/", "/town/offices/closed/"]) {
          const row = dialog.locator(".sp-folders li", { hasText: folder });
          point = await pressAt(page, row.getByRole("button", { name: /^Use again/ }));
          await marked(row, "in use");
          await expect(row.getByRole("button", { name: /^Do not use/ })).toBeFocused();
          expect(await names()).toEqual(again);
          expect([null, folder], `under the pointer at ${width}`).toContain(await rowUnder(page, point));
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
          if (width < 761 && !(await row.getByRole("button", { name: /^Use again/ }).isVisible())) await row.locator("button.row-head").click();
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
              if (s.id === one.id) Object.assign(s, more, { status: "failed", syncError: { code: "needs_javascript", url } });
              if (s.id === two.id) Object.assign(s, more, { status: "succeeded", syncNotes: [{ code: "pages_cut", params: { count: 2, linked: true, url } }] });
            }
            await route.fulfill({ response, json: list });
          });
          await signIn(page);
          for (const width of [1920, 1526, 1366]) {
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
              expect(seen.lines, said).toBeGreaterThan(1);
              expect(seen.wide, said).toBeLessThan(560);
              expect(seen.under, said).toBeGreaterThanOrEqual(0);
              if (width > 1600) expect(seen.name, said).toBeGreaterThan(240);
            }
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
