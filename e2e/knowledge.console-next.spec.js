// The new console's Knowledge page (React, preview at /console/knowledge), against the server with CONSOLE_PREVIEW on
// (e2e/preview.js): the scenarios of the classic page's Knowledge tests (console.spec.js, console-a11y.spec.js,
// roles.spec.js, suggestions.spec.js) on the new page, with axe (WCAG 2.2 AA), no sideways scrolling and the keyboard.
import AxeBuilder from "@axe-core/playwright";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const key = () => seed(preview.state).adminKey;
const admin = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key()}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

const server = join(import.meta.dirname, "..", "apps", "server");

/** Runs `fn` with a connection to the preview's database. */
async function withDatabase(fn) {
  const postgres = (await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("postgres")).href)).default;
  const sql = postgres(preview.database, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

/** Signs the browser in as a new person with this role: their session in its cookie, as the sign-in would put it (no password to type). */
async function signedInAs(context, request, role) {
  const email = `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const { id } = await admin(request, "POST", "/users", { email, name: `${role[0].toUpperCase()}${role.slice(1)} Example`, role });
  const { createCookieSession } = await import(pathToFileURL(join(server, "dist", "auth", "cookieSession.js")).href);
  const made = await withDatabase((sql) => sql.begin((tx) => createCookieSession(tx, { userId: id }, { method: "password", factor: null, hours: 1, ip: null, userAgent: "e2e" })));
  await context.addCookies([{ name: "ga_console", value: made.token, url: `http://localhost:${preview.port}`, httpOnly: true, sameSite: "Strict" }]);
}

/** Opens Knowledge, signing in with the admin key unless the browser is signed in already, in English unless told. */
async function openKnowledge(page, { signedIn = false, lang = "en" } = {}) {
  await page.addInitScript((l) => localStorage.setItem("m-ai-a-console-lang", l), lang);
  await page.goto("/console/knowledge");
  if (!signedIn) {
    const field = await nextKeyField(page);
    await field.fill(key());
    await field.press("Enter");
    // The sign-in page has its own heading: Knowledge's is the one once the sign-in has gone.
    await expect(field).toBeHidden();
  }
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function expectScreenOk(page) {
  // A dialog that is still fading in has text at part of its colour: axe reads the screen once it has settled.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
  expect(serious, "accessibility violations").toEqual([]);
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways, "the page scrolls sideways").toBeLessThanOrEqual(0);
}

/** The row of a source in the table (computer) or in the list (phone), whichever shows. */
const sourceRow = (page, name) => page.locator("tr, li").filter({ hasText: name }).filter({ visible: true }).first();
/** What is said of a source at length (why its update failed, a list to accept): on a line of its own under its row in the
 *  table, inside it on a phone. */
const sourceWords = (page, name) => sourceRow(page, name).locator("xpath=self::li | self::tr/following-sibling::tr[1]");
/** On a phone a tap on the row opens what it holds, its actions too. */
async function openedRow(page, name) {
  const row = sourceRow(page, name);
  await row.locator("button[aria-labelledby][aria-expanded=false]").click();
  return row;
}

const LAPTOP = { viewport: { width: 1440, height: 900 }, locale: "en-US", colorScheme: "light" };

test.describe("Knowledge, computer", () => {
  test.use(LAPTOP);

  test("the page in her look: figures, the sources with their state, and the classic page untouched", async ({ page, request }) => {
    await openKnowledge(page);
    await expect(page).toHaveURL(/\/console\/knowledge$/);
    await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
    const figures = page.getByRole("list", { name: "Summary" });
    await expect(figures.getByText("update", { exact: true })).toBeVisible();
    await expect(figures.getByText("last update")).toBeVisible();
    const table = page.getByRole("table", { name: "Knowledge sources" });
    await expect(table.getByRole("columnheader", { name: "Frequency" })).toBeVisible();
    await expect(table.getByRole("row").filter({ hasText: "Getting started (demo)" }).getByText("up to date")).toBeVisible();
    // The menu entry is the moved page, marked as the current one.
    await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Knowledge" })).toHaveAttribute("aria-current", "page");
    await expectScreenOk(page);
    // The classic page still answers as before.
    expect((await request.get("/admin/")).status()).toBe(200);
  });

  test("add a website: the address gives the name, who may read it is one of three, the interval in words; then edit it", async ({ page, request }) => {
    await openKnowledge(page);
    await page.getByRole("button", { name: "Add knowledge" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add knowledge" });
    await expect(dialog.getByLabel("URL", { exact: true })).toBeFocused();
    await dialog.getByLabel("URL", { exact: true }).fill("https://www.example.invalid/e2e-add/");
    await expect(dialog.getByLabel("Name")).toHaveValue("example.invalid/e2e-add");
    // Read daily by default, under «Advanced settings».
    await expect(dialog.getByLabel("Keep in sync")).toBeHidden();
    await dialog.getByText("Advanced settings", { exact: true }).click();
    await expect(dialog.getByLabel("Keep in sync")).toHaveValue("24");
    await expect(dialog.getByLabel("Keep in sync").locator("option:checked")).toHaveText("Daily");
    await dialog.getByLabel("Name").fill("E2E add website");
    await dialog.getByRole("radio", { name: "Only these groups" }).check();
    await dialog.getByLabel("Access groups", { exact: true }).fill("staff, hr");
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    const row = sourceRow(page, "E2E add website");
    await expect(row.getByText("Access groups: staff, hr")).toBeVisible();
    await expect(row.getByText("Daily")).toBeVisible();
    const made = (await admin(request, "GET", "/sources")).find((s) => s.name === "E2E add website");
    expect(made).toMatchObject({ type: "website", url: "https://www.example.invalid/e2e-add/", access: ["staff", "hr"], syncIntervalHours: 24 });

    // Edit: the name stays as written; anyone signed in; weekly.
    await row.getByRole("button", { name: "More actions for E2E add website" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit E2E add website" });
    await edit.getByRole("radio", { name: "Anyone signed in" }).check();
    await edit.getByText("Advanced settings", { exact: true }).click();
    await edit.getByLabel("Keep in sync").selectOption({ label: "Weekly" });
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden();
    await expect(sourceRow(page, "E2E add website").getByText("Anyone signed in")).toBeVisible();
    // The focus is back on the menu button the dialog was opened from.
    await expect(sourceRow(page, "E2E add website").getByRole("button", { name: "More actions for E2E add website" })).toBeFocused();
    expect((await admin(request, "GET", `/sources/${made.id}`)).syncIntervalHours).toBe(168);
    await admin(request, "DELETE", `/sources/${made.id}`);
  });

  test("a refused save names the field in words and takes the focus there", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E refused", type: "manual", url: null, access: ["public"], maxPages: 1 });
    // The refusal below is answered on purpose; the browser logs the 4xx response.
    allowConsoleError(page, /status of 400/);
    try {
      await openKnowledge(page);
      await sourceRow(page, "E2E refused").getByRole("button", { name: "More actions for E2E refused" }).click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit E2E refused" });
      // The server refuses the name (its stable issue code): the field says why, by its own label.
      await page.route(`**/v1/admin/sources/${s.id}`, (route) =>
        route.request().method() === "PATCH"
          ? route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "Invalid", details: [{ path: "name", code: "too_big", origin: "string", maximum: 200, message: "Too big" }] } } })
          : route.fallback(),
      );
      await dialog.getByLabel("Name").fill("E2E refused, renamed");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog.getByLabel("Name")).toBeFocused();
      await expect(dialog.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
      await expect(dialog.getByText("Name: too long (at most 200 characters).").first()).toBeVisible();
      await page.unroute(`**/v1/admin/sources/${s.id}`);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toBeHidden();
      expect(await admin(request, "GET", `/sources/${s.id}`)).toMatchObject({ name: "E2E refused, renamed" });
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("a source saved by someone else while its form is open: nothing typed is lost, and reloading keeps it", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E overtaken", type: "manual", url: null, access: ["public"], maxPages: 1 });
    // The server's revision check refuses the first save on purpose; the browser logs the 409 response.
    allowConsoleError(page, /status of 409/);
    try {
      await openKnowledge(page);
      await sourceRow(page, "E2E overtaken").getByRole("button", { name: "More actions for E2E overtaken" }).click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit E2E overtaken" });
      await dialog.getByLabel("Name").fill("E2E overtaken, renamed");
      // Someone else saves the source through the API meanwhile; the form still holds the revision it read.
      const other = await admin(request, "PATCH", `/sources/${s.id}`, { description: "Written by someone else" });
      expect(other.revision).toBe(s.revision + 1);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog.getByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeVisible();
      await expect(dialog.getByLabel("Name")).toHaveValue("E2E overtaken, renamed");
      expect(await admin(request, "GET", `/sources/${s.id}`)).toMatchObject({ name: "E2E overtaken", revision: other.revision });
      // Reloading takes the other's description and keeps this person's name; then the save goes through.
      await dialog.getByRole("button", { name: "Reload and keep my changes" }).click();
      await expect(dialog.getByText("Reloaded as saved by the other person, with your changes kept.", { exact: false })).toBeVisible();
      await expect(dialog.getByLabel("Name")).toHaveValue("E2E overtaken, renamed");
      await expect(dialog.getByLabel("Description")).toHaveValue("Written by someone else");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toBeHidden();
      expect(await admin(request, "GET", `/sources/${s.id}`)).toMatchObject({
        name: "E2E overtaken, renamed",
        description: "Written by someone else",
        revision: other.revision + 1,
      });
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("a failed sync says why in words with what to do (C08); Sync under way keeps the focus and says why it is off", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E unreachable", type: "website", url: "https://c2-e2e-nowhere.invalid/", access: ["public"], maxPages: 5, syncIntervalHours: 24 });
    try {
      await expect.poll(async () => (await admin(request, "GET", `/sources/${s.id}`)).status, { timeout: 30_000 }).toBe("failed");
      await openKnowledge(page);
      const row = sourceRow(page, "E2E unreachable");
      await expect(row.getByText("update failed")).toBeVisible();
      const words = sourceWords(page, "E2E unreachable");
      await expect(words.getByText("The address does not exist: its name was not found. Check the address (Edit).")).toBeVisible();
      await expect(words.getByText("Nothing has been read from this source yet: assistants have no content from it.")).toBeVisible();
      // The server's own words stay folded away.
      await expect(words.getByText("Technical details")).toBeVisible();
      await expectScreenOk(page);

      // Sync by keyboard: while it runs the button does nothing more, keeps the focus, and its name says why.
      let answer;
      const held = new Promise((done) => (answer = done));
      let asked = 0;
      await page.route(`**/v1/admin/sources/${s.id}/sync`, async (route) => {
        asked++;
        await held;
        await route.continue();
      });
      const sync = row.getByRole("button", { name: "Sync" });
      const why = "A sync is already under way";
      await sync.focus();
      await page.keyboard.press("Enter");
      await expect(sync).toHaveAttribute("aria-disabled", "true");
      await expect(sync).toBeFocused();
      await page.keyboard.press("Enter");
      // For a screen reader with no tooltip open; in sight under the pointer, and in the menu under the action's word.
      await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0);
      await expect(sync).toHaveAccessibleDescription(why);
      await sync.hover();
      await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(why);
      await row.getByRole("button", { name: `More actions for ${s.name}` }).click();
      await expect(page.getByRole("menuitem", { name: /^Sync/ })).toContainText(why);
      await expect(page.getByRole("menuitem", { name: /^Sync/ }).getByText(why)).toBeVisible();
      await page.keyboard.press("Escape");
      expect(asked).toBe(1);
      await page.mouse.move(5, 5);
      answer();
      await expect(row.getByText("under way", { exact: true }).or(row.getByText("update failed"))).toBeVisible();
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("documents: write one into a source filled by hand, search, delete it; the focus stays in the dialog", async ({ page }) => {
    await openKnowledge(page);
    const row = sourceRow(page, "Getting started (demo)");
    await row.getByRole("button", { name: "Documents" }).click();
    const dialog = page.getByRole("dialog", { name: "Getting started (demo)", exact: true });
    await expect(dialog.getByRole("list", { name: "Documents" })).toBeVisible();
    // One place for the actions of each view: the list's Close, the form's Cancel and Save, in the footer.
    await dialog.getByRole("button", { name: "Add a document" }).click();
    await expect(dialog.getByLabel("Title", { exact: true })).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toHaveCount(1); // the ×
    await dialog.getByLabel("Title", { exact: true }).fill("E2E pushed document");
    await dialog.getByLabel("Content").fill("Opening hours of the e2e office: always.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByText("Saved.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add a document" })).toBeFocused();
    await dialog.getByRole("searchbox", { name: "Search by title" }).fill("e2e pushed");
    // The count, then «Saved.» while the save is the last thing done.
    await expect(dialog.getByText(/^1 of \d+ documents match\./)).toBeVisible();
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Delete E2E pushed document" }).click();
    const confirm = page.getByRole("dialog", { name: "Please confirm" });
    await expect(confirm).toContainText("The uploaded file cannot be recovered");
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(dialog.getByRole("button", { name: "Delete E2E pushed document" })).toHaveCount(0);
    await expect(dialog.getByRole("heading", { name: "Getting started (demo)", exact: true })).toBeFocused();
    // Text typed and not saved asks before the form goes back to the list, and before the dialog closes.
    await dialog.getByRole("button", { name: "Add a document" }).click();
    await dialog.getByLabel("Title", { exact: true }).fill("Not saved");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const ask = page.getByRole("dialog", { name: "Please confirm" });
    await expect(ask).toContainText("Leave without saving them?");
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("Not saved");
    await page.keyboard.press("Escape");
    await expect(ask).toContainText("Leave without saving them?");
    await ask.getByRole("button", { name: "Leave without saving" }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByRole("button", { name: "Documents" })).toBeFocused();
  });

  test("upload files: each file's result in words", async ({ page }) => {
    await openKnowledge(page);
    const row = sourceRow(page, "Getting started (demo)");
    await row.getByRole("button", { name: "More actions for Getting started (demo)" }).click();
    await page.getByRole("menuitem", { name: "Upload files" }).click();
    const dialog = page.getByRole("dialog", { name: "Upload to Getting started (demo)" });
    await dialog.getByLabel("Files", { exact: true }).setInputFiles([
      // Its own text each run, so the file is saved again (the same text would be "unchanged").
      { name: "e2e-faq.md", mimeType: "text/markdown", buffer: Buffer.from(`# E2E FAQ\n\nThe e2e office opens at nine and closes at five, every working day of the week (run ${Date.now()}).\n`) },
      { name: "e2e-empty.txt", mimeType: "text/plain", buffer: Buffer.from("") },
    ]);
    await dialog.getByRole("button", { name: "Upload" }).click();
    const result = dialog.getByRole("list", { name: "Result" });
    await expect(result.locator("li").filter({ hasText: "e2e-faq.md" }).getByText("saved")).toBeVisible();
    await expect(result.locator("li").filter({ hasText: "e2e-empty.txt" }).getByText("The file is empty.")).toBeVisible();
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(row.getByRole("button", { name: "More actions for Getting started (demo)" })).toBeFocused();
  });

  test("verified answers: add, the visitor's words, edit, delete; a file imported with a row left out; the export", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E answers", type: "answers", url: null, access: ["public"], maxPages: 1 });
    await admin(request, "PUT", `/sources/${s.id}/answers`, { question: "my tax code is wrong help", answer: "Ask the registry office.", fromVisitor: true, questionFromVisitor: true });
    try {
      await openKnowledge(page);
      const row = sourceRow(page, "E2E answers");
      await row.getByRole("button", { name: "Answers: E2E answers", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "E2E answers", exact: true });
      await expect(dialog.getByText("A visitor's words", { exact: true })).toBeVisible();

      // Add one.
      await dialog.getByRole("button", { name: "Add an answer" }).click();
      await expect(dialog.getByLabel("Question", { exact: true })).toBeFocused();
      await dialog.getByLabel("Question", { exact: true }).fill("When is the e2e office open?\nE2E opening hours");
      await dialog.getByLabel("Answer", { exact: true }).fill("From nine to five.");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText("Saved.")).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Edit the answer to When is the e2e office open?" })).toBeFocused();
      await expect(dialog.getByText("Also asked as: E2E opening hours")).toBeVisible();

      // The visitor's words stay marked until the first line is rewritten.
      await dialog.getByRole("button", { name: "Edit the answer to my tax code is wrong help" }).click();
      const mark = "These are a visitor's words: rewrite them as your team would say them.";
      await expect(dialog.getByText(mark, { exact: false })).toBeVisible();
      await dialog.getByLabel("Question", { exact: true }).fill("How do I correct my tax code?");
      await expect(dialog.getByText(mark, { exact: false })).toHaveCount(0);
      await expectScreenOk(page);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText("A visitor's words", { exact: true })).toHaveCount(0);

      // Delete one: asked first.
      await dialog.getByRole("button", { name: "Delete the answer to How do I correct my tax code?" }).click();
      await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Delete" }).click();
      await expect(dialog.getByText("How do I correct my tax code?")).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "Add an answer" })).toBeFocused();

      // Import: the server reads the file; a row without an answer is listed with its place.
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "answers.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("question,answer\nWhere is the e2e office?,In the town hall.\nA row without an answer,\n"),
      });
      await expect(dialog.getByText("Import finished: 1 new answer and 1 row skipped.")).toBeVisible();
      await expect(dialog.getByText("Row 3: no answer")).toBeVisible();
      await expect(dialog.getByText("Where is the e2e office?")).toBeVisible();

      // Export: the server's file, named after the source.
      const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export CSV" }).click()]);
      expect(download.suggestedFilename()).toMatch(/\.csv$/);
      const text = (await (await download.createReadStream()).toArray()).join("");
      expect(text).toContain("Where is the e2e office?");
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("an answer saved by someone else while it is being edited: nothing typed is lost, and reloading keeps it", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E answer overtaken", type: "answers", url: null, access: ["public"], maxPages: 1 });
    const saved = await admin(request, "PUT", `/sources/${s.id}/answers`, { question: "When is the e2e desk open?", answer: "Mornings." });
    // The server's revision check refuses the first save on purpose; the browser logs the 409 response.
    allowConsoleError(page, /status of 409/);
    try {
      await openKnowledge(page);
      await sourceRow(page, "E2E answer overtaken").getByRole("button", { name: /^Answers: / }).click();
      const dialog = page.getByRole("dialog", { name: "E2E answer overtaken", exact: true });
      await dialog.getByRole("button", { name: "Edit the answer to When is the e2e desk open?" }).click();
      await dialog.getByLabel("Answer", { exact: true }).fill("From nine to one, Monday to Friday.");
      // Someone else adds a wording through the API meanwhile; the editor still holds the revision it read.
      const other = await admin(request, "PUT", `/sources/${s.id}/answers`, { id: saved.id, question: "When is the e2e desk open?\nE2E desk hours", answer: "Mornings." });
      expect(other.revision).toBe(saved.revision + 1);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText("Someone else saved a change meanwhile, so this was not saved.", { exact: false })).toBeVisible();
      await expect(dialog.getByLabel("Answer", { exact: true })).toHaveValue("From nine to one, Monday to Friday.");
      // Reloading takes the other's wording and keeps this person's answer; then the save goes through.
      await dialog.getByRole("button", { name: "Reload and keep my changes" }).click();
      await expect(dialog.getByText("Reloaded as saved by the other person, with your changes kept.", { exact: false })).toBeVisible();
      await expect(dialog.getByLabel("Question", { exact: true })).toHaveValue("When is the e2e desk open?\nE2E desk hours");
      await expect(dialog.getByLabel("Answer", { exact: true })).toHaveValue("From nine to one, Monday to Friday.");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText("Saved.")).toBeVisible();
      expect(await admin(request, "GET", `/sources/${s.id}/answers`)).toEqual([
        expect.objectContaining({ id: saved.id, question: "When is the e2e desk open?\nE2E desk hours", answer: "From nine to one, Monday to Friday.", revision: other.revision + 1 }),
      ]);
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("an import that stops after a batch says how many rows it saved; importing the file again finishes it", async ({ page, request }) => {
    // Two imports of 1002 rows.
    test.setTimeout(120_000);
    const s = await admin(request, "POST", "/sources", { name: "E2E stops midway", type: "answers", url: null, access: ["public"], maxPages: 1 });
    // The stop is made on purpose (the second batch fails in the database); the browser logs the 500 response.
    allowConsoleError(page, /status of 500/);
    const file = {
      name: "answers.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(Array.from({ length: 1002 }, (_, i) => `E2E stop question ${i}?,E2E stop answer ${i}.`).join("\n")),
    };
    try {
      await withDatabase((sql) =>
        sql.unsafe(`CREATE OR REPLACE FUNCTION e2e_stop_import() RETURNS trigger AS $$ BEGIN IF NEW.question = 'E2E stop question 1001?' THEN RAISE EXCEPTION 'stopped'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS e2e_stop_import ON verified_answers;
          CREATE TRIGGER e2e_stop_import BEFORE INSERT ON verified_answers FOR EACH ROW EXECUTE FUNCTION e2e_stop_import();`),
      );
      await openKnowledge(page);
      await sourceRow(page, "E2E stops midway").getByRole("button", { name: /^Answers: / }).click();
      const dialog = page.getByRole("dialog", { name: "E2E stops midway", exact: true });
      await dialog.locator('input[type="file"]').setInputFiles(file);
      // 1002 rows take some seconds.
      await expect(dialog.getByText("1,000 rows saved, then the import stopped. Import the same file again to finish", { exact: false })).toBeVisible({ timeout: 60_000 });
      await expect(dialog.getByText("E2E stop question 999?")).toBeVisible();
      await withDatabase((sql) => sql.unsafe("DROP TRIGGER e2e_stop_import ON verified_answers; DROP FUNCTION e2e_stop_import();"));
      await dialog.locator('input[type="file"]').setInputFiles(file);
      await expect(dialog.getByText("Import finished: 2 new answers and 1,000 answers unchanged.")).toBeVisible({ timeout: 60_000 });
    } finally {
      await withDatabase((sql) => sql.unsafe("DROP TRIGGER IF EXISTS e2e_stop_import ON verified_answers; DROP FUNCTION IF EXISTS e2e_stop_import();"));
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("a much shorter list: asked with its numbers; a sync under way meanwhile is said calmly", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E shorter list", type: "manual", url: null, access: ["public"], maxPages: 1 });
    allowConsoleError(page, /status of 409/);
    try {
      // The list the server refused, as a sync leaves it (the shape of KnowledgeSource.shorterList).
      const list = { id: "list_e2e", items: 3, before: 40, toRemove: 37, titles: ["Old page one", "Old page two"], listedBy: "api", at: new Date().toISOString() };
      await page.route("**/v1/admin/sources", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const all = (await response.json()).map((x) => (x.id === s.id ? { ...x, status: "succeeded", shorterList: list } : x));
        await route.fulfill({ response, json: all });
      });
      await page.route(`**/v1/admin/sources/${s.id}/sync`, (route) => route.fulfill({ status: 409, json: { error: { code: "conflict", message: "Running", details: { reason: "already_running" } } } }));
      await page.route(`**/v1/admin/sources/${s.id}`, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), status: "running" } });
      });
      await openKnowledge(page);
      const row = sourceRow(page, "E2E shorter list");
      await expect(row.getByText("list to accept")).toBeVisible();
      await sourceWords(page, "E2E shorter list").getByRole("button", { name: "Accept the shorter list" }).click();
      const dialog = page.getByRole("dialog");
      // Cancel has the focus: Enter does not accept.
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await expect(dialog.getByText("37 documents will be removed.")).toBeVisible();
      await expect(dialog.getByRole("list", { name: "Documents to remove" })).toContainText("Old page one");
      await expectScreenOk(page);
      await dialog.getByRole("button", { name: "Accept and sync" }).click();
      await expect(dialog.getByRole("heading", { name: "A sync is already under way" })).toBeVisible();
      // The dialog's own Close (after the cross on the title's line) takes the focus.
      await expect(dialog.getByRole("button", { name: "Close" }).last()).toBeFocused();
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("try a search, and delete a source: the page's title takes the focus", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E to delete", type: "manual", url: null, access: ["public"], maxPages: 1 });
    await openKnowledge(page);
    await page.getByRole("button", { name: "Test search" }).click();
    const search = page.getByRole("dialog", { name: "Test search" });
    await search.getByLabel("Question").fill("getting started");
    await search.getByRole("button", { name: "Search" }).click();
    await expect(
      search
        .getByRole("list", { name: "Results" })
        .or(search.getByText("Nothing found.", { exact: false }))
        .or(search.getByText("has no knowledge sources", { exact: false })),
    ).toBeVisible();
    await expectScreenOk(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Test search" })).toBeFocused();

    const row = sourceRow(page, "E2E to delete");
    await row.getByRole("button", { name: "More actions for E2E to delete" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const confirm = page.getByRole("dialog", { name: "Please confirm" });
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("E2E to delete")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeFocused();
    expect((await admin(request, "GET", "/sources")).some((x) => x.id === s.id)).toBe(false);
  });

  test("a source's two actions stand side by side at every width of the table", async ({ page, request }) => {
    // Its own sources, one with a name that takes all the room the table gives it.
    const names = ["E2E two actions", "E2E two actions: regulations, resolutions and forms of the municipal offices open to the public"];
    const made = [];
    try {
      for (const name of names) made.push(await admin(request, "POST", "/sources", { name, type: "answers", url: null, access: ["public"], maxPages: 1 }));
      await openKnowledge(page);
      for (const width of [1366, 1526, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const name of names) {
          const row = page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
          const actions = row.locator("[data-slot=row-actions]").getByRole("button");
          await expect(actions, `${width} px, «${name}»`).toHaveCount(2);
          const tops = await actions.evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
          expect(new Set(tops).size, `${width} px, «${name}»: tops ${tops.join(", ")}`).toBe(1);
        }
      }
    } finally {
      for (const s of made) await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  test("a window opened with the keyboard starts on its title, which is no control and draws no outline", async ({ page }) => {
    await openKnowledge(page);
    await page.getByRole("button", { name: "Documents: Getting started (demo)", exact: true }).press("Enter");
    const title = page.getByRole("dialog", { name: "Getting started (demo)", exact: true }).getByRole("heading", { name: "Getting started (demo)", exact: true });
    await expect(title).toBeFocused();
    // After the keyboard the browser would draw its own here; after a finger or the pointer it draws none anyway.
    expect(await title.evaluate((el) => [el.matches(":focus-visible"), getComputedStyle(el).outlineStyle])).toEqual([true, "none"]);
  });

  test("the keyboard walk: header actions, then each row's action and menu, in order", async ({ page }) => {
    await openKnowledge(page);
    // The page as a person sees it before walking: Test search shows once the assistants are read, the rows once the
    // sources are.
    await expect(page.getByRole("button", { name: "Test search" })).toBeVisible();
    await expect(sourceRow(page, "Getting started (demo)").getByRole("button", { name: "More actions for Getting started (demo)" })).toBeVisible();
    await page.getByRole("heading", { level: 1 }).focus();
    const order = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.trim() || ""));
    }
    expect(order.slice(0, 2)).toEqual(["Test search", "Add knowledge"]);
    expect(order).toContain("Documents: Getting started (demo)");
    expect(order).toContain("More actions for Getting started (demo)");
    // A row's menu opens with Enter, its entries with the arrows; Escape gives the focus back to its button.
    const more = sourceRow(page, "Getting started (demo)").getByRole("button", { name: "More actions for Getting started (demo)" });
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
  });

  test("a person who only reads sees the sources and the answers, and can export them, nothing more", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E read only", type: "answers", url: null, access: ["public"], maxPages: 1 });
    await admin(request, "PUT", `/sources/${s.id}/answers`, { question: "Read-only question?", answer: "Read-only answer." });
    try {
      await signedInAs(page.context(), request, "viewer");
      await openKnowledge(page, { signedIn: true });
      await expect(page.getByRole("button", { name: "Add knowledge" })).toHaveCount(0);
      await expect(sourceRow(page, "Getting started (demo)").getByRole("button", { name: "Sync" })).toHaveCount(0);
      await sourceRow(page, "E2E read only").getByRole("button", { name: "Answers: E2E read only", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "E2E read only", exact: true });
      await expect(dialog.getByText("Read-only question?")).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Export CSV" })).toBeEnabled();
      await expect(dialog.getByRole("button", { name: "Add an answer" })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: /^Edit the answer/ })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "Import CSV" })).toHaveCount(0);
      await expectScreenOk(page);
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });
});

