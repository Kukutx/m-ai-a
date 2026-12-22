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
      // One rule with the classic console: optional said in the label (or its group's legend), required by
      // `required` and never by «*» or «(required)», and no placeholder that repeats the label or gives an instruction.
      const label = (c.labels?.[0]?.textContent ?? "").trim();
      const legend = c.closest("fieldset")?.querySelector(":scope > legend")?.textContent ?? "";
      const exempt = c.tagName === "SELECT" || c.disabled || c.readOnly || c.closest("[data-all-optional]");
      if (!exempt && !c.required && !/\((optional|facoltativ[oaie])\)/i.test(`${label} ${legend}`)) found.push(`${named(c)}: not required, and its label does not say «(facoltativo)»`);
      if (/\*\s*$|\((required|obbligatori[oaie])\)/i.test(label)) found.push(`${named(c)}: required said in the label, not by \`required\``);
      const example = (c.getAttribute("placeholder") ?? "").trim();
      if (example && (example.toLowerCase() === label.toLowerCase() || /[.!:]$|=|\b(optional|required|leave|empty|enter|write|choose|select|separated|facoltativ\w*|obbligatori\w*|lascia|vuoto|scrivi|inserisci|scegli|separat\w*)\b/i.test(example)))
        found.push(`${named(c)}: its placeholder «${example}» repeats the label or gives an instruction`);
      const placeholder = (c.getAttribute("placeholder") ?? "").trim().toLowerCase();
      // As words: a placeholder «id» is not repeated by «identify».
      const within = (text, part) => new RegExp(`(^|[^\\p{L}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(text);
      for (const id of (c.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)) {
        const hint = document.getElementById(id)?.textContent?.trim().toLowerCase();
        if (placeholder && hint && (within(hint, placeholder) || within(placeholder, hint))) found.push(`${named(c)}: its hint repeats the placeholder`);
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
        // At half the row, a select shows each of its choices whole (else the row stacks: FormRow `whole`).
        for (const select of beside ? row.querySelectorAll("select") : []) {
          const style = getComputedStyle(select);
          const context = document.createElement("canvas").getContext("2d");
          context.font = style.font;
          const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          for (const option of select.options) if (context.measureText(option.text).width > room + 1) found.push(`${named(select)}: «${option.text}» cut at half the row`);
        }
      }
    }
    // Nothing shown under a field: no empty line taking a gap under its control.
    for (const below of root.querySelectorAll('[data-slot="field-below"]'))
      if (getComputedStyle(below).display !== "none" && ![...below.children].some(shown)) found.push(`${named(below.closest('[data-slot="field"]').querySelector("input, select, textarea"))}: an empty line under the field`);
    for (const fold of root.querySelectorAll('details[data-slot="advanced"]')) if (fold.open && !fold.dataset.opened) found.push("«Advanced settings» open before anything asks for it");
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
      const more = page.getByRole("button", { name: /^More actions for / }).first();
      await more.scrollIntoViewIfNeeded();
      await more.click();
      await page.getByRole("menuitem", { name: "Add to a test set" }).click();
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
    const confirm = page.getByRole("dialog", { name: /^Conferm/ }).last();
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
    const open = page.getByRole("button", { name: `Altre azioni per ${PHONE_QUESTION}`, exact: true }).first();
    await open.scrollIntoViewIfNeeded();
    await open.click();
    await page.getByRole("menuitem", { name: "Aggiungi a una serie di test" }).click();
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
    const top = page.locator('main [data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Domande più frequenti", exact: true }) });
    const suggest = top.getByRole("button", { name: /^Altre azioni per / }).first();
    await suggest.scrollIntoViewIfNeeded();
    await suggest.click();
    await page.getByRole("menuitem", { name: "Aggiungi alle domande suggerite" }).click();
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

/** The choices of a select its width cuts, measured with its own font: empty when each shows whole. */
const cutChoices = (select) =>
  select.evaluate((select) => {
    const style = getComputedStyle(select);
    const context = document.createElement("canvas").getContext("2d");
    context.font = style.font;
    // The arrow sits in the end padding: the room is the content box.
    const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return [...select.options].filter((o) => context.measureText(o.text).width > room + 1).map((o) => o.text);
  });

/** Whether a field's example (its placeholder) shows whole, measured with the field's own font. */
const wholeExample = (input) =>
  input.evaluate((input) => {
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    context.font = style.font;
    // With 12 px to spare: the same text draws a few pixels wider on another machine (CI) than here.
    return context.measureText(input.placeholder).width + 12 <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });

/** Opens «Advanced settings» in `dialog` as a person does, marked so the audit knows it was asked for. */
async function openAdvanced(dialog) {
  const summary = dialog.locator('details[data-slot="advanced"] > summary');
  await summary.click();
  await summary.evaluate((s) => (s.parentElement.dataset.opened = "yes"));
}

/** The names of the fields under «Advanced settings», in order. */
const folded = (dialog) =>
  dialog.locator('details[data-slot="advanced"]').evaluate((d) => [...d.querySelectorAll("input, select, textarea")].map((c) => c.labels?.[0]?.textContent?.trim()));

for (const width of [1366, 2576]) {
  test(`Knowledge's source form at ${width} px: basics in view, the rest folded in the same place for every type, on the pattern`, async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    await page.setViewportSize({ width, height: width > 2000 ? 1440 : 768 });
    await signIn(page);
    await openFromMenu(page, "knowledge");
    await page.getByRole("button", { name: "Add knowledge" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add knowledge" });
    await expect(dialog.getByRole("textbox", { name: "URL", exact: true })).toBeFocused();
    for (const [type, first, more] of [
      ["website", "Max pages", []],
      ["api", "Max items", ["ID field (optional)", "Pagination"]],
      ["suggestions", "Max items", ["Rank field (optional)"]],
    ]) {
      await dialog.getByRole("combobox", { name: "Type" }).selectOption(type);
      expect(await audit(dialog), type).toEqual([]);
      const names = await folded(dialog);
      expect(names.slice(0, 2), type).toEqual([first, "Keep in sync"]);
      for (const name of more) expect(names, type).toContain(name);
      await openAdvanced(dialog);
      expect(await audit(dialog), `${type}, opened`).toEqual([]);
      await dialog.locator('details[data-slot="advanced"] > summary').click();
    }
    // An API's Test is never off: pressed with no address, the URL field says so and takes the focus.
    await dialog.getByRole("combobox", { name: "Type" }).selectOption("api");
    const url = dialog.getByRole("textbox", { name: "URL", exact: true });
    await url.fill("");
    await expect(dialog.getByRole("button", { name: "Test the API" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Test the API" }).click();
    await expect(url).toBeFocused();
    // Its hint (the API's own) and then what is missing, in that order (GOV.UK: aria-describedby="hint error").
    await expect(url).toHaveAccessibleDescription("An address that answers a GET request with JSON. Write the URL to test.");
    expect(await audit(dialog)).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const leave = page.getByRole("button", { name: "Leave without saving" });
    if (await leave.isVisible().catch(() => false)) await leave.click();
    await expect(dialog).toBeHidden();
  });
}

test("Knowledge's API source form on a phone, text at 125 %, in Italian: on the pattern, folded and opened, no sideways scrolling, no choice or example cut", async ({ page, request, baseURL }) => {
  await setUp(request, baseURL);
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page, "it");
  await openFromMenu(page, "knowledge");
  await page.getByRole("button", { name: "Aggiungi una fonte" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Aggiungi una fonte" });
  // Each kind of source with an address shows its example whole.
  for (const type of ["website", "sitemap", "suggestions", "api"]) {
    await dialog.getByRole("combobox", { name: "Tipo" }).selectOption(type);
    expect(await wholeExample(dialog.getByRole("textbox", { name: "URL", exact: true })), type).toBe(true);
  }
  expect(await audit(dialog)).toEqual([]);
  // Each kind of source, and each way of paging, shows whole when chosen.
  expect(await cutChoices(dialog.getByRole("combobox", { name: "Tipo" }))).toEqual([]);
  await openAdvanced(dialog);
  // Opened just above the footer, the fold brings its first setting into view (not under the footer); the focus stays
  // on the toggle.
  const first = dialog.locator('details[data-slot="advanced"] > div > *').first();
  const footer = dialog.locator('[data-slot="dialog-footer"]');
  await expect
    .poll(async () => {
      const [f, b] = await Promise.all([first.boundingBox(), footer.boundingBox()]);
      return f.y >= 0 && f.y + f.height <= b.y + 1;
    })
    .toBe(true);
  await expect(dialog.locator('details[data-slot="advanced"] > summary')).toBeFocused();
  expect(await audit(dialog)).toEqual([]);
  expect(await cutChoices(dialog.getByRole("combobox", { name: "Paginazione" }))).toEqual([]);
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  const leave = page.getByRole("button", { name: "Esci senza salvare" });
  if (await leave.isVisible().catch(() => false)) await leave.click();
  await expect(dialog).toBeHidden();
  // Prova la ricerca: the question's example shows whole.
  await page.getByRole("button", { name: "Prova la ricerca" }).first().click();
  expect(await wholeExample(page.getByRole("dialog", { name: "Prova la ricerca" }).getByRole("searchbox", { name: "Domanda" }))).toBe(true);
});

test("Knowledge's other forms at 1366 px: documents, upload, search, a verified answer, on the pattern", async ({ page, request, baseURL }) => {
  await setUp(request, baseURL);
  const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
  const made = await request.post("/v1/admin/sources", { headers: admin, data: { name: "Forms audit answers", type: "answers", url: null, access: ["public"], maxPages: 1 } });
  expect(made.ok()).toBe(true);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  await openFromMenu(page, "knowledge");
  const row = (name) => page.locator("tr, li").filter({ hasText: name }).filter({ visible: true }).first();

  await row("Getting started (demo)").getByRole("button", { name: "Documents" }).click();
  const documents = page.getByRole("dialog", { name: "Getting started (demo)", exact: true });
  await expect(documents.getByRole("list", { name: "Documents" })).toBeVisible();
  // Opened on a list: on its title, not in the search.
  await expect(documents.getByRole("heading", { name: "Getting started (demo)", exact: true })).toBeFocused();
  await documents.getByRole("button", { name: "Add a document" }).click();
  await expect(documents.getByRole("textbox", { name: "Title", exact: true })).toBeFocused();
  expect(await audit(documents.locator("form"))).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(documents).toBeHidden();

  await row("Getting started (demo)").getByRole("button", { name: "More actions for Getting started (demo)" }).click();
  await page.getByRole("menuitem", { name: "Upload files" }).click();
  const upload = page.getByRole("dialog", { name: "Upload to Getting started (demo)" });
  await expect(upload).toBeVisible();
  expect(await audit(upload)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(upload).toBeHidden();

  await page.getByRole("button", { name: "Test search" }).first().click();
  const search = page.getByRole("dialog", { name: "Test search" });
  await expect(search).toBeVisible();
  expect(await audit(search)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();

  await row("Forms audit answers").getByRole("button", { name: "Answers: Forms audit answers", exact: true }).click();
  const answers = page.getByRole("dialog", { name: "Forms audit answers", exact: true });
  await expect(answers.getByRole("heading", { name: "Forms audit answers", exact: true })).toBeFocused();
  await answers.getByRole("button", { name: "Add an answer" }).click();
  await expect(answers.getByRole("textbox", { name: "Question" })).toBeFocused();
  expect(await audit(answers.locator("form").filter({ has: page.getByRole("textbox", { name: "Question" }) }))).toEqual([]);
  await page.keyboard.press("Escape");
  const leave = page.getByRole("button", { name: "Leave without saving" });
  if (await leave.isVisible().catch(() => false)) await leave.click();
  if (await answers.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  await expect(answers).toBeHidden();

  await openFromMenu(page, "insights");
  const write = page.getByRole("button", { name: /^Write the answer/ }).first();
  await write.scrollIntoViewIfNeeded();
  await write.click();
  const verify = page.getByRole("dialog", { name: "Save as verified answer" });
  await expect(verify.getByRole("textbox", { name: "Answer", exact: true })).toBeVisible();
  expect(await audit(verify)).toEqual([]);
});
