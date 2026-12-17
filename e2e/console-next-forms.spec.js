// The new console's form pattern (docs/console-form-pattern.md) measured in a browser, where it can go wrong in ways a
// unit test cannot see: at 1366 and 2576 px, Insights' windows and a readiness confirmation have every label in its
// field's head with «?» right after the label's text, no hint repeating its placeholder, two fields of a row level
// (within 1 px) and a field alone taking the whole row, «Advanced settings» closed, no empty line under a field; the
// window is filtered by the assistant the page is. On a phone with the text at 125 %, Conversations folds the site, the
// assistant and the period under the icon button «Filtri» beside the search (its toolbar on tablets and phones:
// e2e/console-next-filters.spec.js). The rules one by one: apps/console/test/form.test.tsx, console-forms.test.tsx.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
const QUESTION = "The form for the electronic identity card does not open: where do I find it?";
/** A visitor's question as long as the one of the phone review (it grows the question's field to three lines there). */
const PHONE_QUESTION = "Il modulo per la carta d'identità elettronica non si apre: dove lo trovo?";

test.beforeEach(() => clearSignInLimits(preview.database));

/** Once per run: a visitor's question the knowledge does not cover, a second assistant with an English version and a
 * site of its own, and a test set of each assistant (the other assistant's first in the list). */
let ready;
function setUp(request, origin) {
  ready ??= (async () => {
    const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
    const post = async (path, data, headers) => {
      const res = await request.post(path, { headers: { origin, ...headers }, data });
      expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
      return res.json();
    };
    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin })).json();
    const { name: assistantName } = await (await request.get(`/v1/admin/assistants/${assistantId}`, { headers: admin })).json();
    const other = await post(
      "/v1/admin/assistants",
      { name: "One-stop desk", greeting: "Good morning.", suggestions: ["How do I renew my identity card?"], mainLanguage: "en", texts: { it: { name: "Sportello unico", greeting: "Buongiorno.", suggestions: [] } } },
      admin,
    );
    await post("/v1/admin/widgets", { name: "One-stop desk site", assistantId: other.id, allowedOrigins: [origin], defaultLocale: "en" }, admin);
    await post("/v1/admin/evals", { name: "Aa one-stop desk questions", assistantId: other.id }, admin);
    await post("/v1/admin/evals", { name: "Front desk questions", assistantId }, admin);
    const { token } = await post("/v1/sessions", { widgetId: seed(preview.state).widgetId, anonymousId: `console-forms-${Date.now()}-visitor` });
    for (const content of [QUESTION, PHONE_QUESTION]) {
      const conversation = await post("/v1/conversations", {}, { authorization: `Bearer ${token}` });
      const { run } = await post(`/v1/conversations/${conversation.id}/runs`, { content }, { authorization: `Bearer ${token}` });
      await expect
        .poll(async () => (await (await request.get(`/v1/runs/${run.id}`, { headers: { origin, authorization: `Bearer ${token}` } })).json()).status, { timeout: 30_000 })
        .not.toMatch(/^(queued|running)$/);
    }
    return { assistantId, assistantName };
  })();
  return ready;
}

