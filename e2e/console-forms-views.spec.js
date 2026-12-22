// The form pattern of the classic console (docs/console-form-pattern.md) on the widget and assistant editors, as in
// console-forms.spec.js: in every category the basics first and at most one «Advanced settings», closed, at its end; no
// empty cell in a row of two fields; the controls of one row level (±1 px) on a laptop (1366) and a wide screen (2576);
// «?» only right after the text it explains; no hint that repeats its control's placeholder; a field that may be left
// empty says «(optional)» in its label or its group's, and no placeholder repeats its label (e2e/form-audit.js). The widget list keeps each
// row's actions on one line at 1366 px, the id cut with an ellipsis and a button that copies it. On a phone with larger
// text the change note's label keeps one line, and after an answer the test chat's field and buttons are clear of the
// save bar. No paid model is called: the e2e server answers the test chat itself.
import { expect, openPage, seed, signIn, test } from "./helpers.js";
import { audit } from "./form-audit.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const WIDTHS = [1366, 2576];

const categories = (dialog) => dialog.getByRole("tablist", { name: "Settings categories" });

/**
 * Every category of the editor in `dialog`: at most one «Advanced settings», closed, with nothing after it; the pattern
 * holds as the category opens and with that section open.
 */
async function everyCategory(dialog, what) {
  const tabs = categories(dialog).getByRole("tab");
  const count = await tabs.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) {
    const tab = tabs.nth(i);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const name = `${what} › ${(await tab.innerText()).split("\n")[0].trim()}`;
    // The category on screen (its texts have tab panels of their own, per language).
    const panel = dialog.locator(".sf-panel:visible");
    // One disclosure style: every folded part is an fm-more; «Advanced settings» among them (a report or developer
    // notes folded in the same style are not settings).
    expect.soft(await panel.locator("details:not(.fm-more)").count(), `${name}: a fold in another style`).toBe(0);
    const folds = panel.locator("details.fm-more");
    const titles = await folds.evaluateAll((all) => all.map((d) => d.querySelector(":scope > summary")?.textContent.trim()));
    const n = titles.filter((t) => t === "Advanced settings").length;
    expect.soft(n, `${name}: one «Advanced settings» at most`).toBeLessThanOrEqual(1);
    if (n) {
      const settings = folds.nth(titles.indexOf("Advanced settings"));
      await expect.soft(settings, `${name}: «Advanced settings» closed`).not.toHaveAttribute("open", "");
      // The basics first: no control of the category comes after the folded section.
      const after = await settings.evaluate((fold) =>
        [...fold.closest("[role=tabpanel]").querySelectorAll("input, select, textarea, button")]
          .filter((c) => !fold.contains(c) && c.getClientRects().length && fold.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)
          .map((c) => c.name || c.textContent.trim() || c.tagName),
      );
      expect.soft(after, `${name}: nothing after «Advanced settings»`).toEqual([]);
    }
    expect.soft(await audit(panel), `${name}, as it opens`).toEqual([]);
    if (!titles.length) continue;
    // A fold shown only after a choice (hidden until then) cannot be opened, as in console-forms.spec.js.
    for (const fold of await panel.locator("details.fm-more:visible").all()) if ((await fold.getAttribute("open")) === null) await fold.locator("summary").click();
    expect.soft(await audit(panel), `${name}, with Advanced settings open`).toEqual([]);
  }
}

