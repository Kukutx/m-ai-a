// The form pattern of the classic console (docs/console-form-pattern.md) on the widget and assistant editors, as in
// console-forms.spec.js: in every category the basics first and at most one «Advanced settings», closed, at its end; no
// empty cell in a row of two fields; the controls of one row level (±1 px) on a laptop (1366) and a wide screen (2576);
// «?» only right after the text it explains; no hint that repeats its control's placeholder; a field that may be left
// empty says «(optional)» in its label or its group's, and no placeholder repeats its label (e2e/form-audit.js); the same
// on a phone with larger text, in Italian. The lists keep each row's actions on one line. On a phone with larger text the
// change note's label keeps one line, and after an answer the test chat's field and buttons are clear of the save bar.
// The checks of the look review of 1.0.56 follow at the end. No paid model is called: the e2e server answers the test
// chat itself.
import { allowConsoleError, expect, openCategory, openPage, seed, showCategories, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";
import { audit } from "./form-audit.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const SIZES = [
  { name: "1366 px", width: 1366, height: 768 },
  { name: "2576 px", width: 2576, height: 1440 },
  // A phone with larger text (390 px at 125 %), in Italian, whose words are longer.
  { name: "a phone with larger text, in Italian", width: 312, height: 675, lang: "it" },
];
/** The words the walk through the editors looks for, by the console's language. */
const UI = {
  en: { advanced: "Advanced settings", newAssistant: "New assistant", edit: "Edit", close: "Close", assistant: "Assistant" },
  it: { advanced: "Impostazioni avanzate", newAssistant: "Nuovo assistente", edit: "Modifica", close: "Chiudi", assistant: "Assistente" },
};

/** The editor is open: its categories are there, on a phone behind their button. */
const categoriesReady = (dialog) => expect(dialog.locator(".sf-side")).toBeVisible();

/**
 * Every category of the editor in `dialog`: at most one «Advanced settings», closed, with nothing after it; the pattern
 * holds as the category opens and with that section open.
 */
