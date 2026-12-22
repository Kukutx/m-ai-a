// The widget and assistant editors in categories (lib/sections.js): every setting is in a category and still saved,
// a value refused in a hidden category brings it on screen, the footer says what is not saved, links open a category.
import { expect, openPage, seed, signIn, signInAs, test } from "./helpers.js";

const categories = (dialog) => dialog.getByRole("tablist", { name: "Settings categories" });
const category = (dialog, name) => categories(dialog).getByRole("tab", { name: new RegExp(`^${name}`) });
/** The open category's «Advanced settings», closed until clicked (lib/form.js advanced). */
const advanced = (dialog) => dialog.locator("summary:visible", { hasText: "Advanced settings" });

async function api(request, method, path, data) {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}`).toBe(true);
  return res.status() === 204 ? null : res.json();
}

test.describe.configure({ mode: "serial" });

test("the widget editor: every setting is in a category; nothing changed sends nothing, and a save of one change keeps the rest as it was", async ({ page, request }) => {
  const { widgetId } = seed();
  const before = await api(request, "GET", `/widgets/${widgetId}`);
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator(`tr[data-widget="${widgetId}"]`).getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: `Edit widget: ${before.name}` });
  await expect(categories(dialog).getByRole("tab")).toHaveText(["General", "Appearance", "Button and hint", "Images", "Texts for visitors", "Messages", "Privacy and features", "Embed code"]);
  // One category at a time, the first on screen, the focus on its first field.
  await expect(category(dialog, "General")).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("textbox", { name: /^Name\b/ })).toBeFocused();
  await expect(dialog.getByRole("tabpanel")).toHaveCount(1);
  // Every control the API reads sits in a category.
  const loose = await dialog.locator("form [name]").evaluateAll((els) => els.filter((el) => !el.closest(".sf-panel")).map((el) => el.name));
  expect(loose).toEqual([]);
  // Arrow keys move between the categories, and show them.
  await category(dialog, "General").focus();
  await page.keyboard.press("ArrowDown");
  await expect(category(dialog, "Appearance")).toBeFocused();
  await expect(dialog.locator('[name="theme.accentColor"]')).toBeVisible();
  // Nothing changed: the button says so, and a press sends nothing (lib/saving.js).
  const save = dialog.locator('.sf-foot button[type="submit"]');
  await expect(save).toHaveText("No changes");
  // Marked unavailable (aria-disabled), which Playwright will not click unless forced; a person can.
  await save.click({ force: true });
  await expect(page.locator(".toast-text")).toHaveText("No changes to save.");
  await expect(dialog).toBeVisible();
  // One change saved: every other setting is as it was.
  await category(dialog, "General").click();
  await dialog.getByRole("textbox", { name: /^Name\b/ }).fill(`${before.name} e2e`);
  await expect(save).toHaveText("Save");
  await save.click();
  await expect(dialog).toHaveCount(0);
  const after = await api(request, "GET", `/widgets/${widgetId}`);
  await api(request, "PATCH", `/widgets/${widgetId}`, { name: before.name });
  expect(after.name).toBe(`${before.name} e2e`);
  // An empty field is saved as null (cleared) and a feature not set yet as its default, as before the categories: the
  // same widget either way.
  const set = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
  expect(set(after.theme)).toEqual(set(before.theme));
  expect(after.features).toMatchObject(before.features);
  expect(after.allowedOrigins).toEqual(before.allowedOrigins);
});

test("the widget editor saves a change in each category, and says what is not saved yet", async ({ page, request }) => {
  const { widgetId } = seed();
  const before = await api(request, "GET", `/widgets/${widgetId}`);
  try {
    await signIn(page);
    await openPage(page, "widgets");
    await page.locator(`tr[data-widget="${widgetId}"]`).getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: `Edit widget: ${before.name}` });
    const unsaved = dialog.getByRole("status").filter({ hasText: "Unsaved changes" });
    await expect(unsaved).toBeHidden();

    await category(dialog, "Appearance").click();
    await advanced(dialog).click();
    await dialog.getByRole("spinbutton", { name: "Corner radius" }).fill("6");
    await expect(unsaved).toBeVisible();
    // The category says it has a change, also to screen readers.
    await expect(category(dialog, "Appearance")).toHaveAccessibleName(/changed, not saved yet/);
    await category(dialog, "Button and hint").click();
    await advanced(dialog).click();
    await dialog.getByLabel("Button size").selectOption("64");
    await dialog.getByLabel("From the bottom").fill("90");
    await category(dialog, "Images").click();
    await dialog.getByLabel("Header image (optional)").fill("https://example.com/mark.svg");
    await category(dialog, "Messages").click();
    await dialog.getByLabel("Start screen headings").selectOption("true");
    await category(dialog, "Privacy and features").click();
    await dialog.getByLabel("Where the conversation is kept").selectOption("session");
    await category(dialog, "Texts for visitors").click();
    await dialog.getByLabel("Subtitle").fill("Comune di prova");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    const after = await api(request, "GET", `/widgets/${widgetId}`);
    expect(after.theme).toMatchObject({ radius: 6, launcherSize: 64, offsetY: 90, headerIconUrl: "https://example.com/mark.svg", sections: true, subtitle: "Comune di prova" });
    expect(after.features.storage).toBe("session");
  } finally {
    await api(request, "PATCH", `/widgets/${widgetId}`, { theme: before.theme, features: before.features });
  }
});

test("a value refused in another category brings that category and its folded group on screen", async ({ page }) => {
  const { widgetId } = seed();
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator(`tr[data-widget="${widgetId}"]`).getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await category(dialog, "Button and hint").click();
  // In the folded group: opened for it.
  await advanced(dialog).click();
  const zIndex = dialog.getByLabel("Stacking order (z-index)");
  await zIndex.fill("-5");
  await advanced(dialog).click();
  await category(dialog, "General").click();
  await expect(zIndex).toBeHidden();
  await dialog.getByRole("button", { name: "Save" }).click();
  // The browser refuses it: its category and group open, and the browser points at it.
  await expect(category(dialog, "Button and hint")).toHaveAttribute("aria-selected", "true");
  await expect(zIndex).toBeVisible();
  await expect(zIndex).toBeFocused();
  await expect(dialog).toBeVisible();
});

test("a link opens the widget on a category; every hint shows whole, its details behind the «?» right after the label", async ({ page }) => {
  const { widgetId } = seed();
  await signIn(page);
  await page.goto(`/admin/#/widgets?open=${widgetId}&section=privacy`);
  const dialog = page.getByRole("dialog");
  await expect(category(dialog, "Privacy and features")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#\/widgets$/);
  // Every category shows its hints whole (docs/console-form-pattern.md): a field's «?» sits right after its label,
  // never at the end of a hint cut to one line.
  const panel = dialog.getByRole("tabpanel");
  await expect(panel.locator(".label-line > .hint-more, .fm-check-label > .hint-more")).not.toHaveCount(0);
  await expect(panel.locator(".hint-line .hint-more")).toHaveCount(0);
  await expect(panel.locator(".one-line")).toHaveCount(0);
  // A field's own details: «?» after its label opens them under its hint, and the field keeps its label as its name.
  const storage = dialog.getByRole("combobox", { name: "Where the conversation is kept", exact: true });
  await expect(storage).toHaveAccessibleDescription("In the browser: kept after closing it. Only in the open tab: for shared computers.");
  const details = dialog.getByText("The conversation is forgotten when the visitor closes the tab", { exact: false });
  await expect(details).toBeHidden();
  await storage.locator("xpath=ancestor::label[1]").locator(".label-line").getByRole("button", { name: "Read more" }).click();
  await expect(details).toBeVisible();
  // Elsewhere the same: no hint cut to one line; the «?» after a label opens the details.
  await category(dialog, "Button and hint").click();
  await expect(panel.locator(".one-line")).toHaveCount(0);
  await expect(panel.locator(".hint-line .hint-more")).toHaveCount(0);
  const more = panel.locator(".label-line > .hint-more").first();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const text = dialog.locator(`[id="${await more.getAttribute("aria-controls")}"]`);
  await expect(text).toBeHidden();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(text).toBeVisible();
});

