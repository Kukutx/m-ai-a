// Quick setup (1.0.55): no template is chosen for the person, the dialog has «Cancel» as every other one, and after
// «Create» the focus is on what the dialog says now, not lost on the page behind it. A second assistant of one template
// gets a number in its name: the suggestion goes to the server as one, which makes it free as it creates the assistant,
// with no list read in between; a name typed is created as typed. «Fine-tune the assistant» opens the assistant made.
import { allowConsoleError, expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const isCreate = (r) => r.method() === "POST" && new URL(r.url()).pathname === "/v1/admin/assistants";
const isList = (r) => r.method() === "GET" && new URL(r.url()).pathname === "/v1/admin/assistants";
/** The name of the template a radio stands for, as Quick setup suggests it: the template in the installation's language. */
async function templateName(page, radio) {
  const headers = auth();
  const { language } = await (await page.request.get("/v1/admin/defaults", { headers })).json();
  const id = await radio.getAttribute("value");
  for (const locale of [language, "en"].filter(Boolean)) {
    const res = await page.request.get(`/v1/admin/assistant-templates?locale=${locale}`, { headers });
    const found = res.ok() ? (await res.json()).find((t) => t.id === id) : null;
    if (found) return found.name;
  }
  throw new Error(`no template ${id}`);
}
/** The names of the widgets of one assistant. */
async function widgetNames(page, assistantId) {
  const widgets = await (await page.request.get("/v1/admin/widgets", { headers: auth() })).json();
  return widgets.filter((w) => w.assistantId === assistantId).map((w) => w.name);
}
/** The first free «name (n)» from 2, as the suggestion counts. */
const nextFree = (stem, names) => {
  let n = 2;
  while (names.includes(`${stem} (${n})`)) n++;
  return `${stem} (${n})`;
};

test("Quick setup chooses no template, can be cancelled, and keeps the focus after Create", async ({ page }) => {
  const name = `Quick choice e2e ${Date.now().toString(36)}`;
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick setup" });
  const choices = dialog.getByRole("radio");
  await expect(choices.first()).toBeFocused();
  // Nothing chosen: every choice unticked, and the group must be answered.
  expect(await choices.evaluateAll((rs) => rs.filter((r) => r.checked).length)).toBe(0);
  await expect(choices.first()).toHaveAttribute("required", "");
  // Create without a choice creates nothing: the browser asks for one.
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).not.toContainText("Your assistant is created.");
  expect(await choices.first().evaluate((r) => r.validity.valueMissing)).toBe(true);
  // Cancel closes it, as in every other dialog.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  try {
    await page.getByRole("button", { name: "Quick setup" }).click();
    await dialog.getByRole("radio", { name: /^Something else/ }).check();
    await dialog.getByLabel(/^Name/).fill(name);
    const sent = page.waitForRequest(isCreate);
    await dialog.getByRole("button", { name: "Create" }).click();
    // Typed: created as typed, not as a suggestion the server may number.
    const body = (await sent).postDataJSON();
    expect(body.name).toBe(name);
    expect(body.nameIsSuggestion).toBeUndefined();
    const state = dialog.getByText("Your assistant is created.");
    await expect(state).toBeVisible();
    await expect(state).toBeFocused();
    // One state: what is left before publishing, as many as the check below has to do, those first.
    const todo = dialog.locator(".rd-blocking");
    await expect(todo.first()).toBeVisible();
    const n = await todo.count();
    await expect(state).toHaveText(`Your assistant is created. ${n === 1 ? "Before publishing, 1 item is left." : `Before publishing, ${n} items are left.`}`);
    await expect(dialog.locator(".rd-item").first()).toHaveClass(/rd-blocking/);
    await expect(dialog.locator(".rd-summary")).toHaveCount(0);
  } finally {
    // What it made goes again.
    const headers = auth();
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers })).json();
    for (const w of widgets.filter((x) => x.name?.includes(name))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers });
    const assistants = await (await page.request.get("/v1/admin/assistants", { headers })).json();
    for (const a of assistants.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/assistants/${a.id}`, { headers });
  }
});

test("Quick setup names a second assistant of one template apart, and «Fine-tune» opens the one it made", async ({ page }) => {
  const headers = auth();
  const listed = async () => (await (await page.request.get("/v1/admin/assistants", { headers })).json()).map((a) => a.name);
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick setup" });
  const template = dialog.getByRole("radio").first();
  await template.check();
  // The template's own name: the suggestion is that name, or that name with the first free number.
  const stem = await templateName(page, template);
  // A choice made is a change: Cancel asks first.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  // An assistant with that name exists (made here if none): the next one of the same template gets the first free number.
  const ours = [];
  if (!(await listed()).includes(stem)) {
    const res = await page.request.post("/v1/admin/assistants", { headers, data: { name: stem } });
    expect(res.status(), await res.text()).toBe(201);
    ours.push((await res.json()).id);
  }
  const second = nextFree(stem, await listed());
  // As with nothing blocking left in its check: only then it is said to be ready.
  await page.route(/\/v1\/admin\/widgets\/[^/]+\/readiness\?/, async (route) => {
    const r = await (await route.fetch()).json();
    await route.fulfill({ json: { ...r, ready: true, open: { ...r.open, blocking: 0 }, items: r.items.filter((x) => x.state !== "todo" || x.severity !== "blocking") } });
  });
  try {
    await page.getByRole("button", { name: "Quick setup" }).click();
    await template.check();
    await expect(dialog.getByLabel(/^Name/)).toHaveValue(second);
    const posted = page.waitForResponse((r) => isCreate(r.request()));
    await dialog.getByRole("button", { name: "Create" }).click();
    const createdRes = await posted;
    if (createdRes.ok()) ours.push((await createdRes.json()).id);
    expect(createdRes.request().postDataJSON()).toMatchObject({ name: stem, nameIsSuggestion: true });
    expect((await createdRes.json()).name).toBe(second);
    await expect(dialog.getByText("Your assistant is ready.", { exact: true })).toBeVisible();
    // Without a website its widget has the assistant's name as the server gave it, number included.
    expect(await widgetNames(page, (await createdRes.json()).id)).toEqual([second]);
    // «Fine-tune the assistant» opens the assistant just made, not the list behind the dialog.
    await dialog.getByRole("link", { name: "Fine-tune the assistant" }).click();
    await expect(page.getByRole("dialog", { name: `Edit ${second}` })).toBeVisible();
    await expect(dialog).toHaveCount(0);
  } finally {
    // What the test made goes again, by its ids: the widgets of those assistants, then the assistants.
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers })).json();
    for (const w of widgets.filter((x) => ours.includes(x.assistantId))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers });
    for (const id of ours) await page.request.delete(`/v1/admin/assistants/${id}`, { headers });
  }
});

test("Quick setup creates at once with a suggestion the server makes free, also when no list can be read", async ({ page }) => {
  const headers = auth();
  const listed = async () => (await (await page.request.get("/v1/admin/assistants", { headers })).json()).map((a) => a.name);
  const ours = [];
  await signIn(page);
  await openPage(page, "assistants");
  // No list of assistants can be read in the dialog: the suggestion is the template's name as it is.
  allowConsoleError(page, /status of 500/);
  await page.route("**/v1/admin/assistants", (route) =>
    isList(route.request()) ? route.fulfill({ status: 500, json: { error: { code: "internal", message: "Not read in this test." } } }) : route.fallback(),
  );
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick setup" });
  const template = dialog.getByRole("radio").first();
  await template.check();
  const stem = await templateName(page, template);
  await expect(dialog.getByLabel(/^Name/)).toHaveValue(stem);
  // Meanwhile an assistant has that name (another tab, another person).
  if (!(await listed()).includes(stem)) {
    const res = await page.request.post("/v1/admin/assistants", { headers, data: { name: stem } });
    expect(res.status(), await res.text()).toBe(201);
    ours.push((await res.json()).id);
  }
  const fresh = nextFree(stem, await listed());
  // What the page asks for the assistants from Create on: the creation first, no list read before it.
  const asked = [];
  page.on("request", (r) => (isCreate(r) || isList(r)) && asked.push(r.method()));
  try {
    const posted = page.waitForResponse((r) => isCreate(r.request()));
    await dialog.getByRole("button", { name: "Create" }).click();
    const res = await posted;
    expect(res.status()).toBe(201);
    const made = await res.json();
    ours.push(made.id);
    expect(asked[0]).toBe("POST");
    expect(res.request().postDataJSON()).toMatchObject({ name: stem, nameIsSuggestion: true });
    // Not a second assistant of that name: the server took the first free number.
    expect(made.name).toBe(fresh);
    await expect(dialog.getByText("Your assistant is created.")).toBeVisible();
    await expect(dialog).toContainText(`Assistant "${fresh}"`);
    expect(await widgetNames(page, made.id)).toEqual([fresh]);
  } finally {
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers })).json();
    for (const w of widgets.filter((x) => ours.includes(x.assistantId))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers });
    for (const id of ours) await page.request.delete(`/v1/admin/assistants/${id}`, { headers });
  }
});
