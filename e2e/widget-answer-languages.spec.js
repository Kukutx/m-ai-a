// A widget's answer languages in its editor (1.0.55): the visitor's language by default, or only the main language and
// the ones ticked. The main language is the widget's language field, always first in what is saved, and follows it when
// it changes; the line under answers that names the language of the official text is saved with either choice.
import { expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("the widget editor saves the answer languages, the main language first", async ({ page }) => {
  // The widget editor opened and saved three times.
  test.setTimeout(60_000);
  const headers = auth();
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers })).json();
  const name = `Answer languages e2e ${Date.now().toString(36)}`;
  const res = await page.request.post("/v1/admin/widgets", { headers, data: { name, assistantId: assistant.id, defaultLocale: "it", allowedOrigins: ["https://www.example.com"] } });
  expect(res.status(), await res.text()).toBe(201);
  const { widget } = await res.json();
  const saved = async () => (await (await page.request.get(`/v1/admin/widgets/${widget.id}`, { headers })).json()).answerLanguages;
  const edit = async () => {
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: `Edit widget: ${name}` });
    await openCategory(page, "Texts for visitors");
    return { dialog, group: dialog.getByRole("group", { name: "Answer languages" }) };
  };
  const save = async (dialog) => {
    const checked = page.waitForResponse((r) => r.url().includes(`/v1/admin/widgets/${widget.id}/readiness`));
    await dialog.getByRole("button", { name: "Save" }).click();
    await checked;
    // What the widget still needs shows after a save while something blocks it (a privacy notice): closed, as a person would.
    const readiness = page.getByRole("dialog", { name: `Readiness check: ${name}` });
    await readiness.waitFor({ timeout: 2000 }).then(() => readiness.getByRole("button", { name: "Close" }).first().click(), () => null);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  };
  try {
    await signIn(page);
    await openPage(page, "widgets");
    let { dialog, group } = await edit();
    // As a new widget starts: every visitor's language, no list to fill in.
    await expect(group.getByRole("radio", { name: /^The visitor's language/ })).toBeChecked();
    await expect(group.getByRole("group", { name: "Also in" })).toBeHidden();
    await group.getByRole("radio", { name: /^Only some languages/ }).check();
    await expect(group).toContainText("Always in Italiano, the widget's main language. Also in:");
    const also = group.getByRole("group", { name: "Also in" });
    // The main language is not offered again.
    await expect(also.getByRole("checkbox", { name: "Italiano" })).toHaveCount(0);
    await also.getByRole("checkbox", { name: "English" }).check();
    await group.getByRole("checkbox", { name: /^Under answers in another language/ }).check();
    await save(dialog);
    expect(await saved()).toEqual({ mode: "list", list: ["it", "en"], sourceNote: true });

    // Opened again: as saved. Another main language goes first, and the list follows it.
    ({ dialog, group } = await edit());
    await expect(group.getByRole("radio", { name: /^Only some languages/ })).toBeChecked();
    await expect(group.getByRole("group", { name: "Also in" }).getByRole("checkbox", { name: "English" })).toBeChecked();
    await dialog.getByRole("combobox", { name: /^Default UI language/ }).selectOption("de");
    await expect(group).toContainText("Always in Deutsch, the widget's main language. Also in:");
    await save(dialog);
    expect(await saved()).toEqual({ mode: "list", list: ["de", "en"], sourceNote: true });

    // Back to the visitor's language: no list, the note kept.
    ({ dialog, group } = await edit());
    await group.getByRole("radio", { name: /^The visitor's language/ }).check();
    await save(dialog);
    expect(await saved()).toEqual({ mode: "visitor", list: [], sourceNote: true });
  } finally {
    await page.request.delete(`/v1/admin/widgets/${widget.id}`, { headers });
  }
});
