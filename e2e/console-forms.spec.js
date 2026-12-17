// The form pattern of the classic console (docs/console-form-pattern.md), held on every dialog and form it is applied
// to: «Advanced settings» closed by default where a form has advanced fields; no empty cell in a row of two fields;
// the controls of one row share their top edge (±1 px) on a laptop (1366) and a wide screen (2576); «?» only right
// after the text it explains; no hint that repeats its control's placeholder. And the model dialog's defaults: the
// recommended model chosen, the name following the model until edited, the list price with its currency.
// No model is called: the server's model list and the connection test are answered here (page.route).
import { expect, expectAccessible, openPage, seed, signIn, signInAs, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const WIDTHS = [1366, 2576];

/** What breaks the pattern in `root` (a dialog or a form), in words; an empty list when nothing does. */
const audit = (root) =>
  root.evaluate((el) => {
    const out = [];
    const shown = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
    const labelOf = (n) => (n.closest("label, fieldset, .fm-check")?.querySelector(".fm-label, .label-line, legend, .fm-check-text")?.textContent ?? n.getAttribute("name") ?? n.tagName).trim().slice(0, 50);
    const CONTROL = "input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea";
    // Rows of fields: every cell used, the controls level (a short field's row leaves its second column empty on purpose).
    for (const grid of el.querySelectorAll(".two, .fm-row:not(.fm-narrow)")) {
      if (!shown(grid)) continue;
      const box = grid.getBoundingClientRect();
      const rows = [];
      for (const kid of [...grid.children].filter(shown)) {
        const r = kid.getBoundingClientRect();
        const line = rows.find((x) => Math.abs(x.top - r.top) <= 2);
        if (line) line.kids.push(kid);
        else rows.push({ top: r.top, kids: [kid] });
      }
      for (const { kids } of rows) {
        const rects = kids.map((k) => k.getBoundingClientRect());
        const span = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
        const names = kids.map((k) => labelOf(k.querySelector(CONTROL) ?? k)).join(" | ");
        if (span < box.width - 2) out.push(`empty cell: ${names} use ${Math.round(span)} of ${Math.round(box.width)} px`);
        const tops = kids.map((k) => [...k.querySelectorAll(CONTROL)].find(shown)).filter(Boolean).map((c) => c.getBoundingClientRect().top);
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 1) out.push(`controls not level: ${names} (${tops.map((t) => Math.round(t)).join(", ")})`);
      }
    }
    // A short field is one column of a row of two: it ends where the first of two fields side by side ends.
    const sideBySide = [...el.querySelectorAll(".fm-row:not(.fm-narrow)")].filter(shown).map((r) => [...r.children].filter(shown)).filter((k) => k.length > 1 && Math.abs(k[0].getBoundingClientRect().top - k[1].getBoundingClientRect().top) <= 2);
    for (const short of el.querySelectorAll(".fm-row.fm-narrow")) {
      const kid = [...short.children].find(shown);
      if (!kid) continue;
      const r = kid.getBoundingClientRect();
      const pair = sideBySide.find((k) => Math.abs(k[0].getBoundingClientRect().left - r.left) <= 1);
      if (pair && Math.abs(pair[0].getBoundingClientRect().right - r.right) > 1) out.push(`short field not one column: ${labelOf(kid.querySelector(CONTROL) ?? kid)} ends at ${Math.round(r.right)}, a column at ${Math.round(pair[0].getBoundingClientRect().right)}`);
    }
    // A tick box's hint starts where its text starts.
    for (const box of el.querySelectorAll(".fm-check")) {
      const text = box.querySelector(".fm-check-text");
      const hint = [...box.querySelectorAll(":scope > .hint")].find(shown);
      if (!shown(text) || !hint) continue;
      const dx = Math.round(hint.getBoundingClientRect().left - text.getBoundingClientRect().left);
      if (Math.abs(dx) > 1) out.push(`tick box hint not under its text: ${labelOf(text)} (${dx} px)`);
    }
    // «?»: right after the label, the tick box's text, the note's or the line's text; never at the far edge or on a row of its own.
    for (const q of el.querySelectorAll(".hint-more")) {
      if (!shown(q)) continue;
      const slot = q.parentElement;
      const where = labelOf(q);
      if (!slot.matches(".label-line, .fm-check-body, .fm-note-line, .help-block > .hint-line")) {
        out.push(`«?» outside its place: ${where} (in ${slot.className || slot.tagName})`);
        continue;
      }
      // Where the text itself ends, on its last line: the text keeps room for its «?» at its end (padding), which the «?» sits in.
      const before = q.previousElementSibling ?? null;
      const range = document.createRange();
      if (before) range.selectNodeContents(before);
      const text = before ? [...range.getClientRects()].at(-1) : null;
      const r = q.getBoundingClientRect();
      if (text && (r.left - text.right > 12 || r.left < text.right - 2 || r.bottom < text.top || r.top > text.bottom)) out.push(`«?» away from its text: ${where} (${Math.round(r.left - text.right)} px)`);
    }
    // A field that may be left empty says so in its label, «(optional)» (GOV.UK), or the name of its group does. A tick
    // box, a choice, a list (its empty choice has a name of its own: Automatic, Not set) and a field that cannot be
    // changed are no such field; nor is one in a part whose line says that all of its fields may be left empty
    // (data-all-optional).
    const nameOf = (c) =>
      ((c.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") || c.labels?.[0]?.textContent || c.getAttribute("aria-label") || "").trim();
    for (const c of el.querySelectorAll("input, select, textarea")) {
      if (!shown(c) || c.disabled || c.readOnly || ["checkbox", "radio", "hidden", "file", "search", "submit", "button"].includes(c.type)) continue;
      const name = nameOf(c);
      // A placeholder does not say again the field's name.
      const p = (c.placeholder ?? "").toLowerCase().replace(/[…."«»“”]/g, "").trim();
      const n = name.toLowerCase().replace(/\s*\(optional\)/, "").replace(/\?$/, "").trim();
      if (p && n.length > 2 && p.includes(n)) out.push(`placeholder repeats the label: ${name.slice(0, 50)} «${c.placeholder}»`);
      if (c.required || c.getAttribute("aria-required") === "true" || c.closest("[data-all-optional]")) continue;
      if (c.tagName === "SELECT") continue;
      const group = c.closest("fieldset")?.querySelector(":scope > legend")?.textContent ?? "";
      if (!/\(optional\)/i.test(name) && !/\(optional\)/i.test(group)) out.push(`optional, not said in its label: ${name.slice(0, 50) || c.name}`);
    }
    // A hint does not say again what the placeholder shows.
    const plain = (s) => s.toLowerCase().replace(/[…."«»“”]/g, "").replace(/^(e\.?g\.?|es\.?|ad esempio|for example|per esempio)\s+/, "").trim();
    for (const c of el.querySelectorAll("[placeholder]")) {
      if (!shown(c) || !c.placeholder.trim()) continue;
      const p = plain(c.placeholder);
      if (p.length < 3) continue;
      const ids = (c.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const hints = [...ids.map((id) => document.getElementById(id)), ...(c.closest("label")?.querySelectorAll(":scope > .hint") ?? [])].filter(shown).map((n) => n.textContent.toLowerCase());
      if (hints.some((t) => t.includes(p))) out.push(`hint repeats the placeholder «${c.placeholder}»: ${labelOf(c)}`);
    }
    return out;
  });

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
  if (view === id && (await page.locator(`.nav [data-view="${id}"]`).count())) return openPage(page, id);
  await page.goto(`/admin/#/${view}`);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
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

test.describe("the form pattern", () => {
  test.beforeEach(async ({ page }) => {
    await stubModels(page);
  });

  for (const width of WIDTHS) {
    test(`the model dialog, new and edited, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
      const saved = await (
        await page.request.post("/v1/admin/model-connections", {
          headers: auth(),
          data: { name: `Forms ${width}`, provider: "openai-compatible", baseUrl: "https://models.example.com/v1", model: "forms-model", apiKey: "sk-e2e-not-a-real-key-0123456789", aliases: ["forms"] },
        })
      ).json();
      try {
        await signIn(page);
        await openPage(page, "models");
        for (const open of [() => page.getByRole("button", { name: "Connect a model" }).click(), () => page.locator("main tr", { hasText: `Forms ${width}` }).getByRole("button", { name: "Edit" }).click()]) {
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
        for (const provider of ["openai", "ollama", "vllm", "other", "anthropic"]) {
          await dialog.getByLabel("Provider").selectOption(provider);
          expect(await audit(dialog), provider).toEqual([]);
        }
        // A label, a tick box's text and a note that wrap keep their «?» right after the last word: not at the far
        // edge, not alone on a line.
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
    await expect(dialog.locator(".fm-note")).toContainText("Processes the data outside the EU");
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
    // The currency stays in the field with a price of the person's: it is the model's list currency.
    await expect(dialog.locator(".fm-unit:visible")).toHaveText(["USD", "USD"]);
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

  test("a saved model without prices gets its list price, with its currency, as a new one", async ({ page }) => {
    const saved = await (
      await page.request.post("/v1/admin/model-connections", {
        headers: auth(),
        data: { name: "Forms no price", provider: "anthropic", model: "claude-haiku-5-5", apiKey: "sk-ant-e2e-not-a-real-key-0123456789", aliases: ["forms-price"] },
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
    } finally {
      await page.request.delete(`/v1/admin/model-connections/${saved.id}`, { headers: auth() });
    }
  });

  test("a field left wrong under Advanced settings opens it", async ({ page }) => {
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("API key").fill("sk-ant-e2e-not-a-real-key-0123456789");
    await unfold(dialog);
    await dialog.getByLabel("Name", { exact: true }).fill("");
    await dialog.locator("details.fm-more summary").click();
    await expect(dialog.locator("details.fm-more")).not.toHaveAttribute("open", "");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(dialog.locator("details.fm-more")).toHaveAttribute("open", "");
    await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  });
  for (const width of WIDTHS) {
    test(`every other dialog and form of the console at ${width} px`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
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

        // Forms on a page: Settings (with the vendor, the console's name and look), Team, Hours, Quick replies.
        await goTo(page, "settings");
        await holds(shownPage(page), "Settings", { folded: true });
        for (const view of ["team", "hours", "replies"]) {
          await goTo(page, view);
          await holds(shownPage(page), view);
        }
        // On a wide screen a card lays its fields out in columns: two fields side by side take two of them, each as
        // wide as the field alone before them (not half the card each).
        if (width >= 1600) {
          await goTo(page, "team");
          const widths = [];
          for (const name of ["Issuer URL", "Client id"]) widths.push((await shownPage(page).getByLabel(name, { exact: true }).boundingBox()).width);
          expect(Math.abs(widths[1] - widths[0]), `single sign-on fields ${widths.join(" / ")} px`).toBeLessThanOrEqual(2);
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
      test.setTimeout(150_000);
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
      const axe = width === 1366;
      const stamp = `${width}-${Date.now()}`;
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
        const rowButton = async (name, button) => {
          await goTo(page, "knowledge");
          await shownPage(page).locator("tr", { hasText: name }).getByRole("button", { name: button, exact: true }).click();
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
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
      await goTo(page, "account");
      await expect(shownPage(page).getByLabel("New password")).toBeVisible();
      // Its own cards: the name people see in replies is the Inbox's form.
      for (const card of await shownPage(page).locator(".card").filter({ hasNot: page.locator('[name="publicName"]') }).all()) await holds(card, `account at ${width}`);
    }
  });
});