test.describe("the form pattern on the widget and assistant editors", () => {
  for (const width of WIDTHS) {
    test(`the widget editor, every category, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
      await signIn(page);
      // An assistant with a long name, for the preview's header below.
      const long = await (await page.request.post("/v1/admin/assistants", { headers: auth(), data: { name: "Ufficio per le relazioni con il pubblico e i servizi online" } })).json();
      try {
        await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
        const dialog = page.locator("dialog[open]");
        await expect(categories(dialog)).toBeVisible();
        await everyCategory(dialog, "widget");
        // The preview keeps to its column with that name, shown on up to two lines as the chat's own header shows it.
        await dialog.locator(".sf-nav [role=tab]").first().click();
        await dialog.getByLabel("Assistant", { exact: true }).selectOption(long.id);
        const aside = dialog.locator(".sf-aside");
        await expect(aside.locator(".wl-name")).toHaveText(/servizi online/);
        expect(await aside.evaluate((a) => a.scrollWidth - a.clientWidth), "the preview wider than its column").toBeLessThanOrEqual(0);
      } finally {
        await page.request.delete(`/v1/admin/assistants/${long.id}`, { headers: auth() });
      }
    });

    test(`the assistant editor, new and edited, every category, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
      await signIn(page);
      await openPage(page, "assistants");
      for (const [open, what] of [
        [() => page.getByRole("button", { name: "New assistant", exact: true }).first().click(), "new assistant"],
        [() => page.locator("main tr").getByRole("button", { name: "Edit" }).first().click(), "assistant"],
      ]) {
        await open();
        const dialog = page.locator("dialog[open]");
        await expect(categories(dialog)).toBeVisible();
        await everyCategory(dialog, what);
        await dialog.getByRole("button", { name: "Close" }).first().click();
        await expect(dialog).toHaveCount(0);
      }
    });
  }
});

// The fields that show only after a choice: optional ones say so, the ones a value is needed for are required while
// shown, and not while hidden (the browser could not point at them).
test("the widget editor's fields shown on a choice: «(optional)» or required while shown", async ({ page }) => {
  await signIn(page);
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  const dialog = page.locator("dialog[open]");
  const tab = (name) => categories(dialog).getByRole("tab", { name: new RegExp(`^${name}`) }).click();
  const panel = dialog.locator(".sf-panel:visible");
  const unfold = async () => {
    for (const fold of await panel.locator("details.fm-more:not([open])").all()) await fold.locator("summary").click();
  };
  await tab("General");
  await dialog.getByLabel("Who can use the assistant").selectOption("signed-in");
  expect(await audit(panel, { only: "fields" }), "General, signed in only").toEqual([]);
  await tab("Appearance");
  await unfold();
  const fontNames = dialog.getByLabel("Font names");
  await expect(fontNames).toBeHidden();
  expect(await fontNames.evaluate((i) => i.required)).toBe(false);
  await dialog.getByLabel("Font", { exact: true }).selectOption("custom");
  expect(await fontNames.evaluate((i) => i.required)).toBe(true);
  expect(await audit(panel, { only: "fields" }), "Appearance, a font of one's own").toEqual([]);
  await tab("Texts for visitors");
  await dialog.getByLabel("Ask visitors to confirm they have read the privacy notice").check();
  await dialog.getByRole("button", { name: "Add a language", exact: true }).click();
  await dialog.getByRole("button", { name: "Add link", exact: true }).click();
  const language = dialog.getByLabel("Language", { exact: true });
  expect(await language.evaluate((i) => i.required)).toBe(true);
  for (const name of ["Label", "Address"]) expect(await dialog.getByRole("textbox", { name, exact: true }).evaluate((i) => i.required), name).toBe(true);
  expect(await audit(panel, { only: "fields" }), "Texts, with a language and a link").toEqual([]);
  // Switched off, the language row is hidden and no longer required.
  await dialog.getByLabel("Ask visitors to confirm they have read the privacy notice").uncheck();
  expect(await language.evaluate((i) => i.required)).toBe(false);
});

