// Add knowledge (1.0.55): the fields of a type not chosen are off and are not sent. A malformed address, a page limit or
// a page size typed for one type no longer blocks the save of another; what was typed comes back with its type.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("a malformed address of another type does not block Add, and comes back with its type", async ({ page }) => {
  const name = `Type switch e2e ${Date.now()}`;
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.getByRole("button", { name: "Add knowledge" }).click();
    const add = page.getByRole("dialog", { name: "Add knowledge" });
    const type = add.getByLabel("Type");
    await type.selectOption("website");
    const url = add.getByRole("textbox", { name: "URL", exact: true });
    await url.fill("not an address");
    expect(await url.evaluate((i) => i.validity.valid)).toBe(false);
    // Verified answers have no address: the field is hidden and off, so the browser does not check it.
    await type.selectOption("answers");
    await expect(url).toBeHidden();
    expect(await add.locator('input[name="url"]').evaluate((i) => ({ off: i.disabled, checked: i.willValidate }))).toEqual({ off: true, checked: false });
    // Back to a website: the address is there again, as typed, and checked again.
    await type.selectOption("website");
    await expect(url).toHaveValue("not an address");
    expect(await url.evaluate((i) => i.validity.valid)).toBe(false);
    // Verified answers again: Add saves the source.
    await type.selectOption("answers");
    await add.getByLabel(/^Name/).fill(name);
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Verified answers: ${name}` })).toBeVisible();
  } finally {
    const sources = await (await page.request.get("/v1/admin/sources", { headers: headers() })).json();
    for (const s of sources.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
  }
});

/** Add knowledge, open, with its «Advanced settings» open. */
async function addKnowledge(page) {
  await page.getByRole("button", { name: "Add knowledge" }).click();
  const add = page.getByRole("dialog", { name: "Add knowledge" });
  await add.locator("summary", { hasText: "Advanced settings" }).click();
  return add;
}
const removeNamed = async (page, name) => {
  const sources = await (await page.request.get("/v1/admin/sources", { headers: headers() })).json();
  for (const s of sources.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
};

test("a page limit left empty or too high for a website does not block a type without pages", async ({ page }) => {
  const manual = `No pages e2e ${Date.now()}`;
  const answers = `No pages answers e2e ${Date.now()}`;
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    // Empty: no number at all.
    let add = await addKnowledge(page);
    await add.getByLabel("Type").selectOption("website");
    await add.getByLabel("Max pages").fill("");
    await add.getByLabel("Type").selectOption("manual");
    await add.getByLabel(/^Name/).fill(manual);
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Upload to ${manual}` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Over the limit of a website.
    add = await addKnowledge(page);
    await add.getByLabel("Type").selectOption("website");
    await add.getByLabel("Max pages").fill("9999");
    await add.getByLabel("Type").selectOption("answers");
    await add.getByLabel(/^Name/).fill(answers);
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Verified answers: ${answers}` })).toBeVisible();
  } finally {
    await removeNamed(page, manual);
    await removeNamed(page, answers);
  }
});

test("a description typed for another type is not saved with a feed, and comes back with its type", async ({ page }) => {
  const name = `Feed description e2e ${Date.now()}`;
  const draft = "Offices: opening hours and addresses.";
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    const add = await addKnowledge(page);
    const type = add.getByLabel("Type");
    const description = add.getByRole("textbox", { name: "Description (optional)" });
    await type.selectOption("manual");
    await description.fill(draft);
    // A feed has no description: hidden, and back with the type that has one.
    await type.selectOption("suggestions");
    await expect(description).toBeHidden();
    await type.selectOption("manual");
    await expect(description).toHaveValue(draft);
    await type.selectOption("suggestions");
    await add.getByLabel(/^Name/).fill(name);
    await add.getByRole("textbox", { name: "URL", exact: true }).fill("https://feed.example.invalid/most-searched");
    const sent = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/v1/admin/sources");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    expect((await sent).postDataJSON().description).toBeNull();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    const sources = await (await page.request.get("/v1/admin/sources", { headers: headers() })).json();
    expect(sources.find((s) => s.name === name)?.description ?? null).toBeNull();
  } finally {
    await removeNamed(page, name);
  }
});

test("editing a feed leaves a description it holds as it is, not sent from a field it does not show", async ({ page }) => {
  const name = `Feed edit e2e ${Date.now()}`;
  const held = "Saved with the feed before the editor stopped sending it.";
  const res = await page.request.post("/v1/admin/sources", { headers: headers(), data: { name, type: "suggestions", url: "https://feed.example.invalid/most-searched", description: held } });
  expect(res.ok(), await res.text()).toBe(true);
  const feed = await res.json();
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.locator("main tbody tr").filter({ has: page.getByText(name, { exact: true }) }).getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: `Edit ${name}` });
    await expect(edit.getByRole("textbox", { name: "Description (optional)" })).toHaveCount(0);
    await edit.getByLabel(/^Name/).fill(`${name} (edited)`);
    const sent = page.waitForRequest((r) => r.method() === "PATCH" && new URL(r.url()).pathname === `/v1/admin/sources/${feed.id}`);
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    expect(Object.keys((await sent).postDataJSON())).not.toContain("description");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    const after = await (await page.request.get(`/v1/admin/sources/${feed.id}`, { headers: headers() })).json();
    expect(after).toMatchObject({ name: `${name} (edited)`, description: held });
  } finally {
    await page.request.delete(`/v1/admin/sources/${feed.id}`, { headers: headers() });
  }
});

test("a feed's own sizing does not change a website's pages and sync", async ({ page }) => {
  await signIn(page);
  await openPage(page, "knowledge");
  const add = await addKnowledge(page);
  const type = add.getByLabel("Type");
  const pages = add.getByLabel(/^Max (pages|items)$/);
  const sync = add.getByLabel("Keep in sync");
  await type.selectOption("website");
  await pages.fill("500");
  await sync.selectOption({ label: "Weekly" });
  const weekly = await sync.inputValue();
  // A feed reads at most 100 items, daily at the latest.
  await type.selectOption("suggestions");
  await expect(pages).toHaveValue("100");
  await expect(sync).toHaveValue("24");
  // Back to a website: as typed.
  await type.selectOption("website");
  await expect(pages).toHaveValue("500");
  await expect(sync).toHaveValue(weekly);
  // And the feed's own, as left.
  await type.selectOption("suggestions");
  await expect(pages).toHaveValue("100");
  await expect(sync).toHaveValue("24");
});

test("a page size left from another kind of pagination does not block an API source", async ({ page }) => {
  await signIn(page);
  await openPage(page, "knowledge");
  const add = await addKnowledge(page);
  await add.getByLabel("Type").selectOption("api");
  await add.getByLabel(/^Name/).fill("API pagination e2e");
  await add.getByRole("textbox", { name: "URL", exact: true }).fill("https://api.example.invalid/news");
  await add.getByLabel("Title field").fill("title");
  await add.getByLabel("Content fields").fill("body");
  const pagination = add.getByLabel("Pagination", { exact: true });
  const size = add.getByLabel("Page size (optional)");
  await pagination.selectOption("page");
  await size.fill("1001");
  expect(await size.evaluate((i) => i.validity.valid)).toBe(false);
  // No pagination: the page size is hidden and off, and the form can be sent.
  await pagination.selectOption("none");
  await expect(size).toBeHidden();
  expect(await add.locator('input[name="config.pagination.size"]').evaluate((i) => ({ off: i.disabled, checked: i.willValidate }))).toEqual({ off: true, checked: false });
  expect(await add.locator("form").first().evaluate((f) => f.checkValidity())).toBe(true);
  // Page numbers again: the size is back, as typed, and checked.
  await pagination.selectOption("page");
  await expect(size).toHaveValue("1001");
  expect(await size.evaluate((i) => i.validity.valid)).toBe(false);
});