test.describe("Knowledge, phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "it-IT", colorScheme: "light" });

  test("in Italian, text at 125 %: a row per source that a tap opens, its menu, the source form; no sideways scrolling", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await openKnowledge(page, { lang: "it" });
    await expect(page.getByRole("heading", { level: 1, name: "Base di conoscenza" })).toBeVisible();
    await expect(page.getByRole("table")).toBeHidden();
    const card = sourceRow(page, "Getting started (demo)");
    await expect(card.getByText("aggiornata")).toBeVisible();
    await expectScreenOk(page);
    // «Oggi, 10:32» in a figure too narrow for it parts after the day, never inside the time.
    const times = await page.locator("main [data-slot=moment]").evaluateAll((all) =>
      all.map((el) => {
        const range = document.createRange();
        range.setStart(el.firstChild, el.textContent.search(/\d{2}:\d{2}$/));
        range.setEnd(el.firstChild, el.textContent.length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      }),
    );
    expect(times).toEqual([1]);
    await openedRow(page, "Getting started (demo)");
    await expectScreenOk(page);
    await card.getByRole("button", { name: "Altre azioni per Getting started (demo)" }).click();
    await expect(page.getByRole("menuitem", { name: "Carica file" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Aggiungi una fonte" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Aggiungi una fonte" });
    await expect(dialog.getByLabel("Chi può leggerla").or(dialog.getByRole("radiogroup"))).toBeVisible();
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Annulla" }).click();
    await expect(dialog).toBeHidden();
  });

  for (const text of [1, 1.25])
    test(`text at ${text * 100} %: a document's line stands close under its name, beside the bin, and its date and time stay together`, async ({ page }) => {
      if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
      await openKnowledge(page, { lang: "it" });
      await (await openedRow(page, "Getting started (demo)")).getByRole("button", { name: "Altre azioni per Getting started (demo)" }).click();
      await page.getByRole("menuitem", { name: "Documenti" }).click();
      const rows = page.getByRole("dialog", { name: "Getting started (demo)", exact: true }).getByRole("list", { name: "Documenti" }).getByRole("listitem");
      await expect(rows.first()).toBeVisible();
      const seen = await rows.evaluateAll((all) =>
        all.map((li) => {
          const words = [...li.querySelectorAll("p")].find((x) => /aggiornato il/.test(x.textContent) && !x.children.length).firstChild;
          const lines = (from, to) => {
            const range = document.createRange();
            range.setStart(words, from);
            range.setEnd(words, to);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          };
          const date = /[0-9/]+,\s[0-9]{2}:[0-9]{2}/.exec(words.data);
          const [name, bin, line] = [li.querySelector("[data-slot=row-text] > div"), li.querySelector("[data-slot=row-actions]"), words.parentElement].map((x) => x.getBoundingClientRect());
          const whole = document.createRange();
          whole.selectNodeContents(words);
          const over = [...whole.getClientRects()].filter((r) => r.top < bin.bottom && r.right > bin.left).length;
          return { lines: lines(0, words.data.length), date: lines(date.index, date.index + date[0].length), gap: line.top - name.bottom, over };
        }),
      );
      expect(seen.length).toBeGreaterThan(0);
      for (const x of seen) {
        expect(x, JSON.stringify(seen)).toMatchObject({ date: 1, over: 0 });
        expect(x.lines, JSON.stringify(seen)).toBeLessThanOrEqual(2);
        // A quarter of the text's size, whatever the height of what stands beside.
        expect(x.gap, JSON.stringify(seen)).toBeLessThanOrEqual(4 * text + 0.5);
      }
    });

  test("a document's title longer than the screen, with no space in it, breaks inside its row, the bin beside it", async ({ page }) => {
    await page.route("**/v1/admin/sources/*/documents?*", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: (await res.json()).map((d) => ({ ...d, title: "Deliberazione_della_Giunta_comunale_".repeat(5) })) });
    });
    await openKnowledge(page);
    await (await openedRow(page, "Getting started (demo)")).getByRole("button", { name: "More actions for Getting started (demo)" }).click();
    await page.getByRole("menuitem", { name: "Documents" }).click();
    const dialog = page.getByRole("dialog", { name: "Getting started (demo)", exact: true });
    const rows = dialog.getByRole("list", { name: "Documents" }).getByRole("listitem");
    await expect(rows.first()).toBeVisible();
    const seen = await rows.evaluateAll((all) =>
      all.map((li) => {
        const [row, bin] = [li, li.querySelector("[data-slot=row-actions] button")].map((x) => x.getBoundingClientRect());
        const lines = [];
        const walk = document.createTreeWalker(li.querySelector("[data-slot=row-text]"), NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          lines.push(...range.getClientRects());
        }
        const words = Math.max(...lines.filter((r) => r.width && r.top < bin.bottom).map((r) => r.right));
        return { bin: bin.right <= row.right + 0.5, words: words <= bin.left };
      }),
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const x of seen) expect(x, JSON.stringify(seen)).toEqual({ bin: true, words: true });
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
  });

  test("a verified answer keeps Edit outside its menu, which says every action in words, however wide the touch screen", async ({ page, request }) => {
    const s = await admin(request, "POST", "/sources", { name: "E2E phone row", type: "answers", url: null, access: ["public"], maxPages: 1 });
    await admin(request, "PUT", `/sources/${s.id}/answers`, { question: "When is the e2e office open?", answer: "From nine to five." });
    try {
      await openKnowledge(page);
      // The answers' icon, not clear without its name, is drawn but out of sight: the menu has it.
      const row = await openedRow(page, s.name);
      const others = row.getByRole("button", { name: `More actions for ${s.name}` });
      await expect(others).toBeVisible();
      const icon = row.getByRole("button", { name: /^Answers: /, includeHidden: true });
      await expect(icon).toHaveCount(1);
      await expect(icon).toBeHidden();
      await others.tap();
      await page.getByRole("menuitem", { name: "Answers" }).tap();
      const dialog = page.getByRole("dialog", { name: s.name, exact: true });
      // It opens on its title.
      await expect(dialog.getByRole("heading", { name: s.name, exact: true })).toBeFocused();
      const actions = dialog.locator('[data-slot="row-actions"]').getByRole("button");
      const more = dialog.getByRole("button", { name: "More actions for When is the e2e office open?" });
      await expect(more).toBeVisible();
      await expect(actions).toHaveCount(2);
      await expect(actions.first()).toHaveAccessibleName("Edit the answer to When is the e2e office open?");
      await more.click();
      await expect(page.getByRole("menuitem")).toHaveText(["Edit", "Delete"]);
      await expectScreenOk(page);
      await page.getByRole("menuitem", { name: "Delete" }).click();
      const confirm = page.getByRole("dialog", { name: "Please confirm" });
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toBeHidden();
      await expect(more).toBeFocused();
      // As wide as a tablet, or the phone on its side: still a finger, which reads no tooltip.
      for (const size of [{ width: 768, height: 1024 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(size);
        await expect(more).toBeVisible();
        await expect(actions).toHaveCount(2);
        await expect(actions.first()).toHaveAccessibleName("Edit the answer to When is the e2e office open?");
      }
    } finally {
      await admin(request, "DELETE", `/sources/${s.id}`);
    }
  });

  // A refusal is said under the window's fields; on a phone those run past the pinned footer, and a press that seemed
  // to do nothing left its reason out of sight. Each window's reason, measured inside the part of the window in view.
  // At 100 % too, where a finger's buttons are taller than a mouse's: on a low screen, where the small windows scroll.
  for (const [height, text] of [[844, 1.25], [500, 1.25], [500, 1]])
    test(`390 x ${height}, text at ${text * 100} %: why a save, a delete, an upload, an import or an acceptance failed is in sight`, async ({ page, request }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 390, height });
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
      allowConsoleError(page, /status of 503/);
      const s = await admin(request, "POST", "/sources", { name: `E2E reasons ${height} ${text}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
      await admin(request, "PUT", `/sources/${s.id}/answers`, { question: "When is the e2e office open?", answer: "From nine to five." });
      const down = (method) => (route) =>
        route.request().method() === method ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "The database is not reachable." } } }) : route.fallback();
      // A shorter list waiting on the demo source, so its window can be refused too.
      const list = { id: "list_e2e", items: 3, before: 40, toRemove: 37, titles: ["Old page one", "Old page two"], listedBy: "api", at: new Date().toISOString() };
      await page.route("**/v1/admin/sources", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const all = (await response.json()).map((x) => (x.name === "Getting started (demo)" ? { ...x, status: "succeeded", shorterList: list } : x));
        await route.fulfill({ response, json: all });
      });
      await page.route("**/v1/admin/sources/*", down("PATCH"));
      await page.route("**/v1/admin/sources/*/documents", down("PUT"));
      await page.route("**/v1/admin/sources/*/documents/*", down("DELETE"));
      await page.route("**/v1/admin/sources/*/answers", down("PUT"));
      await page.route("**/v1/admin/sources/*/answers/import-file", down("POST"));
      await page.route("**/v1/admin/sources/*/sync", down("POST"));
      /** `what` lies between the window's top (below its header when that is pinned) and its footer, on the screen. */
      const inSight = async (what, name) => {
        await expect(what).toBeVisible();
        const room = () =>
          what.evaluate((el) => {
            const d = el.closest("[role=dialog]");
            const [box, r] = [d.getBoundingClientRect(), el.getBoundingClientRect()];
            const head = d.querySelector("[data-slot=dialog-header]");
            const foot = d.querySelector("[data-slot=dialog-footer]");
            const top = Math.max(box.top, 0, head && getComputedStyle(head).position === "sticky" ? head.getBoundingClientRect().bottom : 0);
            const bottom = Math.min(box.bottom, visualViewport.height, foot ? foot.getBoundingClientRect().top : Infinity);
            return { above: Math.round(r.top - top), below: Math.round(bottom - r.bottom) };
          });
        await expect.poll(async () => { const x = await room(); return x.above >= 0 && x.below >= 0 ? "in sight" : `${name}: ${JSON.stringify(x)}`; }, { timeout: 5000 }).toBe("in sight");
      };

      try {
        await openKnowledge(page);
        const demo = await openedRow(page, "Getting started (demo)");
        const more = () => demo.getByRole("button", { name: "More actions for Getting started (demo)" }).click();

        // The source form, its save refused.
        await more();
        await page.getByRole("menuitem", { name: "Edit" }).click();
        let dialog = page.getByRole("dialog", { name: "Edit Getting started (demo)" });
        await dialog.getByRole("button", { name: "Save" }).click();
        await inSight(dialog.getByRole("alert").last(), "source form");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toBeHidden();

        // Upload: a file refused.
        await more();
        await page.getByRole("menuitem", { name: "Upload files" }).click();
        dialog = page.getByRole("dialog", { name: "Upload to Getting started (demo)" });
        await dialog.getByLabel("Files", { exact: true }).setInputFiles([{ name: "e2e-empty.txt", mimeType: "text/plain", buffer: Buffer.from("") }]);
        await dialog.getByRole("button", { name: "Upload" }).click();
        await inSight(dialog.getByRole("list", { name: "Result" }).locator("li").filter({ hasText: "The file is empty." }), "upload");
        await dialog.getByRole("button", { name: "Close" }).last().click();
        await expect(dialog).toBeHidden();

        // Documents: a delete refused, then a document's save.
        await more();
        await page.getByRole("menuitem", { name: "Documents" }).click();
        dialog = page.getByRole("dialog", { name: "Getting started (demo)", exact: true });
        await dialog.getByRole("button", { name: /^Delete / }).first().click();
        const confirm = page.getByRole("dialog", { name: "Please confirm" });
        await confirm.getByRole("button", { name: "Delete", exact: true }).click();
        await inSight(confirm.getByRole("alert").last(), "document's delete");
        await confirm.getByRole("button", { name: "Cancel" }).click();
        await dialog.getByRole("button", { name: "Add a document" }).click();
        await dialog.getByLabel("Title", { exact: true }).fill("E2E refused document");
        await dialog.getByLabel("Content").fill("Opening hours of the e2e office: always.");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await inSight(dialog.getByRole("alert").last(), "document's save");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Leave without saving" }).click();
        await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
        await expect(dialog).toBeHidden();

        // Answers: an import refused, then an answer's save.
        await (await openedRow(page, s.name)).getByRole("button", { name: `More actions for ${s.name}` }).click();
        await page.getByRole("menuitem", { name: "Answers" }).click();
        dialog = page.getByRole("dialog", { name: s.name, exact: true });
        await dialog.locator("input[type=file]").setInputFiles([{ name: "e2e-answers.csv", mimeType: "text/csv", buffer: Buffer.from("question,answer\nWhere is the office?,In the square.\n") }]);
        await inSight(dialog.getByRole("alert").last(), "answers' import");
        await dialog.getByRole("button", { name: "Add an answer" }).click();
        await dialog.getByLabel("Question", { exact: true }).fill("Where is the e2e office?");
        await dialog.getByLabel("Answer", { exact: true }).fill("In the square.");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await inSight(dialog.getByRole("alert").last(), "answer's save");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await page.getByRole("dialog", { name: "Please confirm" }).getByRole("button", { name: "Leave without saving" }).click();
        await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
        await expect(dialog).toBeHidden();

        // The shorter list, its acceptance refused.
        await demo.getByRole("button", { name: "Accept the shorter list" }).click();
        dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Accept and sync" }).click();
        await inSight(dialog.getByRole("alert").last(), "shorter list");
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await admin(request, "DELETE", `/sources/${s.id}`);
      }
    });
});
