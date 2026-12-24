// Knowledge: a site is looked at before it is added (how many pages, what stays out, folders to leave out), a source
// that could not be read says why in words, and one whose address changes is read again by itself.
import { createServer } from "node:http";
import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const words = "The office answers by phone every morning and by appointment in the afternoon.";
const LINKS = { "/": ["/services/one", "/services/two", "/news/2019", "/news/2020", "/news/2021", "/staff/list"], "/other": [] };

let site;
let base;
test.beforeAll(async () => {
  site = createServer((rq, rs) => {
    const path = new URL(rq.url, "http://x").pathname;
    if (path === "/robots.txt") return rs.writeHead(200, { "content-type": "text/plain" }).end("User-agent: *\nDisallow: /staff/");
    if (!LINKS[path] && !LINKS["/"].includes(path)) return rs.writeHead(404).end();
    rs.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html lang="en"><head><title>Page ${path}</title></head><body><main><h1>Page ${path}</h1><p>${words}</p>${(LINKS[path] ?? []).map((l) => `<a href="${l}">${l}</a>`).join(" ")}</main></body></html>`);
  });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
});
test.afterAll(() => site.close());

const shown = (page) => page.locator("section.page:not(.pending)");
const rowOf = (page, name) => shown(page).locator(".ks-list tbody tr", { hasText: name });
const sources = async (request) => (await request.get("/v1/admin/sources", { headers: headers() })).json();
/** Runs with a name for the sources of this test, and removes them. */
async function named(request, run) {
  const name = `Site check e2e ${Date.now().toString(36)}`;
  const remove = async () => {
    for (const s of (await sources(request)).filter((x) => x.name === name)) await request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
  };
  try {
    await run(name);
  } catch (err) {
    // What failed is what one reads: after a time-out the clean-up fails too.
    await remove().catch(() => {});
    throw err;
  }
  await remove();
}
const openAdd = async (page) => {
  await openPage(page, "knowledge");
  await shown(page).getByRole("button", { name: "Add knowledge" }).click();
  return page.getByRole("dialog", { name: "Add knowledge" });
};
const found = (over = {}) => ({ problems: [], landed: null, pages: 40, more: false, closed: 0, looked: { pages: 12, text: 12, javascript: 0, noindex: 0 }, sections: [], ...over });
/** Answers the checks of a page with these results, one after the other (at most five a minute reach the server). */
async function answer(page, ...results) {
  await page.route("**/v1/admin/sources/check-address", (route) => route.fulfill({ json: results.shift() }));
}

test("a site is checked before it is added, and the folders ticked are left out from its first read", async ({ page, request }) => {
  await named(request, async (name) => {
    await signIn(page);
    const add = await openAdd(page);
    await add.getByLabel("Type").selectOption("website");
    await add.getByLabel(/^Name/).fill(name);
    // Without an address there is nothing to look at.
    await add.getByRole("button", { name: "Check the site" }).click();
    await expect(add.getByRole("textbox", { name: "URL", exact: true })).toBeFocused();
    await add.getByRole("textbox", { name: "URL", exact: true }).fill(`${base}/`);
    await add.getByRole("button", { name: "Check the site" }).press("Enter");
    await expect(add.getByText("6 pages found.")).toBeVisible();
    await expect(add.getByText("1 page is closed by the site to automatic programs (robots.txt): it stays out.")).toBeVisible();
    const folders = add.getByRole("group", { name: "Folders to leave out" });
    await expect(folders.getByRole("checkbox")).toHaveCount(2);
    await folders.getByRole("checkbox", { name: "/news/ 3 pages" }).check();
    await expectAccessible(page, { include: "dialog[open]" });
    expect((await sources(request)).filter((s) => s.name === name), "a check saves nothing").toEqual([]);
    // A window too low for the page's head and the list.
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: 300 });
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(add).toBeHidden();
    // Its row is in sight, and it is said that the read has started.
    await expect(page.locator(".toast-text")).toHaveText(new RegExp(`^“${name}” was added: its first read has started\\.`));
    await expect(rowOf(page, name)).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(size);
    const now = async () => (await sources(request)).find((s) => s.name === name);
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
    expect(await now()).toMatchObject({ leftOutFolders: ["/news/"], documentCount: 3 });
  });
});

test("the check says what stands in the way, what to use instead and what would be missing", async ({ page }) => {
  await signIn(page);
  await answer(
    page,
    { ...found({ pages: 0 }), problems: [{ code: "robots_closed", params: { url: `${base}/robots.txt`, reader: "m-ai-a" } }] },
    found({ pages: 640, more: true, landed: "https://www.site.example/en/", looked: { pages: 20, text: 17, javascript: 2, noindex: 1 }, sections: [{ folder: "/en/news/", pages: 420 }, { folder: "/en/services/", pages: 130 }] }),
    found({ pages: 1, looked: { pages: 1, text: 1, javascript: 0, noindex: 0 } }),
    found({ pages: 1 }),
  );
  const add = await openAdd(page);
  const url = add.getByRole("textbox", { name: "URL", exact: true });
  const max = add.getByLabel("Max pages");
  await url.fill(`${base}/`);
  await add.getByRole("button", { name: "Check the site" }).click();
  // With the name to write there, for whoever runs the site.
  await expect(add.getByText(/The site asks automatic programs not to read its pages .+ Ask whoever runs the site to allow this assistant in that file, where its name is m-ai-a\./)).toBeVisible();
  // The name to copy is never cut in two.
  const [name, was] = [add.getByText("m-ai-a", { exact: true }), page.viewportSize()];
  for (let width = 360; width <= 440; width += 5) {
    await page.setViewportSize({ width, height: 844 });
    expect(await name.evaluate((el) => el.getClientRects().length), `the lines of the name at ${width}`).toBe(1);
  }
  await page.setViewportSize(was);
  // What was found is about the address looked at: it goes as soon as that changes.
  await url.fill("https://site.example/");
  await expect(add.getByText(/The site asks automatic programs/)).toHaveCount(0);

  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(url).toHaveValue("https://www.site.example/en/");
  await expect(add.getByText("At least 640 pages found.")).toBeVisible();
  await expect(add.getByText("Of the 20 pages looked at, 2 show their content only with JavaScript: such pages stay out.")).toBeVisible();
  await expect(add.getByText("Of the 20 pages looked at, 1 asks not to be used (noindex): such pages stay out.")).toBeVisible();
  // The limit is measured without the folders ticked, and can be raised from here.
  const over = add.getByText(/pages are more than the 200 this source may read/);
  await expect(over).toHaveText(/^640 pages/);
  await expect(add.getByText(/^2 folders found\./)).toBeVisible();
  await add.getByRole("checkbox", { name: "/en/news/ 420 pages" }).check();
  await expect(add.getByRole("button", { name: "Read up to 300 pages" })).toBeVisible();
  await add.getByRole("checkbox", { name: "/en/services/ 130 pages" }).check();
  await expect(over).toBeHidden();
  await expect(add.getByText("At least 90 pages will be read: the limit is 200 (Max pages).")).toBeVisible();
  await add.getByRole("checkbox", { name: "/en/services/ 130 pages" }).uncheck();
  await add.getByRole("button", { name: "Read up to 300 pages" }).click();
  await expect(add.getByText("At least 220 pages will be read: the limit is 300 (Max pages).")).toBeFocused();
  await add.locator("summary", { hasText: "Advanced settings" }).click();
  await expect(max).toHaveValue("300");

  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(add.getByText("1 page found.")).toBeVisible();
  await expect(add.getByText(/The start page leads to no other page/)).toBeVisible();
  // Another type looks at something else; what is no site has nothing to check.
  await add.getByLabel("Type").selectOption("url");
  await expect(add.getByText("1 page found.")).toHaveCount(0);
  await add.getByRole("button", { name: "Check the page" }).click();
  await expect(add.getByText("The page can be read.")).toBeVisible();
  await add.getByLabel("Type").selectOption("manual");
  await expect(add.getByRole("button", { name: /^Check the/ })).toHaveCount(0);
});

test("ticking folders moves nothing under the hand, and says how many pages are left to read", async ({ page }) => {
  await signIn(page);
  const sections = Array.from({ length: 12 }, (_, i) => ({ folder: `/folder-${i + 1}/`, pages: 60 - i }));
  await answer(page, ...Array(4).fill(found({ pages: 720, sections })));
  const cdp = await page.context().newCDPSession(page);
  for (const [width, height, px] of [[1526, 790, 16], [1366, 768, 16], [390, 844, 16], [360, 780, 20]]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8) } });
    await page.setViewportSize({ width, height });
    if (width < 761) await page.goto("/admin/#/knowledge");
    else await openPage(page, "knowledge");
    await shown(page).getByRole("button", { name: "Add knowledge" }).click();
    const add = page.getByRole("dialog", { name: "Add knowledge" });
    await add.getByRole("textbox", { name: "URL", exact: true }).fill("https://www.site.example/");
    await add.getByRole("button", { name: "Check the site" }).click();
    await expect(add.getByText(/^12 folders found\./)).toBeVisible();
    const boxes = add.getByRole("group", { name: "Folders to leave out" }).getByRole("checkbox");
    await boxes.nth(4).scrollIntoViewIfNeeded();
    const places = () => boxes.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)).join(" "));
    const before = await places();
    // Ten pages at the edge of the limit: from too many to within it, and back.
    for (let i = 0; i < 10; i++) {
      await boxes.nth(i).evaluate((el) => el.click());
      expect(await places(), `after ${i + 1} ticks at ${width}`).toBe(before);
    }
    await expect(add.getByText("About 165 pages will be read, within the limit of 200 (Max pages).")).toBeVisible();
    await boxes.nth(9).evaluate((el) => el.click());
    await expect(add.getByText(/^216 pages are more than the 200/)).toBeVisible();
    expect(await places()).toBe(before);
    // What it says stays inside the form.
    const out = await add.evaluate((el) => {
      const form = el.querySelector("form").getBoundingClientRect();
      return [...el.querySelectorAll(".sc-out .notice, .sc-folders")].filter((x) => x.getBoundingClientRect().left < form.left - 1 || x.getBoundingClientRect().right > form.right + 1).map((x) => x.className);
    });
    expect(out, `boxes wider than the form at ${width}`).toEqual([]);
    const cut = await add.locator(".sc-list").evaluate((el) => [...el.querySelectorAll("input")].filter((x) => x.getBoundingClientRect().left < el.getBoundingClientRect().left + 1).length);
    expect(cut, `boxes to tick cut at the list's edge at ${width}`).toBe(0);
    // «Cancel» and «Add» stay side by side, also with «Unsaved changes» beside them.
    const foot = add.locator(".form-actions");
    await expect(foot.getByText("Unsaved changes", { exact: true })).toBeVisible();
    const tops = () => foot.getByRole("button").evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(await tops(), `lines of buttons at ${width}`).toBe(1);
    // In Italian too, whose words are longer.
    await foot.evaluate((el) => [[".save-status", "Modifiche non salvate"], ["button:not(.primary)", "Annulla"], ["button.primary", "Aggiungi"]].forEach(([what, text]) => (el.querySelector(what).textContent = text)));
    expect(await tops(), `lines of buttons at ${width}, in Italian`).toBe(1);
    await add.getByRole("textbox", { name: "URL", exact: true }).fill("");
    await add.locator(".dlg-close").click();
  }
});

test("a sitemap given as a website is checked as what it is", async ({ page }) => {
  await signIn(page);
  const asked = [];
  await page.route("**/v1/admin/sources/check-address", (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: found({ pages: 482 }) });
  });
  const add = await openAdd(page);
  await add.getByLabel("Type").selectOption("website");
  await add.getByRole("textbox", { name: "URL", exact: true }).fill(`${base}/sitemap.xml`);
  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(add.getByText(/^This address lists the pages of a site/)).toBeVisible();
  expect(asked, "nothing is read as what it is not").toEqual([]);
  await expectAccessible(page, { include: "dialog[open]" });
  await add.getByRole("button", { name: "Choose that type" }).click();
  await expect(add.getByLabel("Type")).toHaveValue("sitemap");
  await expect(add.getByText("482 pages found.")).toBeVisible();
  await expect(add.getByRole("button", { name: "Check the list" })).toBeFocused();
  expect(asked).toEqual([{ type: "sitemap", url: `${base}/sitemap.xml` }]);
});

