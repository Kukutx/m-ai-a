// The classic console's saves of an item someone else saved meanwhile (1.0.52): each save goes with the revision its
// form read (a version restored from the history too), the server refuses one made from an older read (409 `changed`,
// under the lock its save takes), and the console asks first, from that answer; an assistant's save sends only the
// lists the person changed, and an item deleted meanwhile is named at its box.
import { allowConsoleError, expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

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
    return p.getByRole("dialog", { name: `Edit ${shown}` });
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
    await expect(asked(page)).toContainText("Someone else saved this widget meanwhile: reload to see their changes.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    await expect(mine.getByText("Not saved. To see the other changes, close this window and open the widget again.")).toBeVisible();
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
    await expect(asked(page)).toContainText("Someone else saved this assistant meanwhile: reload to see their changes.");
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
    const said = "The knowledge source “Deleted meanwhile” no longer exists: untick it, then save again.";
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(said);
    await expect(form.getByRole("alert")).toContainText(said);
    // Unticked, it saves without asking again: the form already took the other save in.
    await box.uncheck();
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect((await api(request, "GET", `/assistants/${assistant.id}`)).sourceIds).toEqual([]);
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
    await expect(asked(page)).toContainText("Someone else saved this assistant after this history was read: reload to see their changes.");
    await asked(page).getByRole("button", { name: "Cancel" }).click();
    await expect(history.getByText("Not restored. To see the other changes, close this window and open the history again.")).toBeVisible();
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
