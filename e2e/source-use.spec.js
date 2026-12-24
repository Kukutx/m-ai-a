// Knowledge: a source changes the answers only once an assistant uses it. The form asks which, the row says when none
// does, and the upload of files opens by itself after the source is added.
import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, signInAs, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const send = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const shown = (page) => page.locator("section.page:not(.pending)");
/** The message at the bottom of the window: a moment later the line for screen readers has the same words. */
const notice = (page) => page.locator(".toast-host:popover-open .toast-text");
const rowOf = (page, name) => shown(page).locator(".ks-list tbody tr", { hasText: name });

/** Two assistants of this test, and the sources it adds by name; all removed after `run`. */
async function withAssistants(request, run) {
  const stamp = Date.now().toString(36);
  const names = [`Front desk ${stamp}`, `Library ${stamp}`];
  const made = [];
  for (const name of names) made.push(await send(request, "POST", "/assistants", { name, modelAlias: "standard" }));
  const source = `Use e2e ${stamp}`;
  try {
    await run({ stamp, source, assistants: made, inUse: async () => (await send(request, "GET", "/sources")).find((s) => s.name === source)?.inUse });
  } finally {
    for (const a of made) await send(request, "DELETE", `/assistants/${a.id}`);
    for (const s of (await send(request, "GET", "/sources")).filter((x) => x.name.includes(stamp))) await send(request, "DELETE", `/sources/${s.id}`);
  }
}
const addFiles = async (page, name) => {
  await shown(page).getByRole("button", { name: "Add knowledge" }).click();
  const add = page.getByRole("dialog", { name: "Add knowledge" });
  await add.getByLabel("Type").selectOption("manual");
  await add.getByLabel(/^Name/).fill(name);
  return add;
};

test("adding files asks which assistant should use them, gives them to it, and goes on to the upload", async ({ page, request }) => {
  await withAssistants(request, async ({ source, assistants, inUse }) => {
    await signIn(page);
    await openPage(page, "knowledge");
    const add = await addFiles(page, source);
    const which = add.getByRole("group", { name: "Which assistant should use it?" });
    // Several assistants: none is chosen for the person. A feed is not asked about: assistants do not answer from it.
    await expect(which.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await add.getByLabel("Type").selectOption("suggestions");
    await expect(which).toBeHidden();
    await add.getByLabel("Type").selectOption("manual");
    await which.getByRole("checkbox", { name: assistants[1].name }).check();
    await expectAccessible(page, { include: "dialog[open]" });
    await add.getByRole("button", { name: "Add", exact: true }).click();

    const upload = page.getByRole("dialog", { name: `Upload to ${source}` });
    await expect(upload).toBeVisible();
    await expect(notice(page)).toHaveText(`“${source}” is now used by ${assistants[1].name}.`);
    await upload.locator('input[type="file"]').setInputFiles({ name: "rules.txt", mimeType: "text/plain", buffer: Buffer.from("The office is open on Monday morning, from nine to one.") });
    await upload.getByRole("button", { name: "Upload" }).click();
    await expect(upload.getByText("1 file read.")).toBeVisible();
    await page.keyboard.press("Escape");
    const row = rowOf(page, source);
    await expect(row).toContainText("Uploaded documents");
    await expect(row.getByText("No assistant uses it")).toHaveCount(0);
    expect(await inUse()).toBe(true);
    expect((await send(request, "GET", `/assistants/${assistants[0].id}`)).sourceIds).toEqual([]);
  });
});

test("a source no assistant uses says so on its row, until one is chosen there", async ({ page, request }) => {
  await withAssistants(request, async ({ source, assistants, inUse }) => {
    await signIn(page);
    await openPage(page, "knowledge");
    await (await addFiles(page, source)).getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Upload to ${source}` })).toBeVisible();
    await page.keyboard.press("Escape");
    const row = rowOf(page, source);
    await expect(row.getByText("No assistant uses it")).toBeVisible();
    expect(await inUse()).toBe(false);
    await row.getByRole("button", { name: "Choose the assistant" }).press("Enter");
    const choose = page.getByRole("dialog", { name: `${source} · assistants` });
    await choose.getByRole("button", { name: "Save" }).click();
    await expect(choose.getByText("Choose at least one assistant.")).toBeVisible();
    for (const a of assistants) await choose.getByRole("checkbox", { name: a.name }).check();
    await expectAccessible(page, { include: "dialog[open]" });
    await choose.getByRole("button", { name: "Save" }).click();
    await expect(notice(page)).toHaveText(`“${source}” is now used by ${assistants[0].name} and ${assistants[1].name}.`);
    await expect(rowOf(page, source).getByText("No assistant uses it")).toHaveCount(0);
  });
});

test("the only assistant there is comes chosen already; one that cannot be changed is said, and the source stays", async ({ page, request }) => {
  await withAssistants(request, async ({ source, assistants }) => {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.route("**/v1/admin/assistants", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [assistants[0]] }) : route.fallback()));
    await page.route("**/v1/admin/assistants/*/sources", (route) => route.fulfill({ status: 404, json: { error: { code: "not_found", message: "assistant not found" } } }));
    allowConsoleError(page, /404 \(Not Found\) .*\/sources$/);
    const add = await addFiles(page, source);
    await expect(add.getByRole("checkbox", { name: assistants[0].name })).toBeChecked();
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(notice(page)).toContainText(`“${source}” was added, but an assistant could not be given it`);
    await page.keyboard.press("Escape");
    await expect(rowOf(page, source).getByText("No assistant uses it")).toBeVisible();
  });
});

test("an editor, who cannot change assistants, reads whom to ask", async ({ page, request }) => {
  await withAssistants(request, async ({ source }) => {
    await signInAs(page, "editor");
    await openPage(page, "knowledge");
    const add = await addFiles(page, source);
    await expect(add.getByRole("group", { name: "Which assistant should use it?" })).toHaveCount(0);
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Upload to ${source}` })).toBeVisible();
    await page.keyboard.press("Escape");
    const row = rowOf(page, source);
    await expect(row.getByText("Ask an administrator to have an assistant use it.")).toBeVisible();
    await expect(row.getByRole("button", { name: "Choose the assistant" })).toHaveCount(0);
  });
});

test("without a source, the page names a website and files", async ({ page }) => {
  await signIn(page);
  await page.route("**/v1/admin/sources", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback()));
  await openPage(page, "knowledge");
  await expect(shown(page).getByText("No sources yet. Add your website, or upload documents (PDF, Word).")).toBeVisible();
});
