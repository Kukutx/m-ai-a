// The classic console's saves of an item someone else saved meanwhile (1.0.52): each save goes with the revision its
// form read (a version restored from the history too), the server refuses one made from an older read (409 `changed`,
// under the lock its save takes), and the console asks first, from that answer; an assistant's save sends only the
// lists the person changed, and an item deleted meanwhile is named at its box.
import { allowConsoleError, expect, fromSources, openCategory, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/** The console's question about a save made meanwhile, as its own dialog on top. */
const asked = (page) => page.locator("dialog[open]").last();

test("a widget saved in another tab meanwhile: the server's refusal asks first, nothing of the other save is lost, Save anyway saves", async ({ page, browser, request }) => {
  const [first] = await api(request, "GET", "/assistants");
  const { widget } = await api(request, "POST", "/widgets", { assistantId: first.id, name: "Revision e2e", allowedOrigins: ["https://shop.example"] });
  const name = () => api(request, "GET", `/widgets/${widget.id}`).then((w) => w.name);
  const other = await browser.newPage();
  /** The widget's form, from the Widgets page as it loads. */
  const open = async (p, shown) => {
    await p.goto("/admin/");
    await openPage(p, "widgets");
    await p.locator("tr", { hasText: shown }).getByRole("button", { name: "Edit" }).click();
    return p.getByRole("dialog", { name: `Edit widget: ${shown}` });
  };
  try {
    await signIn(page);
    await signIn(other);
    // Both tabs open the form; the other one saves first.
    const mine = await open(page, "Revision e2e");
    const theirs = await open(other, "Revision e2e");
    await theirs.getByLabel("Name", { exact: true }).fill("Saved in the other tab");
    await theirs.getByRole("button", { name: "Save" }).click();
    await expect(theirs).toBeHidden();
    // The first tab's save is refused by the server and asked about; on Cancel the other save stays, and what was typed too.
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/widgets\/wgt_\w+$/);
    await mine.getByLabel("Name", { exact: true }).fill("Saved in this tab");
    await mine.getByRole("button", { name: "Save" }).click();
    // The question is the title; what happened and how to see it, the line under it.
    await expect(page.getByRole("dialog", { name: "Replace their version with yours?" })).toBeVisible();
    await expect(asked(page)).toContainText("Someone else saved this widget meanwhile. To see their changes, close this window and open the widget again.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    // A notice, not an error: the person chose not to save.
    await expect(mine.getByRole("status").filter({ hasText: "Not saved." })).toHaveText("Not saved. To see their changes, close this window and open the widget again.");
    await expect(mine.getByRole("alert")).toHaveCount(0);
    await expect(mine.getByLabel("Name", { exact: true })).toHaveValue("Saved in this tab");
    expect(await name()).toBe("Saved in the other tab");
    // Saved anyway, on purpose: this tab's version replaces the other's.
    await mine.getByRole("button", { name: "Save" }).click();
    await asked(page).getByRole("button", { name: "Save anyway" }).click();
    await expect(mine).toBeHidden();
    await expect.poll(name).toBe("Saved in this tab");

    // A save that lands after the form sent its own and before the server took it: refused too, never written over.
    const again = await open(page, "Saved in this tab");
    let held = false;
    await page.route(`**/v1/admin/widgets/${widget.id}`, async (route) => {
      if (held || route.request().method() !== "PATCH") return route.fallback();
      held = true;
      await api(request, "PATCH", `/widgets/${widget.id}`, { name: "Saved on the way" });
      await route.continue();
    });
    await again.getByLabel("Name", { exact: true }).fill("Saved late");
    await again.getByRole("button", { name: "Save" }).click();
    await expect(asked(page)).toContainText("Someone else saved this widget meanwhile");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    expect(await name()).toBe("Saved on the way");
  } finally {
    await other.close();
    await api(request, "DELETE", `/widgets/${widget.id}`);
  }
});

test("an assistant saved in another tab meanwhile: asked first, and a list this form did not change keeps what the other attached", async ({ page, browser, request }) => {
  const assistant = await api(request, "POST", "/assistants", { name: "Revision assistant e2e", followUps: false, queryRewrite: false });
  const kept = await api(request, "POST", "/sources", { name: "Attached in the other tab", type: "manual" });
  const other = await browser.newPage();
  const saved = () => api(request, "GET", `/assistants/${assistant.id}`);
  /** The assistant's form, from the Assistants page as it loads. */
  const open = async (p, shown) => {
    await p.goto("/admin/");
    await openPage(p, "assistants");
    await p.locator("tr", { hasText: shown }).first().getByRole("button", { name: "Edit" }).click();
    return p.getByRole("dialog", { name: `Edit ${shown}` });
  };
  try {
    await signIn(page);
    await signIn(other);
    const mine = await open(page, "Revision assistant e2e");
    const theirs = await open(other, "Revision assistant e2e");
    // The other tab attaches a source and saves.
    await openCategory(other, "Knowledge");
    await theirs.getByRole("checkbox", { name: /Attached in the other tab/ }).check();
    await theirs.getByRole("button", { name: "Save" }).click();
    await expect(theirs).toBeHidden();
    // This tab renames it: asked first, then saved anyway; its lists were left as they were, so the source stays.
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/assistants\/ast_\w+$/);
    await mine.locator('[name="name"]').fill("Revision assistant renamed");
    await mine.getByRole("button", { name: "Save" }).click();
    await expect(asked(page)).toContainText("Someone else saved this assistant meanwhile. To see their changes, close this window and open the assistant again.");
    await asked(page).getByRole("button", { name: "Save anyway" }).click();
    await expect(mine).toBeHidden();
    await expect.poll(async () => (await saved()).name).toBe("Revision assistant renamed");
    expect((await saved()).sourceIds).toEqual([kept.id]);
  } finally {
    await other.close();
    await api(request, "DELETE", `/assistants/${assistant.id}`);
    await api(request, "DELETE", `/sources/${kept.id}`);
  }
});