async function everyCategory(dialog, what, lang = "en") {
  const advanced = UI[lang].advanced;
  const tabs = dialog.locator(".sf-nav [role=tab]");
  const count = await tabs.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) {
    const tab = tabs.nth(i);
    await showCategories(dialog);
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
    const n = titles.filter((t) => t === advanced).length;
    expect.soft(n, `${name}: one «Advanced settings» at most`).toBeLessThanOrEqual(1);
    if (n) {
      const settings = folds.nth(titles.indexOf(advanced));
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
  for (const { name: size, width, height, lang = "en" } of SIZES) {
    const words = UI[lang];
    test(`the widget editor, every category, at ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, { lang });
      // An assistant with a long name, for the preview's header below.
      const long = await (await page.request.post("/v1/admin/assistants", { headers: auth(), data: { name: "Ufficio per le relazioni con il pubblico e i servizi online" } })).json();
      try {
        await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
        const dialog = page.locator("dialog[open]");
        await categoriesReady(dialog);
        await everyCategory(dialog, "widget", lang);
        // The preview keeps to its column with that name, shown on up to two lines as the chat's own header shows it.
        await showCategories(dialog);
        await dialog.locator(".sf-nav [role=tab]").first().click();
        await dialog.getByLabel(words.assistant, { exact: true }).selectOption(long.id);
        const aside = dialog.locator(".sf-aside");
        await expect(aside.locator(".wl-name")).toHaveText(/servizi online/);
        expect(await aside.evaluate((a) => a.scrollWidth - a.clientWidth), "the preview wider than its column").toBeLessThanOrEqual(0);
      } finally {
        await page.request.delete(`/v1/admin/assistants/${long.id}`, { headers: auth() });
      }
    });

    test(`the assistant editor, new and edited, every category, at ${size}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, { lang });
      // By address: on a phone the menu is in its drawer.
      await page.goto("/admin/#/assistants");
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      for (const [open, what] of [
        [() => page.locator("section.page:not(.pending) .content").getByRole("button", { name: words.newAssistant, exact: true }).first().click(), "new assistant"],
        [async () => (await openRow(page.locator("main tbody tr").first())).getByRole("button", { name: words.edit }).click(), "assistant"],
      ]) {
        await open();
        const dialog = page.locator("dialog[open]");
        await categoriesReady(dialog);
        await everyCategory(dialog, what, lang);
        await dialog.getByRole("button", { name: words.close }).first().click();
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
  const tab = (name) => openCategoryIn(dialog, name);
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
  it: { more: /^Altre azioni per/, test: "Apri la prova" },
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

// The change note in the save bar: its label says what it is for, with no hint or placeholder, on one line from a tablet
// up, and the box keeps its width beside Save (a hint widened the label's column and narrowed the box).
for (const [width, height] of [
  [768, 1024],
  [1366, 768],
]) {
  test(`the change note's label is on one line and its box wide at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await page.locator("main tr").getByRole("button", { name: "Edit" }).first().click();
    const dialog = page.locator("dialog[open]");
    const note = dialog.getByRole("textbox", { name: "Note for the history (optional)", exact: true });
    await expect(note).not.toHaveAttribute("placeholder");
    await expect(note).toHaveAccessibleDescription("");
    const label = dialog.locator(".sf-foot .fm-label", { hasText: "Note for the history (optional)" });
    const name = label.locator(".fm-name, span").first();
    expect(await name.evaluate((el) => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
    expect((await note.boundingBox()).width).toBeGreaterThanOrEqual(300);
  });
}

// On a phone the label has the footer's width to itself, the box and Save share the row under it.
test("on a phone the change note's label is on one line, its box beside Save", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await signIn(page, { lang: "it" });
  await page.goto("/admin/#/assistants");
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await openRow(page.locator("main tbody tr").first());
  await page.locator("main tr").getByRole("button", { name: "Modifica" }).first().click();
  const foot = page.locator("dialog[open] .sf-foot");
  const note = foot.getByRole("textbox", { name: "Nota per la cronologia (facoltativa)", exact: true });
  const [label, box, save, all] = [await foot.locator(".fm-label").boundingBox(), await note.boundingBox(), await foot.locator("button[type=submit]").boundingBox(), await foot.boundingBox()];
  expect(label.height).toBeLessThan(28);
  expect(Math.abs(box.y + box.height - save.y - save.height)).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(140);
  expect(box.y).toBeGreaterThanOrEqual(label.y + label.height);
  expect(all.height).toBeLessThan(110);
  await foot.locator(".fm-label").click();
  await expect(note).toBeFocused();
});

// With a mouse, whose dialogs open in their first field (on a touch screen: dialog-start-phone.spec.js).
test("a widget and an assistant with a long name open on its start, and what is typed goes on at its end", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  const name = `Citizens' desk of the seaside town, opening hours and appointments ${Date.now() % 100000}`;
  const make = async (path, data) => {
    const r = await request.post(`/v1/admin/${path}`, { headers: auth(), data });
    expect(r.ok(), await r.text()).toBe(true);
    const body = await r.json();
    return body.widget ?? body;
  };
  const a = await make("assistants", { name });
  const w = await make("widgets", { assistantId: a.id, name, allowedOrigins: [] });
  try {
    await signIn(page);
    for (const [view, id] of [
      ["widgets", w.id],
      ["assistants", a.id],
    ]) {
      await page.goto(`/admin/#/${view}?open=${id}`);
      const field = page.locator("dialog[open]").getByRole("textbox", { name: "Name", exact: true });
      await expect(field).toBeFocused();
      // Longer than its field, so its start is something to see; and it stays there once drawn.
      expect(await field.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(true);
      expect(await field.evaluate((el) => new Promise((seen) => requestAnimationFrame(() => requestAnimationFrame(() => seen(el.scrollLeft)))))).toBe(0);
      await page.keyboard.type(" b");
      await expect(field).toHaveValue(`${name} b`);
      expect(await field.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await field.fill(name);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  } finally {
    await request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
    await request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

// A phone with larger text (390 px wide at 125 %), as in console-revisions.spec.js.
test.describe("the assistant editor on a phone with larger text", () => {
  test.use({ viewport: { width: 312, height: 675 } });

  test("after an answer the test chat's field and buttons are above the save bar", async ({ page }) => {
    await signIn(page);
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await openRow(page.locator("main tbody tr").first());
    await page.locator("main tr").getByRole("button", { name: "Edit" }).first().click();
    const dialog = page.locator("dialog[open]");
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
    await showCategories(dialog);
    await tabs.nth(i).click();
    await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
    out.push(
      ...(await dialog.locator(".sf-panel:visible").evaluate(async (panel) => {
        panel.querySelectorAll("details").forEach((d) => (d.open = true));
        await document.fonts.ready;
        const ctx = document.createElement("canvas").getContext("2d");
        const found = [];
        for (const s of panel.querySelectorAll("select")) {
          // The time zones are the browser's own names (lib/timezones.js), not words to shorten.
          if (!s.getClientRects().length || s.name === "style.timeZone") continue;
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
      await categoriesReady(dialog);
      expect.soft(await cutOptions(dialog), "widget editor").toEqual([]);
      await page.goto("/admin/#/assistants");
      await page.reload();
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      await openRow(page.locator("main tbody tr").first());
      await page.locator("main tr").getByRole("button", { name: "Modifica" }).first().click();
      dialog = page.locator("dialog[open]");
      await categoriesReady(dialog);
      expect.soft(await cutOptions(dialog), "assistant editor").toEqual([]);
    } finally {
      await request.delete(`/v1/admin/sources/${source.id}`, { headers });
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
    const tab = (name) => openCategoryIn(dialog, name);
    for (const [category, label] of [["Texts for visitors", "Disclaimer"], ["Guardrails", "Refusal message"]]) {
      await tab(category);
      const box = dialog.getByLabel(new RegExp(`^${label}`)).first();
      await expect(box).toBeVisible();
      const m = await box.evaluate((el) => ({ tag: el.tagName, filled: el.value.length > 0, cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 }));
      expect(m, `${label}`).toEqual({ tag: "TEXTAREA", filled: true, cut: false });
    }
  });
}

// ---- The look review of the widget and assistant editors and their lists (1.0.56) ----

/** A phone with larger text: 390 px wide at 125 % lays out 312 px, as in console-revisions.spec.js. */
const PHONE = { width: 312, height: 675 };
/** An item made through the API for one test, removed after it. */
async function made(request, path, data) {
  const r = await request.post(`/v1/admin/${path}`, { headers: auth(), data });
  expect(r.ok(), await r.text()).toBe(true);
  const body = await r.json();
  return body.widget ?? body;
}
const removed = (request, path) => request.delete(`/v1/admin/${path}`, { headers: auth() });
/**
 * An assistant of the test's own, for widgets it makes: none is left on the demo assistant if the test stops, whose
 * readiness check other tests read (console.spec). `done()` removes the widgets and then it.
 */
async function ownAssistant(request) {
  const a = await made(request, "assistants", { name: `Widget e2e ${Date.now() % 100000}` });
  const widgets = [];
  return {
    id: a.id,
    widget: async (data) => {
      const w = await made(request, "widgets", { assistantId: a.id, allowedOrigins: ["https://example.org"], ...data });
      widgets.push(w.id);
      return w;
    },
    done: async () => {
      for (const id of widgets) await removed(request, `widgets/${id}`);
      await removed(request, `assistants/${a.id}`);
    },
  };
}
/** An assistant of the organization, for a widget a test makes. */
async function anyAssistant(request) {
  const listed = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  return (Array.isArray(listed) ? listed : listed.items)[0];
}

/**
 * The fields of the first start-screen link and of the first acknowledgement row as a person finds them: each named by a
 * text in view, its own label or its column's heading right above it, shown whole; no field past its box.
 */
function namesInView(panel) {
  return panel.evaluate((root) => {
    const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const box = (el) => el.getBoundingClientRect();
    const textWidth = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().width;
    };
    const names = [];
    const problems = [];
    for (const row of [root.querySelector(".link-row:not(.link-head)"), root.querySelector(".ack-row")].filter(Boolean)) {
      const edge = box(row.closest("fieldset") ?? row.parentElement);
      for (const c of row.querySelectorAll("input, select, textarea")) {
        if (!shown(c)) continue;
        const r = box(c);
        if (r.left < edge.left - 1 || r.right > edge.right + 1) problems.push(`${c.placeholder || c.tagName}: past its box`);
        const own = [...(c.labels ?? [])].find(shown);
        const head = [...root.querySelectorAll(".link-head > *")]
          .filter(shown)
          .filter((x) => box(x).bottom <= r.top + 1 && Math.min(box(x).right, r.right) - Math.max(box(x).left, r.left) > r.width / 2)
          .at(-1);
        const name = own ?? head;
        if (!name) {
          problems.push(`${c.placeholder || c.tagName}: no name in view`);
          continue;
        }
        if (textWidth(name) > box(name).width + 1) problems.push(`«${name.textContent.trim()}»: cut, or over its neighbour`);
        names.push(name.textContent.trim());
      }
    }
    return { names, problems };
  });
}

// Each start-screen link and acknowledgement row names its fields where they are: under column headings where the
// editor is wide, a label over each field where it is narrow (GOV.UK's «add another»); nothing cut (#260, point 1).
for (const [name, size] of [
  ["a phone with larger text", PHONE],
  ["an upright iPad", { width: 768, height: 1024 }],
  ["an iPad on its side", { width: 1024, height: 768 }],
  ["1366 px", { width: 1366, height: 768 }],
  ["1920 px", { width: 1920, height: 1080 }],
])
  test(`each start-screen link and acknowledgement row names its fields in view, at ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
    const dialog = page.locator("dialog[open]");
    await openCategory(page, "Texts for visitors");
    await dialog.getByLabel("Ask visitors to confirm they have read the privacy notice").check();
    await dialog.getByRole("button", { name: "Add a language", exact: true }).click();
    await dialog.getByRole("button", { name: "Add link", exact: true }).click();
    const panel = dialog.locator(".sf-panel:visible");
    const seen = await namesInView(panel);
    expect(seen.problems).toEqual([]);
    expect(seen.names).toEqual(["Label", "Address", "Short description (optional)", "Icon", "Language", "Text (optional)"]);
    expect(await audit(panel, { only: "fields" })).toEqual([]);
    // Four in a line only where each text field has 200 px; two a line, «×» at the end of the first, only where each keeps
    // 195 px («Prenota un appuntamento» whole: an upright iPad has one a line); otherwise one a line.
    // Everywhere «×» stands level with the Label's box, and the Label's name sits just over its box.
    const link = await panel.locator(".link-row:not(.link-head)").first().evaluate((row) => {
      const at = (sel) => row.querySelector(sel).querySelector("input, select").getBoundingClientRect();
      const [label, url, desc, icon] = [".link-label", ".link-url", ".link-desc", ".link-icon"].map(at);
      const remove = row.querySelector(".link-remove button").getBoundingClientRect();
      const name = row.querySelector(".link-label .link-cell-name").getBoundingClientRect();
      return { one: Math.round(label.top) === Math.round(desc.top), narrowest: Math.round(Math.min(label.width, url.width, desc.width)), lines: [label, url, desc, icon].map((r) => Math.round(r.top)), removeTop: remove.top, labelTop: label.top, nameGap: name.height ? label.top - name.bottom : 0 };
    });
    expect(Math.abs(link.removeTop - link.labelTop), "«×» level with the Label's box").toBeLessThanOrEqual(1);
    expect(link.nameGap, "the Label's name just over its box").toBeLessThanOrEqual(8);
    if (link.one) expect(link.narrowest, "a text field of a link in one line").toBeGreaterThanOrEqual(200);
    else if (link.lines[0] === link.lines[1]) {
      expect(link.narrowest, "a text field of a link two a line").toBeGreaterThanOrEqual(195);
      expect(link.lines[2]).toBe(link.lines[3]);
      expect(link.lines[2]).toBeGreaterThan(link.lines[0]);
    } else for (let i = 1; i < 4; i++) expect(link.lines[i], "one field a line").toBeGreaterThan(link.lines[i - 1]);
  });

// «What visitors see now»: its marks wrap inside a phone's width, in Italian, whose words are longer (#260, point 2).
test("the marks of «What visitors see now» stay inside a phone's width", async ({ page, request }) => {
  await page.setViewportSize(PHONE);
  const a = await made(request, "assistants", { name: `Segni e2e ${Date.now() % 100000}`, suggestions: ["Come pago la tassa sui rifiuti?"] });
  try {
    await signIn(page, { lang: "it" });
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await (await openRow(page.locator("main tr", { hasText: a.name }))).getByRole("button", { name: "Modifica" }).click();
    const dialog = page.locator("dialog[open]");
    await openCategoryIn(dialog, "Testi per i visitatori");
    const seen = dialog.locator("details", { has: page.locator(":scope > summary", { hasText: "Cosa vedono ora i visitatori" }) });
    await seen.locator(":scope > summary").click();
    // On a phone a row opens with a tap: which mark its head says already depends on whether the check has ended.
    await openRow(seen.locator("tbody tr").first());
    await expect(seen.locator(".sugg-marks .badge").filter({ visible: true }).first()).toBeVisible();
    // Against the dialog's edge and the screen's, whichever is nearer: the part itself may be what grew too wide.
    const past = await seen.evaluate((d) => {
      const edge = Math.min(d.closest("dialog").getBoundingClientRect().right, document.documentElement.clientWidth);
      const wide = [...d.querySelectorAll("*")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > edge + 1);
      const scrolled = [];
      for (let el = d; el && el.tagName !== "DIALOG"; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1) scrolled.push(el.className || el.tagName);
      return [...wide.map((el) => `${el.tagName.toLowerCase()} «${el.textContent.trim().slice(0, 40)}»`), ...scrolled.map((c) => `scrolls sideways: ${c}`)];
    });
    expect(past).toEqual([]);
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// What an option means follows the option chosen (#260, point 6).
test("the hints of «Who can use the assistant» and «Font» describe the option chosen", async ({ page }) => {
  await signIn(page);
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  const dialog = page.locator("dialog[open]");
  await openCategory(page, "General");
  const access = dialog.getByLabel("Who can use the assistant", { exact: true });
  await access.selectOption("everyone");
  await expect(access).toHaveAccessibleDescription("Anyone on the allowed websites can ask.");
  await access.selectOption("signed-in");
  await expect(access).toHaveAccessibleDescription("Visitors who are not signed in see a button to sign in instead.");
  await openCategory(page, "Appearance");
  for (const fold of await dialog.locator(".sf-panel:visible details.fm-more:not([open]) > summary").all()) await fold.click();
  const font = dialog.getByLabel("Font", { exact: true });
  for (const [value, says] of [
    ["", "The font of the style chosen."],
    ["site", "The font of the page the chat is on."],
    ["system", "The font of the visitor's device."],
    ["custom", "The fonts named below, which the site loads."],
  ]) {
    await font.selectOption(value);
    await expect(font, value || "as in the style").toHaveAccessibleDescription(says);
  }
});

// The assistant's settings left to the server say what that is now, its time zone is picked from a list, and a source's
// access reads in the console's words (#260, points 6 and «also seen»).
test("the assistant editor: the server's quote floor named, the time zone from a list, a source's access in words", async ({ page, request }) => {
  const source = await made(request, "sources", { name: `Pubblica e2e ${Date.now() % 100000}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr").getByRole("button", { name: "Edit" }).first().click();
    const dialog = page.locator("dialog[open]");
    // The option is short, to show whole on a phone; the hint says what the server's floor is now (the e2e server's
    // default, 0.25: Lenient) and that the assistant follows it. Another choice: what the floor does.
    const floor = dialog.locator('select[name="style.quotesMinRelevance"]');
    await expect(floor.locator('option[value=""]')).toHaveText("Server setting");
    await expect(floor).toHaveAccessibleDescription(/^The server's setting, now Lenient: if it changes, this assistant follows it\./);
    // In Knowledge, under «Advanced settings», folded while it is the server's setting.
    await openCategory(page, "Knowledge");
    await dialog.locator("summary:visible", { hasText: "Advanced settings" }).click();
    await floor.selectOption("0.5");
    await expect(floor).toHaveAccessibleDescription(/^How closely a passage must match the question to be quoted\./);
    const zone = dialog.locator('[name="style.timeZone"]');
    expect(await zone.evaluate((el) => el.tagName)).toBe("SELECT");
    await expect(zone.locator('option[value=""]')).toHaveText("The visitor's time zone");
    await expect(zone.locator('option[value="Europe/Rome"]')).toHaveText(/^Europe\/Rome \(UTC[+−-]\d{1,2}(:\d\d)?\)$/);
    await openCategory(page, "Knowledge");
    const row = dialog.locator("label.check", { hasText: source.name });
    await expect(row.locator(".badge")).toHaveText("Everyone");
  } finally {
    await removed(request, `sources/${source.id}`);
  }
});

// Italian words of the review (#260, point 8): the icon's default, the masking tick in its neighbours' verb form.
test("Italian: the masking tick «Oscura i dati personali», the link icon's default «Predefinita»", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await page.goto("/admin/#/assistants");
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await page.locator("main tr").getByRole("button", { name: "Modifica" }).first().click();
  let dialog = page.locator("dialog[open]");
  await openCategoryIn(dialog, "Risposte");
  await expect(dialog.getByRole("checkbox", { name: "Oscura i dati personali", exact: true })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Chiudi" }).first().click();
  await expect(dialog).toHaveCount(0);
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  dialog = page.locator("dialog[open]");
  await openCategoryIn(dialog, "Testi per i visitatori");
  await dialog.getByRole("button", { name: "Aggiungi link", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Icona", exact: true }).last().locator("option").first()).toHaveText("Predefinita");
});

// «(z-index)» never breaks at its hyphen («also seen» in #260): the term stays on one line whatever room its label has,
// in Italian, whose labels are longer; each label is narrowed step by step in the page.
test("«(z-index)» never breaks at its hyphen, whatever the room of its label", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  const dialog = page.locator("dialog[open]");
  await openCategoryIn(dialog, "Pulsante e invito");
  const seen = await dialog.locator(".sf-panel:visible").evaluate((root) => {
    root.querySelectorAll("details").forEach((d) => (d.open = true));
    /** On how many lines the term lies. */
    const lines = (label) => {
      const at = label.textContent.indexOf("(z-index)");
      const range = document.createRange();
      const walk = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      let pos = 0;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (at >= pos && at < pos + n.data.length) range.setStart(n, at - pos);
        if (at + 9 <= pos + n.data.length) {
          range.setEnd(n, at + 9 - pos);
          break;
        }
        pos += n.data.length;
      }
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    };
    const labels = [...root.querySelectorAll(".fm-label")].filter((l) => l.textContent.includes("(z-index)") && l.getClientRects().length);
    const broken = [];
    for (const label of labels) {
      for (let w = 600; w >= 60; w -= 2) {
        label.style.width = `${w}px`;
        if (lines(label) !== 1) {
          broken.push(`«${label.textContent.trim().split("(z-index)")[0].trim()}» at ${w} px`);
          break;
        }
      }
      label.style.width = "";
    }
    return { labels: labels.length, broken };
  });
  expect(seen.labels).toBe(2);
  expect(seen.broken).toEqual([]);
});

// A save is said once: the readiness check that opens after it says it in its first line, so no toast lies over its list; where no
// such window opens, the toast says it. Each in a browser of its own, as the check opens once for the same items.
const CHECK = /^Readiness check/;
/** Every toast shown in the page from now on, also one gone again. */
const toasts = (page) =>
  page.evaluate(() => {
    window.toasts = [];
    const look = () => {
      const text = document.querySelector(".toast-host:popover-open .toast-text")?.textContent;
      if (text && window.toasts.at(-1) !== text) window.toasts.push(text);
    };
    new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  });
const saidSoFar = (page) => page.evaluate(() => window.toasts);
/** The check's first line: what was saved and when, with a tick, in the ink of a title; then why the list is there. */
async function saidFirst(check, said, why) {
  const line = check.locator(".dlg-body p").first();
  await expect(line).toHaveText(said);
  const [ink, muted] = await Promise.all([line, check.locator(".dlg-body p").nth(1)].map((p) => p.evaluate((el) => (({ color, fontWeight }) => ({ color, fontWeight }))(getComputedStyle(el)))));
  expect(ink.fontWeight).toBe("600");
  expect(ink.color).toBe(await check.getByRole("heading").first().evaluate((el) => getComputedStyle(el).color));
  expect(ink.color).not.toBe(muted.color);
  expect((await line.locator(".toast-mark").boundingBox()).width).toBeGreaterThan(10);
  await expect(check.locator(".dlg-body p").nth(1)).toHaveText(why);
}
// On a phone the categories are a menu under one button, as the Inbox's views (1.0.57): a row of them showed two of six.
// The button says the category shown and the worst mark of any other; a refused save opens the right one by itself.
test("the editor's categories on a phone: one button with the category's name, a menu for finger, keyboard and screen reader, and the marks of all", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, { lang: "it" });
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  const dialog = page.locator("dialog[open]");
  const nav = dialog.locator(".sf-nav");
  const pick = dialog.getByRole("button", { name: /^Generale/ });
  await expect(pick).toHaveAttribute("title", "Categorie delle impostazioni");
  await expect(pick).toHaveAttribute("aria-expanded", "false");
  await expect(nav).toBeHidden();
  expect((await pick.boundingBox()).height).toBeGreaterThanOrEqual(44);
  // One thing scrolls, the window's body, up and down: the row of categories and the bar around it had a scroll bar each.
  const scrollers = await dialog.evaluate((d) => [d, ...d.querySelectorAll("*")].filter((el) => el.checkVisibility() && !el.matches("textarea, input, select, pre, .sf-aside *") && (["overflowX", "overflowY"].some((o, i) => /auto|scroll/.test(getComputedStyle(el)[o]) && (i ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1)))).map((el) => el.className));
  expect(scrollers).toEqual(["dlg-body"]);
  // With a finger: every category in sight, whole, on 44 px, inside the screen; a choice closes the menu.
  await pick.click();
  await expect(pick).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("tab", { selected: true })).toBeFocused();
  const box = await nav.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(352);
  expect(box.y + box.height).toBeLessThanOrEqual(792);
  const tabs = await nav.getByRole("tab").evaluateAll((all) => all.map((t) => ({ height: t.getBoundingClientRect().height, cut: t.scrollWidth > t.clientWidth + 1 })));
  expect(tabs.length).toBeGreaterThan(5);
  expect(tabs.filter((t) => t.height < 44 || t.cut)).toEqual([]);
  expect(await nav.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  // A category opens at its title, also from the end of the one before.
  await page.keyboard.press("Escape");
  await expect(nav).toBeHidden();
  await expect(pick).toBeFocused();
  await expect(dialog).toHaveCount(1);
  await dialog.locator(".dlg-body").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await openCategoryIn(dialog, "Aspetto");
  await expect(nav).toBeHidden();
  const button = dialog.locator(".sf-pick");
  await expect(button).toHaveText("Aspetto");
  await expect(button).toBeFocused();
  // The button names it (1.0.58): its heading is for screen readers, and its first line is in sight.
  await expect(dialog.getByRole("heading", { level: 3, name: "Aspetto", exact: true })).toHaveCount(1);
  await expect(dialog.locator(".sf-panel:visible .sf-head > p")).toBeInViewport({ ratio: 1 });
  // With the keyboard: Enter opens it on the chosen one, the arrows and End move and choose, Escape goes back.
  await page.keyboard.press("Enter");
  await expect(nav.getByRole("tab", { selected: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(nav.getByRole("tab", { selected: true })).toHaveText(/^Codice di incorporamento/);
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await expect(button).toHaveText("Generale");
  await expect(button).toBeFocused();
  // A change in a category stays said on the closed button from any other, by sight and by name.
  await dialog.locator('.sf-panel:visible input[name="name"]').fill("");
  await expect(button).toHaveAccessibleName(/^Generale ?, modificata[^:]*$/);
  await openCategoryIn(dialog, "Aspetto");
  // Beside the name of the category it is about, not as the mark of the one on screen.
  await expect(button.locator(".sf-pick-others")).toHaveText("Non salvato: Generale");
  await expect(button).toHaveAccessibleName(/^Aspetto.*Generale: modificata/);
  // A refused save opens the category of the value to correct and marks it.
  await dialog.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(button).toHaveText(/^Generale/);
  await expect(dialog.locator('input[name="name"]')).toBeFocused();
  await expect(button.locator(".sf-mark")).toHaveText("!");
  await openCategoryIn(dialog, "Aspetto");
  await expect(button.locator(".sf-pick-others")).toHaveText("Da correggere: Generale");
  await expect(button).toHaveAccessibleName(/^Aspetto.*Generale: /);
  // On a wide window the same categories are the column again, and nothing of the menu is left.
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(button).toHaveCount(0);
  await expect(nav).toBeVisible();
  expect(await nav.evaluate((el) => [el.popover, el.getAttribute("style")])).toEqual([null, null]);
});

/** Chooses a category as a person does: from its button on a phone, else in the column. */
async function openCategoryIn(dialog, name) {
  await showCategories(dialog);
  await dialog.locator(".sf-nav").getByRole("tab", { name: new RegExp(`^${name}`) }).click();
}

// «Privacy e funzioni» and the confirmation's «Chiedila anche prima di»: each switch says what it does, the section once
// reminds to write what is turned on in the privacy notice, and nothing sends the administrator to the data protection
// officer to decide (the line about minors in the confirmation's texts stays).
test("the widget's privacy choices say what they do and remind once of the privacy notice", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await page.goto(`/admin/#/widgets?open=${seed().widgetId}`);
  const dialog = page.locator("dialog[open]");
  await openCategoryIn(dialog, "Privacy e funzioni");
  const privacy = dialog.locator(".sf-panel:visible");
  await expect(privacy.locator(".sf-head")).toContainText("Ricordati di indicare nell'informativa privacy quello che attivi qui.");
  await expect(privacy.getByText("Ricordati di indicare nell'informativa", { exact: false })).toHaveCount(1);
  // The one fact of voice input that the privacy notice needs is in sight, not only behind «?».
  await expect(privacy.getByText("Chrome ed Edge inviano l'audio al loro produttore per riconoscerlo.", { exact: true })).toBeVisible();
  await expect(privacy.getByText("Il visitatore può inviare file all'operatore che segue la conversazione.", { exact: true })).toBeVisible();
  await expect(privacy.getByText("Quando nessuno risponde, il visitatore può lasciare un recapito e un messaggio.", { exact: true })).toBeVisible();
  const said = await privacy.evaluate((p) => p.textContent);
  expect(said).not.toMatch(/responsabile della protezione|Attivalo solo se/);

  await openCategoryIn(dialog, "Testi per i visitatori");
  const texts = dialog.locator(".sf-panel:visible");
  const ask = texts.getByRole("checkbox", { name: /^Chiedi ai visitatori di confermare/ });
  if (!(await ask.isChecked())) await ask.check();
  const before = texts.getByRole("group", { name: "Chiedila anche prima di", exact: true });
  await expect(before).toContainText("Domande, file e richieste di un operatore aspettano sempre la conferma; spunta queste due se devono aspettarla anche loro.");
  expect(await before.evaluate((g) => g.textContent)).not.toMatch(/responsabile della protezione/);
  await expect(texts.locator(".ack-details")).toContainText("ad esempio per i minori");
});

/** The request that reads this widget's readiness. */
const reads = (widget) => new RegExp(`/widgets/${widget.id}/readiness\\?`);
/**
 * The readiness check of `path` answers at once, in the page itself, with what the server says of it now: how busy the
 * machine is does not decide whether the save is said before it. Call it signed in.
 */
async function answersAtOnce(page, request, path) {
  const r = await request.get(`/v1/admin${path}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
  expect(r.ok(), await r.text()).toBe(true);
  await page.evaluate(
    ([start, body]) => {
      const real = window.fetch;
      window.answered = 0;
      window.fetch = (url, ...rest) => {
        if (!String(url).includes(start)) return real(url, ...rest);
        window.answered++;
        return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
      };
    },
    [`/v1/admin${path}`, await r.text()],
  );
}
/** An assistant and a widget of its own that is not ready: no site may show it. */
async function pair(request, run) {
  const stamp = Date.now() % 100000;
  const a = await made(request, "assistants", { name: `Toast e2e ${stamp}` });
  const w = await made(request, "widgets", { assistantId: a.id, name: `Toast widget ${stamp}`, allowedOrigins: [] });
  try {
    await run(a, w);
  } finally {
    await removed(request, `widgets/${w.id}`);
    await removed(request, `assistants/${a.id}`);
  }
}
/** Its name changed in the window open now, and saved. */
async function renamed(page, name) {
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
}

for (const [w, h] of [
  [1526, 780],
  [390, 844],
])
  test(`at ${w} px a widget's save is said once: by the readiness check when it opens, with nothing over its list, else by the toast`, async ({ page, request }) => {
    await page.setViewportSize({ width: w, height: h });
    await pair(request, async (_, widget) => {
      await signIn(page);
      await answersAtOnce(page, request, `/widgets/${widget.id}/readiness?tz=`);
      await page.goto(`/admin/#/widgets?open=${widget.id}`);
      await expect(page.locator("dialog[open]")).toBeVisible();
      await toasts(page);
      await renamed(page, `${widget.name} b`);
      const check = page.getByRole("dialog", { name: CHECK });
      await saidFirst(check, /^Widget saved at \d{1,2}[:.]\d{2}/, /^Before visitors use the chat.* Widgets\u00a0→ Embed\.$/);
      // Heard as well as read; and no message at the bottom, not even for a moment.
      await expect(check.getByRole("status").filter({ hasText: /^Widget saved at \d{1,2}[:.]\d{2}/ })).toHaveCount(1);
      expect(await saidSoFar(page)).toEqual([]);
      expect(await page.evaluate(() => window.answered)).toBeGreaterThan(0);
      await expect(page.locator(".toast-host:popover-open")).toHaveCount(0);
      await check.getByRole("button", { name: "Close" }).first().click();
      // The same items open, so the check does not open again: the toast says it, in one line.
      await page.goto(`/admin/#/widgets?open=${widget.id}&again`);
      await expect(page.locator("dialog[open]")).toBeVisible();
      await renamed(page, `${widget.name} c`);
      const toast = page.locator(".toast-host:popover-open .toast-text");
      await expect(toast).toHaveText(/^Saved at \d{1,2}[:.]\d{2}/);
      expect(await toast.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(1);
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    });
  });

test("an assistant's save is said once too, its version with it", async ({ page, request }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await pair(request, async (a) => {
    await signIn(page);
    await answersAtOnce(page, request, `/readiness?assistantId=${a.id}&tz=`);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: a.name }).getByRole("button", { name: "Edit" }).click();
    await toasts(page);
    await renamed(page, `${a.name} b`);
    const check = page.getByRole("dialog", { name: CHECK });
    await saidFirst(check, /^Assistant saved at .* \(version \d+\)$/, /^This widget uses the assistant/);
    await expect(check.getByRole("status").filter({ hasText: /^Assistant saved at .* \(version \d+\)$/ })).toHaveCount(1);
    expect(await saidSoFar(page)).toEqual([]);
    expect(await page.evaluate(() => window.answered)).toBeGreaterThan(0);
  });
});

test("a readiness check slow to answer: the toast says the save meanwhile, and goes when the check opens; one that fails leaves it said", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  allowConsoleError(page, /status of 500/);
  await pair(request, async (_, widget) => {
    await signIn(page);
    let answer = () => {};
    const held = new Promise((r) => (answer = r));
    await page.route(reads(widget), async (route) => (await held, route.continue()), { times: 1 });
    await page.goto(`/admin/#/widgets?open=${widget.id}`);
    await renamed(page, `${widget.name} b`);
    const toast = page.locator(".toast-host:popover-open .toast-text");
    await expect(toast).toHaveText(/^Saved at /);
    answer();
    const check = page.getByRole("dialog", { name: CHECK });
    await expect(check).toBeVisible();
    await expect(page.locator(".toast-host:popover-open")).toHaveCount(0);
    await check.getByRole("button", { name: "Close" }).first().click();
    await toasts(page);
    await page.route(reads(widget), (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "no" } } }), { times: 1 });
    await page.goto(`/admin/#/widgets?open=${widget.id}&again`);
    await renamed(page, `${widget.name} c`);
    await expect.poll(() => saidSoFar(page)).toEqual([expect.stringMatching(/^Saved at /)]);
    await expect(page.locator("dialog[open]")).toBeVisible();
  });
});

// One set of actions in every row and at every width, as in every list of the console (GitHub's and Linear's rows): both
// lists begin with Edit; then Embed and Pause or Resume (Widgets) or History (Assistants), each its icon at every width
// (ui.js rowAction), named by its word; what deletes is last: an icon in the assistant's row, and in the widget's «⋯» after
// the test page and a line, with Rotate secret (#260, point 7).
for (const width of [312, 768, 1366, 1600])
  test(`the widget and assistant lists at ${width} px: one set of actions, icons named by their word`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    for (const [view, inRow, inMenu] of [
      ["widgets", ["Edit", "Embed", /^(Pause|Resume)$/], ["Try", "Rotate secret", "Delete"]],
      ["assistants", ["Edit", "History", "Delete"], null],
    ]) {
      await page.goto(`/admin/#/${view}`);
      // The page left stays on screen until the new one has its content: its rows are not the ones to read.
      const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route^="#/${view}"]`);
      await expect(shown).toBeVisible();
      await expect(shown.locator(".loading")).toHaveCount(0);
      const rows = shown.locator("tbody tr");
      await expect(rows).not.toHaveCount(0);
      for (const row of await rows.all()) {
        await openRow(row);
        const cell = row.locator("td.row");
        const tops = await cell.evaluate((td) => [...new Set([...td.children].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().top)))]);
        expect(tops, `${view}: actions on one line`).toHaveLength(1);
        const buttons = cell.getByRole("button");
        await expect(buttons).toHaveCount(inRow.length + (inMenu ? 1 : 0));
        for (const [i, name] of inRow.entries()) {
          await expect(buttons.nth(i)).toHaveAccessibleName(name);
          const icon = await buttons.nth(i).evaluate((b) => [...b.querySelectorAll(".icon")].some((s) => s.getClientRects().length > 0));
          expect(icon, `${view}: ${name} as an icon`).toBe(true);
        }
        if (!inMenu) {
          await expect(cell.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
          continue;
        }
        const trigger = buttons.last();
        await expect(trigger).toHaveAccessibleName(/^More actions for /);
        await trigger.click();
        const menu = page.locator(".row-menu:popover-open");
        await expect(menu.getByRole("menuitem").first()).toBeVisible();
        expect((await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.trim()), view).toEqual(inMenu);
        await expect(menu.getByRole("separator")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      }
    }
  });

// A paused widget says so in its row; Pause asks before anything stops (an icon beside «⋯» is easily pressed by
// mistake on a phone); after Pause or Resume the keyboard stays on the toggle (#260, point 3).
test("a widget paused from its row: asked first, marked in the row, the keyboard on the toggle", async ({ page, request }) => {
  const name = `Row pause e2e ${Date.now() % 100000}`;
  const w = await made(request, "widgets", { assistantId: (await anyAssistant(request)).id, name, allowedOrigins: [] });
  const state = async () => (await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: auth() })).json()).paused ?? null;
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator("section.page:not(.pending) tr", { has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });
    await row.getByRole("button", { name: "Pause", exact: true }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: `Pause the widget: ${name}` });
    await expect(dialog).toBeVisible();
    expect(await state(), "nothing stopped before the answer").toBeNull();
    await dialog.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(row.locator(".badge.warn", { hasText: "Paused" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeFocused();
    await expect(row.getByRole("button", { name: "Resume" }), "one Resume in the row").toHaveCount(1);
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: /^Resume "/ }).getByRole("button", { name: "Resume", exact: true }).click();
    await expect(row.locator(".badge.warn")).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Pause", exact: true })).toBeFocused();
  } finally {
    await removed(request, `widgets/${w.id}`);
  }
});

/** Groups as the console reads them (GET /teams): 30 offices, so the list has to scroll inside the card. */
const OFFICES = { label: "offices", teams: Array.from({ length: 30 }, (_, i) => ({ id: `team_e2e_${i}`, name: i === 1 ? "Tributi" : `Ufficio ${i + 1} dei servizi e2e` })) };

/**
 * The browser's view of an assistant with groups (handoff.teamIds, 1.0.56) against a mocked answer, so it runs on any
 * server: GET /teams gives `teams()`, the assistant's GET carries the confirmation on and `saved()` as teamIds (none: the
 * field left out, as an older server does), and each save is recorded and refused with `refusal`.
 */
async function mockedGroups(context, id, { teams, saved, refusal = null, accept = false }) {
  const sent = [];
  let read = null;
  await context.route("**/v1/admin/teams", (route) => (route.request().method() === "GET" ? route.fulfill({ json: teams() }) : route.fallback()));
  await context.route(`**/v1/admin/assistants/${id}`, async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      const response = await route.fetch();
      const a = await response.json();
      const { teamIds: _teamIds, ...handoff } = a.handoff;
      read = { ...a, handoff: { ...handoff, confirm: true, ...(saved() === undefined ? {} : { teamIds: saved() }) } };
      return route.fulfill({ response, json: read });
    }
    if (method !== "PATCH") return route.fallback();
    const body = route.request().postDataJSON();
    sent.push(body);
    // `accept`: saved as sent, nothing written on the server.
    if (accept) return route.fulfill({ json: { ...read, ...body, handoff: { ...read.handoff, ...body.handoff }, version: (read.version ?? 1) + 1 } });
    return route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "Invalid request", details: refusal ? [refusal] : [{ path: "name", code: "custom", message: "e2e" }] } } });
  });
  return sent;
}

test("the groups an assistant offers: shown with groups and the confirmation, sent as chosen, kept while hidden (mocked server)", async ({ page, request }) => {
  await page.setViewportSize(PHONE);
  const a = await made(request, "assistants", { name: `Uffici e2e ${Date.now() % 100000}` });
  const sent = await mockedGroups(page.context(), a.id, {
    teams: () => OFFICES,
    saved: () => ["team_e2e_1"],
    refusal: { path: "handoff.teamIds", message: "no such group", code: "custom", reason: "unknown_team", missing: ["team_e2e_1"] },
  });
  allowConsoleError(page, /status of 400/);
  try {
    await signIn(page, { lang: "it" });
    await page.goto("/admin/#/assistants");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await (await openRow(page.locator("main tr", { hasText: a.name }))).getByRole("button", { name: "Modifica" }).click();
    const dialog = page.locator("dialog[open]");
    const save = () => dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await openCategoryIn(dialog, "Inoltro a un operatore");
    const offered = dialog.getByRole("group", { name: "Uffici tra cui scegliere", exact: true });
    await expect(offered).toBeVisible();
    await expect(offered.getByRole("radio", { name: "Solo questi", exact: true })).toBeChecked();
    await expect(offered.getByRole("checkbox", { name: "Tributi", exact: true })).toBeChecked();
    // Thirty offices scroll inside the card; nothing goes past a phone's width.
    const picks = offered.locator(".team-picks");
    expect(await picks.evaluate((p) => p.scrollHeight > p.clientHeight + 1)).toBe(true);
    expect(await offered.evaluate((g) => [...g.querySelectorAll("*")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > g.closest("dialog").getBoundingClientRect().right + 1).length)).toBe(0);
    await offered.locator(".hint-more").click();
    await expect(offered.getByText(/^Vale nel widget, nei canali e per l'ufficio che l'assistente suggerisce\./)).toBeVisible();

    // The confirmation off: hidden, and the saved choice goes back as it is; a deleted office is said in its words.
    const confirm = dialog.getByRole("checkbox", { name: "Chiedi conferma prima di passare a un operatore", exact: true });
    await confirm.uncheck();
    await expect(offered).toBeHidden();
    await save();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].handoff.teamIds).toEqual(["team_e2e_1"]);
    // Named as the form knows it, to untick here and save again, as the other lists say; nothing to reload. Refused
    // while hidden (deleted after the form opened), the list is shown, so its tick can be taken off.
    const gone = "L'ufficio «Tributi» è stato eliminato. Togli la spunta e salva di nuovo.";
    await expect(dialog.locator(".notice.error", { hasText: gone })).toBeVisible();
    await expect(offered).toBeVisible();
    await expect(offered.getByRole("checkbox", { name: "Tributi", exact: true })).toBeChecked();
    // The test chat says the same, not that a value is not valid.
    await dialog.page().route("**/v1/admin/assistants/preview", (route) =>
      route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "Invalid request", details: [{ path: "handoff.teamIds", message: "no such group", code: "custom", reason: "unknown_team", missing: ["team_e2e_1"] }] } } }),
    );
    const peek = dialog.getByRole("button", { name: "Prova", exact: true });
    if (await peek.isVisible()) await peek.click();
    const question = dialog.getByPlaceholder("Fai una domanda…");
    await question.fill("Orari dell'anagrafe?");
    await question.press("Enter");
    await expect(dialog.locator(".pv-log .notice", { hasText: gone })).toBeVisible();
    await dialog.page().unroute("**/v1/admin/assistants/preview");
    if (await peek.isVisible()) await page.keyboard.press("Escape");

    // Shown again; none ticked says where requests go, and sends an empty list; «Tutti» sends null.
    await confirm.check();
    await offered.getByRole("checkbox", { name: "Tributi", exact: true }).uncheck();
    await expect(offered.getByText("Nessuno scelto: le richieste vanno alla coda generale.")).toBeVisible();
    await save();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].handoff.teamIds).toEqual([]);
    await offered.getByRole("radio", { name: "Tutti, anche quelli aggiunti in seguito", exact: true }).check();
    await expect(picks).toBeHidden();
    await save();
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[2].handoff.teamIds).toBeNull();
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// Hidden (the confirmation off), the list cannot be unticked: a group deleted before the form opened is left out of the
// save, which goes through in one go.
test("the groups an assistant offers: a deleted group is left out while the list is hidden, saved in one go (mocked server)", async ({ page, request }) => {
  const a = await made(request, "assistants", { name: `Uffici nascosti e2e ${Date.now() % 100000}` });
  const sent = await mockedGroups(page.context(), a.id, { teams: () => OFFICES, saved: () => ["team_e2e_1", "team_gone"], accept: true });
  try {
    await signIn(page, { lang: "it" });
    await page.goto(`/admin/#/assistants`);
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    await (await openRow(page.locator("main tr", { hasText: a.name }))).getByRole("button", { name: "Modifica" }).click();
    const dialog = page.locator("dialog[open]");
    await openCategoryIn(dialog, "Inoltro a un operatore");
    await dialog.getByRole("checkbox", { name: "Chiedi conferma prima di passare a un operatore", exact: true }).uncheck();
    await expect(dialog.getByRole("group", { name: "Uffici tra cui scegliere", exact: true })).toBeHidden();
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].handoff.teamIds).toEqual(["team_e2e_1"]);
    await expect(page.getByText(/è stato eliminato|Togli la spunta/)).toHaveCount(0);
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// With the group chosen automatically the server sends a clear request to one of the offered groups by itself, so the
// list is shown without the confirmation too, and what is ticked is saved; with the visitor choosing it stays hidden.
for (const choice of ["auto", "visitor"])
  test(`the groups an assistant offers with the group chosen ${choice === "auto" ? "automatically" : "by the visitor"}, the confirmation off (mocked server)`, async ({ page, request }) => {
    const a = await made(request, "assistants", { name: `Uffici ${choice} e2e ${Date.now() % 100000}` });
    const sent = await mockedGroups(page.context(), a.id, { teams: () => ({ ...OFFICES, choice }), saved: () => ["team_e2e_1"], accept: true });
    try {
      await signIn(page, { lang: "it" });
      await page.goto(`/admin/#/assistants`);
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      await (await openRow(page.locator("main tr", { hasText: a.name }))).getByRole("button", { name: "Modifica" }).click();
      const dialog = page.locator("dialog[open]");
      await openCategoryIn(dialog, "Inoltro a un operatore");
      await dialog.getByRole("checkbox", { name: "Chiedi conferma prima di passare a un operatore", exact: true }).uncheck();
      const field = dialog.getByRole("group", { name: "Uffici tra cui scegliere", exact: true });
      if (choice === "auto") {
        await expect(field).toBeVisible();
        await expect(field.getByRole("checkbox", { name: "Tributi", exact: true })).toBeChecked();
        await field.getByRole("checkbox", { name: "Ufficio 3 dei servizi e2e", exact: true }).check();
      } else await expect(field).toBeHidden();
      await dialog.getByRole("button", { name: "Salva", exact: true }).click();
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0].handoff.teamIds).toEqual(choice === "auto" ? ["team_e2e_1", "team_e2e_2"] : ["team_e2e_1"]);
    } finally {
      await removed(request, `assistants/${a.id}`);
    }
  });

/** An assistant's editor opened from its row, on «Human handoff». */
async function handoffOf(page, name) {
  await openPage(page, "assistants");
  await page.locator("main tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
  await openCategory(page, "Human handoff");
  return page.locator("dialog[open]");
}

// Two tests where there was one: each opens the editor and saves twice, or compares versions, which took longer than a
// test's 30 s on a busy machine.
test("the groups an assistant offers: none on an older server or without groups (mocked server)", async ({ page, request }) => {
  const a = await made(request, "assistants", { name: `Gruppi e2e ${Date.now() % 100000}` });
  let saved;
  let teams = OFFICES;
  const sent = await mockedGroups(page.context(), a.id, { teams: () => teams, saved: () => saved });
  allowConsoleError(page, /status of 400/);
  // A save needs a change (lib/saving.js: «No changes» otherwise): the handoff message, refused by the mock; then the
  // window is left without saving.
  const save = async (dialog, n) => {
    await dialog.locator('[name="handoff.message"]').fill(`Richiesta inoltrata, prova ${n}.`);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => sent.length).toBe(n);
  };
  const close = async (dialog) => {
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  };
  try {
    await signIn(page);
    // An older server leaves the field out: none shown, none sent.
    let dialog = await handoffOf(page, a.name);
    await expect(dialog.getByRole("checkbox", { name: "Ask for confirmation before handing over to a person", exact: true })).toBeChecked();
    await expect(dialog.locator(".team-offer")).toBeHidden();
    await save(dialog, 1);
    expect(Object.hasOwn(sent[0].handoff, "teamIds")).toBe(false);
    await close(dialog);
    // No groups: none shown, the saved value sent as it is.
    saved = null;
    teams = { label: "groups", teams: [] };
    dialog = await handoffOf(page, a.name);
    await expect(dialog.locator(".team-offer")).toBeHidden();
    await save(dialog, 2);
    expect(sent[1].handoff.teamIds).toBeNull();
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// The comparison of two versions: the groups by name, a deleted one by its id; a version from before the field reads «All».
test("the groups an assistant offers in the comparison of two versions (mocked server)", async ({ page, request }) => {
  const a = await made(request, "assistants", { name: `Gruppi confronto e2e ${Date.now() % 100000}` });
  await page.context().route("**/v1/admin/teams", (route) => route.fulfill({ json: { label: "groups", teams: [{ id: "team_e2e_1", name: "Tributi" }] } }));
  try {
    expect((await request.patch(`/v1/admin/assistants/${a.id}`, { headers: auth(), data: { greeting: "Buongiorno" } })).ok()).toBe(true);
    await page.context().route(`**/v1/admin/assistants/${a.id}/versions/*`, async (route) => {
      const response = await route.fetch();
      const v = await response.json();
      const { teamIds: _teamIds, ...handoff } = v.config.handoff;
      const later = v.version > 1;
      return route.fulfill({ response, json: { ...v, config: { ...v.config, handoff: later ? { ...handoff, teamIds: ["team_e2e_1", "team_gone"] } : handoff } } });
    });
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: a.name }).getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("dialog", { name: `History of ${a.name}` }).getByRole("button", { name: "Compare", exact: true }).first().click();
    const row = page.locator("dialog[open] tr", { hasText: "Groups to choose from" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("All");
    await expect(row).toContainText("Tributi");
    await expect(row).toContainText("team_gone (deleted)");
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// With a server that has the field (handoff.teamIds, 1.0.56): chosen in the browser, saved, read back. Skipped on one
// without it.
test("the groups an assistant offers, against the server: only the ones ticked are saved", async ({ page, request }) => {
  const a = await made(request, "assistants", { name: `Gruppi veri e2e ${Date.now() % 100000}` });
  const teamIds = [];
  try {
    test.skip(!Object.hasOwn(a.handoff ?? {}, "teamIds"), "this server does not have handoff.teamIds yet");
    for (const n of ["Sportello prova e2e", "Archivio prova e2e"]) teamIds.push((await made(request, "teams", { name: `${n} ${Date.now() % 100000}`, description: "e2e", memberIds: [] })).id);
    await request.patch(`/v1/admin/assistants/${a.id}`, { headers: auth(), data: { handoff: { ...a.handoff, enabled: true, confirm: true } } });
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: a.name }).getByRole("button", { name: "Edit" }).click();
    await openCategory(page, "Human handoff");
    const dialog = page.locator("dialog[open]");
    const offered = dialog.locator(".team-offer");
    await expect(offered).toBeVisible();
    await expect(offered.getByRole("radio").first()).toBeChecked();
    await offered.getByRole("radio").nth(1).check();
    await offered.locator(`input[value="${teamIds[1]}"]`).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const now = await (await request.get(`/v1/admin/assistants/${a.id}`, { headers: auth() })).json();
    expect(now.handoff.teamIds).toEqual([teamIds[1]]);
  } finally {
    for (const id of teamIds) await removed(request, `teams/${id}`);
    await removed(request, `assistants/${a.id}`);
  }
});

// A new assistant has no history yet: no change note to write (#260, point 8).
test("a new assistant offers no change note", async ({ page }) => {
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "New assistant", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New assistant" });
  await expect(dialog.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: /note/i })).toHaveCount(0);
});

// The Widgets list: each allowed address keeps together, the line breaking between addresses (not after «http://»);
// where the actions are words, Pause and Resume are as wide as each other, so Edit and Embed stand in line in every row.
test("the widgets list keeps each address whole and its rows' actions in line, paused or not", async ({ page, request }) => {
  const stamp = Date.now() % 100000;
  // Three: a longer list shows two and how many more (ui.js fewNames).
  const origins = ["http://localhost:20580", "http://localhost:3000", "http://localhost:5173"];
  test.setTimeout(60_000);
  const own = await ownAssistant(request);
  const running = await own.widget({ name: `Indirizzi e2e ${stamp}`, allowedOrigins: origins });
  const paused = await own.widget({ name: `Sospeso e2e ${stamp}`, allowedOrigins: origins });
  try {
    expect((await request.post(`/v1/admin/widgets/${paused.id}/pause`, { headers: auth(), data: { mode: "hide" } })).ok()).toBe(true);
    await signIn(page, { lang: "it" });
    // Opened once at the default size (a phone's menu is behind «Menu»), then the window resized.
    await openPage(page, "widgets");
    for (const [width, height] of [
      [312, 675],
      [1366, 768],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await openRow(page.locator(`tr[data-widget="${running.id}"]`));
      await page.waitForTimeout(300);
      const cell = page.locator(`tr[data-widget="${running.id}"] td[data-label]`).filter({ hasText: "localhost:3000" });
      // Every address on one line: the tops of its characters' boxes are the same.
      const split = await cell.evaluate((td, list) => {
        const text = td.textContent;
        const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
        const nodes = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
        return list.filter((o) => {
          const at = text.indexOf(o);
          const range = document.createRange();
          let seen = 0;
          for (const n of nodes) {
            const len = n.textContent.length;
            if (seen <= at && at < seen + len) range.setStart(n, at - seen);
            if (seen < at + o.length && at + o.length <= seen + len) range.setEnd(n, at + o.length - seen);
            seen += len;
          }
          return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1;
        });
      }, origins);
      expect(split, `${width} px`).toEqual([]);
      if (width >= 1440) {
        // Every action of the row, «⋯» included, at the same place in both rows (left and right edges).
        const lefts = (id) => page.locator(`tr[data-widget="${id}"] td.row .btn`).evaluateAll((bs) => bs.map((b) => [Math.round(b.getBoundingClientRect().left), Math.round(b.getBoundingClientRect().right)]));
        await expect(page.locator(`tr[data-widget="${paused.id}"]`).getByRole("button", { name: "Riprendi", exact: true })).toBeVisible();
        expect(await lefts(paused.id), `${width} px`).toEqual(await lefts(running.id));
      }
    }
  } finally {
    await own.done();
  }
});

// On a phone a knowledge source's long name stays beside its tick box, from its first line, and its access badge goes
// under it; the boxes of the list stand in line with the other ticks of the category.
test("a knowledge source's long name stays beside its tick box on a phone", async ({ page, request }) => {
  const source = await made(request, "sources", { name: `Regolamento per l'occupazione del suolo pubblico e il canone unico patrimoniale e2e ${Date.now() % 100000}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.setViewportSize(PHONE);
    await (await openRow(page.locator("main tbody tr").first())).getByRole("button", { name: "Edit" }).click();
    await openCategory(page, "Knowledge");
    const dialog = page.locator("dialog[open]");
    const row = dialog.locator("label.check", { hasText: source.name });
    await row.scrollIntoViewIfNeeded();
    const seen = await row.evaluate((label) => {
      const box = label.querySelector("input").getBoundingClientRect();
      const name = label.querySelector(".check-name");
      const lines = [...name.getClientRects()];
      return { boxRight: box.right, boxTop: box.top, boxBottom: box.bottom, nameLeft: Math.min(...lines.map((r) => r.left)), nameTop: lines[0].top };
    });
    expect(seen.nameLeft, "the name beside its box").toBeGreaterThan(seen.boxRight);
    expect(seen.nameTop, "from the box's line").toBeLessThan(seen.boxBottom);
    // The source boxes start where the category's other ticks do.
    const lefts = await dialog.locator(".sf-panel:visible").evaluate((panel) =>
      [...panel.querySelectorAll("label.check > input[type=checkbox]")].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().left)),
    );
    expect(new Set(lefts).size, `tick boxes at ${[...new Set(lefts)].join(", ")} px`).toBe(1);
  } finally {
    await removed(request, `sources/${source.id}`);
  }
});

// The comparison of two versions: laws and official websites by their labels; a value taller than its cell scrolls in
// it, reached by Tab and named by its field and version (a list of fewer than 400 characters can be that tall too).
test("the comparison of two versions names laws and websites, and a value that scrolls is reached and named", async ({ page, request }) => {
  const a = await made(request, "assistants", { name: `Confronto leggi e2e ${Date.now() % 100000}` });
  try {
    expect((await request.patch(`/v1/admin/assistants/${a.id}`, { headers: auth(), data: { greeting: "Buongiorno" } })).ok()).toBe(true);
    const domains = Array.from({ length: 24 }, (_, i) => `ente${i}.gov.it`);
    await page.context().route(`**/v1/admin/assistants/${a.id}/versions/*`, async (route) => {
      const response = await route.fetch();
      const v = await response.json();
      const later = v.version > 1;
      return route.fulfill({ response, json: { ...v, config: { ...v.config, officialSources: { enabled: later, domains: later ? domains : [] }, lawSources: { enabled: later, provider: "normattiva" } } } });
    });
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: a.name }).getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("dialog", { name: `History of ${a.name}` }).getByRole("button", { name: "Compare", exact: true }).first().click();
    const compare = page.locator("dialog[open]");
    await expect(compare.locator("td strong").filter({ hasText: /^Read the laws on Normattiva$/ })).toHaveCount(1);
    await expect(compare.locator("td strong").filter({ hasText: /^Websites$/ })).toHaveCount(1);
    await expect(compare.locator("td .muted.small").filter({ hasText: /^National laws$/ }).first()).toBeVisible();
    await expect(compare.locator("td .muted.small").filter({ hasText: /^Official websites$/ }).first()).toBeVisible();
    const list = compare.getByRole("region", { name: /^Websites · v\d+ \(live\)$/ });
    await expect(list).toHaveAttribute("tabindex", "0");
    expect(await list.evaluate((el) => el.textContent.length)).toBeLessThan(400);
  } finally {
    await removed(request, `assistants/${a.id}`);
  }
});

// Pause from a row read before someone else paused the widget with a notice: the widget is read again, the question is
// the paused widget's, the notice still chosen, and Cancel leaves it as it is (it used to become «hide»).
test("Pause on a widget paused meanwhile with a notice says so and keeps the notice", async ({ page, request }) => {
  const own = await ownAssistant(request);
  const w = await own.widget({ name: `Sospeso altrove e2e ${Date.now() % 100000}` });
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator(`tr[data-widget="${w.id}"]`);
    await expect(row.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    expect((await request.post(`/v1/admin/widgets/${w.id}/pause`, { headers: auth(), data: { mode: "notice" } })).ok()).toBe(true);
    await row.getByRole("button", { name: "Pause", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change what visitors see" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("This widget was paused meanwhile", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: /^Show a notice instead/ })).toBeChecked();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    const after = await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: auth() })).json();
    expect((after.widget ?? after).paused?.mode).toBe("notice");
    await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  } finally {
    await own.done();
  }
});

// The readiness check opened from the editor's «Embed code»: an item fixed in this widget's form acts there: the check
// closes, the editor stays with what was typed, and its field has the focus (it used to reload the page on the editor).
test("the readiness check from the widget editor opens the field to fix in the same editor, nothing typed lost", async ({ page, request }) => {
  const own = await ownAssistant(request);
  const w = await own.widget({ name: `Pronto qui e2e ${Date.now() % 100000}` });
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${w.id}`);
    const editor = page.getByRole("dialog", { name: "Edit widget" });
    const name = editor.getByRole("textbox", { name: "Name", exact: true });
    await name.fill(`${w.name} cambiato`);
    // The field itself, also once its category is hidden.
    const typed = await name.elementHandle();
    await openCategory(page, "Embed code");
    await editor.getByRole("button", { name: "Readiness check", exact: true }).click();
    const check = page.getByRole("dialog", { name: "Readiness check" });
    await check.getByRole("link", { name: "Open Texts for visitors", exact: true }).click();
    await expect(check).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole("textbox", { name: /^Privacy notice/ })).toBeFocused();
    expect(await typed.inputValue()).toBe(`${w.name} cambiato`);
  } finally {
    await own.done();
  }
});

// The AI notice (theme.aiNotice) goes through the widget editor untouched: off stays off when only the name changes.
test("a widget with the AI notice off keeps it off when its name is changed and saved", async ({ page, request }) => {
  const own = await ownAssistant(request);
  const w = await own.widget({ name: `Senza avviso e2e ${Date.now() % 100000}`, theme: { aiNotice: "off" } });
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${w.id}`);
    const editor = page.getByRole("dialog", { name: "Edit widget" });
    await editor.getByRole("textbox", { name: "Name", exact: true }).fill(`${w.name} rinominato`);
    // The readiness check that opens after saving is read before the widget is deleted at the end.
    const ready = page.waitForResponse((r) => r.url().includes(`/v1/admin/widgets/${w.id}/readiness`));
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await ready;
    await expect.poll(async () => (await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: auth() })).json()).name).toBe(`${w.name} rinominato`);
    const after = await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: auth() })).json();
    expect(after.theme.aiNotice).toBe("off");
  } finally {
    await own.done();
  }
});

// Pause asks with the widget as it is now: a notice written meanwhile is what the question says visitors read; a widget
// deleted meanwhile is said at once, before any question.
test("Pause reads the widget again: a notice written meanwhile is said, a widget deleted meanwhile is said at once", async ({ page, request }) => {
  const own = await ownAssistant(request);
  const w = await own.widget({ name: `Avviso dopo e2e ${Date.now() % 100000}` });
  const gone = await own.widget({ name: `Eliminato dopo e2e ${Date.now() % 100000}` });
  // The read of the deleted widget answers 404, which the page says in words: that address only.
  allowConsoleError(page, new RegExp(`status of 404 \\(Not Found\\) \\S+/v1/admin/widgets/${gone.id}$`));
  try {
    await signIn(page);
    await openPage(page, "widgets");
    expect((await request.patch(`/v1/admin/widgets/${w.id}`, { headers: auth(), data: { theme: { notice: "Per urgenze rivolgersi allo sportello." } } })).ok()).toBe(true);
    await page.locator(`tr[data-widget="${w.id}"]`).getByRole("button", { name: "Pause", exact: true }).click();
    const question = page.getByRole("dialog", { name: "Pause the widget" });
    await expect(question.getByText("shows the widget's notice", { exact: false })).toBeVisible();
    await expect(question.getByRole("button", { name: "Pause and add a notice" })).toHaveCount(0);
    await question.getByRole("button", { name: "Cancel", exact: true }).click();

    expect((await request.delete(`/v1/admin/widgets/${gone.id}`, { headers: auth() })).ok()).toBe(true);
    await page.locator(`tr[data-widget="${gone.id}"]`).getByRole("button", { name: "Pause", exact: true }).click();
    const said = page.getByRole("dialog", { name: "No longer available" });
    await expect(said).toContainText(`The widget “${gone.name}” was deleted meanwhile.`);
    await expect(page.getByRole("dialog", { name: "Pause the widget" })).toHaveCount(0);
  } finally {
    await own.done();
  }
});

// Paused meanwhile, then resumed while the question is open: Save changes nothing and does not pause it again.
test("Pause on a widget paused meanwhile and resumed while asked does not pause it again", async ({ page, request }) => {
  const own = await ownAssistant(request);
  const w = await own.widget({ name: `Ripreso intanto e2e ${Date.now() % 100000}` });
  // The change refused because it was resumed (409 not_paused), which the page says in words: that address only.
  allowConsoleError(page, new RegExp(`status of 409 \\(Conflict\\) \\S+/v1/admin/widgets/${w.id}/pause$`));
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator(`tr[data-widget="${w.id}"]`);
    expect((await request.post(`/v1/admin/widgets/${w.id}/pause`, { headers: auth(), data: { mode: "notice" } })).ok()).toBe(true);
    await row.getByRole("button", { name: "Pause", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change what visitors see" });
    await expect(dialog).toBeVisible();
    expect((await request.post(`/v1/admin/widgets/${w.id}/resume`, { headers: auth() })).ok()).toBe(true);
    await dialog.getByRole("radio", { name: /^Hide the chat/ }).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".toast-text")).toHaveText("Someone resumed this widget meanwhile, so it is not paused any more: nothing was changed.");
    const after = await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: auth() })).json();
    expect((after.widget ?? after).paused ?? null).toBeNull();
    await expect(row.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  } finally {
    await own.done();
  }
});