async function signIn(page, lang = "en") {
  await page.addInitScript((l) => localStorage.setItem("m-ai-a-console-lang", l), lang);
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openFromMenu(page, id) {
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  if (drawer) await page.getByRole("button", { name: OPENER }).click();
  await settled(page, async () => {
    await page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}(\\?.*)?$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/** What breaks the pattern inside `root`, in words: empty when nothing does. */
const audit = (root) =>
  root.evaluate((root) => {
    const shown = (n) => n.getClientRects().length > 0;
    const named = (c) => c.labels?.[0]?.textContent?.trim() || c.getAttribute("aria-label") || c.id;
    const found = [];
    for (const c of root.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      if (!shown(c) || c.type === "checkbox" || c.type === "radio") continue;
      const head = c.closest('[data-slot="field"]')?.querySelector(':scope > [data-slot="field-head"]');
      if (!head?.querySelector("label")) found.push(`${named(c)}: its label is not in the field's head`);
      const placeholder = (c.getAttribute("placeholder") ?? "").trim().toLowerCase();
      for (const id of (c.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)) {
        const hint = document.getElementById(id)?.textContent?.trim().toLowerCase();
        if (placeholder && hint && (hint.includes(placeholder) || placeholder.includes(hint))) found.push(`${named(c)}: its hint repeats the placeholder`);
      }
    }
    for (const help of root.querySelectorAll('[data-slot="field-help"]')) {
      if (!shown(help)) continue;
      const label = help.previousElementSibling;
      if (help.closest('[data-slot="note"]')) continue;
      if (!help.parentElement?.matches('[data-slot="field-head"]') || label?.tagName !== "LABEL") {
        found.push(`«?» ${help.getAttribute("aria-label")}: not right after a label`);
        continue;
      }
      // Right after the label's last word, on its line.
      const range = document.createRange();
      range.selectNodeContents(label);
      const end = [...range.getClientRects()].at(-1);
      const box = help.getBoundingClientRect();
      if (box.left < end.right - 30 || box.left > end.right + 12 || Math.abs((box.top + box.bottom) / 2 - (end.top + end.bottom) / 2) > end.height / 2)
        found.push(`«?» ${help.getAttribute("aria-label")}: not right after the label's text`);
    }
    for (const row of root.querySelectorAll('[data-slot="field-row"]')) {
      if (!shown(row)) continue;
      const fields = [...row.firstElementChild.children].filter(shown);
      const width = row.getBoundingClientRect().width;
      if (fields.length === 1 && Math.abs(fields[0].getBoundingClientRect().width - width) > 1) found.push("a field alone in a row leaves an empty cell");
      if (fields.length === 2) {
        const [a, b] = fields.map((f) => f.querySelector("input, select, textarea").getBoundingClientRect());
        const beside = Math.abs(a.top - b.top) < a.height;
        if (beside && (Math.abs(a.top - b.top) > 1 || Math.abs(a.height - b.height) > 1)) found.push("two fields of a row are not level");
      }
    }
    // Nothing shown under a field: no empty line taking a gap under its control.
    for (const below of root.querySelectorAll('[data-slot="field-below"]'))
      if (getComputedStyle(below).display !== "none" && ![...below.children].some(shown)) found.push(`${named(below.closest('[data-slot="field"]').querySelector("input, select, textarea"))}: an empty line under the field`);
    for (const fold of root.querySelectorAll('details[data-slot="advanced"]')) if (fold.open) found.push("«Advanced settings» open before anything asks for it");
    return found;
  });

for (const width of [1366, 2576]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width > 2000 ? 1440 : 768 } });

    test("Insights' windows: on the pattern, filtered by the page's assistant", async ({ page, request, baseURL }) => {
      await setUp(request, baseURL);
      await signIn(page);
      await openFromMenu(page, "insights");
      // The page filtered by the seed's assistant: its test set is chosen, not the first in the list.
      const { assistantName } = await setUp(request, baseURL);
      await settled(page, () => page.getByRole("combobox", { name: "Assistant" }).first().selectOption({ label: assistantName }));
      const toSet = page.getByRole("button", { name: /^Add to a test set/ }).first();
      await toSet.scrollIntoViewIfNeeded();
      await toSet.click();
      const sets = page.getByRole("dialog", { name: "Add to a test set" });
      await expect(sets).toBeVisible();
      await expect(sets.getByRole("combobox", { name: "Test set" })).toBeFocused();
      await expect(sets.getByRole("combobox", { name: "Test set" }).locator("option:checked")).toHaveText("Front desk questions");
      expect(await audit(sets)).toEqual([]);
      await sets.getByRole("button", { name: "Cancel" }).click();
      await expect(sets).toBeHidden();

      const toSuggested = page.getByRole("button", { name: /^Add to suggested questions/ }).first();
      await toSuggested.scrollIntoViewIfNeeded();
      await toSuggested.click();
      const suggested = page.getByRole("dialog", { name: "Add to suggested questions" });
      await expect(suggested).toBeVisible();
      expect(await audit(suggested)).toEqual([]);
      // The assistant with another language: Assistant and Language side by side, level.
      await suggested.getByRole("combobox", { name: "Assistant" }).selectOption({ label: "One-stop desk" });
      await expect(suggested.getByRole("combobox", { name: "Language" })).toBeVisible();
      expect(await audit(suggested)).toEqual([]);
      const [a, l] = await Promise.all([suggested.getByRole("combobox", { name: "Assistant" }).boundingBox(), suggested.getByRole("combobox", { name: "Language" }).boundingBox()]);
      expect(Math.abs(a.y - l.y)).toBeLessThanOrEqual(1);
      expect(l.x).toBeGreaterThan(a.x + a.width);
    });

    test("a readiness confirmation: its note on the pattern, what is recorded in sight above «Confirm»", async ({ page, request, baseURL }) => {
      await setUp(request, baseURL);
      await signIn(page);
      const line = page.locator('li[data-kind="readiness"]');
      await line.getByRole("button").click();
      const list = page.getByRole("dialog", { name: /^Widgets not ready/ });
      await expect(list).toBeVisible();
      await list.getByRole("button", { name: "Confirm…" }).first().click();
      const confirm = page.getByRole("dialog", { name: /^Confirm/ });
      await expect(confirm).toBeVisible();
      expect(await audit(confirm)).toEqual([]);
      // With a mouse, on its note, not on the «?» before it (opened over the list, whose focus trap undoes an autoFocus).
      const note = confirm.getByRole("textbox", { name: "Note (optional)", exact: true });
      await expect(note).toBeFocused();
      await expect(note).toHaveAccessibleDescription("Who decided, and on which document.");
      await expect(confirm.getByRole("button", { name: /^More about/ })).toHaveCount(0);
      await expect(confirm.getByText("Your name and today's date are recorded with the confirmation and shown in the list.")).toBeVisible();
      await expect(confirm.getByRole("button", { name: "Confirm", exact: true })).toHaveAccessibleDescription("Your name and today's date are recorded with the confirmation and shown in the list.");
    });
  });
}

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a readiness confirmation opens on its title: no keyboard over «Conferma» for an optional note", async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    await signIn(page);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await page.locator('li[data-kind="readiness"]').getByRole("button").tap();
    const list = page.getByRole("dialog", { name: /^Widgets not ready/ });
    await expect(list).toBeVisible();
    await list.getByRole("button", { name: "Confirm…" }).first().tap();
    const confirm = page.getByRole("dialog", { name: /^Confirm/ });
    await expect(confirm.getByRole("heading", { name: /^Confirm/ })).toBeFocused();
    await expect(confirm.getByRole("textbox", { name: "Note (optional)", exact: true })).not.toBeFocused();
  });
});

