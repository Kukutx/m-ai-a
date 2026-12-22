// New assistant (1.0.55): the name a template fills in, saved unchanged, goes as a suggestion, so the server gives it the
// first free «name (n)» when another assistant has it, as Quick setup does. A name typed goes as typed.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const isCreate = (r) => r.method() === "POST" && new URL(r.url()).pathname === "/v1/admin/assistants";
/** The first free «name (n)» from 2. */
const nextFree = (stem, names) => {
  let n = 2;
  while (names.includes(`${stem} (${n})`)) n++;
  return `${stem} (${n})`;
};

test("a template's name saved unchanged is numbered when taken, a typed name is kept", async ({ page }) => {
  const headers = auth();
  const listed = async () => (await (await page.request.get("/v1/admin/assistants", { headers })).json()).map((a) => a.name);
  const ours = [];
  await signIn(page);
  await openPage(page, "assistants");
  /** The New assistant form with the first template chosen, and its name field once the template filled it. */
  const open = async () => {
    await page.getByRole("button", { name: "New assistant" }).click();
    const dialog = page.getByRole("dialog", { name: "New assistant" });
    const start = dialog.getByRole("combobox", { name: /^Start from/ });
    await expect(start.locator("option").nth(1)).toBeAttached();
    await start.selectOption({ index: 1 });
    const name = dialog.locator('[name="name"]');
    await expect(name).not.toHaveValue("");
    return { dialog, name };
  };
  /** Create; the request it sent and the assistant made. */
  const create = async (dialog) => {
    const posted = page.waitForResponse((r) => isCreate(r.request()));
    await dialog.getByRole("button", { name: "Create" }).click();
    const res = await posted;
    expect(res.status(), await res.text()).toBe(201);
    const made = await res.json();
    ours.push(made.id);
    await expect(dialog).toHaveCount(0);
    return { sent: res.request().postDataJSON(), made };
  };
  try {
    let { dialog, name } = await open();
    const stem = await name.inputValue();
    // An assistant with that name exists (made here if none): this one gets the first free number.
    if (!(await listed()).includes(stem)) {
      const res = await page.request.post("/v1/admin/assistants", { headers, data: { name: stem } });
      expect(res.status(), await res.text()).toBe(201);
      ours.push((await res.json()).id);
    }
    const second = nextFree(stem, await listed());
    const suggested = await create(dialog);
    expect(suggested.sent).toMatchObject({ name: stem, nameIsSuggestion: true });
    expect(suggested.made.name).toBe(second);

    // Typed over the template's name: created as typed, not as a suggestion.
    ({ dialog, name } = await open());
    const typed = `Typed e2e ${Date.now().toString(36)}`;
    await name.fill(typed);
    const own = await create(dialog);
    expect(own.sent.name).toBe(typed);
    expect(own.sent.nameIsSuggestion).toBeUndefined();
    expect(own.made.name).toBe(typed);
  } finally {
    for (const id of ours) await page.request.delete(`/v1/admin/assistants/${id}`, { headers });
  }
});