test("an item deleted while the assistant form was open is named at its box, in words; once saved anyway, the corrected save asks no more", async ({ page, request }) => {
  const assistant = await api(request, "POST", "/assistants", { name: "Missing items e2e", followUps: false, queryRewrite: false });
  const gone = await api(request, "POST", "/sources", { name: "Deleted meanwhile", type: "manual" });
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: "Missing items e2e" }).first().getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: "Edit Missing items e2e" });
    await openCategory(page, "Knowledge");
    const box = form.getByRole("checkbox", { name: /Deleted meanwhile/ });
    await box.check();
    // Meanwhile someone else saves the assistant and deletes the source.
    await api(request, "PATCH", `/assistants/${assistant.id}`, { instructions: "Saved in another tab." });
    await api(request, "DELETE", `/sources/${gone.id}`);
    // Asked first; saved anyway, the server refuses the source, and the console says so at its box.
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/assistants\/ast_\w+$/);
    allowConsoleError(page, /status of 400 .*\/v1\/admin\/assistants\/ast_\w+$/);
    await form.getByRole("button", { name: "Save" }).click();
    await asked(page).getByRole("button", { name: "Save anyway" }).click();
    const said = "The source “Deleted meanwhile” was deleted. Untick it and save again.";
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(said);
    await expect(form.getByRole("alert")).toContainText(said);
    // Unticked and renamed, it saves without asking again: the form already took the other save in.
    await box.uncheck();
    await openCategory(page, "General");
    await form.getByRole("textbox", { name: /^Name\b/ }).fill("Missing items e2e, renamed");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(await api(request, "GET", `/assistants/${assistant.id}`)).toMatchObject({ name: "Missing items e2e, renamed", sourceIds: [] });
  } finally {
    await api(request, "DELETE", `/assistants/${assistant.id}`);
  }
});

test("a version restored from a history read before someone else saved: asked first, Cancel restores nothing, Restore anyway does", async ({ page, request }) => {
  const assistant = await api(request, "POST", "/assistants", { name: "Restore e2e", followUps: false, queryRewrite: false });
  const instructions = async () => (await api(request, "GET", `/assistants/${assistant.id}`)).instructions;
  try {
    await api(request, "PATCH", `/assistants/${assistant.id}`, { instructions: "The second version." });
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: "Restore e2e" }).first().getByRole("button", { name: "History" }).click();
    const history = page.getByRole("dialog", { name: /^History of / });
    const restore = history.getByRole("button", { name: "Restore", exact: true });
    await expect(restore).toHaveCount(1);
    // Saved by someone else once the history is shown.
    await api(request, "PATCH", `/assistants/${assistant.id}`, { instructions: "Saved meanwhile." });
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/assistants\/ast_\w+\/versions\/\d+\/restore$/);
    await restore.click();
    await asked(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(asked(page)).toContainText("Someone else saved this assistant after you opened the history. To see their changes, close the history and open it again.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    // Said by the row's Restore button, not at the top of a long history.
    await expect(history.getByRole("row").filter({ has: page.getByRole("button", { name: "Restore", exact: true }) }).getByRole("status")).toHaveText("Not restored. To see their changes, close the history and open it again.");
    expect(await instructions()).toBe("Saved meanwhile.");
    // Restored anyway, on purpose.
    await restore.click();
    await asked(page).getByRole("button", { name: "Restore", exact: true }).click();
    await asked(page).getByRole("button", { name: "Restore anyway" }).click();
    await expect(history).toBeHidden();
    await expect.poll(instructions).toBe(assistant.instructions);
  } finally {
    await api(request, "DELETE", `/assistants/${assistant.id}`);
  }
});

test("two items deleted while the assistant form was open: each box names its own, the notice names both", async ({ page, request }) => {
  const assistant = await api(request, "POST", "/assistants", { name: "Two missing e2e", followUps: false, queryRewrite: false });
  const first = await api(request, "POST", "/sources", { name: "Deleted first", type: "manual" });
  const second = await api(request, "POST", "/sources", { name: "Deleted second", type: "manual" });
  const one = (name) => `The source “${name}” was deleted. Untick it and save again.`;
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: "Two missing e2e" }).first().getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: "Edit Two missing e2e" });
    await openCategory(page, "Knowledge");
    const boxes = ["Deleted first", "Deleted second"].map((name) => form.getByRole("checkbox", { name: new RegExp(name) }));
    for (const box of boxes) await box.check();
    await api(request, "DELETE", `/sources/${first.id}`);
    await api(request, "DELETE", `/sources/${second.id}`);
    allowConsoleError(page, /status of 400 .*\/v1\/admin\/assistants\/ast_\w+$/);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(boxes[0]).toHaveAccessibleDescription(one("Deleted first"));
    await expect(boxes[1]).toHaveAccessibleDescription(one("Deleted second"));
    // Each name in quotes, so long names do not run together.
    await expect(form.getByRole("alert")).toContainText(/These sources were deleted: “Deleted (first|second)” and “Deleted (first|second)”\. Untick them and save again\./);
    // One unticked: the other still names only itself.
    await boxes[0].uncheck();
    await expect(boxes[1]).toHaveAccessibleDescription(one("Deleted second"));
    // Both unticked, the form is as it was read: nothing to save, and it closes without a question.
    await boxes[1].uncheck();
    await expect(form.locator('.sf-foot button[type="submit"]')).toHaveText("No changes");
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    await api(request, "DELETE", `/assistants/${assistant.id}`);
  }
});

