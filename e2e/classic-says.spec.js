// The classic console says what it does (1.0.59): an upload with no file, too many or too large says so at the field and,
// its window closed, how it went, until the person has seen it; «Default» of a colour leaves nothing to save when nothing
// changed; a piece of an answer reads in plain words; a question names what goes and says what happens to it, also before
// a link is replaced; each action has its icon.
import { allowConsoleError, expect, openPage, seed, signIn, test, withTestDatabase } from "./helpers.js";
import { openCards } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const stamp = () => Date.now().toString(36);
const shown = (page) => page.locator("section.page:not(.pending)");
const asked = (page) => page.locator("dialog[open]").last();
const files = (n) => Array.from({ length: n }, (_, i) => ({ name: `sheet-${i + 1}.txt`, mimeType: "text/plain", buffer: Buffer.from(`Sheet ${i + 1}`) }));

/** The upload window of a source of its own; `posts`: how many uploads reached the server. */
async function uploadWindow(page, request, answer) {
  const source = await api(request, "POST", "/sources", { name: `Sheets ${stamp()}`, type: "manual" });
  const seen = { posts: 0 };
  await page.route(`**/v1/admin/sources/${source.id}/files`, (route) => {
    seen.posts++;
    return answer(route);
  });
  await page.setViewportSize({ width: 1526, height: 780 });
  await signIn(page);
  await openPage(page, "knowledge");
  await shown(page).locator("tr", { hasText: source.name }).getByRole("button", { name: "Upload files", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Upload to ${source.name}` });
  return { source, seen, dialog, input: dialog.locator('input[type="file"]'), upload: dialog.getByRole("button", { name: "Upload", exact: true }), remove: () => api(request, "DELETE", `/sources/${source.id}`) };
}
const results = (n, refused = 0) => ({ results: files(n).map((f, i) => (i < refused ? { name: f.name, documentId: null, title: null, changed: false, error: "the file is empty", code: "file_empty" } : { name: f.name, documentId: `doc_${i}`, title: f.name, changed: true, error: null, code: null })) });

test("Upload files: no file, more than 25, or files too large, is said under the field before anything is sent", async ({ page, request }) => {
  const w = await uploadWindow(page, request, (route) => route.fulfill({ json: results(2) }));
  try {
    const said = w.dialog.locator("[data-field-error]");
    // The limit stands with the field's hint, and nothing is marked before a press.
    await expect(w.input).toHaveAccessibleDescription(/at most 25 files and 100 MB at a time, up to 20 MB each/);
    await expect(w.dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await expect(said).toHaveCount(0);
    await w.upload.click();
    await expect(said).toHaveText("Choose one or more files.");
    await expect(w.input).toBeFocused();
    await expect(w.input).toHaveAccessibleDescription(/Choose one or more files\./);
    // Too many: as soon as they are chosen, also after the mark of no file, and Upload sends nothing.
    await w.input.setInputFiles(files(26));
    await expect(said).toHaveText("At most 25 files at a time: 26 are chosen.");
    await w.upload.click();
    await expect(said).toHaveText("At most 25 files at a time: 26 are chosen.");
    await w.input.setInputFiles(files(27));
    await expect(said).toHaveText("At most 25 files at a time: 27 are chosen.");
    // Too large, one or all together: the server would take the time of the whole upload to say so.
    const choose = (n, mb) =>
      w.input.evaluate((el, [n, mb]) => {
        const bytes = new Uint8Array(mb * 1024 * 1024);
        const list = new DataTransfer();
        for (let i = 1; i <= n; i++) list.items.add(new File([bytes], `large-${i}.txt`, { type: "text/plain" }));
        el.files = list.files;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, [n, mb]);
    await choose(1, 21);
    await expect(said).toHaveText("Files over 20 MB are not accepted: large-1.txt");
    await w.upload.click();
    await choose(6, 18);
    await expect(said).toHaveText("At most 100 MB at a time: the files chosen are 108 MB in all.");
    await w.upload.click();
    await expect(said).toHaveCount(1);
    expect(w.seen.posts).toBe(0);
    // Within the limit the mark goes and they are sent, once.
    await w.input.setInputFiles(files(25));
    await expect(said).toHaveCount(0);
    await w.upload.click();
    await expect(w.dialog.getByRole("status").or(w.dialog.locator(".notice")).first()).toHaveText("2 files read.");
    expect(w.seen.posts).toBe(1);
  } finally {
    await w.remove();
  }
});

test("Upload files: closed while the files are read, the console says it goes on, then how it went, with the files not read one press away", async ({ page, request }) => {
  allowConsoleError(page, /status of 503/);
  let release;
  let answer = { json: results(3, 1) };
  const w = await uploadWindow(page, request, async (route) => {
    await new Promise((resolve) => (release = resolve));
    await route.fulfill(answer);
  });
  const toast = page.locator(".toast-text");
  const again = async (n) => {
    await shown(page).locator("tr", { hasText: w.source.name }).getByRole("button", { name: "Upload files", exact: true }).click();
    await w.input.setInputFiles(files(n));
    await w.upload.click();
    await expect(w.dialog).toContainText("Reading");
    await page.keyboard.press("Escape");
    await expect(w.dialog).toHaveCount(0);
  };
  try {
    await w.input.setInputFiles(files(3));
    await w.upload.click();
    // Before closing: what closing does.
    await expect(w.dialog).toContainText("Reading 3 files…");
    await expect(w.dialog).toContainText("This window can be closed; keep the console open until the reading ends.");
    // Not «Cancel»: the files are sent, and closing does not take them back.
    await expect(w.dialog.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await w.dialog.locator(".form-actions").getByRole("button", { name: "Close", exact: true }).click();
    await expect(w.dialog).toHaveCount(0);
    await expect(toast).toHaveText(`The upload to “${w.source.name}” goes on: a message will say how it went.`);
    // The list is read again once it ended, as after closing the window with the results in it.
    let lists = 0;
    page.on("request", (r) => {
      if (r.method() === "GET" && new URL(r.url()).pathname === "/v1/admin/sources") lists++;
    });
    release();
    await expect(toast).toHaveText(`Upload to “${w.source.name}”: 2 of 3 files read.`);
    await expect.poll(() => lists, { message: "the list of the sources is read again", timeout: 10_000 }).toBeGreaterThan(0);
    // On a phone the button goes under the words, which keep the width.
    await page.setViewportSize({ width: 390, height: 844 });
    const [box, words, close, see] = await Promise.all([".toast", ".toast-text", ".toast-close", ".toast-action"].map((x) => page.locator(x).boundingBox()));
    expect(words.width / box.width).toBeGreaterThan(0.6);
    expect(see.y).toBeGreaterThanOrEqual(words.y + words.height);
    expect(close.y).toBeLessThan(words.y + words.height);
    await page.setViewportSize({ width: 1526, height: 780 });
    await page.locator(".toast-action", { hasText: "See the results" }).click();
    await expect(asked(page).locator("tbody tr")).toHaveCount(3);
    await expect(asked(page).locator("tbody tr").first()).toContainText("The file is empty.");
    await page.keyboard.press("Escape");
    // All read: said, with nothing more to look at.
    answer = { json: results(2) };
    await again(2);
    release();
    await expect(toast).toHaveText(`Upload to “${w.source.name}”: 2 of 2 files read.`);
    await expect(page.locator(".toast-action")).toHaveCount(0);
    // Refused as a whole: said too, not lost with the window.
    answer = { status: 503, json: { error: { code: "busy", message: "busy" } } };
    await again(1);
    release();
    await expect(toast).toContainText(`Upload to “${w.source.name}” failed: `);
  } finally {
    await w.remove();
  }
});

test("Upload files: with the window closed, that files were not read or the upload failed stays until it is closed, and that all were read until the page is looked at", async ({ page, request }) => {
  allowConsoleError(page, /status of 503/);
  await page.clock.install();
  let release = null;
  let answer = { json: results(3, 1) };
  const w = await uploadWindow(page, request, async (route) => {
    await new Promise((resolve) => (release = resolve));
    await route.fulfill(answer);
  });
  const toast = page.locator(".toast-text:visible");
  const open = () => shown(page).locator("tr", { hasText: w.source.name }).getByRole("button", { name: "Upload files", exact: true }).click();
  /** Sends `n` files from the open window and closes it while they are read; `ends` lets the server answer. */
  const leave = async (n) => {
    await w.input.setInputFiles(files(n));
    await w.upload.click();
    await expect(w.dialog).toContainText("Reading");
    await page.keyboard.press("Escape");
    await expect(w.dialog).toHaveCount(0);
    await expect(toast).toHaveText(`The upload to “${w.source.name}” goes on: a message will say how it went.`);
  };
  const ends = async () => {
    await expect.poll(() => !!release).toBe(true);
    release();
    release = null;
  };
  const inFront = (yes) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, !yes);
  try {
    const some = `Upload to “${w.source.name}”: 2 of 3 files read.`;
    await leave(3);
    await ends();
    await expect(toast).toHaveText(some);
    await page.clock.fastForward(60_000);
    await expect(toast).toHaveText(some);
    // Another message, of the next upload, takes its place only for its own time; it goes to another page with the person.
    await open();
    await leave(2);
    await page.clock.fastForward(6_000);
    await expect(toast).toHaveText(some);
    await openPage(page, "webhooks");
    await expect(toast).toHaveText(some);
    await page.locator(".toast-close").click();
    await expect(toast).toHaveCount(0);

    // All read, while the person looks at something else: said until the page has been in front.
    const all = `Upload to “${w.source.name}”: 2 of 2 files read.`;
    await inFront(false);
    answer = { json: results(2) };
    await ends();
    await expect(toast).toHaveText(all);
    await page.clock.fastForward(60_000);
    await expect(toast).toHaveText(all);
    await inFront(true);
    await page.clock.fastForward(6_000);
    await expect(toast).toHaveCount(0);

    await openPage(page, "knowledge");
    await open();
    await leave(1);
    answer = { status: 503, json: { error: { code: "busy", message: "busy" } } };
    await ends();
    await expect(toast).toContainText(`Upload to “${w.source.name}” failed: `);
    await page.clock.fastForward(60_000);
    await expect(toast).toContainText(`Upload to “${w.source.name}” failed: `);
  } finally {
    await w.remove();
  }
});

test("Upload files: closed after the results, nothing more is said", async ({ page, request }) => {
  const w = await uploadWindow(page, request, (route) => route.fulfill({ json: results(2) }));
  try {
    await w.input.setInputFiles(files(2));
    await w.upload.click();
    await expect(w.dialog.locator("tbody tr")).toHaveCount(2);
    await expect(w.dialog).not.toContainText("This window can be closed");
    await page.keyboard.press("Escape");
    await expect(w.dialog).toHaveCount(0);
    await expect(page.locator(".toast-text")).toHaveCount(0);
  } finally {
    await w.remove();
  }
});

for (const [what, field, path, saved, none] of [
  ["the console's colour", 'input[name="brand.accentColor"]', "/settings", { brand: { accentColor: "#005f73" } }, { brand: { accentColor: null } }],
  ["the frame's band", 'input[name="bandColor"]', "/settings/console-frame", { bandColor: "#005f73" }, { bandColor: null }],
])
  test(`Settings: «Default» of ${what} leaves something to save only when a colour was saved`, async ({ page, request }) => {
    await api(request, "PATCH", path, none);
    try {
      await page.setViewportSize({ width: 1526, height: 780 });
      await signIn(page);
      await openPage(page, "settings");
      await openCards(page);
      const form = shown(page).locator("form", { has: page.locator(field) });
      // The band's colour is among the frame's advanced settings.
      const unfold = async () => {
        await expect(form).toBeVisible();
        await form.locator("details").evaluateAll((all) => all.forEach((d) => (d.open = true)));
      };
      await unfold();
      const reset = form.getByRole("button", { name: "Default", exact: true });
      const unsaved = async (yes) => (yes ? expect(form).toHaveAttribute("data-dirty", "1") : expect(form).not.toHaveAttribute("data-dirty"));
      // The default is set already: nothing changed.
      await reset.click();
      await unsaved(false);
      // A colour typed, or picked, and dropped again: back to what is saved.
      await form.locator(field).fill("#0a7a4b");
      await unsaved(true);
      await reset.click();
      await unsaved(false);
      await form.locator('input[type="color"]').fill("#0a7a4b");
      await unsaved(true);
      await reset.click();
      await unsaved(false);
      await expect(form.locator(field)).toHaveValue("");
      // A colour saved: Default is a change, and Save keeps it.
      await api(request, "PATCH", path, saved);
      await page.reload();
      await openCards(page);
      await unfold();
      await expect(form.locator(field)).toHaveValue("#005f73");
      await reset.click();
      await unsaved(true);
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await unsaved(false);
      await page.reload();
      await openCards(page);
      await expect(form.locator(field)).toHaveValue("");
    } finally {
      await api(request, "PATCH", path, none);
    }
  });

/** A conversation of the first widget, written in the database (no chat to have first); its id. */
const conversationOf = (row) =>
  withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT id, tenant_id, assistant_id FROM widgets ORDER BY created_at LIMIT 1`;
    await sql`INSERT INTO conversations ${sql({ tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${row.id}`, subject_kind: "anonymous", ...row })}`;
    return row.id;
  });

const MARKDOWN = "## Opening hours\n\nBook on the **office page**: [Book here](https://www.example.org/book) [1].\n\n- Monday\n- Thursday [2]";
const PLAIN = /^Opening hours\s+Book on the office page: Book here\.\s+- Monday\s+- Thursday$/;

test("a piece of an answer reads in plain words: Insights, the verified answers, a test run", async ({ page, request }) => {
  const insights = await (await request.get("/v1/admin/insights?days=7", { headers: headers() })).json();
  const at = "2026-12-20T08:00:00Z";
  const question = `Can I book online ${stamp()}?`;
  await page.route("**/v1/admin/insights?*", (route) => route.fulfill({ json: { ...insights, quotesWithheld: undefined, downvoted: [{ conversationId: "c-1", messageId: "m-1", question, answer: MARKDOWN, comment: null, createdAt: at }] } }));
  const source = await api(request, "POST", "/sources", { name: `Answers ${stamp()}`, type: "answers" });
  try {
    await api(request, "PUT", `/sources/${source.id}/answers`, { question, answer: MARKDOWN });
    await signIn(page);
    await openPage(page, "insights");
    await expect(shown(page).locator('[data-rated="m-1"] .muted.clamp')).toHaveText(PLAIN);

    await openPage(page, "knowledge");
    await shown(page).locator("tr", { hasText: source.name }).getByRole("button", { name: "Answers", exact: true }).click();
    const listed = page.locator("dialog[open] tbody tr", { hasText: question }).locator(".small.clamp");
    await expect(listed).toHaveText(PLAIN);
    expect(await listed.getAttribute("title")).toMatch(PLAIN);
    // Edit has the answer as written: its Markdown is what the person changes.
    await page.locator("dialog[open] tbody tr", { hasText: question }).getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.locator("dialog[open]").getByRole("textbox", { name: "Answer", exact: true })).toHaveValue(MARKDOWN);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // A test run's results.
    const suite = await api(request, "POST", "/evals", { name: `Run ${stamp()}`, assistantId: (await api(request, "GET", "/assistants"))[0].id });
    const run = { id: "run_e2e", suiteId: suite.id, assistantId: suite.assistantId, assistantVersion: 1, status: "completed", passed: 1, total: 1, score: 1, inputTokens: 0, outputTokens: 0, createdAt: at, previousRunId: null, results: [{ caseId: "case_1", question, answer: MARKDOWN, citations: [], outcome: "answer", guardrail: null, passed: true, score: 1, checks: [], latencyMs: 10, inputTokens: 0, outputTokens: 0, error: null, previous: null }] };
    try {
      await page.route("**/v1/admin/eval-runs/run_e2e", (route) => route.fulfill({ json: run }));
      await page.route(`**/v1/admin/evals/${suite.id}/runs*`, (route) => route.fulfill({ json: { items: [run] } }));
      await page.evaluate((id) => (location.hash = `#/evals/${id}`), suite.id);
      await page.getByRole("button", { name: "Results", exact: true }).first().click();
      await expect(asked(page).locator('[data-id="case_1"] .small.clamp')).toHaveText(PLAIN);
    } finally {
      await api(request, "DELETE", `/evals/${suite.id}`);
    }
  } finally {
    await api(request, "DELETE", `/sources/${source.id}`);
  }
});