test("the assistant editor: categories with the test chat beside them, a change in each saved", async ({ page, request }) => {
  const [first] = await api(request, "GET", "/assistants");
  const before = await api(request, "GET", `/assistants/${first.id}`);
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: first.name }).first().getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: `Edit ${first.name}` });
    await expect(categories(dialog).getByRole("tab")).toHaveText(["General", "Texts for visitors", "Knowledge", "Answers", "Human handoff", "Guardrails", "Tools"]);
    await expect(dialog.locator(".sf-aside .pv")).toBeVisible();
    const loose = await dialog.locator("form [name]").evaluateAll((els) => els.filter((el) => !el.closest(".sf-panel") && !el.closest(".sf-foot") && !el.closest(".pv")).map((el) => el.name));
    expect(loose).toEqual([]);
    const length = before.style.length === "short" ? "detailed" : "short";
    await category(dialog, "Answers").click();
    await dialog.getByLabel("Answer length").selectOption(length);
    await category(dialog, "Human handoff").click();
    await dialog.getByLabel("Maximum wait (minutes)").fill("7");
    await dialog.getByLabel("Note for the history (optional)").fill("categories e2e");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const after = await api(request, "GET", `/assistants/${first.id}`);
    expect(after.style.length).toBe(length);
    expect(after.handoff.waitMinutes).toBe(7);
  } finally {
    await api(request, "PATCH", `/assistants/${first.id}`, { style: before.style, handoff: { ...before.handoff, messages: undefined } });
  }
});

