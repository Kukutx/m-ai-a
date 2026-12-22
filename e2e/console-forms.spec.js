// The form pattern of the classic console (docs/console-form-pattern.md), held on every dialog and form it is applied
// to: «Advanced settings» closed by default where a form has advanced fields; no empty cell in a row of two fields;
// the controls of one row share their top edge (±1 px) on a laptop (1366) and a wide screen (2576); «?» only right
// after the text it explains; no hint that repeats its control's placeholder. And the model dialog's defaults: the
// recommended model chosen, the name following the model until edited, the list price with its currency.
// No model is called: the server's model list and the connection test are answered here (page.route).
import { allowConsoleError, expect, expectAccessible, fromSources, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { openCards, openRow } from "./dialog-actions.js";
import { audit } from "./form-audit.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const WIDTHS = [390, 1366, 2576];

/**
 * The screen of `width`: a phone (390 px) with the phone's text at 125 % (his everyday setting: 20 px text), a laptop
 * (1366) or a wide screen (2576).
 */
async function atWidth(page, width) {
  await page.setViewportSize({ width, height: width < 500 ? 844 : width > 2000 ? 1440 : 768 });
  if (width < 500) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
}


/** «Advanced settings» of a form: there, one, closed. */
async function expectFolded(root) {
  const fold = root.locator("details.fm-more:visible");
  await expect(fold, "one section «Advanced settings»").toHaveCount(1);
  await expect(fold).not.toHaveAttribute("open", "");
}

/** Opens every «Advanced settings» in `root`, so its rows are measured too. */
const unfold = async (root) => {
  for (const fold of await root.locator("details.fm-more:visible").all()) if ((await fold.getAttribute("open")) === null) await fold.locator("summary").click();
};

/** Closes every «Advanced settings» in `root` again, as a form shows them. */
const refold = async (root) => {
  for (const fold of await root.locator("details.fm-more[open]:visible").all()) await fold.locator("summary").click();
};

/** Closes the dialog on screen, leaving what was typed. */
async function closeDialog(page) {
  await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).first().click();
  const leave = page.getByRole("button", { name: "Leave without saving" });
  if (await leave.isVisible().catch(() => false)) await leave.click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

/** The pattern holds in `root` as it opens and with «Advanced settings» open; `folded`: it has that section, closed. */
async function holds(root, what, { folded = false } = {}) {
  if (folded) await expectFolded(root);
  expect.soft(await audit(root), `${what}, as it opens`).toEqual([]);
  if (!(await root.locator("details.fm-more").count())) return;
  await unfold(root);
  expect.soft(await audit(root), `${what}, with Advanced settings open`).toEqual([]);
}

/** A page of the console, those not in the menu too (quick replies, my account, one test set). */
async function goTo(page, view) {
  const id = view.split("/")[0];
  // By the menu where it is on screen; on a phone, where it is folded away, by the address.
  if (view === id && (await page.locator(`.nav [data-view="${id}"]`).isVisible())) return openPage(page, id);
  await page.goto(`/admin/#/${view}`);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  if (id === "settings") await openCards(page);
}

/** The page on screen, its forms included. */
const shownPage = (page) => page.locator("section.page:not(.pending)");

/** Opens a dialog with the button `name` on `view`, checks it and closes it. */
async function dialogHolds(page, view, name, opts = {}) {
  await goTo(page, view);
  await shownPage(page).getByRole("button", { name, exact: true }).first().click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toHaveCount(1);
  await holds(dialog, `${view}: ${name}`, opts);
  if (opts.axe) await expectAccessible(page, { include: "dialog[open]" });
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(dialog).toHaveCount(0);
}

/** Answers the server's model list and the connection test here: no provider is called. */
async function stubModels(page, models = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-8"]) {
  await page.route("**/v1/admin/model-connections/models", (route) => route.fulfill({ json: { models } }));
  await page.route("**/v1/admin/model-connections/test", (route) => route.fulfill({ json: { ok: true, durationMs: 420, reply: "OK" } }));
}

/** Presses «Test the connection» from a script, so the field being typed in keeps the focus (its change is not sent). */
const testMeanwhile = (dialog) => dialog.getByRole("button", { name: "Test the connection" }).evaluate((b) => b.click());

/** Records the model list and test requests of the model dialog, answering them here; `models(body)` gives the list. */
async function recordProbes(page, models = () => ({ json: { models: ["m1"] } })) {
  const asked = [];
  for (const path of ["models", "test"]) {
    await page.route(`**/v1/admin/model-connections/${path}`, (route) => {
      const body = route.request().postDataJSON();
      asked.push({ path, ...body });
      return route.fulfill(path === "models" ? models(body) : { json: { ok: true, durationMs: 420, reply: "OK" } });
    });
  }
  return asked;
}

test.describe("the form pattern", () => {
  test.beforeEach(async ({ page }) => {
    await stubModels(page);
  });

  for (const width of WIDTHS) {
    test(`the model dialog, new and edited, at ${width} px`, async ({ page }) => {
      await atWidth(page, width);
      const saved = await (
        await page.request.post("/v1/admin/model-connections", {
          headers: auth(),
          data: { name: `Forms ${width}`, provider: "openai-compatible", baseUrl: "https://models.example.com/v1", model: "forms-model", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms"] },
        })
      ).json();
      try {
        await signIn(page);
        await goTo(page, "models");
        for (const open of [() => page.getByRole("button", { name: "Connect a model" }).click(), async () => (await openRow(page.locator("main tr", { hasText: `Forms ${width}` }))).getByRole("button", { name: "Edit" }).click()]) {
          await open();
          const dialog = page.locator("dialog[open]");
          await expectFolded(dialog);
          expect(await audit(dialog), "as it opens").toEqual([]);
          await unfold(dialog);
          expect(await audit(dialog), "with Advanced settings open").toEqual([]);
          await expectAccessible(page, { include: "dialog[open]" });
          await dialog.getByRole("button", { name: "Close" }).click();
          await expect(dialog).toHaveCount(0);
        }
        // Each provider shows its own fields: none leaves a gap.
        await page.getByRole("button", { name: "Connect a model" }).click();
        const dialog = page.locator("dialog[open]");
        await unfold(dialog);
        for (const provider of ["openai", "ollama", "vllm", "other", "bedrock", "anthropic"]) {
          await dialog.getByLabel("Provider").selectOption(provider);
          expect(await audit(dialog), provider).toEqual([]);
        }
        // A label, a tick box's text and a note that wrap keep their «?» right after the last word: not at the far
        // edge, not alone on a line. Claude's note comes with the answer about where it processes the data.
        await expect(dialog.locator(".fm-note .hint-more")).toBeVisible();
        const wrapped = await dialog.evaluate((el) => {
          const kinds = new Set();
          for (const q of el.querySelectorAll(".hint-more")) {
            if (!q.getClientRects().length || !q.previousElementSibling) continue;
            q.previousElementSibling.append(" with words enough to wrap onto a second line of the dialog, and a few more after them");
            kinds.add(q.parentElement.classList[0]);
          }
          return [...kinds].sort();
        });
        expect(wrapped).toEqual(expect.arrayContaining(["fm-check-body", "fm-note-line", "label-line"]));
        expect(await audit(dialog), "with labels that wrap").toEqual([]);
      } finally {
        await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
      }
    });
  }

  test("the model dialog fills in what the product knows: the recommended model, its name and its list price", async ({ page }) => {
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    const model = dialog.getByLabel("Model", { exact: true });
    // The basics: provider, model, key and the test, nothing else before «Advanced settings».
    await expect(dialog.getByLabel("Provider")).toHaveValue("anthropic");
    await expect(model).toHaveValue("claude-opus-5-5");
    await expect(model.locator("option:checked")).toHaveText("Claude Opus 5.5 (recommended)");
    await expect(dialog.getByLabel("API key")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Test the connection" })).toBeVisible();
    // Claude processes the data outside the EU: said where it is seen, not only as a value under Advanced settings.
    // A fact, in a hint's grey and size: never the amber of something wrong (docs/console-texts.md, rule 15).
    const outside = dialog.locator(".fm-note");
    await expect(outside).toContainText("Processes the data outside the EU");
    await expect(outside).not.toHaveClass(/\b(notice|warn)\b/);
    const look = (el) => el.evaluate((x) => [getComputedStyle(x).color, getComputedStyle(x).fontSize]);
    expect(await look(outside)).toEqual(await look(dialog.locator(".hint:visible").first()));
    await expect(dialog.getByLabel("Name", { exact: true })).toBeHidden();

    await unfold(dialog);
    const name = dialog.getByLabel("Name", { exact: true });
    const input = dialog.getByLabel("Input", { exact: true });
    const output = dialog.getByLabel("Output", { exact: true });
    await expect(name).toHaveValue("Claude Opus 5.5");
    await expect(input).toHaveValue("4");
    await expect(output).toHaveValue("20");
    await expect(dialog.locator(".fm-unit:visible")).toHaveText(["USD", "USD"]);
    // The name and the price follow the model…
    await model.selectOption("claude-haiku-5-5");
    await expect(name).toHaveValue("Claude Haiku 5.5");
    await expect(input).toHaveValue("0.1");
    await expect(output).toHaveValue("0.5");
    // …until the person changes them.
    await name.fill("Answers");
    await input.fill("0.12");
    await model.selectOption("claude-sonnet-5-5");
    await expect(name).toHaveValue("Answers");
    await expect(input).toHaveValue("0.12");
    await expect(output).toHaveValue("10");
    // A price of the person's has no currency the console knows: none is said.
    await expect(dialog.locator(".fm-unit:visible")).toHaveCount(0);
    // A model the console does not know: its id as the name would be, no price of the console's, no currency.
    await model.selectOption({ label: "Other…" });
    await dialog.getByRole("textbox", { name: "Model name" }).fill("claude-test-model");
    await expect(output).toHaveValue("");
    await expect(dialog.locator(".fm-unit:visible")).toHaveCount(0);

    // The key pasted: the server's list comes by itself (answered here), and the test answers.
    await model.selectOption("claude-opus-5-5");
    await dialog.getByLabel("API key").fill("sk-ant-e2e-not-a-real-key-0123456789");
    await dialog.getByLabel("API key").press("Tab");
    await expect(model.locator("option")).toHaveText(["Claude Opus 5.5 (recommended)", "Claude Sonnet 5.5", "Claude Haiku 5.5", "claude-opus-4-8", "Other…"]);
    await expect(dialog).toContainText("4 models on the server.");
    await expect(model).toHaveValue("claude-opus-5-5");
    await dialog.getByRole("button", { name: "Test the connection" }).click();
    await expect(dialog.getByText("Works", { exact: true })).toBeVisible();

    // Private cannot be ticked for an outside model until it is approved, and says so next to it.
    const privateBox = dialog.getByRole("checkbox", { name: /^Private/ });
    await expect(privateBox).toBeDisabled();
    await expect(dialog.locator(".fm-reason")).toBeVisible();
    await dialog.getByRole("checkbox", { name: "Approved for confidential data", exact: true }).check();
    await expect(privateBox).toBeEnabled();
    await expect(dialog.locator(".fm-reason")).toBeHidden();
  });

  test("«Used for» in the model dialog: one type to a line, the approval Private needs before it", async ({ page }) => {
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await unfold(dialog);
    // One type to a line, its name alone and what it is for under it; the approval Private depends on before the
    // list; another type a field of its own, after it.
    const types = dialog.getByRole("group", { name: "Used for" });
    await expect(types.getByRole("checkbox", { name: "Standard", exact: true })).toHaveAccessibleDescription("For answers");
    const boxes = await Promise.all((await types.getByRole("checkbox").all()).map((b) => b.boundingBox()));
    expect(new Set(boxes.map((b) => Math.round(b.x))).size, "the types one under the other").toBe(1);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].y + boxes[i - 1].height);
    const first = await types.locator(".fm-check-text").first().boundingBox();
    expect((await types.locator(".check-hint").first().boundingBox()).y, "what a type is for, under its name").toBeGreaterThanOrEqual(first.y + first.height - 1);
    const approval = await dialog.getByRole("checkbox", { name: "Approved for confidential data", exact: true }).boundingBox();
    expect(approval.y, "the approval before the types").toBeLessThan((await types.boundingBox()).y);
    await expect(types.getByRole("textbox")).toHaveCount(0);
    await expect(dialog.getByRole("textbox", { name: "Another type (optional)" })).toBeVisible();
  });

  test("a saved model without prices gets its list price, with its currency, as a new one; a contract's price shows none", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms no price", provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-e2e-not-a-real-key-0123456789", aliases: ["forms-price"] },
      })
    ).json();
    const contract = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms contract price", provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-e2e-not-a-real-key-0123456789", aliases: ["forms-contract"], inputPricePerMillion: 0.08, outputPricePerMillion: 0.4 },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms no price" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      await unfold(dialog);
      await expect(dialog.getByLabel("Input", { exact: true })).toHaveValue("0.1");
      await expect(dialog.getByLabel("Output", { exact: true })).toHaveValue("0.5");
      await expect(dialog.locator(".fm-unit:visible")).toHaveText(["USD", "USD"]);
      // Filled in as the dialog is drawn: closing it asks nothing.
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
      // A price saved of the person's own (a contract's, in whatever currency): kept, with no currency said.
      await page.locator("main tr", { hasText: "Forms contract price" }).getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await expect(dialog.getByLabel("Input", { exact: true })).toHaveValue("0.08");
      await expect(dialog.getByLabel("Output", { exact: true })).toHaveValue("0.4");
      await expect(dialog.locator(".fm-unit:visible")).toHaveCount(0);
      await expect(dialog).toContainText("Only to estimate costs.");
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
      await page.request.delete(`/v1/admin/model-connections/${contract.id}`, { headers: auth() });
    }
  });

  test("the model dialog sends a typed key only where it was typed, and asks again for the approval after a change of provider or server", async ({ page }) => {
    // The model list and the test as the console asked for them (answered here).
    const asked = await recordProbes(page);
    const sentWith = (key) => asked.filter((a) => a.apiKey === key).map((a) => a.baseUrl ?? a.provider);
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    const key = dialog.getByLabel(/^API key/);
    const address = dialog.getByLabel("Server address");

    // A key typed for Claude, then another provider before its model list is asked for (400 ms after): the key goes.
    const claudeKey = "sk-ant-e2e-not-a-real-key-0123456789";
    await key.fill(claudeKey);
    await key.press("Tab");
    await dialog.getByLabel("Provider").selectOption("openai");
    await expect(key).toHaveValue("");
    await expect(dialog).toContainText("The key typed was removed: the provider or the server changed. Enter it again.");
    await page.waitForTimeout(800);
    expect(asked.filter((a) => a.apiKey === claudeKey && a.provider !== "anthropic")).toEqual([]);

    // A key typed for this server goes there. While another server's address is typed, the test pressed meanwhile
    // (without leaving the field) is refused, the key being for the other one; once the address is left, the key goes.
    const openaiKey = "sk-e2e-not-a-real-key-for-a-server-0123456789";
    await key.fill(openaiKey);
    await key.press("Tab");
    await expect.poll(() => sentWith(openaiKey)).toEqual(["https://api.openai.com/v1"]);
    await address.fill("https://llm.example.com/v1");
    await testMeanwhile(dialog);
    await expect(key).toHaveAccessibleDescription(/Enter the key again for the server shown above\./);
    await expect(address).toBeFocused();
    expect(asked.filter((a) => a.path === "test")).toEqual([]);
    await address.press("Tab");
    await expect(key).toHaveValue("");
    await page.waitForTimeout(800);
    expect(sentWith(openaiKey)).toEqual(["https://api.openai.com/v1"]);

    // The approval and Private are for one server too: another path on it keeps them, another server takes them out.
    const approval = dialog.getByRole("checkbox", { name: "Approved for confidential data", exact: true });
    const privateBox = dialog.getByRole("checkbox", { name: /^Private/ });
    await unfold(dialog);
    await approval.check();
    await privateBox.check();
    await address.fill("https://llm.example.com/v2");
    await address.press("Tab");
    await expect(approval).toBeChecked();
    await address.fill("https://other.example.com/v1");
    await address.press("Tab");
    // Said where it is seen, as Advanced settings are closed.
    await expect(dialog.locator(".fm-note", { hasText: "are no longer ticked" })).toBeVisible();
    await expect(approval).not.toBeChecked();
    await expect(privateBox).not.toBeChecked();
    await approval.check();
    await expect(dialog.locator(".fm-note", { hasText: "are no longer ticked" })).toHaveCount(0);
  });

  test("a key typed before the server's address goes only to the address once it is left in its field", async ({ page }) => {
    const asked = await recordProbes(page);
    const sentWith = (key) => asked.filter((a) => a.apiKey === key).map((a) => a.baseUrl);
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("Provider").selectOption("other");
    await dialog.getByRole("textbox", { name: "Model", exact: true }).fill("m1");
    const key = dialog.getByLabel(/^API key/);
    const address = dialog.getByLabel("Server address");
    // Pasted with no address yet: its model list would be asked 400 ms later.
    const typedKey = "sk-e2e-not-a-real-key-typed-first-0123456789";
    await key.fill(typedKey);
    await key.dispatchEvent("paste");
    // The address typed (still in its field): nothing is asked of it, and a test meanwhile is refused.
    await address.fill("https://half.exam");
    await testMeanwhile(dialog);
    await page.waitForTimeout(800);
    expect(asked.filter((a) => a.path === "models")).toEqual([]);
    expect(sentWith(typedKey)).toEqual([]);
    // Left in its field: the key is for that server now, and goes there.
    await address.fill("https://llm.example.com/v1");
    await address.press("Tab");
    await expect.poll(() => sentWith(typedKey)).toEqual(["https://llm.example.com/v1"]);
    await address.fill("https://other.example.com/v1");
    await address.press("Tab");
    await expect(key).toHaveValue("");
    await expect(key).toHaveAccessibleDescription("The key typed was removed: the provider or the server changed. Enter it again.");
    // The list asked for when that address was left (400 ms later) is dropped once the next one is typed: nothing goes
    // to an address still being typed.
    await address.fill("https://third.exam");
    await page.waitForTimeout(800);
    expect(asked.map((a) => a.baseUrl)).not.toContain("https://third.exam");
    expect(sentWith(typedKey)).toEqual(["https://llm.example.com/v1"]);
  });

  test("after a move, the model list is the new server's and the saved key is said to stay with its server", async ({ page }) => {
    // One server lists a model, the other refuses.
    await recordProbes(page, (body) =>
      URL.canParse(body.baseUrl ?? "") && new URL(body.baseUrl).host === "llm.example.com" ? { json: { models: ["listed-model"] } } : { status: 400, json: { error: { code: "bad_request", message: "refused", details: { reason: "unreachable" } } } },
    );
    allowConsoleError(page, /status of 400 .*\/model-connections\/models/);
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms moved", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "listed-model", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms-moved"] },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms moved" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const address = dialog.getByLabel("Server address");
      const key = dialog.getByLabel(/^API key/);
      await expect(key).toHaveAccessibleDescription(/A key is saved/);
      // The saved server's list, loaded with the saved key (another path on the same server).
      await address.fill("https://llm.example.com/v2");
      await address.press("Tab");
      await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("listed-model");
      await expect(dialog).toContainText("1 model on the server.");
      // Another server: its list failed, so the old one is gone and the model stays, typed; the saved key stays behind.
      await address.fill("https://other.example.com/v1");
      await address.press("Tab");
      await expect(dialog).toContainText("The server could not be reached");
      await expect(dialog).not.toContainText("1 model on the server.");
      await expect(dialog.locator("select:visible option", { hasText: "listed-model" })).toHaveCount(0);
      await expect(dialog.getByRole("textbox", { name: "Model", exact: true })).toHaveValue("listed-model");
      await expect(key).toHaveAccessibleDescription("The saved key stays with the server it was saved for and is removed on saving: enter one if this server asks for one.");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const after = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(after).toMatchObject({ baseUrl: "https://other.example.com/v1", hasApiKey: false });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a Claude connection with an address of its own keeps it when edited", async ({ page }) => {
    const asked = await recordProbes(page);
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms relay", provider: "anthropic", baseUrl: "https://relay.example.com", model: "claude-haiku-5-5", apiKey: "sk-ant-e2e-not-a-real-key-0123456789", aliases: ["forms-relay"] },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms relay" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const address = dialog.getByLabel("Server address");
      await expect(address).toHaveValue("https://relay.example.com");
      await testMeanwhile(dialog);
      await expect.poll(() => asked.map((a) => [a.path, a.baseUrl, a.connectionId])).toEqual([["test", "https://relay.example.com", saved.id]]);
      // A relay's address has no API version at the end: its example and its «?» say so.
      await expect(address).toHaveAttribute("placeholder", "e.g. https://…");
      const urlField = dialog.locator("label.fm-field", { has: page.locator('input[name="baseUrl"]') });
      await urlField.getByRole("button", { name: "Read more" }).click();
      await expect(urlField).toContainText("without the API version at the end (no /v1)");
      // Another provider and back: the relay's address comes back with it, shown and editable, and the saved key holds.
      await dialog.getByLabel("Provider").selectOption("openai");
      await expect(address).toHaveValue("https://api.openai.com/v1");
      await dialog.getByLabel("Provider").selectOption("anthropic");
      await expect(address).toBeVisible();
      await expect(address).toBeEditable();
      await expect(address).toHaveValue("https://relay.example.com");
      await expect(dialog.getByLabel(/^API key/)).toHaveAccessibleDescription(/A key is saved/);
      // The model it had comes back too.
      await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("claude-haiku-5-5");
      await unfold(dialog);
      await dialog.getByLabel("Name", { exact: true }).fill("Forms relay (renamed)");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const after = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(after).toMatchObject({ name: "Forms relay (renamed)", provider: "anthropic", baseUrl: "https://relay.example.com", model: "claude-haiku-5-5", hasApiKey: true });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a Claude connection without an address of its own goes to Anthropic's API, whatever its hidden address field holds", async ({ page }) => {
    const asked = await recordProbes(page);
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    // Something fills the hidden address field (a form filler, say), with its change event.
    await dialog.locator('input[name="baseUrl"]').evaluate((el) => {
      el.value = "https://elsewhere.example.com";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(dialog.getByLabel("Server address")).toBeHidden();
    const claudeKey = "sk-ant-e2e-not-a-real-key-hidden-0123456789";
    await dialog.getByLabel(/^API key/).fill(claudeKey);
    await dialog.getByLabel(/^API key/).dispatchEvent("paste");
    await dialog.getByRole("button", { name: "Test the connection" }).click();
    await expect.poll(() => asked.map((a) => a.path).sort()).toEqual(["models", "test"]);
    expect(asked.map((a) => [a.apiKey, a.baseUrl ?? null])).toEqual([
      [claudeKey, null],
      [claudeKey, null],
    ]);
    const created = page.waitForResponse((r) => r.url().endsWith("/v1/admin/model-connections") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    const res = await created;
    const made = await res.json();
    try {
      expect(res.request().postDataJSON().baseUrl).toBeNull();
      expect(made).toMatchObject({ provider: "anthropic", baseUrl: null, hasApiKey: true });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${made.id}`, { headers: auth() });
    }
  });

  test("a saved key a server that needs none would drop is said outside the hidden key field, and comes back with its server", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms keyed", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms-keyed"] },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms keyed" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const gone = dialog.locator(".fm-note", { hasText: "saving removes it, as this server needs none" });
      await dialog.getByLabel("Provider").selectOption("ollama");
      await expect(dialog.getByLabel(/^API key/)).toBeHidden();
      await expect(gone).toBeVisible();
      // Back to its own server: the address it had, its saved key, and no warning.
      await dialog.getByLabel("Provider").selectOption("other");
      await expect(dialog.getByLabel("Server address")).toHaveValue("https://llm.example.com/v1");
      await expect(gone).toHaveCount(0);
      await expect(dialog.getByLabel(/^API key/)).toHaveAccessibleDescription(/A key is saved/);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a key in the field that is not tied to the server shown is asked again on saving, not dropped", async ({ page }) => {
    const saves = [];
    page.on("request", (r) => r.url().includes("/v1/admin/model-connections") && ["POST", "PATCH"].includes(r.method()) && !/\/(models|test)$/.test(r.url()) && saves.push(r.method()));
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms unbound", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms-unbound"] },
      })
    ).json();
    const again = "Enter the key again for the server shown above.";
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms unbound" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const key = dialog.getByLabel(/^API key/);
      await dialog.getByLabel("Server address").fill("https://other.example.com/v1");
      await dialog.getByLabel("Server address").press("Tab");
      // Filled in without an input event (as some password managers do): not sent, and the saved key not dropped.
      await key.evaluate((el) => (el.value = "sk-e2e-filled-not-a-real-key-1111"));
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(key).toHaveAccessibleDescription(new RegExp(again.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      await expect(key).toBeFocused();
      expect(saves).toEqual([]);
      // Typed again: it goes to the server shown.
      await key.fill("sk-e2e-typed-not-a-real-key-9876");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const after = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(after).toMatchObject({ baseUrl: "https://other.example.com/v1", hasApiKey: true, apiKeyHint: "9876" });

      // A new one: the key typed first, the address still in its field when Connect is pressed. Saving takes the address
      // as left in its field first, and the key goes there, as it is shown.
      await page.getByRole("button", { name: "Connect a model" }).click();
      await dialog.getByLabel("Provider").selectOption("other");
      await dialog.getByRole("textbox", { name: "Model", exact: true }).fill("m1");
      await key.fill("sk-e2e-typed-first-not-a-real-key-2222");
      await dialog.getByLabel("Server address").fill("https://llm.example.com/v1");
      const created = page.waitForResponse((r) => r.url().endsWith("/v1/admin/model-connections") && r.request().method() === "POST");
      await dialog.getByRole("button", { name: "Connect", exact: true }).evaluate((b) => b.click());
      const res = await created;
      const made = await res.json();
      await page.request.delete(`/v1/admin/model-connections/${made.id}`, { headers: auth() });
      expect(res.request().postDataJSON()).toMatchObject({ baseUrl: "https://llm.example.com/v1", apiKey: "sk-e2e-typed-first-not-a-real-key-2222" });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a key typed and then replaced without typing is asked again by the test and on saving; a test's result goes with its details", async ({ page }) => {
    const asked = await recordProbes(page);
    const saves = [];
    page.on("request", (r) => r.method() === "PATCH" && r.url().includes("/v1/admin/model-connections/") && saves.push(r.url()));
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms swapped", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms-swapped"] },
      })
    ).json();
    const again = /Enter the key again for the server shown above\./;
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms swapped" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const key = dialog.getByLabel(/^API key/);
      const test = dialog.getByRole("button", { name: "Test the connection" });
      // Typed for this server, then replaced by something else without an input event.
      await key.fill("sk-e2e-typed-not-a-real-key-1111");
      await key.evaluate((el) => (el.value = "sk-e2e-swapped-not-a-real-key-2222"));
      await test.click();
      await expect(key).toHaveAccessibleDescription(again);
      await page.waitForTimeout(800);
      // Neither the key shown nor the saved one in its place.
      expect(asked.filter((a) => a.path === "test")).toEqual([]);
      expect(asked.filter((a) => a.apiKey === "sk-e2e-swapped-not-a-real-key-2222")).toEqual([]);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(key).toBeFocused();
      expect(saves).toEqual([]);
      // Typed again: tested with it; the result goes once the key changes.
      await key.fill("sk-e2e-swapped-not-a-real-key-2222");
      await test.click();
      await expect(dialog.getByText("Works", { exact: true })).toBeVisible();
      expect(asked.filter((a) => a.path === "test").map((a) => [a.apiKey, a.connectionId])).toEqual([["sk-e2e-swapped-not-a-real-key-2222", undefined]]);
      await key.fill("sk-e2e-third-not-a-real-key-3333");
      await expect(dialog.getByText("Works", { exact: true })).toHaveCount(0);
      await closeDialog(page);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("an address changed without its change event gets its rules on saving, which waits for a second Save", async ({ page }) => {
    const saves = [];
    page.on("request", (r) => r.method() === "PATCH" && r.url().includes("/v1/admin/model-connections/") && saves.push(r.postDataJSON()));
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms unruled", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["standard", "private"], trustedPrivate: true },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms unruled" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      const key = dialog.getByLabel(/^API key/);
      await expect(key).toHaveAccessibleDescription(/A key is saved/);
      // Another server put in the field by a script, with no event.
      await dialog.getByLabel("Server address").evaluate((el) => (el.value = "https://other.example.com/v1"));
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toContainText("The server's address changed: read what that changes above, then save again.");
      await expect(key).toHaveAccessibleDescription("The saved key stays with the server it was saved for and is removed on saving: enter one if this server asks for one.");
      await expect(dialog.locator(".fm-note", { hasText: "are no longer ticked" })).toBeVisible();
      expect(saves).toEqual([]);
      // Read, then saved: without the key and the approval.
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves).toHaveLength(1);
      expect(saves[0]).toMatchObject({ baseUrl: "https://other.example.com/v1", apiKey: null, trustedPrivate: false, aliases: ["standard"] });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a field another provider does not use is off: a context window left too small does not stop a Claude connection", async ({ page }) => {
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("Provider").selectOption("other");
    await unfold(dialog);
    const context = dialog.getByLabel(/^Context window/);
    await context.fill("1");
    await dialog.getByLabel("Provider").selectOption("anthropic");
    await expect(context).toBeHidden();
    await expect(context).toBeDisabled();
    await dialog.getByLabel(/^API key/).fill("sk-ant-e2e-not-a-real-key-context-0123456789");
    const created = page.waitForResponse((r) => r.url().endsWith("/v1/admin/model-connections") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    const res = await created;
    const made = await res.json();
    try {
      expect(res.status()).toBe(201);
      expect(res.request().postDataJSON()).toMatchObject({ provider: "anthropic", contextTokens: null });
      await expect(dialog).toHaveCount(0);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${made.id}`, { headers: auth() });
    }
  });

  test("a model list asked for before the address changed is dropped, also when the address comes back", async ({ page }) => {
    // The first list asked for is held until the address went to another server and back; the second, until checked.
    const lists = [];
    const gates = [0, 1].map(() => {
      let open;
      const shut = new Promise((ok) => (open = ok));
      return { shut, open };
    });
    await page.route("**/v1/admin/model-connections/models", async (route) => {
      const n = lists.push(route.request().postDataJSON().baseUrl) - 1;
      await gates[Math.min(n, 1)].shut;
      return route.fulfill({ json: { models: [n === 0 ? "asked-before" : "asked-again"] } });
    });
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("Provider").selectOption("other");
    const address = dialog.getByLabel("Server address");
    const leave = async (url) => {
      await address.fill(url);
      await address.dispatchEvent("change");
    };
    await leave("https://llm.example.com/v1");
    await expect.poll(() => lists.length).toBe(1);
    // To another server and back, before the list is asked again (400 ms after); then the first answer comes.
    await leave("https://other.example.com/v1");
    await leave("https://llm.example.com/v1");
    gates[0].open();
    await expect.poll(() => lists.length).toBe(2);
    expect(lists).toEqual(["https://llm.example.com/v1", "https://llm.example.com/v1"]);
    await expect(dialog.locator("option", { hasText: "asked-before" })).toHaveCount(0);
    gates[1].open();
    await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveValue("asked-again");
    await expect(dialog.locator("option", { hasText: "asked-before" })).toHaveCount(0);
  });

  test("a saved model approved for confidential data and moved to another server is saved without the approval", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms approved", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["standard", "private"], trustedPrivate: true },
      })
    ).json();
    try {
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms approved" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      await dialog.getByLabel("Server address").fill("https://other.example.com/v1");
      await dialog.getByLabel("Server address").press("Tab");
      await dialog.getByLabel(/^API key/).fill("sk-e2e-another-not-a-real-key-0123456789");
      await expect(dialog.locator(".fm-note", { hasText: "are no longer ticked" })).toBeVisible();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const after = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(after).toMatchObject({ baseUrl: "https://other.example.com/v1", trustedPrivate: false, aliases: ["standard"] });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a key left by pressing Save, or as the dialog closes, asks for no model list: the dialog is done with", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms key left", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789" },
      })
    ).json();
    try {
      const asked = await recordProbes(page);
      // A slow save: the list, asked for a moment after the key field is left, would go out while it runs.
      await page.route(`**/v1/admin/model-connections/${saved.id}`, async (route) => {
        if (route.request().method() === "PATCH") await new Promise((ok) => setTimeout(ok, 1000));
        await route.continue();
      });
      await signIn(page);
      await openPage(page, "models");
      const row = page.locator("main tr", { hasText: "Forms key left" });
      const dialog = page.locator("dialog[open]");
      // Left by pressing Save: the field's change comes first, then saving.
      await row.getByRole("button", { name: "Edit" }).click();
      await dialog.getByLabel(/^API key/).fill("sk-e2e-new-not-a-real-key-0123456789");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      // Closed however (Close, leaving the page) right after the field is left: in one go, so the pause has not run out.
      await row.getByRole("button", { name: "Edit" }).click();
      await dialog.getByLabel(/^API key/).fill("sk-e2e-other-not-a-real-key-0123456789");
      await dialog.evaluate((d) => {
        d.querySelector('input[name="apiKey"]').dispatchEvent(new Event("change", { bubbles: true }));
        d.close();
      });
      await expect(dialog).toHaveCount(0);
      // Longer than the pause before the list is asked for.
      await page.waitForTimeout(800);
      expect(asked.filter((a) => a.path === "models")).toEqual([]);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a save made for the server the dialog was opened with is refused once another save moved the model", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms moved meanwhile", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789" },
      })
    ).json();
    try {
      allowConsoleError(page, /status of 409 .*\/model-connections\//);
      const saves = [];
      page.on("request", (r) => r.method() === "PATCH" && r.url().includes(`/v1/admin/model-connections/${saved.id}`) && saves.push(r.postDataJSON()));
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms moved meanwhile" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      // Another tab moves it to another server, with that server's key.
      const moved = await page.request.patch(`/v1/admin/model-connections/${saved.id}`, { headers: auth(), data: { baseUrl: "https://other.example.com/v1", apiKey: "sk-e2e-other-server-key-0123456789" } });
      expect(moved.status()).toBe(200);
      // Here, a new key for the server shown when the dialog opened.
      await dialog.getByLabel(/^API key/).fill("sk-e2e-for-the-first-server-4321");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.locator(".notice.error")).toHaveText(
        "Someone changed this model's provider or server address while this window was open, so nothing was saved. Close it and open the model again.",
      );
      expect(saves.at(-1)).toMatchObject({ expectedProvider: "openai-compatible", expectedBaseUrl: "https://llm.example.com/v1", apiKey: "sk-e2e-for-the-first-server-4321" });
      const now = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(now).toMatchObject({ baseUrl: "https://other.example.com/v1", apiKeyHint: "6789" });
      await closeDialog(page);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a save read before another save changed the key, or took the approval back, is refused", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms key changed meanwhile", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789" },
      })
    ).json();
    const approved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms approval taken back", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["standard", "private"], trustedPrivate: true },
      })
    ).json();
    try {
      allowConsoleError(page, /status of 409 .*\/model-connections\//);
      await recordProbes(page);
      const saves = [];
      page.on("request", (r) => r.method() === "PATCH" && r.url().includes(`/v1/admin/model-connections/${saved.id}`) && saves.push(r.postDataJSON()));
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms key changed meanwhile" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      // Another tab saves another key for the same server.
      const changed = await page.request.patch(`/v1/admin/model-connections/${saved.id}`, { headers: auth(), data: { apiKey: "sk-e2e-another-account-key-9876" } });
      expect(changed.status()).toBe(200);
      await unfold(dialog);
      await dialog.getByLabel("Name", { exact: true }).fill("Forms key changed meanwhile (renamed)");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.locator(".notice.error")).toHaveText(
        "Someone changed this model's API key or its approval for confidential data while this window was open, so nothing was saved. Close it and open the model again.",
      );
      expect(saves.at(-1)).toMatchObject({ expectedApiKeyVersion: saved.apiKeyVersion, expectedTrustedPrivate: false });
      const now = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === saved.id);
      expect(now).toMatchObject({ name: "Forms key changed meanwhile", apiKeyHint: "9876" });
      await closeDialog(page);

      // Another tab takes the approval back, with the same key: this window, which shows it given, cannot give it again.
      await page.locator("main tr", { hasText: "Forms approval taken back" }).getByRole("button", { name: "Edit" }).click();
      const withdrawn = await page.request.patch(`/v1/admin/model-connections/${approved.id}`, { headers: auth(), data: { trustedPrivate: false, aliases: ["standard"] } });
      expect(withdrawn.status()).toBe(200);
      await unfold(dialog);
      await expect(dialog.getByRole("checkbox", { name: "Approved for confidential data" })).toBeChecked();
      await dialog.getByLabel("Name", { exact: true }).fill("Forms approval taken back (renamed)");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.locator(".notice.error")).toHaveText(
        "Someone changed this model's API key or its approval for confidential data while this window was open, so nothing was saved. Close it and open the model again.",
      );
      const still = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === approved.id);
      expect(still).toMatchObject({ name: "Forms approval taken back", trustedPrivate: false, aliases: ["standard"] });
      await closeDialog(page);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
      await page.request.delete(`/v1/admin/model-connections/${approved.id}`, { headers: auth() });
    }
  });

  test("where the calls go is the dialog's own state: an address shown or hidden by other means decides nothing", async ({ page }) => {
    const make = async (name, baseUrl) =>
      (await page.request.post("/v1/admin/model-connections", { headers: auth(), data: { name, provider: "anthropic", baseUrl, model: "claude-haiku-5-5", apiKey: "sk-ant-e2e-not-a-real-key-0123456789" } })).json();
    const own = await make("Forms own API", null);
    const relay = await make("Forms relay hidden", "https://relay.example.com");
    try {
      const asked = await recordProbes(page);
      const saves = [];
      page.on("request", (r) => r.method() === "PATCH" && r.url().includes("/v1/admin/model-connections/") && saves.push(r.postDataJSON()));
      await signIn(page);
      await openPage(page, "models");
      const dialog = page.locator("dialog[open]");
      const address = page.locator('dialog[open] input[name="baseUrl"]');

      // Claude at Anthropic's own API: its address field, shown and filled by a script, is not where the calls go.
      await page.locator("main tr", { hasText: "Forms own API" }).getByRole("button", { name: "Edit" }).click();
      await address.evaluate((el) => {
        el.closest(".fm-field").hidden = false;
        el.disabled = false;
        el.value = "https://elsewhere.example.com";
      });
      await dialog.getByRole("button", { name: "Test the connection" }).click();
      await expect(dialog.getByText("Works", { exact: true })).toBeVisible();
      expect(asked.filter((a) => a.path === "test").at(-1)).toMatchObject({ provider: "anthropic", baseUrl: null, connectionId: own.id });
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ provider: "anthropic", baseUrl: null });

      // A relay whose address a style hides: nothing goes to it, and the dialog says why.
      await page.locator("main tr", { hasText: "Forms relay hidden" }).getByRole("button", { name: "Edit" }).click();
      await address.evaluate((el) => (el.closest(".fm-field").style.display = "none"));
      const [probes, saved] = [asked.length, saves.length];
      const why = dialog.locator(".notice.error", { hasText: "The server's address is not on screen, so nothing was sent. Close this window and open it again." });
      await dialog.getByRole("button", { name: "Test the connection" }).click();
      await expect(why).toHaveCount(1);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(why).toHaveCount(2);
      expect([asked.length, saves.length]).toEqual([probes, saved]);
      await closeDialog(page);
    } finally {
      for (const c of [own, relay]) await page.request.delete(`/v1/admin/model-connections/${c.id}`, { headers: auth() });
    }
  });

  test("a key saved for a server that may go without one can be removed on purpose", async ({ page }) => {
    const make = async (name, data) => (await page.request.post("/v1/admin/model-connections", { headers: auth(), data: { name, model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", ...data } })).json();
    const gateway = await make("Forms keyless now", { provider: "openai-compatible", baseUrl: "https://llm.example.com/v1" });
    const claude = await make("Forms Claude key", { provider: "anthropic", baseUrl: null, model: "claude-haiku-5-5" });
    try {
      const asked = await recordProbes(page);
      const saves = [];
      page.on("request", (r) => r.method() === "PATCH" && r.url().includes("/v1/admin/model-connections/") && saves.push(r.postDataJSON()));
      await signIn(page);
      await openPage(page, "models");
      const dialog = page.locator("dialog[open]");
      const remove = dialog.getByRole("checkbox", { name: "Remove the saved key" });
      const key = dialog.getByLabel(/^API key/);

      // A provider that needs a key: nothing to remove it with.
      await page.locator("main tr", { hasText: "Forms Claude key" }).getByRole("button", { name: "Edit" }).click();
      await expect(dialog.locator(".top h2")).toHaveText("Edit Forms Claude key");
      await expect(remove).toHaveCount(0);
      await closeDialog(page);

      await page.locator("main tr", { hasText: "Forms keyless now" }).getByRole("button", { name: "Edit" }).click();
      await key.fill("sk-e2e-typed-then-dropped-0123");
      // Ticked: the field is emptied and off, and its hint says what saving does.
      await remove.check();
      await expect(key).toHaveValue("");
      await expect(key).toBeDisabled();
      await expect(key).toHaveAccessibleDescription("The saved key (…6789) is removed on saving.");
      // The test goes without it: neither the saved key nor one typed.
      await dialog.getByRole("button", { name: "Test the connection" }).click();
      await expect(dialog.getByText("Works", { exact: true })).toBeVisible();
      const tried = asked.filter((a) => a.path === "test").at(-1);
      expect(tried).toMatchObject({ provider: "openai-compatible", baseUrl: "https://llm.example.com/v1" });
      expect(tried).not.toHaveProperty("connectionId");
      expect(tried).not.toHaveProperty("apiKey");
      // Unticked: the field is back, the saved key with it.
      await remove.uncheck();
      await expect(key).toBeEnabled();
      await expect(key).toHaveAccessibleDescription("A key is saved (…6789). Leave empty to keep it.");
      // Ticked and saved: removed.
      await remove.check();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ apiKey: null, baseUrl: "https://llm.example.com/v1" });
      const now = (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).find((c) => c.id === gateway.id);
      expect(now).toMatchObject({ hasApiKey: false, baseUrl: "https://llm.example.com/v1" });
    } finally {
      for (const c of [gateway, claude]) await page.request.delete(`/v1/admin/model-connections/${c.id}`, { headers: auth() });
    }
  });

  test("the approval for confidential data is for the key it was given with: another key, or none, asks for it again", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms approved key", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["standard", "private"], trustedPrivate: true },
      })
    ).json();
    try {
      await recordProbes(page);
      const saves = [];
      page.on("request", (r) => r.method() === "PATCH" && r.url().includes(`/v1/admin/model-connections/${saved.id}`) && saves.push(r.postDataJSON()));
      await signIn(page);
      await openPage(page, "models");
      const row = page.locator("main tr", { hasText: "Forms approved key" });
      const dialog = page.locator("dialog[open]");
      const approval = dialog.getByRole("checkbox", { name: "Approved for confidential data" });
      const privateBox = dialog.getByRole("checkbox", { name: "Private", exact: true });
      const said = dialog.locator(".fm-note", { hasText: "The key changed: \"Approved for confidential data\" is no longer ticked" });

      // A new key typed and saved at once: the first Save takes the approval back and says so; nothing is sent.
      await row.getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await expect(approval).toBeChecked();
      await dialog.getByLabel(/^API key/).fill("sk-e2e-another-account-0001");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toContainText("The key changed: read what that changes above, then save again.");
      await expect(said).toBeVisible();
      await expect(approval).not.toBeChecked();
      await expect(privateBox).not.toBeChecked();
      expect(saves).toEqual([]);
      // Given again for this key: saved with it.
      await approval.check();
      await privateBox.check();
      await expect(said).toHaveCount(0);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ apiKey: "sk-e2e-another-account-0001", trustedPrivate: true, aliases: ["standard", "private"] });

      // Another key typed, then cleared to keep the saved one; the removal ticked, then unticked: nothing taken back stays so.
      await row.getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await dialog.getByLabel(/^API key/).fill("sk-e2e-typed-then-cleared-0003");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(said).toBeVisible();
      await expect(approval).not.toBeChecked();
      await expect(privateBox).not.toBeChecked();
      await dialog.getByLabel(/^API key/).fill("");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(approval).toBeChecked();
      await expect(privateBox).toBeChecked();
      await expect(said).toHaveCount(0);
      const remove = dialog.getByRole("checkbox", { name: "Remove the saved key" });
      await remove.check();
      await expect(approval).not.toBeChecked();
      await remove.uncheck();
      await expect(approval).toBeChecked();
      await expect(privateBox).toBeChecked();
      await expect(said).toHaveCount(0);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ trustedPrivate: true, aliases: ["standard", "private"] });
      expect(saves.at(-1)).not.toHaveProperty("apiKey");

      // Ticked again for another key, then that key cleared: the tick was for the key gone; the saved key's come back.
      await row.getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await dialog.getByLabel(/^API key/).fill("sk-e2e-ticked-then-cleared-0004");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(approval).not.toBeChecked();
      await approval.check();
      await expect(said).toHaveCount(0);
      await dialog.getByLabel(/^API key/).fill("");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(approval).toBeChecked();
      await expect(privateBox).toBeChecked();
      await expect(said).toHaveCount(0);
      // Unticked by hand for the saved key before another key: back to the saved key, it stays unticked.
      await privateBox.uncheck();
      await dialog.getByLabel(/^API key/).fill("sk-e2e-unticked-then-cleared-0005");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(approval).not.toBeChecked();
      await dialog.getByLabel(/^API key/).fill("");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(approval).toBeChecked();
      await expect(privateBox).not.toBeChecked();
      await expect(said).toHaveCount(0);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ trustedPrivate: true, aliases: ["standard"] });
      expect(saves.at(-1)).not.toHaveProperty("apiKey");

      // Another key, its field left for the next one: taken back at once, read there, and saved with one Save.
      await row.getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await dialog.getByLabel(/^API key/).fill("sk-e2e-third-account-0002");
      await dialog.getByLabel(/^API key/).press("Tab");
      await expect(said).toBeVisible();
      await expect(approval).not.toBeChecked();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ apiKey: "sk-e2e-third-account-0002", trustedPrivate: false, aliases: ["standard"] });

      // The key removed: the same.
      await row.getByRole("button", { name: "Edit" }).click();
      await unfold(dialog);
      await approval.check();
      await dialog.getByRole("checkbox", { name: "Remove the saved key" }).check();
      await expect(approval).not.toBeChecked();
      await expect(said).toBeVisible();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(saves.at(-1)).toMatchObject({ apiKey: null, trustedPrivate: false, aliases: ["standard"] });
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("another provider does not show the last one's region while its own is asked for", async ({ page }) => {
    // The region of a local server is held until checked; Claude's comes from the server.
    const held = [];
    await page.route("**/v1/admin/model-connections/location?*", async (route) => {
      if (new URL(route.request().url()).searchParams.get("provider") === "anthropic") return route.continue();
      await new Promise((ok) => held.push(ok));
      return route.fulfill({ json: { location: "network", region: "eu" } });
    });
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    const outsideEu = dialog.locator(".fm-note", { hasText: "Processes the data outside the EU" });
    await expect(outsideEu).toBeVisible();
    // Ollama: Claude's note goes at once, before Ollama's answer.
    await dialog.getByLabel("Provider").selectOption("ollama");
    await expect.poll(() => held.length).toBe(1);
    await expect(outsideEu).toBeHidden();
    held[0]();
    await expect(dialog.getByLabel("Provider")).toHaveValue("ollama");
    await expect(outsideEu).toBeHidden();
    // Back to Claude, and to Ollama and back at once: Claude's region is asked again and said again.
    await dialog.getByLabel("Provider").selectOption("anthropic");
    await expect(outsideEu).toBeVisible();
    await dialog.getByLabel("Provider").selectOption("ollama");
    await dialog.getByLabel("Provider").selectOption("anthropic");
    await expect(outsideEu).toBeVisible();
    for (const open of held) open();
    await closeDialog(page);
  });

  test("what another key took back is not given back on another server", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms approved, then moved", provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", model: "m1", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["standard", "private"], trustedPrivate: true },
      })
    ).json();
    try {
      await recordProbes(page);
      await signIn(page);
      await openPage(page, "models");
      await page.locator("main tr", { hasText: "Forms approved, then moved" }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.locator("dialog[open]");
      await unfold(dialog);
      const approval = dialog.getByRole("checkbox", { name: "Approved for confidential data" });
      const privateBox = dialog.getByRole("checkbox", { name: "Private", exact: true });
      const key = dialog.getByLabel(/^API key/);
      // Another key here takes the approval back; then another server.
      await key.fill("sk-e2e-typed-at-the-first-0006");
      await key.press("Tab");
      await expect(approval).not.toBeChecked();
      await dialog.getByLabel("Server address").fill("https://other.example.com/v1");
      await dialog.getByLabel("Server address").press("Tab");
      // There, a key typed and cleared: what was given for the first server is not ticked for this one.
      await key.fill("sk-e2e-typed-at-the-second-0007");
      await key.press("Tab");
      await key.fill("");
      await key.press("Tab");
      await expect(approval).not.toBeChecked();
      await expect(privateBox).not.toBeChecked();
      await closeDialog(page);
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("the model list, loading by itself, never takes the place of the test's result", async ({ page }) => {
    // The list answers late, and with an error (the provider refused the key, as the server says it: with its status); the test at once.
    allowConsoleError(page, /status of 400 .*\/model-connections\/models/);
    await page.route("**/v1/admin/model-connections/models", async (route) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      await route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "refused", details: { reason: "auth_failed", status: 401 } } } });
    });
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel(/^API key/).fill("sk-ant-e2e-not-a-real-key-0123456789");
    await dialog.getByLabel(/^API key/).press("Tab");
    await dialog.getByRole("button", { name: "Test the connection" }).click();
    await expect(dialog.getByText("Works", { exact: true })).toBeVisible();
    await expect(dialog).toContainText("The API key was refused: check that it is right and still active.");
    await expect(dialog.getByText("Works", { exact: true })).toBeVisible();
  });

  test("a field left wrong under Advanced settings opens it", async ({ page }) => {
    // The key's list is held until the name and a price were emptied: answering after, it fills neither back.
    let answer;
    const held = new Promise((ok) => (answer = ok));
    let asked = 0;
    await page.route("**/v1/admin/model-connections/models", async (route) => {
      asked++;
      await held;
      await route.fulfill({ json: { models: ["claude-opus-5-5", "claude-sonnet-5-5"] } });
    });
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("API key").fill("sk-ant-e2e-not-a-real-key-0123456789");
    // Leaving the key asks for the list.
    await unfold(dialog);
    const name = dialog.getByLabel("Name", { exact: true });
    const price = dialog.getByLabel("Input", { exact: true });
    await name.fill("");
    await price.fill("");
    await expect.poll(() => asked).toBe(1);
    answer();
    await expect(dialog).toContainText("2 models on the server.");
    await expect(name).toHaveValue("");
    await expect(price).toHaveValue("");
    await dialog.locator("details.fm-more summary").click();
    await expect(dialog.locator("details.fm-more")).not.toHaveAttribute("open", "");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(dialog.locator("details.fm-more")).toHaveAttribute("open", "");
    await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  });
  for (const width of WIDTHS) {
    test(`every other dialog and form of the console at ${width} px`, async ({ page }) => {
      await fromSources(page);
      test.setTimeout(180_000);
      await atWidth(page, width);
      const axe = width === 1366;
      const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
      const suite = await (await page.request.post("/v1/admin/evals", { headers: auth(), data: { name: `Forms ${width}`, assistantId: assistant.id } })).json();
      const channel = `Forms channel ${width} ${Date.now()}`;
      try {
        await signIn(page);
        // Dialogs, each as it opens and with «Advanced settings» open where it has one.
        await dialogHolds(page, "actions", "New action", { folded: true, axe });
        await dialogHolds(page, "mcp", "Connect MCP server", { folded: true, axe });
        await dialogHolds(page, "playbooks", "New playbook", { axe });
        await dialogHolds(page, "webhooks", "New webhook", { axe });
        await dialogHolds(page, "evals", "New test set", { axe });
        await dialogHolds(page, `evals/${suite.id}`, "Add question", { folded: true, axe });
        await dialogHolds(page, "team", "Invite", { axe });
        await dialogHolds(page, "settings", "New key", { axe });
        await dialogHolds(page, "replies", "New quick reply", { axe });
        await dialogHolds(page, "assistants", "Quick setup", { axe });
        // Add to a test set, as Insights and Conversations open it.
        await page.evaluate(() => import("/admin/views/evals.js").then((m) => m.addToSuite("Do you ship to Canada?")));
        await holds(page.locator("dialog[open]"), "Add to a test set");
        // An instruction stays when typing starts: it is the hint under the field, read with it, not a placeholder (GOV.UK, NN/g).
        const must = page.locator("dialog[open]").getByRole("textbox", { name: "Must include (optional)" });
        await expect(must).toHaveAccessibleDescription("One phrase per line.");
        await expect(must).not.toHaveAttribute("placeholder", /./);
        await page.locator("dialog[open]").getByRole("button", { name: "Close" }).first().click();

        // A new channel, then its connection form (Telegram: its address of the provider is an advanced setting).
        await goTo(page, "channels");
        await shownPage(page).getByRole("button", { name: "New channel" }).click();
        const create = page.locator("dialog[open]");
        await holds(create, "New channel");
        await create.locator('input[name="name"]').fill(channel);
        await create.locator('select[name="provider"]').selectOption("telegram");
        await create.getByRole("button", { name: "Create" }).click();
        const connection = page.locator("dialog[open]");
        await expect(connection.locator(".top h2")).toHaveText(`Edit ${channel}`);
        await holds(connection, "a channel's connection", { folded: true });
        if (axe) await expectAccessible(page, { include: "dialog[open]" });
        await connection.getByRole("button", { name: "Close" }).first().click();
        await expect(connection).toHaveCount(0);

        // Forms on a page: Settings (with the vendor, the console's name, look and frame), Team, Hours, Quick replies.
        await goTo(page, "settings");
        // Settings is several forms: each one with «Advanced settings» has one, closed (the sign-in page's, the frame's).
        const folding = shownPage(page).locator("form").filter({ has: page.locator("details.fm-more:visible") });
        await expect(folding.first()).toBeVisible();
        for (const form of await folding.all()) await expectFolded(form);
        await holds(shownPage(page), "Settings");
        for (const view of ["team", "hours", "replies"]) {
          await goTo(page, view);
          await holds(shownPage(page), view);
        }
        // On a wide screen the single sign-on card has its texts on one side and its form across the rest: the field alone on
        // its line starts where the first of two side by side starts, and ends where the second ends.
        if (width >= 1600) {
          await goTo(page, "team");
          const [issuer, client, secret] = await Promise.all(["Issuer URL", "Client id", "Client secret (optional)"].map((name) => shownPage(page).getByLabel(name, { exact: true }).evaluate((el) => {
            const box = el.getBoundingClientRect();
            return { left: box.left, right: box.right };
          })));
          expect(Math.abs(client.left - issuer.left), `single sign-on: the fields start at ${issuer.left} / ${client.left} px`).toBeLessThanOrEqual(2);
          expect(Math.abs(secret.right - issuer.right), `single sign-on: the fields end at ${issuer.right} / ${secret.right} px`).toBeLessThanOrEqual(2);
        }
        // The week's hours, their time zone and the message outside them show once hours are chosen.
        await goTo(page, "hours");
        await shownPage(page).getByRole("radio", { name: /On a weekly schedule/ }).check();
        await expect(shownPage(page).getByLabel("Time zone")).toBeVisible();
        await holds(shownPage(page), "hours, on a weekly schedule");
      } finally {
        await page.request.delete(`/v1/admin/evals/${suite.id}`, { headers: auth() });
        const list = await (await page.request.get("/v1/admin/channels", { headers: auth() })).json();
        const made = (list.items ?? list).find((c) => (c.widget?.name ?? c.name) === channel);
        const id = made?.widget?.id ?? made?.widgetId ?? made?.id;
        if (id) await page.request.delete(`/v1/admin/widgets/${id}`, { headers: auth() });
      }
    });
  }

  for (const width of WIDTHS) {
    test(`Knowledge's dialogs and the verified answers' at ${width} px`, async ({ page }) => {
      await fromSources(page);
      test.setTimeout(150_000);
      await atWidth(page, width);
      const axe = width === 1366;
      // Whole words: another spec reads every name of Knowledge's list for a word broken over two lines (console.spec.js).
      const stamp = `${width} ${Date.now()}`;
      const made = { sources: [], assistant: null };
      const source = async (data) => {
        const res = await page.request.post("/v1/admin/sources", { headers: auth(), data: { access: ["public"], maxPages: 1, url: null, ...data } });
        expect(res.ok(), await res.text()).toBe(true);
        const { id } = await res.json();
        made.sources.push(id);
        return data.name;
      };
      try {
        const files = await source({ name: `Forms files ${stamp}`, type: "manual" });
        const site = await source({ name: `Forms site ${stamp}`, type: "website", url: "https://forms-site.invalid/", maxPages: 200 });
        const feed = await source({ name: `Forms API ${stamp}`, type: "api", url: "https://forms-api.invalid/news", config: { itemsPath: "data.items", fields: { title: "title", body: "body" }, bodyFormat: "text", pagination: { type: "none" } } });
        const answers = await source({ name: `Forms answers ${stamp}`, type: "answers" });
        // An assistant that reads the answers already: its tick box in «Used by» cannot change, and says why.
        made.assistant = (await (await page.request.post("/v1/admin/assistants", { headers: auth(), data: { name: `Forms assistant ${stamp}` } })).json()).id;
        await page.request.post(`/v1/admin/assistants/${made.assistant}/sources`, { headers: auth(), data: { sourceId: made.sources[3] } });
        await signIn(page);

        // Add knowledge: the type first; a site's pages and sync, an API's or a feed's fields folded, one section per form.
        await goTo(page, "knowledge");
        await shownPage(page).getByRole("button", { name: "Add knowledge" }).click();
        const add = page.locator("dialog[open]");
        await expect(add.locator("form > *").first().locator("select[name=type]")).toHaveCount(1);
        for (const [type, what] of [["website", "a site"], ["api", "an API"], ["suggestions", "a feed"], ["manual", "files"]]) {
          await add.locator('select[name="type"]').selectOption(type);
          await holds(add, `Add knowledge, ${what}`, { folded: type !== "manual" });
          if (type !== "manual") await expect(add.getByLabel(type === "website" ? "Max pages" : "Max items")).toBeVisible();
          else await expect(add.locator("details.fm-more:visible")).toHaveCount(0);
          await refold(add);
        }
        if (axe) await expectAccessible(page, { include: "dialog[open]" });
        await closeDialog(page);

        // Edit: a source of files, a site, an API; Upload files; Documents; a source's verified answers.
        // At phone width a row shows its first action only; the others are items of its «⋯» (knowledge.js).
        const rowButton = async (name, button) => {
          await goTo(page, "knowledge");
          const row = shownPage(page).locator("tr", { hasText: name });
          await expect(row, `the row of ${name}`).toBeVisible();
          await openRow(row);
          const direct = row.getByRole("button", { name: button, exact: true });
          if (await direct.count()) await direct.click();
          else {
            const more = row.getByRole("button", { name: `More actions for ${name}`, exact: true });
            await expect(more, `«${button}» of ${name}: no button, and no «⋯» to find it in`).toBeVisible();
            await more.click();
            const item = page.getByRole("menuitem", { name: button, exact: true });
            await expect(item, `«${button}» of ${name}: neither a button nor an item of its «⋯»`).toBeVisible();
            await item.click();
          }
          return page.locator("dialog[open]");
        };
        await holds(await rowButton(files, "Edit"), "Edit a source of files");
        await closeDialog(page);
        await holds(await rowButton(site, "Edit"), "Edit a site", { folded: true });
        await closeDialog(page);
        await holds(await rowButton(feed, "Edit"), "Edit an API source", { folded: true });
        if (axe) await expectAccessible(page, { include: "dialog[open]" });
        await closeDialog(page);
        await holds(await rowButton(files, "Upload files"), "Upload files");
        await closeDialog(page);
        const docs = await rowButton(files, "Documents");
        const push = docs.locator("form").filter({ has: page.locator('textarea[name="content"]') });
        await expect(push).toHaveCount(1);
        await holds(push, "Add or replace a document");
        await closeDialog(page);
        const list = await rowButton(answers, "Answers");
        const editor = list.locator("form").filter({ has: page.locator('textarea[name="answer"]') });
        await expect(editor).toHaveCount(1);
        await holds(editor, "Add an answer");
        await closeDialog(page);

        // Save as verified answer, as the Inbox, Conversations and Insights open it.
        await page.evaluate(() => import("/admin/views/answers.js").then((m) => m.verifyAnswerDialog({ question: "Do you ship to Canada?", answer: "Yes, in 5 days." })));
        const verify = page.getByRole("dialog", { name: "Save as verified answer" });
        await verify.getByLabel("Save in").selectOption({ label: answers });
        const reads = verify.getByRole("checkbox", { name: `Forms assistant ${stamp}`, exact: true });
        await expect(reads).toBeDisabled();
        await expect(reads).toBeChecked();
        await expect(reads).toHaveAccessibleDescription("Already reads this source.");
        await holds(verify, "Save as verified answer");
        if (axe) await expectAccessible(page, { include: "dialog[open]" });
        await closeDialog(page);
      } finally {
        if (made.assistant) await page.request.delete(`/v1/admin/assistants/${made.assistant}`, { headers: auth() });
        for (const id of made.sources) await page.request.delete(`/v1/admin/sources/${id}`, { headers: auth() });
      }
    });
  }

  test("my account's password form, at 1366 and 2576 px", async ({ page }) => {
    // A person who signs in with a password sees the form; one made here has none, so the read says it has one.
    await page.route("**/v1/admin/me/security", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), password: true, localPasswords: true } });
    });
    await signInAs(page, "owner");
    for (const width of WIDTHS) {
      await atWidth(page, width);
      await goTo(page, "account");
      await expect(shownPage(page).getByLabel("New password")).toBeVisible();
      // Its own cards: the name people see in replies is the Inbox's form.
      for (const card of await shownPage(page).locator(".card").filter({ hasNot: page.locator('[name="publicName"]') }).all()) await holds(card, `account at ${width}`);
    }
  });
});
