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
};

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

/** The site as a source, read once; removed after `run`. */
async function withSite(request, run) {
  const res = await request.post("/v1/admin/sources", { headers: headers(), data: { name: `Pages e2e ${Date.now().toString(36)}`, type: "website", url: `http://127.0.0.1:${site.address().port}/` } });
  expect(res.ok(), await res.text()).toBe(true);
  const source = await res.json();
  const now = async () => (await request.get(`/v1/admin/sources/${source.id}`, { headers: headers() })).json();
  await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
  try {
    await run(source, now);
  } finally {
    await request.delete(`/v1/admin/sources/${source.id}`, { headers: headers() });
  }
}
const openDocuments = async (page, source) => {
  await openPage(page, "knowledge");
  await page.locator("section.page:not(.pending) tr", { hasText: source.name }).getByRole("button", { name: "Documents", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `${source.name} · documents` });
  await expect(dialog.getByRole("row", { name: /Home/ })).toBeVisible();
  return dialog;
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
    await fees.getByRole("button", { name: /^Do not use/ }).press("Enter");
    await expect(fees.getByText("not used", { exact: true })).toBeVisible();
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
    // A tap on the list closes it too, and opens nothing under the finger.
    await button.click();
    await dialog.locator("tbody tr").last().locator("button.row-head").click();
    await expect(show).toBeHidden();
    await expect(dialog.locator("tbody tr.open")).toHaveCount(0);
    await button.press("Escape");
    await expect(dialog).toHaveCount(0);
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
    await expectAccessible(page, { include: "dialog[open]" });
    await dialog.getByRole("button", { name: "All documents" }).click();
    await expect(dialog.getByRole("button", { name: "Folders not used: 1" })).toBeVisible();
    const old = dialog.getByRole("row", { name: /Archive 2019/ });
    await expect(old.getByText("The folder /archive/ is not used.")).toBeVisible();
    await expect(old.getByRole("button", { name: /^(Do not use|Use again)/ })).toHaveCount(0);
    expect(await now()).toMatchObject({ leftOutFolders: ["/archive/"], leftOutPages: 3 });
    await dialog.getByRole("button", { name: "Folders not used: 1" }).click();
    await dialog.getByRole("button", { name: /^Use again/ }).click();
    await expect(dialog.getByText("None: the whole site is read.")).toBeVisible();
    expect(await now()).toMatchObject({ leftOutFolders: [], leftOutPages: 0 });
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
  });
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
  });
});