test("a role that may only read opens and closes the preview on a medium screen", async ({ page }) => {
  const { widgetId } = seed();
  await page.setViewportSize({ width: 1100, height: 768 });
  await signInAs(page, "viewer");
  await page.goto(`/admin/#/widgets?open=${widgetId}`);
  const dialog = page.getByRole("dialog");
  await expect(category(dialog, "General")).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: /^Name\b/ })).not.toBeEditable();
  const peek = dialog.getByRole("button", { name: "Preview", exact: true });
  await expect(peek).toBeEnabled();
  await peek.click();
  await expect(dialog.locator(".sf-aside .wl")).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close preview" });
  await expect(close).toBeFocused();
  await close.click();
  await expect(dialog.locator(".sf-aside")).toBeHidden();
  await expect(peek).toBeFocused();
});

test("a role that may only read opens the «?» details of the widget's settings and of the operator hours", async ({ page }) => {
  const { widgetId } = seed();
  await signInAs(page, "viewer");
  await page.goto(`/admin/#/widgets?open=${widgetId}`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: /^Name\b/ })).not.toBeEditable();
  // Every «?» on the first category opens its text and closes it again; the fields stay as they are.
  const helps = dialog.locator(".hint-more:visible");
  expect(await helps.count()).toBeGreaterThan(0);
  for (const help of await helps.all()) {
    await expect(help).toBeEnabled();
    await help.click();
    await expect(help).toHaveAttribute("aria-expanded", "true");
    const text = page.locator(`#${await help.getAttribute("aria-controls")}`);
    await expect(text).toBeVisible();
    await help.click();
    await expect(text).toBeHidden();
  }
  await expect(dialog.getByRole("textbox", { name: /^Name\b/ })).not.toBeEditable();
  await dialog.getByRole("button", { name: "Close" }).first().click();
  // A page made read-only the same way (Operator hours, a schedule answered here): its choices stay off, the «?» in
  // its form opens.
  const week = { mon: [{ from: "09:00", to: "13:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
  await page.route("**/v1/admin/operator-hours", (route) => route.fulfill({ json: { hours: { timeZone: "Europe/Rome", weekly: week, exceptions: [], outsideHours: "contact", message: null }, status: null } }));
  await openPage(page, "hours");
  const hours = page.locator("section.page:not(.pending) form");
  await expect(hours.getByRole("radio").first()).toBeDisabled();
  await expect(hours.getByRole("combobox").first()).toBeDisabled();
  const help = hours.locator(".hint-more:visible").first();
  await expect(help).toBeEnabled();
  await help.click();
  await expect(help).toHaveAttribute("aria-expanded", "true");
});

// A tablet or a small laptop: the assistant's test chat opens over the form only on «Try it» and closes with its ×, so a
// tap on the form reaches its fields (1.0.53: it stayed open over the form, whatever was pressed).
for (const width of [768, 1024]) {
  test(`the assistant's test chat at ${width} px opens with Try it and closes with its ×, the form free under it`, async ({ page, request }) => {
    const [first] = await api(request, "GET", "/assistants");
    await signIn(page);
    await openPage(page, "assistants");
    // The window narrows once the page is open (the menu is a drawer below 900 px).
    await page.setViewportSize({ width, height: 900 });
    await page.locator("tr", { hasText: first.name }).first().getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", { name: `Edit ${first.name}` });
    const chat = dialog.locator(".sf-aside");
    const name = dialog.getByRole("textbox", { name: /^Name\b/ });
    await expect(name).toBeVisible();
    await expect(chat).toBeHidden();
    // The field's right end, where the chat opened before: the tap reaches the field.
    const box = await name.boundingBox();
    await name.click({ position: { x: box.width - 12, y: box.height / 2 }, timeout: 3000 });
    await expect(name).toBeFocused();
    const peek = dialog.getByRole("button", { name: "Try it", exact: true });
    await peek.click();
    await expect(chat.locator(".pv")).toBeVisible();
    await expect(peek).toHaveAttribute("aria-expanded", "true");
    const close = dialog.getByRole("button", { name: "Close preview" });
    await expect(close).toBeFocused();
    await close.click();
    await expect(chat).toBeHidden();
    await expect(peek).toBeFocused();
    await peek.click();
    await expect(chat.locator(".pv")).toBeVisible();
    await peek.click();
    await expect(chat).toBeHidden();
  });
}

test("on a phone the categories' row fades where more of them are, and Save stays at the bottom of the screen", async ({ page }) => {
  const { widgetId } = seed();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto(`/admin/#/widgets?open=${widgetId}`);
  const dialog = page.getByRole("dialog");
  const row = dialog.locator(".sf-nav");
  await expect(category(dialog, "General")).toHaveAttribute("aria-selected", "true");
  await expect(row).toHaveClass(/\bmore-end\b/);
  await expect(row).not.toHaveClass(/\bmore-start\b/);
  // The last category: scrolled into the row, clear of the fade, which is now on the other side.
  await category(dialog, "Embed code").click();
  await expect(row).toHaveClass(/\bmore-start\b/);
  await expect(row).not.toHaveClass(/\bmore-end\b/);
  const [box, tab] = [await row.boundingBox(), await category(dialog, "Embed code").boundingBox()];
  expect(tab.x).toBeGreaterThanOrEqual(box.x);
  expect(tab.x + tab.width).toBeLessThanOrEqual(box.x + box.width + 1);

  // Save at the bottom of the screen and the categories at the top, at the start of the form and at its end (the
  // preview, last, above Save).
  await category(dialog, "General").click();
  const body = dialog.locator(".dlg-body");
  const foot = dialog.locator(".sf-foot");
  const edges = async () => {
    const [b, f, s] = [await body.boundingBox(), await foot.boundingBox(), await dialog.locator(".sf-side").boundingBox()];
    return { footAtBottom: Math.abs(f.y + f.height - (b.y + b.height)) <= 1, sideAtTop: Math.abs(s.y - b.y) <= 1 };
  };
  const both = { footAtBottom: true, sideAtTop: true };
  await expect.poll(edges).toEqual(both);
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
  await expect.poll(edges).toEqual(both);
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect.poll(edges).toEqual(both);
  const [aside, end] = [await dialog.locator(".sf-aside").boundingBox(), await foot.boundingBox()];
  expect(aside.y + aside.height).toBeLessThanOrEqual(end.y + 1);
});

test("the widget preview shows the button text of the language whose tab is open, else the main one", async ({ page }) => {
  const { widgetId } = seed();
  await signIn(page);
  await page.goto(`/admin/#/widgets?open=${widgetId}`);
  const dialog = page.getByRole("dialog");
  const words = dialog.locator(".sf-aside .wl .wl-words");
  const shownIn = dialog.locator(".sf-aside .wl-preview > p").first();
  await category(dialog, "Button and hint").click();
  await dialog.locator('[name="theme.launcherStyle"]').selectOption("pill");
  await dialog.getByRole("textbox", { name: "Button text" }).fill("Chiedi a noi");
  await expect(words).toHaveText("Chiedi a noi");
  await expect(shownIn).toBeHidden();
  await category(dialog, "Texts for visitors").click();
  await dialog.getByRole("button", { name: "+ Add a language" }).click();
  const language = dialog.locator(".lang-add button").first();
  const code = await language.getAttribute("lang");
  await language.click();
  const own = dialog.locator(`[name="texts.${code}.launcherLabel"]`);
  await own.fill("Ask us");
  await expect(words).toHaveText("Ask us");
  await expect(shownIn).toHaveText(/^Texts: /);
  // Without its own, that language's visitors read the main one.
  await own.fill("");
  await expect(words).toHaveText("Chiedi a noi");
  await own.fill("Ask us");
  await dialog.getByRole("tablist", { name: "Languages of these texts" }).getByRole("tab").first().click();
  await expect(words).toHaveText("Chiedi a noi");
  await expect(shownIn).toBeHidden();
});