/** How many words the last line of `title` holds, as it wraps (one line: all of them). */
const lastLineWords = (title) =>
  title.evaluate((t) => {
    const text = [...t.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()) ?? t.firstChild;
    const tops = [];
    for (const m of text.textContent.matchAll(/\S+/g)) {
      const r = document.createRange();
      r.setStart(text, m.index);
      r.setEnd(text, m.index + m[0].length);
      tops.push(Math.round(r.getClientRects()[0].top));
    }
    return tops.filter((y) => y === tops.at(-1)).length;
  });

test.describe("on a phone, the text at 125 %", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

  test("a readiness confirmation: its title never leaves one word alone on its last line", async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signIn(page, "it");
    await page.locator('li[data-kind="readiness"]').getByRole("button").click();
    const list = page.getByRole("dialog", { name: /^Widget non pronti/ });
    await expect(list).toBeVisible();
    expect(await lastLineWords(list.locator('[data-slot="dialog-title"]'))).not.toBe(1);
    await list.getByRole("button", { name: /^Conferma/ }).first().click();
    const confirm = page.getByRole("dialog", { name: /^Conferma/ }).last();
    await expect(confirm).toBeVisible();
    expect(await lastLineWords(confirm.locator('[data-slot="dialog-title"]'))).toBeGreaterThan(1);
  });

  test("Conversations: the search, and «Filtri» holding the site, the assistant and the period", async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signIn(page, "it");
    await openFromMenu(page, "conversations");
    const filters = page.getByRole("button", { name: "Filtri", exact: true });
    const period = page.getByRole("combobox", { name: "Ultima attività" });
    await expect(filters).toHaveAttribute("aria-expanded", "false");
    await expect(period).toBeHidden();
    await expect(page.getByRole("combobox", { name: "Sito" })).toBeHidden();
    // The search's placeholder whole, with the icon button beside it on its line.
    const search = page.getByRole("searchbox");
    expect(
      await search.evaluate((input) => {
        // Measured as the page draws it: a canvas may measure with a fallback font, wider than the theme's.
        const style = getComputedStyle(input);
        const probe = document.createElement("span");
        probe.textContent = input.placeholder;
        Object.assign(probe.style, { font: style.font, letterSpacing: style.letterSpacing, position: "absolute", whiteSpace: "pre", visibility: "hidden" });
        document.body.append(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        // Within the content box (an input's clientWidth already leaves out its padding in Chromium).
        const edges = ["borderLeftWidth", "borderRightWidth", "paddingLeft", "paddingRight"].reduce((sum, k) => sum + parseFloat(style[k]), 0);
        return width <= input.getBoundingClientRect().width - edges;
      }),
    ).toBe(true);
    const [box, button] = await Promise.all([search.boundingBox(), filters.boundingBox()]);
    expect(Math.abs(box.y + box.height / 2 - (button.y + button.height / 2))).toBeLessThanOrEqual(2);
    expect(button.x).toBeGreaterThan(box.x + box.width);
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Sito", "Assistente", "Ultima attività"]) await expect(page.getByRole("combobox", { name })).toBeVisible();
    // Each across the page's width.
    const content = await page.locator("main#main > div").evaluate((c) => c.getBoundingClientRect().width - parseFloat(getComputedStyle(c).paddingLeft) - parseFloat(getComputedStyle(c).paddingRight));
    expect(Math.abs((await period.boundingBox()).width - content)).toBeLessThanOrEqual(1);
    await period.selectOption({ index: 1 });
    await expect(page.getByRole("button", { name: "Filtri (1)" })).toBeVisible();
    // No page wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("Insights' test-set window: every field and hint above its footer, the long description read from the line start", async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signIn(page, "it");
    await openFromMenu(page, "insights");
    const open = page.getByRole("button", { name: `Aggiungi a una serie di test: ${PHONE_QUESTION}`, exact: true }).first();
    await open.scrollIntoViewIfNeeded();
    await open.click();
    const sets = page.getByRole("dialog", { name: "Aggiungi a una serie di test" });
    await expect(sets).toBeVisible();
    await expect(sets.getByRole("combobox", { name: "Serie di test" })).toBeFocused();
    // Fields 4 steps apart on a phone (20 px at this text size), not 6.
    expect(await sets.locator("form").evaluate((f) => parseFloat(getComputedStyle(f).rowGap))).toBeLessThanOrEqual(20.5);
    // As the window opens, nothing scrolled: the last field's hint whole above the footer, not under it (a label on two
    // lines pushed it there). Found by the field's description, whatever its words.
    const last = sets.locator("form textarea").last();
    const hint = sets.locator(`[id="${(await last.getAttribute("aria-describedby")).split(" ")[0]}"]`);
    await expect(hint).toBeVisible();
    expect(await sets.evaluate((d) => d.scrollTop)).toBe(0);
    const [footer, box] = await Promise.all([sets.locator('[data-slot="dialog-footer"]').boundingBox(), hint.boundingBox()]);
    expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
    // The title and the description read from the start of each line, as in every dialog (never centred); the title's
    // lines balanced, not «Aggiungi a una serie di» over «test».
    const header = sets.locator('[data-slot="dialog-header"]');
    expect(await header.evaluate((h) => getComputedStyle(h).textAlign)).toBe("start");
    expect(await lastLineWords(sets.locator('[data-slot="dialog-title"]'))).not.toBe(1);
    await sets.getByRole("button", { name: "Annulla" }).click();
    await expect(sets).toBeHidden();
    const suggest = page.getByRole("button", { name: /^Aggiungi alle domande suggerite/ }).first();
    await suggest.scrollIntoViewIfNeeded();
    await suggest.click();
    const suggested = page.getByRole("dialog", { name: "Aggiungi alle domande suggerite" });
    await expect(suggested).toBeVisible();
    expect(await lastLineWords(suggested.locator('[data-slot="dialog-title"]'))).not.toBe(1);
  });
});