// A widget may be saved without allowed websites (shown on no site): the editor says so under the field, in the
// warning colour, while the list is empty; with one site it says nothing. The list keeps its own mark in that column.
test("no allowed websites: a warning under the field; one site: none", async ({ page }) => {
  await signIn(page);
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
  const made = await (await page.request.post("/v1/admin/widgets", { headers: auth(), data: { name: "No sites widget", assistantId: assistant.id, allowedOrigins: [] } })).json();
  const id = made?.widget?.id ?? made?.id;
  try {
    await page.goto("/admin/#/widgets");
    await expect(page.locator(`tr[data-widget="${id}"]`).getByText("none (blocked everywhere)")).toBeVisible();
    await page.goto(`/admin/#/widgets?open=${id}`);
    const dialog = page.locator("dialog[open]");
    const sites = dialog.getByLabel("Allowed websites", { exact: true });
    const warning = dialog.locator(".fm-note", { hasText: "Without allowed websites the chat shows on no site." });
    await expect(sites).toHaveValue("");
    await expect(warning).toBeVisible();
    await expect(warning).toHaveClass(/\bwarn\b/);
    await sites.fill("https://www.example.org");
    await expect(warning).toBeHidden();
    await sites.fill("");
    await expect(warning).toBeVisible();
    // A widget with a site: no warning as it opens.
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toHaveCount(0);
    await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
    await expect(dialog.getByLabel("Allowed websites", { exact: true })).not.toHaveValue("");
    await expect(dialog.locator(".fm-note", { hasText: "Without allowed websites" })).toBeHidden();
  } finally {
    await page.request.delete(`/v1/admin/widgets/${id}`, { headers: auth() });
  }
});

// A new widget starts with this console's address, for the sample page: the editor says that the chat is not on the
// website yet. The field is not marked optional: empty, the chat shows nowhere.
test("a new widget's allowed websites: this console's address, and a line that the website's is still needed", async ({ page }) => {
  await signIn(page);
  await openPage(page, "widgets");
  await page.getByRole("button", { name: "New widget" }).click();
  const dialog = page.getByRole("dialog", { name: "New widget" });
  const sites = dialog.getByLabel("Allowed websites", { exact: true });
  const own = dialog.locator(".fm-note", { hasText: "Only this console's address is allowed: the chat shows on its sample page, not on your website. Add your website's address." });
  await expect(sites).toHaveValue(new URL(page.url()).origin);
  await expect(sites).toHaveAccessibleDescription(/^The chat shows only on these sites\. One address per line\./);
  await expect(own).toBeVisible();
  await sites.fill(`${new URL(page.url()).origin}\nhttps://www.example.org`);
  await expect(own).toBeHidden();
});

// In English and in Italian, whose labels are longer (the row wrapped there first).
const WORDS = {
  en: { more: /^More actions for/, test: "Try" },
  it: { more: /^Altre azioni per/, test: "Prova" },
};
for (const [lang, words] of Object.entries(WORDS))
test(`the widget list at 1366 px (${lang}): each row's actions on one line, the name without the technical id`, async ({ page, request }) => {
  const listed = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const [assistant] = Array.isArray(listed) ? listed : listed.items;
  const long = (
    await (
      await request.post("/v1/admin/widgets", { headers: auth(), data: { assistantId: assistant.id, name: "Portale dei servizi online con un nome lungo per la prova" } })
    ).json()
  ).widget;
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signIn(page, { lang });
    await openPage(page, "widgets");
    const rows = page.locator("main tr[data-widget]");
    await expect(rows).not.toHaveCount(0);
    for (const row of await rows.all()) {
      const id = await row.getAttribute("data-widget");
      // One line of actions: every visible control of the cell shares its top edge.
      const tops = await row.locator("td.row").evaluate((td) => [...new Set([...td.children].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().top)))]);
      expect(tops, `${id}: actions on one line`).toHaveLength(1);
      // The name column shows the name, not the technical id (it is in Embed, where the site's code uses it).
      await expect(row.locator("td").first()).not.toContainText(id);
      await expect(row.locator("td").first().getByRole("button")).toHaveCount(0);
    }
    // The test page is in the row's «⋯» menu.
    await page.locator(`main tr[data-widget="${long.id}"]`).getByRole("button", { name: words.more }).click();
    await expect(page.getByRole("menuitem", { name: words.test, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    await request.delete(`/v1/admin/widgets/${long.id}`, { headers: auth() });
  }
});