test("a question before something goes names it and says what happens: webhook, person, action, identity secret, conversation, key", async ({ page, request }) => {
  const tag = stamp();
  const made = [];
  const keep = (path) => made.unshift(path);
  const more = async (row) => {
    await row.getByRole("button", { name: /^More actions for / }).click();
    return page.getByRole("menu");
  };
  /** The open question: its title, the line under it, Cancel with the focus; closed without acting. */
  const reads = async (title, line) => {
    await expect(asked(page)).toHaveAccessibleName(title);
    await expect(asked(page).locator(".confirm > p").first()).toHaveText(line);
    await expect(asked(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  };
  try {
    const events = ["conversation.created"];
    const gone = "Events are no longer sent there, not even those waiting or to be retried.";
    // Its address has a part with no place to break, longer than a phone is wide.
    const address = `https://hooks.example.com/desk/${"requestsofthewebsite".repeat(3)}/in`;
    const hook = (await api(request, "POST", "/webhooks", { url: address, description: `Help desk ${tag}`, events })).webhook;
    keep(`/webhooks/${hook.id}`);
    const bare = (await api(request, "POST", "/webhooks", { url: "https://other.example.com/in", events })).webhook;
    keep(`/webhooks/${bare.id}`);
    const user = await api(request, "POST", "/users", { email: `maria-${tag}@example.com`, name: "Maria Example", role: "agent" });
    keep(`/users/${user.id}`);
    const action = await api(request, "POST", "/actions", { name: `lookup_${tag}`, title: `Look up ${tag}`, description: "Looks a request up.", url: "https://api.example.com/x", method: "GET", parameters: { type: "object", properties: {} } });
    keep(`/actions/${action.id}`);
    const widget = (await api(request, "GET", "/widgets"))[0];
    const { apiKey } = await api(request, "POST", "/keys", { name: `Site ${tag}`, scopes: ["mcp"] });
    keep(`/keys/${apiKey.id}`);
    keep(`/conversations/${await conversationOf({ id: `conv_${tag}`, title: `Parking permit ${tag}` })}`);
    // Longer than a question shows: cut after a whole word, and it says so.
    const long = `Renewal ${tag} of the identity card of a minor who lives abroad, with the documents needed`;
    keep(`/conversations/${await conversationOf({ id: `conv_long_${tag}`, title: long })}`);

    await signIn(page);
    await openPage(page, "webhooks");
    const row = (id) => shown(page).locator(`tr[data-id="${id}"]`);
    await row(hook.id).getByRole("button", { name: "Delete", exact: true }).click();
    // The address too: two webhooks may have one description.
    await expect(asked(page)).toContainText(address);
    // Whole, also where the window is narrow.
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await asked(page).evaluate((d) => [...d.querySelectorAll(".confirm p")].filter((p) => p.scrollWidth > p.clientWidth).length)).toBe(0);
    await page.setViewportSize({ width: 1526, height: 780 });
    await reads(`Delete the webhook "Help desk ${tag}"?`, gone);
    await row(bare.id).getByRole("button", { name: "Delete", exact: true }).click();
    await reads('Delete the webhook "other.example.com"?', gone);

    await openPage(page, "team");
    await (await more(shown(page).locator(`tr[data-user="${user.id}"]`))).getByRole("menuitem", { name: "Remove" }).click();
    await reads(
      `Remove Maria Example (maria-${tag}@example.com)?`,
      "They are signed out at once, and their account and their own quick replies are deleted. Requests they are handling stay open: a colleague has to take them over.",
    );

    await openPage(page, "actions");
    await shown(page).locator("tr", { hasText: `Look up ${tag}` }).getByRole("button", { name: "Delete", exact: true }).click();
    await reads(`Delete action "Look up ${tag}"?`, "It is removed from every assistant.");

    await openPage(page, "widgets");
    await (await more(shown(page).locator(`tr[data-widget="${widget.id}"]`))).getByRole("menuitem", { name: "Rotate secret" }).click();
    await reads(`Rotate the identity secret of "${widget.name}"?`, "User tokens signed with the old secret stop working immediately.");

    await openPage(page, "conversations");
    await (await more(shown(page).locator("tr", { hasText: `Parking permit ${tag}` }))).getByRole("menuitem", { name: "Delete" }).click();
    await reads(`Delete the conversation "Parking permit ${tag}"?`, "Its messages and files are deleted permanently.");
    await (await more(shown(page).locator("tr", { hasText: `Renewal ${tag}` }))).getByRole("menuitem", { name: "Delete" }).click();
    await expect(asked(page)).toHaveAccessibleName(/^Delete the conversation "Renewal .* lives abroad[^"]*\w…"\?$/);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await openPage(page, "settings");
    await openCards(page);
    await shown(page).locator("tr", { hasText: `Site ${tag}` }).getByRole("button", { name: "Revoke", exact: true }).click();
    await reads(`Revoke "Site ${tag}"?`, "What uses this key stops working at once.");
  } finally {
    for (const path of made) await api(request, "DELETE", path);
  }
});

test("a person removed: the request in their hands stays open, as the question says, and their own quick replies go", async ({ request }) => {
  const tag = stamp();
  const user = await api(request, "POST", "/users", { email: `leaves-${tag}@example.com`, name: "Leaves Example", role: "agent" });
  const id = await conversationOf({ id: `conv_${tag}`, title: "A request", mode: "human", handoff_at: new Date(), assignee_id: user.id, assignee_name: "Leaves Example" });
  await withTestDatabase((sql) => sql`INSERT INTO saved_replies (id, tenant_id, owner_id, title, body) SELECT ${`reply_${tag}`}, tenant_id, id, 'Mine', 'Mine' FROM console_users WHERE id = ${user.id}`);
  try {
    await api(request, "DELETE", `/users/${user.id}`);
    const [left] = await withTestDatabase((sql) => sql`SELECT handoff_resolved_at, deleted_at FROM conversations WHERE id = ${id}`);
    expect(left).toEqual({ handoff_resolved_at: null, deleted_at: null });
    expect(await withTestDatabase((sql) => sql`SELECT id FROM saved_replies WHERE id = ${`reply_${tag}`}`)).toHaveLength(0);
  } finally {
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${id}`);
  }
});

test("Team: a new set-password link to hand over is asked first, as it ends the one the person has; one sent by e-mail is not", async ({ page, request }) => {
  const tag = stamp();
  const email = `invited-${tag}@example.com`;
  const user = await api(request, "POST", "/users", { email, name: "Invited Example", role: "viewer" });
  const works = async (url) => (await request.post("/auth/password-link/check", { data: { token: decodeURIComponent(url.split("token=")[1]) } })).ok();
  const asks = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/password-link") && asks.push(r.postDataJSON()));
  try {
    const before = (await api(request, "POST", `/users/${user.id}/password-link`, { purpose: "invite", send: false })).url;
    expect(await works(before)).toBe(true);
    // A server that cannot send e-mail.
    await page.route("**/auth/methods", async (route) => {
      const res = await route.fetch();
      const methods = await res.json();
      await route.fulfill({ response: res, json: { ...methods, password: { ...methods.password, forgotPassword: false } } });
    });
    await signIn(page);
    await openPage(page, "team");
    const button = shown(page).locator(`tr[data-user="${user.id}"]`).getByRole("button", { name: "New link", exact: true });
    await button.click();
    await expect(asked(page)).toHaveAccessibleName("A new link for Invited Example?");
    await expect(asked(page).locator(".confirm > p").first()).toHaveText("Any link sent or given before stops working.");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(asks).toEqual([]);
    expect(await works(before)).toBe(true);
    await button.click();
    await asked(page).getByRole("button", { name: "New link", exact: true }).click();
    const made = page.getByRole("dialog", { name: "Set-password link" }).locator("code");
    await expect(made).toContainText("#/set-password?token=");
    expect([await works(before), await works(await made.textContent())]).toEqual([false, true]);
    expect(asks).toEqual([{ purpose: "invite", send: false }]);
    // With e-mail the person gets the new one: nothing to ask.
    await page.unroute("**/auth/methods");
    await page.reload();
    await shown(page).locator(`tr[data-user="${user.id}"]`).getByRole("button", { name: "Send set-password link", exact: true }).click();
    await expect(page.locator(".toast-text")).toHaveText(`Link sent to ${email}.`);
    expect(asks).toHaveLength(2);
  } finally {
    await api(request, "DELETE", `/users/${user.id}`);
  }
});

test("Quick replies: up and down are icons with their word as a tip and the reply in their name", async ({ page, request }) => {
  const tag = stamp();
  const made = [];
  for (const title of [`First ${tag}`, `Second ${tag}`]) made.push(await api(request, "POST", "/saved-replies", { title, body: "Example text.", personal: false }));
  try {
    await signIn(page);
    await page.goto("/admin/#/replies");
    await expect(shown(page).locator(".loading")).toHaveCount(0);
    for (const word of ["Move up", "Move down"]) {
      const button = page.getByRole("button", { name: `${word}: ${made[1].title}`, exact: true });
      await expect(button.locator("svg.icon")).toBeVisible();
      expect(await button.textContent()).not.toMatch(/[↑↓]/);
      const edit = page.getByRole("button", { name: `Edit: ${made[1].title}`, exact: true });
      const [a, b] = [await button.boundingBox(), await edit.boundingBox()];
      expect([Math.round(a.height), Math.round(a.y)]).toEqual([Math.round(b.height), Math.round(b.y)]);
      if (await button.isDisabled()) continue;
      await button.hover();
      await expect(page.locator(".tip")).toHaveText(word);
    }
  } finally {
    for (const r of made) await api(request, "DELETE", `/saved-replies/${r.id}`);
  }
});
