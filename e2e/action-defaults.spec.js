// New action (1.0.55): it starts without arguments. The example schema is the placeholder, never a value that an
// unedited save would keep (the assistant would then ask every visitor for an order number). An empty field saves a
// schema that refuses any argument the model makes up; a schema that accepts any argument shows as it is.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const NO_ARGUMENTS = { type: "object", properties: {}, additionalProperties: false };
const ANY_ARGUMENT = { type: "object", properties: {} };

const actionNamed = async (page, name) => {
  const list = await (await page.request.get("/v1/admin/actions", { headers: auth() })).json();
  return (list.items ?? list).find((a) => a.name === name);
};

test("a new action saved without touching its parameters takes none, and shows an empty field again", async ({ page }) => {
  const name = `no_args_${Date.now().toString(36)}`;
  await signIn(page);
  await openPage(page, "actions");
  await page.getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog", { name: "New action" });
  const parameters = dialog.getByRole("textbox", { name: "Parameters (optional)" });
  await expect(parameters).toHaveValue("");
  await expect(parameters).toHaveAttribute("placeholder", /^e\.g\. \{/);
  await expect(parameters).toHaveAccessibleDescription(/Empty: none\./);
  await dialog.getByRole("textbox", { name: "Tool name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Label" }).fill("Status of a request");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Reads the status of a request by its number.");
  await dialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://api.example.com/requests");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const made = await actionNamed(page, name);
  try {
    expect(made.parameters).toEqual(NO_ARGUMENTS);
    // Opened again: still an empty field, not the schema.
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Status of a request" });
    await expect(edit.getByRole("textbox", { name: "Parameters (optional)" })).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    if (made) await page.request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("an action whose schema accepts any argument shows it, and saving it unchanged keeps it", async ({ page }) => {
  const name = `any_args_${Date.now().toString(36)}`;
  const res = await page.request.post("/v1/admin/actions", {
    headers: auth(),
    data: { name, title: "Any argument", description: "Made through the API with an open schema.", url: "https://api.example.com/any", parameters: ANY_ARGUMENT },
  });
  expect(res.status(), await res.text()).toBe(201);
  const made = await res.json();
  try {
    await signIn(page);
    await openPage(page, "actions");
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Any argument" });
    const parameters = edit.getByRole("textbox", { name: "Parameters (optional)" });
    // Shown as it is: an empty field would read as "no arguments" while the schema takes any.
    await expect(parameters).not.toHaveValue("");
    expect(JSON.parse(await parameters.inputValue())).toEqual(ANY_ARGUMENT);
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect((await actionNamed(page, name)).parameters).toEqual(ANY_ARGUMENT);
  } finally {
    await page.request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("an action whose parameters the server cannot read says so in the list and in its form, and a refused one why", async ({ page }) => {
  const name = `unread_${Date.now().toString(36)}`;
  const res = await page.request.post("/v1/admin/actions", {
    headers: auth(),
    data: { name, title: "Unread parameters", description: "Saved by an older release.", url: "https://api.example.com/unread", parameters: { type: "object", properties: { code: { type: "string" } } } },
  });
  expect(res.status(), await res.text()).toBe(201);
  const made = await res.json();
  // Only an older release saves such parameters: here the answers are changed on their way.
  const mark = (a) => (a.id === made.id ? { ...a, schemaUnread: "properties.code.maxLength" } : a);
  await page.route(/\/v1\/admin\/actions(\/[^/]+)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch();
    const body = await r.json();
    await route.fulfill({ response: r, json: Array.isArray(body) ? body.map(mark) : mark(body) });
  });
  const said = "it is not called until they are corrected. The place to correct: properties.code.maxLength";
  try {
    await signIn(page);
    await openPage(page, "actions");
    const line = page.locator("tr", { hasText: name });
    await expect(line).toContainText(said);
    await line.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Unread parameters" });
    const parameters = edit.getByRole("textbox", { name: "Parameters (optional)" });
    await expect(parameters).toHaveAccessibleDescription(new RegExp(said.replaceAll(".", "\\.")));
    await parameters.fill('{ "type": "object", "properties": { "code": { "type": "strange" } } }');
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toContainText("Parameters: not a JSON Schema the server can read. The place to correct: properties.code.type");
  } finally {
    await page.request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});
