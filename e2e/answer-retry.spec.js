// A verified answer saved for a reply or a gap (1.0.55): a save whose mark could not be written keeps the dialog open
// with the reason, and Save sends the same answer again, which marks it. A question already answered opens on that
// answer, never on the assistant's reply; one found only when saving is replaced once agreed. A visitor's message of
// several lines is one question, so two gaps that start with the same greeting are answered apart.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
/** A time of day as the console writes it in English (3:32 PM) or with a 24-hour clock. */
const TIME = String.raw`\d{1,2}[:.]\d{2}(\s?[AP]M)?`;
/** Words no other spec's knowledge holds, with no digits (a run of digits could be masked as personal data). */
const unique = () => Date.now().toString().replace(/\d/g, (d) => "qwzxkvjyph"[d]);

async function adminApi(page, method, path, data) {
  const res = await page.request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
}

/** A visitor asks `question` on the demo widget; returns once it is answered. */
async function askAsVisitor(page, baseURL, question) {
  const visitor = { origin: baseURL };
  const post = async (path, data, token) => (await page.request.post(path, { headers: { ...visitor, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data })).json();
  const session = (await post("/v1/sessions", { widgetId: seed().widgetId, anonymousId: `e2e-retry-${Date.now()}-abcdefghij` })).token;
  const conv = (await post("/v1/conversations", {}, session)).id;
  const run = (await post(`/v1/conversations/${conv}/runs`, { content: question }, session)).run.id;
  await expect.poll(async () => (await (await page.request.get(`/v1/runs/${run}`, { headers: { ...visitor, authorization: `Bearer ${session}` } })).json()).status).toBe("completed");
}

/** Opens the conversation that starts with `question` in Conversations; returns the assistant's reply in it. */
async function openReply(page, question) {
  await page.getByRole("button", { name: question }).first().click();
  // The conversation's dialog, also once the answer's dialog opens over it.
  const reply = page.locator("dialog[open]", { has: page.locator(".msg") }).last().locator(".msg").nth(1);
  await expect(reply).toBeVisible();
  return reply;
}

test("a save that could not be marked keeps the dialog open with the reason, and Save again sends the same answer and marks the reply", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Come si rinnova il lasciapassare ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Retry answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    // The first save goes through, but its answer says the mark could not be written.
    const puts = [];
    let first = null;
    await page.route(`**/v1/admin/sources/${source.id}/answers`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      puts.push(route.request().postDataJSON());
      if (first) return route.fallback();
      const res = await route.fetch();
      first = await res.json();
      return route.fulfill({ response: res, json: { ...first, origin: { linked: false, corrected: false } } });
    });
    await signIn(page);
    await openPage(page, "conversations");
    const reply = await openReply(page, question);
    // Its two buttons stand side by side: one height, one line.
    const sizes = await reply.locator(".who .btn").evaluateAll((all) => all.map((el) => { const box = el.getBoundingClientRect(); return `${box.top.toFixed(1)} ${box.height.toFixed(1)}`; }));
    expect(sizes).toHaveLength(2);
    expect(new Set(sizes).size, sizes.join(" | ")).toBe(1);
    // Underlined with a mouse too, on one line with the name beside them.
    expect(await reply.locator(".who .btn").evaluateAll((all) => all.map((el) => getComputedStyle(el).textDecorationLine))).toEqual(["underline", "underline"]);
    const feet = await reply.locator(".who").evaluate((el) => {
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT));
      const found = [];
      while (texts.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        found.push(range.getBoundingClientRect().bottom);
      }
      return found;
    });
    expect(Math.max(...feet) - Math.min(...feet), feet.join(" ")).toBeLessThanOrEqual(0.5);
    await reply.getByRole("button", { name: "Correct this answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    await dialog.locator('textarea[name="answer"]').fill("Allo sportello, con un documento.");
    await dialog.getByRole("button", { name: "Save" }).click();

    // The dialog stays, with the reason in it; the reply is not marked.
    await expect(dialog.locator(".notice.warn")).toHaveText(new RegExp(`^Verified answer saved at ${TIME}, but it could not be marked as written for this question: save it again to mark it\\.$`));
    await expect(dialog).toBeVisible();
    await expect(reply).not.toContainText(/Corrected on /);

    // Save again: the same answer, with its id and what it was written for. Marked now, the dialog closes.
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    expect(puts).toHaveLength(2);
    expect(puts[0].id).toBeUndefined();
    expect(puts[1]).toMatchObject({ id: first.id, answer: puts[0].answer, origin: puts[0].origin });
    await expect(reply.getByRole("button", { name: "Correct this answer" })).toHaveCount(0);
    await expect(reply).toContainText(/Corrected on /);
    expect(await adminApi(page, "GET", `/sources/${source.id}/answers`)).toHaveLength(1);
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("«Correct this answer» on a question that already has a verified answer opens that answer with its text, not the reply", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Dove si ritira il tesserino ${word}?`;
  // A source no assistant reads: the reply is not corrected by it, so «Correct this answer» stays.
  const source = await adminApi(page, "POST", "/sources", { name: `Saved before ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await adminApi(page, "PUT", `/sources/${source.id}/answers`, { question, answer: "All'ufficio relazioni con il pubblico." });
    await signIn(page);
    await openPage(page, "conversations");
    const reply = await openReply(page, question);
    await reply.getByRole("button", { name: "Correct this answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await expect(dialog.getByLabel("Save in")).toHaveValue(source.id);
    await expect(dialog.locator('textarea[name="answer"]')).toHaveValue("All'ufficio relazioni con il pubblico.");
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("an answer the dialog did not show is replaced only after a question that shows its text; Cancel keeps it", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Dove si ritira il badge ${word}?`;
  const other = `Quando apre lo sportello ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Rewritten answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await adminApi(page, "PUT", `/sources/${source.id}/answers`, { question: other, answer: "Dal lunedì al venerdì." });
    await signIn(page);
    await openPage(page, "conversations");
    const reply = await openReply(page, question);
    await reply.getByRole("button", { name: "Correct this answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    // The question rewritten to one the source already answers, after its text was shown for another.
    await dialog.locator('textarea[name="question"]').fill(other);
    await dialog.locator('textarea[name="answer"]').fill("Tutti i giorni.");
    await dialog.getByRole("button", { name: "Save" }).click();
    const confirm = page.getByRole("dialog", { name: "Replace the answer this question already has?" });
    await expect(confirm).toContainText("Dal lunedì al venerdì.");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.locator(".notice.warn")).toHaveText("Not saved: the answer the question already has stays as it is.");
    expect((await adminApi(page, "GET", `/sources/${source.id}/answers`)).map((a) => a.answer)).toEqual(["Dal lunedì al venerdì."]);

    // Replaced once agreed: the same answer, with the new text.
    await dialog.getByRole("button", { name: "Save" }).click();
    await confirm.getByRole("button", { name: "Replace" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await adminApi(page, "GET", `/sources/${source.id}/answers`)).map((a) => [a.question, a.answer])).toEqual([[other, "Tutti i giorni."]]);
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("two gaps that start with the same greeting are answered apart: the second never replaces the first one's answer", async ({ page, baseURL }) => {
  const word = unique();
  const renew = `Come rinnovo il lasciapassare ${word}?`;
  const pay = `Dove si paga la mensa ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Greeting answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, `Buongiorno\n${renew}`);
    await askAsVisitor(page, baseURL, `Buongiorno\n${pay}`);
    await signIn(page);
    await openPage(page, "insights");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Knowledge gaps" }) });
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    const answerGap = async (asked, text) => {
      await card.locator("table:not(details table) tr", { hasText: asked }).getByRole("button", { name: "Write the answer" }).click();
      // The visitor's message is one question, on one line.
      await expect.soft(dialog.locator('textarea[name="question"]')).toHaveValue(`Buongiorno ${asked}`);
      await dialog.getByLabel("Save in").selectOption({ label: source.name });
      await dialog.locator('textarea[name="answer"]').fill(text);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
    };
    await answerGap(renew, "Allo sportello del municipio.");
    await answerGap(pay, "Alla cassa della scuola.");
    const answers = (await adminApi(page, "GET", `/sources/${source.id}/answers`)).map((a) => [a.question, a.answer]).sort();
    expect(answers).toEqual([
      [`Buongiorno ${renew}`, "Allo sportello del municipio."],
      [`Buongiorno ${pay}`, "Alla cassa della scuola."],
    ].sort());
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});