test("«Correct this answer» over an answer someone else saved: asked on every save until saved anyway, and told where theirs is", async ({ page, request }) => {
  await fromSources(page);
  const stamp = Date.now().toString(36);
  const source = await api(request, "POST", "/sources", { name: `Verified e2e ${stamp}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const question = `How do I renew a parking permit ${stamp}?`;
  const answers = () => api(request, "GET", `/sources/${source.id}/answers`);
  try {
    await api(request, "PUT", `/sources/${source.id}/answers`, { question, answer: "The first answer." });
    const { id } = (await answers()).find((a) => a.question === question);
    const saved = async () => (await answers()).find((a) => a.id === id).answer;
    await signIn(page);
    await openPage(page, "knowledge");
    // The dialog the Inbox, Conversations and Insights open.
    await page.evaluate((q) => import("/admin/views/answers.js").then((m) => m.verifyAnswerDialog({ question: q })), question);
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    await dialog.locator('textarea[name="answer"]').fill("The answer written here.");
    // A colleague saves the answer between this dialog's read and its save.
    let held = false;
    await page.route(`**/v1/admin/sources/${source.id}/answers`, async (route) => {
      if (held || route.request().method() !== "PUT") return route.fallback();
      held = true;
      await api(request, "PUT", `/sources/${source.id}/answers`, { id, question, answer: "The colleague's answer." });
      await route.continue();
    });
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/sources\/src_\w+\/answers$/);
    const where = `open Knowledge and choose Answers on the source “${source.name}”.`;
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(asked(page)).toContainText(`Someone else saved this verified answer meanwhile. To see theirs, ${where}`);
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByRole("status").filter({ hasText: "Not saved." })).toHaveText(`Not saved. To see their answer, ${where}`);
    // Saved again: asked again, as this dialog never read the colleague's answer, which stays.
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(asked(page)).toContainText("Someone else saved this verified answer meanwhile.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    expect(await saved()).toBe("The colleague's answer.");
    // Saved anyway, on purpose.
    await dialog.getByRole("button", { name: "Save" }).click();
    await asked(page).getByRole("button", { name: "Save anyway" }).click();
    await expect(dialog).toBeHidden();
    expect(await saved()).toBe("The answer written here.");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(request, "DELETE", `/sources/${source.id}`);
  }
});

test("a quick reply saved in another tab meanwhile: asked first; after Cancel, closing asks before what was typed is lost, and opened again it shows the other save", async ({ page, request }) => {
  const title = `Reply e2e ${Date.now().toString(36)}`;
  const reply = await api(request, "POST", "/saved-replies", { title, body: "As first saved.", personal: false });
  const body = async () => (await api(request, "GET", "/saved-replies")).find((r) => r.id === reply.id).body;
  let deleted = false;
  try {
    await signIn(page);
    await page.goto("/admin/#/replies");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    const edit = page.getByRole("button", { name: `Edit: ${title}` });
    const form = page.getByRole("dialog", { name: "Edit quick reply" });
    // Opened and closed unchanged: nothing asked.
    await edit.click();
    await form.getByRole("button", { name: "Close" }).first().click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Saved in another tab meanwhile: asked first; Cancel keeps the other save and what was typed.
    await edit.click();
    await api(request, "PATCH", `/saved-replies/${reply.id}`, { body: "Saved in another tab." });
    await form.locator("textarea").fill("Typed in this tab.");
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/saved-replies\/[\w-]+$/);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(asked(page)).toContainText("Someone else saved this quick reply meanwhile. To see their changes, close this window and open the quick reply again.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Not saved." })).toHaveText("Not saved. To see their changes, close this window and open the quick reply again.");
    expect(await body()).toBe("Saved in another tab.");
    // As the notice says, closed: the console asks first, as its other forms do.
    await form.getByRole("button", { name: "Close" }).first().click();
    await page.locator("dialog[open]").last().getByRole("button", { name: "Leave without saving" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Opened again: the other save shows.
    await edit.click();
    await expect(form.locator("textarea")).toHaveValue("Saved in another tab.");
    await form.getByRole("button", { name: "Close" }).first().click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Deleted meanwhile: Edit says so, naming it, and opens no form; once read, the list goes on without it.
    await api(request, "DELETE", `/saved-replies/${reply.id}`);
    deleted = true;
    await edit.click();
    await expectDeletedMeanwhile(page, `The quick reply “${title}” was deleted meanwhile.`);
    await expect(edit).toHaveCount(0);
  } finally {
    if (!deleted) await api(request, "DELETE", `/saved-replies/${reply.id}`);
  }
});

// Every other form wired to the revision: opened, saved by someone else meanwhile through the API, saved here: asked
// first, and on Cancel the other save stays. As the notice says, closed and opened again, the form shows the other
// save (Edit reads the item as saved now); deleted meanwhile, Edit says so and opens nothing.
const tag = () => Date.now().toString(36).slice(-6);

/**
 * Deleted meanwhile, as Edit says it: a plain notice that names the item, not an error, and the only dialog; once it
 * is closed, the list is drawn again without the item.
 */
async function expectDeletedMeanwhile(page, text) {
  const said = page.getByRole("dialog", { name: "No longer available" });
  await expect(said).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await expect(said.locator(".notice")).toHaveText(text);
  await expect(said.locator(".error, [role=alert]")).toHaveCount(0);
  await said.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}
for (const form of [
  {
    item: "channel",
    async make(request) {
      const [first] = await api(request, "GET", "/assistants");
      const name = `Channel e2e ${tag()}`;
      const { widget } = await api(request, "POST", "/widgets", { kind: "channel", name, assistantId: first.id, defaultLocale: "en" });
      await api(request, "PUT", `/widgets/${widget.id}/channel`, { provider: "whatsapp", settings: { phoneNumberId: "100000000000001" }, secrets: { accessToken: "e2e-token-not-real" } });
      return { id: widget.id, name, path: `/widgets/${widget.id}`, view: "channels", button: "Set up", gone: () => api(request, "DELETE", `/widgets/${widget.id}`) };
    },
    field: (dlg) => dlg.locator('input[name="privacyUrl"]'),
    theirs: { theme: { privacyUrl: "https://www.example.org/theirs" } },
    stored: (x) => x.theme.privacyUrl,
    want: "https://www.example.org/theirs",
    typed: "https://www.example.org/mine",
    status: /status of 409 .*\/v1\/admin\/widgets\/wgt_\w+$/,
  },
  {
    item: "source",
    async make(request) {
      const s = await api(request, "POST", "/sources", { name: `Source e2e ${tag()}`, type: "manual" });
      return { id: s.id, name: s.name, path: `/sources/${s.id}`, view: "knowledge", button: "Edit", gone: () => api(request, "DELETE", `/sources/${s.id}`) };
    },
    field: (dlg) => dlg.locator('textarea[name="description"]'),
    theirs: { description: "Saved in another tab." },
    stored: (x) => x.description,
    want: "Saved in another tab.",
    typed: "Typed in this tab.",
    status: /status of 409 .*\/v1\/admin\/sources\/src_\w+$/,
  },
  {
    item: "MCP server",
    async make(request) {
      const x = await api(request, "POST", "/mcp-servers", { name: `rev${tag()}`, title: `MCP e2e ${tag()}`, url: "http://127.0.0.1:9/mcp" });
      return { id: x.id, name: x.title, path: `/mcp-servers/${x.id}`, view: "mcp", button: "Edit", gone: () => api(request, "DELETE", `/mcp-servers/${x.id}`) };
    },
    field: (dlg) => dlg.locator('input[name="title"]'),
    theirs: { title: "Saved in another tab" },
    stored: (x) => x.title,
    want: "Saved in another tab",
    typed: "Typed in this tab",
    status: /status of 409 .*\/v1\/admin\/mcp-servers\/[\w-]+$/,
  },
  {
    item: "action",
    async make(request) {
      const x = await api(request, "POST", "/actions", { name: `rev_${tag()}`, title: `Action e2e ${tag()}`, description: "Looks something up for the e2e test.", method: "GET", url: "https://api.example.org/lookup" });
      return { id: x.id, name: x.title, path: `/actions/${x.id}`, view: "actions", button: "Edit", gone: () => api(request, "DELETE", `/actions/${x.id}`) };
    },
    field: (dlg) => dlg.locator('input[name="title"]'),
    theirs: { title: "Saved in another tab" },
    stored: (x) => x.title,
    want: "Saved in another tab",
    typed: "Typed in this tab",
    status: /status of 409 .*\/v1\/admin\/actions\/[\w-]+$/,
  },
  {
    item: "playbook",
    async make(request) {
      const x = await api(request, "POST", "/playbooks", { name: `rev-${tag()}`, title: `Playbook e2e ${tag()}`, description: "When the e2e test needs it.", instructions: "1. Do this." });
      return { id: x.id, name: x.title, path: `/playbooks/${x.id}`, view: "playbooks", button: "Edit", gone: () => api(request, "DELETE", `/playbooks/${x.id}`) };
    },
    field: (dlg) => dlg.getByLabel("Title", { exact: true }),
    theirs: { title: "Saved in another tab" },
    stored: (x) => x.title,
    want: "Saved in another tab",
    typed: "Typed in this tab",
    status: /status of 409 .*\/v1\/admin\/playbooks\/[\w-]+$/,
  },
]) {
  test(`the ${form.item} form, saved in another tab meanwhile: asked first, Cancel keeps the other save, and opened again it shows it`, async ({ page, request }) => {
    const x = await form.make(request);
    let deleted = false;
    try {
      await signIn(page);
      await openPage(page, x.view);
      await page.locator("tr", { hasText: x.name }).first().getByRole("button", { name: x.button }).click();
      const dlg = page.locator("dialog[open]").last();
      await expect(form.field(dlg)).toBeVisible();
      await api(request, "PATCH", x.path, form.theirs);
      await form.field(dlg).fill(form.typed);
      allowConsoleError(page, form.status);
      await dlg.getByRole("button", { name: "Save", exact: true }).click();
      await expect(asked(page)).toContainText(`Someone else saved this ${form.item} meanwhile.`);
      await asked(page).getByRole("button", { name: "Cancel" }).click();
      await expect(dlg.getByRole("status").filter({ hasText: "Not saved." })).toBeVisible();
      await expect(form.field(dlg)).toHaveValue(form.typed);
      expect(form.stored(await api(request, "GET", x.path))).toBe(form.want);
      // As the notice says: closed and opened again, the form shows the other save.
      const edit = page.locator("tr", { hasText: x.name }).first().getByRole("button", { name: x.button });
      await dlg.getByRole("button", { name: "Close" }).first().click();
      await page.getByRole("button", { name: "Leave without saving" }).click();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await edit.click();
      await expect(form.field(dlg)).toHaveValue(form.want);
      await dlg.getByRole("button", { name: "Close" }).first().click();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      // Deleted meanwhile: Edit says so, naming it, and opens no form; once read, the list goes on without it.
      await x.gone();
      deleted = true;
      allowConsoleError(page, /status of 404 /);
      await edit.click();
      await expectDeletedMeanwhile(page, `The ${form.item} “${x.name}” was deleted meanwhile.`);
      await expect(page.locator("tr", { hasText: x.name })).toHaveCount(0);
    } finally {
      if (!deleted) await x.gone();
    }
  });
}

// The two forms that read more than the item: a widget and an assistant deleted meanwhile are said to be so too.
for (const kind of [
  {
    item: "widget",
    a: "a widget",
    view: "widgets",
    async make(request) {
      const [first] = await api(request, "GET", "/assistants");
      const name = `Widget gone e2e ${tag()}`;
      const { widget } = await api(request, "POST", "/widgets", { assistantId: first.id, name, allowedOrigins: ["https://shop.example"] });
      return { name, gone: () => api(request, "DELETE", `/widgets/${widget.id}`), status: /status of 404 .*\/v1\/admin\/widgets\/wgt_\w+$/ };
    },
  },
  {
    item: "assistant",
    a: "an assistant",
    view: "assistants",
    async make(request) {
      const name = `Assistant gone e2e ${tag()}`;
      const a = await api(request, "POST", "/assistants", { name, followUps: false, queryRewrite: false });
      return { name, gone: () => api(request, "DELETE", `/assistants/${a.id}`), status: /status of 404 .*\/v1\/admin\/assistants\/ast_\w+$/ };
    },
  },
]) {
  test(`${kind.a} deleted meanwhile: Edit says so in a plain notice naming it, and the list goes on without it`, async ({ page, request }) => {
    const x = await kind.make(request);
    let deleted = false;
    try {
      await signIn(page);
      await openPage(page, kind.view);
      const row = page.locator("tr", { hasText: x.name });
      await expect(row).toHaveCount(1);
      await x.gone();
      deleted = true;
      allowConsoleError(page, x.status);
      await row.getByRole("button", { name: "Edit" }).click();
      await expectDeletedMeanwhile(page, `The ${kind.item} “${x.name}” was deleted meanwhile.`);
      await expect(row).toHaveCount(0);
    } finally {
      if (!deleted) await x.gone();
    }
  });
}

/** A widget for the tests below, on the first assistant. */
const newWidget = async (request, name) => {
  const [first] = await api(request, "GET", "/assistants");
  return (await api(request, "POST", "/widgets", { assistantId: first.id, name, allowedOrigins: ["https://shop.example"] })).widget;
};

test("a widget deleted meanwhile: Embed says so as Edit does, and the list goes on without it", async ({ page, request }) => {
  const name = `Widget embed gone e2e ${tag()}`;
  const widget = await newWidget(request, name);
  let deleted = false;
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator("tr", { hasText: name });
    await expect(row).toHaveCount(1);
    await api(request, "DELETE", `/widgets/${widget.id}`);
    deleted = true;
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/widgets\/wgt_\w+\/snippet$/);
    await row.getByRole("button", { name: "Embed", exact: true }).click();
    await expectDeletedMeanwhile(page, `The widget “${name}” was deleted meanwhile.`);
    await expect(row).toHaveCount(0);
  } finally {
    if (!deleted) await api(request, "DELETE", `/widgets/${widget.id}`);
  }
});

// A site outside a person's sites answers 404 as if it did not exist (server: http/siteScope.ts). Limited to other
// sites while the page is open, the person is not told that a widget still there was deleted.
test("a widget no longer one of a viewer's sites: View says it was deleted or is no longer theirs, and the list goes on without it", async ({ page, request }) => {
  const name = `Widget elsewhere e2e ${tag()}`;
  const keptName = `Widget kept e2e ${tag()}`;
  const [widget, kept] = [await newWidget(request, name), await newWidget(request, keptName)];
  try {
    const viewer = await signInAs(page, "viewer");
    await openPage(page, "widgets");
    const row = page.locator("tr", { hasText: name });
    await expect(row).toHaveCount(1);
    await api(request, "PATCH", `/users/${viewer}`, { widgetScope: [kept.id] });
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/widgets\/wgt_\w+$/);
    await row.getByRole("button", { name: "View" }).click();
    await expectDeletedMeanwhile(page, `The widget “${name}” is no longer available to you: it was deleted, or it is no longer one of your sites.`);
    await expect(row).toHaveCount(0);
    await expect(page.locator("tr", { hasText: keptName })).toHaveCount(1);
  } finally {
    await api(request, "DELETE", `/widgets/${widget.id}`);
    await api(request, "DELETE", `/widgets/${kept.id}`);
  }
});

test("leaving the page while the notice of an item deleted meanwhile is open: the next page is drawn once", async ({ page, request }) => {
  const x = await api(request, "POST", "/playbooks", { name: `left-${tag()}`, title: `Playbook left e2e ${tag()}`, description: "When the e2e test needs it.", instructions: "1. Do this." });
  let deleted = false;
  try {
    await signIn(page);
    await openPage(page, "actions");
    await openPage(page, "playbooks");
    const row = page.locator("tr", { hasText: x.title });
    await expect(row).toHaveCount(1);
    await api(request, "DELETE", `/playbooks/${x.id}`);
    deleted = true;
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/playbooks\/\w+$/);
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("dialog", { name: "No longer available" })).toBeVisible();
    const reads = [];
    page.on("request", (r) => r.method() === "GET" && new URL(r.url()).pathname === "/v1/admin/actions" && reads.push(r.url()));
    // Back, with the notice open: it closes with the page it belonged to.
    await page.goBack();
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/actions(?:[/?]|$)/);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Drawn again by the notice as well, the page would read its list a second time right after.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(reads).toHaveLength(1);
  } finally {
    if (!deleted) await api(request, "DELETE", `/playbooks/${x.id}`);
  }
});

test("Delete on a playbook someone else already deleted: the row goes, without an error", async ({ page, request }) => {
  const x = await api(request, "POST", "/playbooks", { name: `twice-${tag()}`, title: `Playbook twice e2e ${tag()}`, description: "When the e2e test needs it.", instructions: "1. Do this." });
  let deleted = false;
  try {
    await signIn(page);
    await openPage(page, "playbooks");
    const row = page.locator("tr", { hasText: x.title });
    await expect(row).toHaveCount(1);
    await api(request, "DELETE", `/playbooks/${x.id}`);
    deleted = true;
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/playbooks\/\w+$/);
    await row.getByRole("button", { name: "Delete" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(row).toHaveCount(0);
  } finally {
    if (!deleted) await api(request, "DELETE", `/playbooks/${x.id}`);
  }
});

test("a read that fails for another reason (a server error) still says something went wrong, and the item stays listed", async ({ page, request }) => {
  const x = await api(request, "POST", "/playbooks", { name: `fail-${tag()}`, title: `Playbook failing e2e ${tag()}`, description: "When the e2e test needs it.", instructions: "1. Do this." });
  try {
    await signIn(page);
    await openPage(page, "playbooks");
    await page.route(`**/v1/admin/playbooks/${x.id}`, (route) =>
      route.request().method() === "GET" ? route.fulfill({ status: 500, json: { error: { code: "internal_error", message: "test failure" } } }) : route.fallback(),
    );
    allowConsoleError(page, /status of 500 /);
    await page.locator("tr", { hasText: x.title }).getByRole("button", { name: "Edit" }).click();
    const failed = page.getByRole("dialog", { name: "Something went wrong" });
    await expect(failed.getByRole("alert")).toContainText("Something went wrong on the server.");
    await failed.getByRole("button", { name: "Close" }).first().click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator("tr", { hasText: x.title })).toHaveCount(1);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(request, "DELETE", `/playbooks/${x.id}`);
  }
});

test("the answers editor stays open after a save, and its next save asks nothing; one saved meanwhile is asked about", async ({ page, request }) => {
  const source = await api(request, "POST", "/sources", { name: `Answers e2e ${tag()}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const question = "How do I renew a permit?";
  await api(request, "PUT", `/sources/${source.id}/answers`, { question, answer: "The first answer." });
  const answer = async () => (await api(request, "GET", `/sources/${source.id}/answers`)).find((a) => a.question === question);
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.locator("tr", { hasText: source.name }).first().getByRole("button", { name: "Answers", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: new RegExp(`Verified answers: ${source.name}`) });
    await dlg.locator("tr", { hasText: question }).getByRole("button", { name: "Edit" }).click();
    // Typed further while its save runs: the editor stays on the answer, and its next save goes with the revision of
    // the first, asking nothing.
    let release;
    const held = new Promise((r) => (release = r));
    let hold = true;
    await page.route(`**/v1/admin/sources/${source.id}/answers`, async (route) => {
      if (route.request().method() !== "PUT" || !hold) return route.fallback();
      hold = false;
      await held;
      await route.continue();
    });
    await dlg.locator('[name="answer"]').fill("Saved once here.");
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await dlg.locator('[name="answer"]').fill("Saved twice here.");
    release();
    await expect(page.locator(".toast-text")).toHaveText(/^Verified answer saved/);
    expect((await answer()).answer).toBe("Saved once here.");
    await expect(dlg.locator('[name="answer"]')).toHaveValue("Saved twice here.");
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await expect.poll(async () => (await answer()).answer).toBe("Saved twice here.");
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await dlg.locator("tr", { hasText: question }).getByRole("button", { name: "Edit" }).click();
    // Saved by someone else meanwhile: asked first; Cancel keeps their answer.
    await api(request, "PUT", `/sources/${source.id}/answers`, { id: (await answer()).id, question, answer: "Saved in another tab." });
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/sources\/src_\w+\/answers$/);
    await dlg.locator('[name="answer"]').fill("Typed in this tab.");
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await expect(asked(page)).toContainText("Someone else saved this verified answer meanwhile.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    expect((await answer()).answer).toBe("Saved in another tab.");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(request, "DELETE", `/sources/${source.id}`);
  }
});

test("the assistant form sends a list whose items changed at the same count, and leaves out one only reordered", async ({ page, request }) => {
  const [one, two] = [await api(request, "POST", "/sources", { name: `List one ${tag()}`, type: "manual" }), await api(request, "POST", "/sources", { name: `List two ${tag()}`, type: "manual" })];
  // Stored in the other order than the form's boxes show them.
  const assistant = await api(request, "POST", "/assistants", { name: `Lists e2e ${tag()}`, followUps: false, queryRewrite: false, sourceIds: [two.id, one.id] });
  const open = async () => {
    await page.goto("/admin/");
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: assistant.name }).first().getByRole("button", { name: "Edit" }).click();
    return page.getByRole("dialog", { name: /^Edit Lists e2e/ });
  };
  const sent = () => page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith(`/assistants/${assistant.id}`)).then((r) => r.postDataJSON());
  try {
    await signIn(page);
    // The same items in another order: not sent, so a source attached meanwhile would stay.
    let dlg = await open();
    await dlg.locator('[name="name"]').fill(`${assistant.name} renamed`);
    let body = sent();
    await dlg.getByRole("button", { name: "Save" }).click();
    expect("sourceIds" in (await body)).toBe(false);
    await expect(dlg).toBeHidden();
    // One source swapped for another (the same count): sent, and saved.
    const third = await api(request, "POST", "/sources", { name: `List three ${tag()}`, type: "manual" });
    dlg = await open();
    await openCategory(page, "Knowledge");
    await dlg.getByRole("checkbox", { name: new RegExp(one.name) }).uncheck();
    await dlg.getByRole("checkbox", { name: new RegExp(third.name) }).check();
    body = sent();
    await dlg.getByRole("button", { name: "Save" }).click();
    expect((await body).sourceIds?.slice().sort()).toEqual([two.id, third.id].sort());
    await expect.poll(async () => (await api(request, "GET", `/assistants/${assistant.id}`)).sourceIds.slice().sort()).toEqual([two.id, third.id].sort());
    await api(request, "DELETE", `/sources/${third.id}`);
  } finally {
    await api(request, "DELETE", `/assistants/${assistant.id}`);
    for (const s of [one, two]) await api(request, "DELETE", `/sources/${s.id}`);
  }
});

