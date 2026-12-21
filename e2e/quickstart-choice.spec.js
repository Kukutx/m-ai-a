// Quick setup (1.0.55): no template is chosen for the person, the dialog has «Cancel» as every other one, and after
// «Create» the focus is on what the dialog says now, not lost on the page behind it. A second assistant of one template
// gets a number in its name, and «Fine-tune the assistant» opens the assistant just made.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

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
  await expect(dialog).not.toContainText("Your assistant is ready.");
  expect(await choices.first().evaluate((r) => r.validity.valueMissing)).toBe(true);
  // Cancel closes it, as in every other dialog.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  try {
    await page.getByRole("button", { name: "Quick setup" }).click();
    await dialog.getByRole("radio", { name: /^Something else/ }).check();
    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    const ready = dialog.getByText("Your assistant is ready.");
    await expect(ready).toBeVisible();
    await expect(ready).toBeFocused();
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
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick setup" });
  const template = dialog.getByRole("radio").first();
  await template.check();
  const first = await dialog.getByLabel(/^Name/).inputValue();
  // A choice made is a change: Cancel asks first.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  // An assistant with that name exists (made here if none): the next one of the same template gets a number.
  const listed = async () => (await (await page.request.get("/v1/admin/assistants", { headers })).json()).map((a) => a.name);
  const made = [];
  if (!(await listed()).includes(first)) made.push((await (await page.request.post("/v1/admin/assistants", { headers, data: { name: first } })).json()).id);
  const taken = new Set(await listed());
  let n = 2;
  while (taken.has(`${first} (${n})`)) n++;
  const second = `${first} (${n})`;
  try {
    await page.getByRole("button", { name: "Quick setup" }).click();
    await template.check();
    await expect(dialog.getByLabel(/^Name/)).toHaveValue(second);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog.getByText("Your assistant is ready.")).toBeVisible();
    // «Fine-tune the assistant» opens the assistant just made, not the list behind the dialog.
    await dialog.getByRole("link", { name: "Fine-tune the assistant" }).click();
    await expect(page.getByRole("dialog", { name: `Edit ${second}` })).toBeVisible();
    await expect(dialog).toHaveCount(0);
  } finally {
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers })).json();
    const assistants = await (await page.request.get("/v1/admin/assistants", { headers })).json();
    const ours = assistants.filter((a) => a.name === second).map((a) => a.id).concat(made);
    for (const w of widgets.filter((x) => ours.includes(x.assistantId))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers });
    for (const id of ours) await page.request.delete(`/v1/admin/assistants/${id}`, { headers });
  }
});
