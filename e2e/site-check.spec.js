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
  try {
    await run(name);
  } finally {
    for (const s of (await sources(request)).filter((x) => x.name === name)) await request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
  }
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
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(add).toBeHidden();
    const now = async () => (await sources(request)).find((s) => s.name === name);
    await expect.poll(async () => (await now()).status, { timeout: 20_000 }).toBe("succeeded");
    expect(await now()).toMatchObject({ leftOutFolders: ["/news/"], documentCount: 3 });
  });
});

test("the check says what stands in the way, what to use instead and what would be missing", async ({ page }) => {
  await signIn(page);
  await answer(
    page,
    { ...found({ pages: 0 }), problems: [{ code: "robots_closed", params: { url: `${base}/robots.txt` } }] },
    found({ pages: 640, more: true, landed: "https://www.site.example/en/", looked: { pages: 20, text: 17, javascript: 2, noindex: 1 }, sections: [{ folder: "/en/news/", pages: 420 }, { folder: "/en/services/", pages: 130 }] }),
    found({ pages: 1, looked: { pages: 1, text: 1, javascript: 0, noindex: 0 } }),
    found({ pages: 1 }),
  );
  const add = await openAdd(page);
  const url = add.getByRole("textbox", { name: "URL", exact: true });
  const max = add.getByLabel("Max pages");
  await url.fill(`${base}/`);
  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(add.getByText(/The site asks automatic programs not to read its pages/)).toBeVisible();
  // What was found is about the address looked at: it goes as soon as that changes.
  await url.fill("https://site.example/");
  await expect(add.getByText(/The site asks automatic programs/)).toHaveCount(0);

  await add.getByRole("button", { name: "Check the site" }).click();
  await expect(url).toHaveValue("https://www.site.example/en/");
  await expect(add.getByText("At least 640 pages found.")).toBeVisible();
  await expect(add.getByText("Of the 20 pages looked at, 2 show their content only with JavaScript: such pages stay out.")).toBeVisible();
  await expect(add.getByText("Of the 20 pages looked at, 1 asks not to be used (noindex): such pages stay out.")).toBeVisible();
  // The limit is measured without the folders ticked, and can be raised from here.
  const over = add.getByText(/^More than the 200 pages this source may read/);
  await expect(over).toBeVisible();
  await add.getByRole("checkbox", { name: "/en/news/ 420 pages" }).check();
  await expect(add.getByRole("button", { name: "Read up to 300 pages" })).toBeVisible();
  await add.getByRole("checkbox", { name: "/en/services/ 130 pages" }).check();
  await expect(over).toHaveCount(0);
  await add.getByRole("checkbox", { name: "/en/services/ 130 pages" }).uncheck();
  await add.getByRole("button", { name: "Read up to 300 pages" }).click();
  await expect(add.getByText("This source will read up to 300 pages.")).toBeVisible();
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