test("Conversations at 1366 px: the filters in the row, no «Filtri»", async ({ page, request, baseURL }) => {
  await setUp(request, baseURL);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openFromMenu(page, "conversations");
  await expect(page.getByRole("button", { name: /^Filters/ })).toBeHidden();
  const [search, period] = await Promise.all([page.getByRole("searchbox").boundingBox(), page.getByRole("combobox", { name: "Last activity" }).boundingBox()]);
  expect(Math.abs(search.y - period.y)).toBeLessThanOrEqual(2);
});

test("an assistant's name that half a row would cut: Assistant and Language one under the other, each across", async ({ page, request, baseURL }) => {
  await setUp(request, baseURL);
  const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
  const made = await request.post("/v1/admin/assistants", {
    headers: admin,
    data: { name: "Assistant of the one-stop desk for businesses and citizens", greeting: "Good morning.", suggestions: [], mainLanguage: "en" },
  });
  expect(made.status()).toBe(201);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openFromMenu(page, "insights");
  const toSuggested = page.getByRole("button", { name: /^Add to suggested questions/ }).first();
  await toSuggested.scrollIntoViewIfNeeded();
  await toSuggested.click();
  const suggested = page.getByRole("dialog", { name: "Add to suggested questions" });
  await suggested.getByRole("combobox", { name: "Assistant", exact: true }).selectOption({ label: "One-stop desk" });
  const [a, l] = await Promise.all([suggested.getByRole("combobox", { name: "Assistant", exact: true }).boundingBox(), suggested.getByRole("combobox", { name: "Language", exact: true }).boundingBox()]);
  expect(l.y).toBeGreaterThan(a.y + a.height);
  expect(Math.abs(a.width - l.width)).toBeLessThanOrEqual(1);
  expect(await audit(suggested)).toEqual([]);
});
