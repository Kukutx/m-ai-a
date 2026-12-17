// The form pattern of the classic console (docs/console-form-pattern.md), held on every dialog and form it is applied
// to: «Advanced settings» closed by default where a form has advanced fields; no empty cell in a row of two fields;
// the controls of one row share their top edge (±1 px) on a laptop (1366) and a wide screen (2576); «?» only right
// after the text it explains; no hint that repeats its control's placeholder. And the model dialog's defaults: the
// recommended model chosen, the name following the model until edited, the list price with its currency.
// No model is called: the server's model list and the connection test are answered here (page.route).
import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const WIDTHS = [1366, 2576];

/** What breaks the pattern in `root` (a dialog or a form), in words; an empty list when nothing does. */
const audit = (root) =>
  root.evaluate((el) => {
    const out = [];
    const shown = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
    const labelOf = (n) => (n.closest("label, fieldset, .fm-check")?.querySelector(".fm-label, .label-line, legend, .fm-check-text")?.textContent ?? n.getAttribute("name") ?? n.tagName).trim().slice(0, 50);
    const CONTROL = "input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea";
    // Rows of fields: every cell used, the controls level.
    for (const grid of el.querySelectorAll(".two, .fm-row")) {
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
    // «?»: right after the label, the tick box's text, the note's or the line's text; never at the far edge or on a row of its own.
    for (const q of el.querySelectorAll(".hint-more")) {
      if (!shown(q)) continue;
      const slot = q.parentElement;
      const where = labelOf(q);
      if (!slot.matches(".label-line, .fm-check-label, .fm-note-line, .help-block > .hint-line")) {
        out.push(`«?» outside its place: ${where} (in ${slot.className || slot.tagName})`);
        continue;
      }
      const before = q.previousElementSibling ?? null;
      const text = before ? [...before.getClientRects()].at(-1) : null;
      const r = q.getBoundingClientRect();
      if (text && (r.left - text.right > 12 || r.left < text.right - 2 || r.bottom < text.top || r.top > text.bottom)) out.push(`«?» away from its text: ${where} (${Math.round(r.left - text.right)} px)`);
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

/** «Advanced settings» of a form: there, closed. */
async function expectFolded(root) {
  const fold = root.locator("details.fm-more");
  await expect(fold, "a section «Advanced settings»").toHaveCount(1);
  await expect(fold).not.toHaveAttribute("open", "");
}

/** Opens «Advanced settings» in `root`, so its rows are measured too. */
const unfold = async (root) => {
  const fold = root.locator("details.fm-more");
  if ((await fold.count()) && (await fold.getAttribute("open")) === null) await fold.locator("summary").click();
};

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
});