test("an answer about an address changed meanwhile is not shown", async ({ page }) => {
  await signIn(page);
  let go;
  const wait = new Promise((ok) => (go = ok));
  await page.route("**/v1/admin/sources/check-address", async (route) => {
    await wait;
    await route.fulfill({ json: found() });
  });
  const add = await openAdd(page);
  await add.getByRole("textbox", { name: "URL", exact: true }).fill("https://first.example/");
  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(add.getByText(/^Looking at the site/)).toBeVisible();
  await add.getByRole("textbox", { name: "URL", exact: true }).fill("https://second.example/");
  const answered = page.waitForResponse("**/v1/admin/sources/check-address");
  go();
  await answered;
  await expect(add.getByRole("button", { name: "Check the site" })).not.toHaveAttribute("aria-busy", "true");
  await expect(add.getByText("40 pages found.")).toHaveCount(0);
});

test("a source that could not be read says why, and what to do", async ({ page, request }) => {
  await named(request, async (name) => {
    const res = await request.post("/v1/admin/sources", { headers: headers(), data: { name, type: "url", url: `${base}/missing` } });
    expect(res.ok(), await res.text()).toBe(true);
    const now = async () => (await sources(request)).find((s) => s.name === name);
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("failed");
    await signIn(page);
    await openPage(page, "knowledge");
    const row = rowOf(page, name);
    await expect(row.getByText("The address was not found (error 404). Check the address (Edit); if the site moved it, enter the new one.")).toBeVisible();
    await expect(row.getByText("Technical details")).toBeVisible();

    // Its address corrected, it is read by itself.
    await row.getByRole("button", { name: /^Edit/ }).click();
    const edit = page.getByRole("dialog", { name: `Edit ${name}` });
    await edit.getByLabel("URL").fill(`${base}/other`);
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".toast-text")).toHaveText("Saved. The source is being read again.");
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
    expect(await now()).toMatchObject({ documentCount: 1, syncError: null });

    // While a read runs, the new one waits for it; a name alone reads nothing again.
    await openPage(page, "knowledge");
    await page.route(`**/v1/admin/sources/${(await now()).id}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      return route.fulfill({ json: { ...(await now()), reread: "after_current" } });
    });
    await rowOf(page, name).getByRole("button", { name: /^Edit/ }).click();
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".toast-text")).toHaveText("Saved. The new read starts when the one running now ends.");
    await page.unrouteAll();
    await rowOf(page, name).getByRole("button", { name: /^Edit/ }).click();
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".toast-text")).toHaveText(/^Source “.+” saved at /);
  });
});