test("a deleted item the form has no box for: said in words, no other box marked, and the next save goes without it", async ({ page, request }) => {
  const kept = await api(request, "POST", "/sources", { name: `Kept ${tag()}`, type: "manual" });
  const gone = await api(request, "POST", "/sources", { name: `Gone ${tag()}`, type: "manual" });
  const assistant = await api(request, "POST", "/assistants", { name: `Unseen e2e ${tag()}`, followUps: false, queryRewrite: false });
  await api(request, "DELETE", `/sources/${gone.id}`);
  try {
    await signIn(page);
    await openPage(page, "assistants");
    // The assistant as read names the deleted source, which the form's list no longer shows (deleted between the reads).
    await page.route(`**/v1/admin/assistants/${assistant.id}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), sourceIds: [gone.id] } });
    });
    await page.locator("tr", { hasText: assistant.name }).first().getByRole("button", { name: "Edit" }).click();
    const dlg = page.getByRole("dialog", { name: new RegExp(`^Edit ${assistant.name}`) });
    await openCategory(page, "Knowledge");
    const box = dlg.getByRole("checkbox", { name: new RegExp(kept.name) });
    await box.check();
    allowConsoleError(page, /status of 400 .*\/v1\/admin\/assistants\/ast_\w+$/);
    await dlg.getByRole("button", { name: "Save" }).click();
    const alert = dlg.getByRole("alert");
    await expect(alert).toContainText("Knowledge sources: an item of this list was deleted meanwhile. Save again to go on without it, or close this window and open it again.");
    await expect(alert).not.toContainText(gone.id);
    await expect(dlg.locator('[aria-invalid="true"]')).toHaveCount(0);
    // Saved again: without the deleted source.
    await dlg.getByRole("button", { name: "Save" }).click();
    await expect(dlg).toBeHidden();
    expect((await api(request, "GET", `/assistants/${assistant.id}`)).sourceIds).toEqual([kept.id]);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(request, "DELETE", `/assistants/${assistant.id}`);
    await api(request, "DELETE", `/sources/${kept.id}`);
  }
});

// A phone with larger text (390 px wide at 125 %): the form's footer is sticky and can take half the dialog.
test.describe("on a phone with larger text", () => {
  test.use({ viewport: { width: 312, height: 675 } });

  /** How far a box, with its message, reaches under its form's footer (0 or less: clear of it). */
  const underFoot = (box) =>
    box.evaluate((el) => {
      const said = document.getElementById(el.dataset.errorId ?? "");
      const bottom = Math.max(el.getBoundingClientRect().bottom, said?.getBoundingClientRect().bottom ?? 0);
      return bottom - el.closest("form").querySelector(".sf-foot").getBoundingClientRect().top;
    });

  test("a box named by an error, and its message, are not under the footer, when it gets the focus or is moved to", async ({ page, request }) => {
    const assistant = await api(request, "POST", "/assistants", { name: "Phone missing e2e", followUps: false, queryRewrite: false });
    const sources = [];
    for (const name of ["Phone deleted first", "Phone deleted second"]) sources.push(await api(request, "POST", "/sources", { name, type: "manual" }));
    try {
      await signIn(page);
      // The side menu is folded away on a phone.
      await page.goto("/admin/#/assistants");
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      await (await openRow(page.locator("tr", { hasText: "Phone missing e2e" }).first())).getByRole("button", { name: "Edit" }).click();
      const form = page.getByRole("dialog", { name: "Edit Phone missing e2e" });
      await openCategory(page, "Knowledge");
      const boxes = sources.map((s) => form.getByRole("checkbox", { name: new RegExp(s.name) }));
      for (const box of boxes) await box.check();
      for (const s of sources) await api(request, "DELETE", `/sources/${s.id}`);
      allowConsoleError(page, /status of 400 .*\/v1\/admin\/assistants\/ast_\w+$/);
      // By its whole name: the categories' button says what is «not saved yet».
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await expect(boxes[0]).toBeFocused();
      await expect.poll(() => underFoot(boxes[0])).toBeLessThanOrEqual(0);
      await boxes[1].focus();
      await expect.poll(() => underFoot(boxes[1])).toBeLessThanOrEqual(0);
    } finally {
      await api(request, "DELETE", `/assistants/${assistant.id}`);
    }
  });

  test("«Not saved» after Cancel is shown whole, by Save", async ({ page, request }) => {
    const title = `Phone reply e2e ${tag()}`;
    const reply = await api(request, "POST", "/saved-replies", { title, body: "As first saved.", personal: false });
    try {
      await signIn(page);
      await page.goto("/admin/#/replies");
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      await page.getByRole("button", { name: `Edit: ${title}` }).click();
      const form = page.getByRole("dialog", { name: "Edit quick reply" });
      await api(request, "PATCH", `/saved-replies/${reply.id}`, { body: "Saved in another tab." });
      await form.locator("textarea").fill("Typed in this tab.");
      allowConsoleError(page, /status of 409 .*\/v1\/admin\/saved-replies\/[\w-]+$/);
      await form.getByRole("button", { name: "Save" }).click();
      // The question first: until it opens, the last dialog is the form, which has a Cancel of its own.
      await expect(asked(page)).toContainText("Someone else saved this quick reply meanwhile.");
      await asked(page).getByRole("button", { name: "Cancel" }).click();
      await expect(form.getByRole("status").filter({ hasText: "Not saved." })).toBeInViewport({ ratio: 1 });
      // Its focus ring may be cut by a pixel at the dialog's edge.
      await expect(form.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 0.9 });
    } finally {
      await api(request, "DELETE", `/saved-replies/${reply.id}`);
    }
  });
});

// A Delete that fails for another reason than "already gone" is not taken for done, and a widget gone while /me cannot
// be read gets the words that say both.
test("a Delete that fails for another reason (a server error) still says so, and the row stays", async ({ page, request }) => {
  const tag = Math.random().toString(36).slice(2, 8);
  const x = await api(request, "POST", "/playbooks", { name: `delfail-${tag}`, title: `Playbook delfail ${tag}`, description: "When the e2e test needs it.", instructions: "1. Do this." });
  try {
    await signIn(page);
    await openPage(page, "playbooks");
    const row = page.locator("tr", { hasText: x.title });
    await expect(row).toHaveCount(1);
    await page.route(`**/v1/admin/playbooks/${x.id}`, (route) =>
      route.request().method() === "DELETE" ? route.fulfill({ status: 500, json: { error: { code: "internal", message: "internal error" } } }) : route.fallback(),
    );
    allowConsoleError(page, /status of 500/);
    await row.getByRole("button", { name: "Delete" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("dialog", { name: "Something went wrong" })).toBeVisible();
    await expect(row).toHaveCount(1);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(request, "DELETE", `/playbooks/${x.id}`);
  }
});

test("a widget gone while /me cannot be read: the words that say both", async ({ page, request }) => {
  const [first] = await api(request, "GET", "/assistants");
  const name = `Me fails ${Math.random().toString(36).slice(2, 8)}`;
  const w = (await api(request, "POST", "/widgets", { assistantId: first.id, name, allowedOrigins: ["https://shop.example"] })).widget;
  let deleted = false;
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator("tr", { hasText: name });
    await expect(row).toHaveCount(1);
    await api(request, "DELETE", `/widgets/${w.id}`);
    deleted = true;
    await page.route("**/v1/admin/me", (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "internal error" } } }));
    allowConsoleError(page, /status of (404|500)/);
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("dialog", { name: "No longer available" }).locator(".notice")).toHaveText(
      `The widget “${name}” is no longer available to you: it was deleted, or it is no longer one of your sites.`,
    );
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    if (!deleted) await api(request, "DELETE", `/widgets/${w.id}`);
  }
});