// A phone with larger text (390 px wide at 125 %), as in console-revisions.spec.js.
test.describe("the assistant editor on a phone with larger text", () => {
  test.use({ viewport: { width: 312, height: 675 } });

  test("the change note's label keeps one line; after an answer the test chat's field and buttons are above the save bar", async ({ page }) => {
    await signIn(page);
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await page.locator("main tr").getByRole("button", { name: "Edit" }).first().click();
    const dialog = page.locator("dialog[open]");
    const note = dialog.getByRole("textbox", { name: "Note (optional)", exact: true });
    await expect(note).toHaveAttribute("placeholder", "What changed and why");
    const label = dialog.locator(".sf-foot .fm-label", { hasText: "Note (optional)" });
    expect(await label.evaluate((el) => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
    const peek = dialog.getByRole("button", { name: "Try it", exact: true });
    if (await peek.isVisible()) await peek.click();
    const question = dialog.getByPlaceholder("Ask a question…");
    await question.fill("How do I add the assistant to my website?");
    await question.press("Enter");
    await expect(dialog.locator(".pv-log .bubble.ai").last()).not.toContainText("Thinking…");
    await expect(question).toBeFocused();
    // How far the field and its buttons reach under the save bar (0 or less: clear of it).
    const under = () =>
      dialog.evaluate((d) => {
        const bar = d.querySelector(".sf-foot").getBoundingClientRect().top;
        return Math.max(...[...d.querySelectorAll(".pv textarea, .pv button")].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect().bottom - bar));
      });
    await expect.poll(under).toBeLessThanOrEqual(0);
  });
});

/**
 * The options of every select of `dialog`'s categories that do not fit their select (the browser cuts them): text width
 * in the select's own font against the room left of its arrow. Folded parts are opened first. A select of names people
 * gave (`data-names`: assistants, sources) is not held to a width, as a name can be any length: it shows the chosen
 * name whole as its tip instead.
 */
async function cutOptions(dialog) {
  const out = [];
  const tabs = dialog.locator(".sf-nav [role=tab]");
  expect(await tabs.count()).toBeGreaterThan(1);
  for (let i = 0; i < (await tabs.count()); i++) {
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
    out.push(
      ...(await dialog.locator(".sf-panel:visible").evaluate(async (panel) => {
        panel.querySelectorAll("details").forEach((d) => (d.open = true));
        await document.fonts.ready;
        const ctx = document.createElement("canvas").getContext("2d");
        const found = [];
        for (const s of panel.querySelectorAll("select")) {
          if (!s.getClientRects().length) continue;
          const cs = getComputedStyle(s);
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          ctx.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
          // The arrow takes about 20 px at the end of a native select.
          const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20;
          const label = (s.labels?.[0]?.querySelector(".fm-name, .fm-label")?.textContent ?? s.getAttribute("aria-label") ?? s.name).trim();
          if (s.hasAttribute("data-names")) {
            s.dispatchEvent(new PointerEvent("pointerenter"));
            const chosen = s.selectedOptions[0]?.text ?? "";
            if (s.title !== chosen) found.push(`${label}: the tip is «${s.title}», not the chosen «${chosen}»`);
            continue;
          }
          for (const o of s.options) {
            const w = ctx.measureText(o.text).width;
            if (w > room) found.push(`${label}: «${o.text}» ${Math.round(w)} of ${Math.round(room)} px`);
          }
        }
        return found;
      })),
    );
  }
  return [...new Set(out)];
}

// Option names short enough to show whole, in Italian (longer than English), at 1366 px and on a phone with larger text;
// what an option means goes in the hint or behind the «?».
for (const size of [
  { name: "1366 px", width: 1366, height: 768 },
  { name: "a phone with larger text", width: 312, height: 675 },
])
  test(`every option of the widget and assistant editors' selects shows whole, at ${size.name}`, async ({ page, request }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    // A source with a long name, as people give them (and other tests leave for a while in the shared organization).
    const headers = { authorization: `Bearer ${seed().adminKey}` };
    const long = await request.post("/v1/admin/sources", {
      headers,
      data: { name: `Domande più cercate del portale dei servizi e2e ${Date.now()}`, type: "suggestions", url: "https://feed.example.invalid/most-searched", access: ["public"] },
    });
    expect(long.status(), await long.text()).toBe(201);
    const source = await long.json();
    try {
      await signIn(page, { lang: "it" });
      await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
      let dialog = page.locator("dialog[open]");
      await expect(dialog.locator(".sf-nav")).toBeVisible();
      expect.soft(await cutOptions(dialog), "widget editor").toEqual([]);
      await page.goto("/admin/#/assistants");
      await page.reload();
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      await page.locator("main tr").getByRole("button", { name: "Modifica" }).first().click();
      dialog = page.locator("dialog[open]");
      await expect(dialog.locator(".sf-nav")).toBeVisible();
      expect.soft(await cutOptions(dialog), "assistant editor").toEqual([]);
    } finally {
      await request.delete(`/v1/admin/sources/${source.id}`, { headers });
    }
  });

// In a narrow card (768 and 1024 px) a row shows its main action and «⋯» with the rest, safe first, destructive last
// (GitHub, Linear); the wide set is out of the accessibility tree and the tab order (display:none).
for (const width of [1024, 768])
  test(`the widget and assistant lists at ${width} px: Edit and «⋯» on one line, the other actions in the menu`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    await page.goto("/admin/#/widgets");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    for (const [view, more, safe, risky] of [
      ["widgets", ["Embed", "Pause", "Resume"], ["Embed", "Try", /^(Pause|Resume)$/], ["Rotate secret", "Delete"]],
      ["assistants", ["History", "Delete"], ["History"], ["Delete"]],
    ]) {
      await page.goto(`/admin/#/${view}`);
      await expect(page.locator(`section.page:not(.pending)[data-route^="#/${view}"] .loading`)).toHaveCount(0);
      const rows = page.locator("main tbody tr");
      await expect(rows).not.toHaveCount(0);
      for (const row of await rows.all()) {
        const cell = row.locator("td.row");
        const tops = await cell.evaluate((td) => [...new Set([...td.children].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().top)))]);
        expect(tops, `${view}: actions on one line`).toHaveLength(1);
        await expect(cell.getByRole("button", { name: /^(Edit|View)$/ })).toBeVisible();
        for (const name of more) await expect(cell.getByRole("button", { name, exact: true }), `${view}: ${name} only in «⋯»`).toHaveCount(0);
        const trigger = cell.getByRole("button", { name: /^More actions for/ });
        await expect(trigger).toHaveCount(1);
        await trigger.click();
        // The menu this «⋯» opened, once open (allInnerTexts does not wait).
        const menu = page.locator(".row-menu:popover-open");
        await expect(menu).toHaveCount(1);
        await expect(menu.getByRole("menuitem").first()).toBeVisible();
        const texts = await menu.getByRole("menuitem").allInnerTexts();
        // The safe ones first, then the destructive ones (Delete only for an Owner) after a line.
        expect(texts.slice(0, safe.length).map((t, i) => (safe[i] instanceof RegExp ? safe[i].test(t) : t === safe[i]))).toEqual(safe.map(() => true));
        const rest = texts.slice(safe.length);
        expect(rest.every((t) => risky.includes(t)), `${view}: ${texts.join(", ")}`).toBe(true);
        await expect(menu.getByRole("separator")).toHaveCount(rest.length ? 1 : 0);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      }
    }
  });

// Sentences a visitor reads (the disclaimer, the refusal) are typed on two lines, so a new assistant's default text is
// read whole, not cut at the end of a one-line field; on a phone with larger text as well.
for (const [width, height, text] of [[1366, 768, 1], [390, 844, 1.25]]) {
  test(`a new assistant's disclaimer and refusal are read whole at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
    await signIn(page);
    // By address: on a phone the menu is in its drawer.
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/assistants/);
    await page.locator("section.page:not(.pending) .content .btn.primary").first().click();
    const dialog = page.getByRole("dialog", { name: "New assistant" });
    const tab = (name) => categories(dialog).getByRole("tab", { name: new RegExp(`^${name}`) }).click();
    for (const [category, label] of [["Texts for visitors", "Disclaimer"], ["Guardrails", "Refusal message"]]) {
      await tab(category);
      const box = dialog.getByLabel(new RegExp(`^${label}`)).first();
      await expect(box).toBeVisible();
      const m = await box.evaluate((el) => ({ tag: el.tagName, filled: el.value.length > 0, cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 }));
      expect(m, `${label}`).toEqual({ tag: "TEXTAREA", filled: true, cut: false });
    }
  });
}
