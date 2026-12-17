import { expect, seed, test } from "./helpers.js";
import { openChat } from "./handoff-widget.js";

// The assistant's offer of a person (1.0.47) in view with its answers (1.0.54), as in the demo: a sourced answer first,
// then "Vorrei parlare con un operatore". The card's Yes and No were left 142 px below the end of the conversation on
// a laptop. On a 2553×1382 screen at 150 %, a 1366×768 laptop (light and dark) and a phone at 125 % text, in the
// `institutional` preset, with the processor slowed six times; the file runs in the phone project (its name) and sets
// each size itself.

const CARD = "Vuoi parlare con un operatore?";
const YES = "Sì, parla con un operatore";
const NO = "No, continua con l'assistente";
const QUESTION = "Come si rinnova la carta d'identità?";

/** An assistant with a person on call and one source, and a widget in the institutional preset; `remove()` deletes them. */
async function sourcedWidget(request) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const call = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  const source = await call("POST", "/sources", { name: `Carta d'identità ${Date.now()}`, type: "manual" });
  await call("PUT", `/sources/${source.id}/documents`, {
    externalId: "cie",
    title: "Carta d'identità elettronica",
    content:
      "Per rinnovare la carta d'identità elettronica si prenota un appuntamento all'anagrafe, con una fototessera recente e la carta scaduta. Il costo è di 22,21 euro; la carta arriva per posta in circa sei giorni lavorativi.",
  });
  const assistant = await call("POST", "/assistants", {
    name: `Assistente del Comune ${Date.now()}`,
    greeting: "Buongiorno, come posso aiutarti?",
    suggestions: [QUESTION],
    mainLanguage: "it",
    sourceIds: [source.id],
    handoff: { enabled: true, message: "Ho inoltrato la tua richiesta all'ufficio.", url: "https://www.comune.example.it/contatti", label: null, phone: null, email: null },
  });
  // No model here: the answer quotes the source once it is read (the suggested question says when).
  const ready = async () => (await call("GET", `/assistants/${assistant.id}/suggestions`)).lists.flatMap((l) => l.items.map((i) => i.quotesReady));
  await expect.poll(ready, { timeout: 20_000 }).toEqual([true]);
  const { widget } = await call("POST", "/widgets", { name: "Offer in view", assistantId: assistant.id, allowedOrigins: [origin], defaultLocale: "it", theme: { preset: "institutional", subtitle: "Servizi al cittadino" } });
  return {
    widget,
    remove: async () => {
      await request.delete(`/v1/admin/widgets/${widget.id}`, { headers });
      await request.delete(`/v1/admin/assistants/${assistant.id}`, { headers });
      await request.delete(`/v1/admin/sources/${source.id}`, { headers });
    },
  };
}

/** Both answers of the card fully inside the conversation's visible area. */
async function answersInView(panel, at) {
  const body = await panel.locator(".ga-body").boundingBox();
  const card = panel.locator(".ga-msg-assistant").getByRole("group", { name: CARD });
  for (const name of [YES, NO]) {
    const box = await card.getByRole("button", { name }).boundingBox();
    expect(box, `${name} at ${at} ms`).not.toBeNull();
    expect(box.y + box.height, `${name} at ${at} ms: its bottom inside the conversation`).toBeLessThanOrEqual(body.y + body.height + 0.5);
    expect(box.y, `${name} at ${at} ms: its top inside the conversation`).toBeGreaterThanOrEqual(body.y - 0.5);
  }
}

async function offerAfterASourcedAnswer(page, request, textSize) {
  const w = await sourcedWidget(request);
  try {
    const cdp = await page.context().newCDPSession(page);
    // A slow device (or a busy one): the scroll event of the widget's own scroll to the end arrives after the card grew.
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    if (textSize) await cdp.send("Page.setFontSizes", { fontSizes: { standard: textSize, fixed: 13 } });
    const { panel } = await openChat(page, w.widget.id);
    const input = panel.getByRole("textbox");
    await input.fill(QUESTION);
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-assistant").last()).toContainText("22,21 euro");
    await expect(panel.locator(".ga-msg-assistant .ga-actions").last()).toBeAttached();
    await input.fill("Vorrei parlare con un operatore");
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-assistant").getByRole("group", { name: CARD })).toBeVisible();
    const shown = Date.now();
    for (const at of [600, 2000]) {
      await page.waitForTimeout(Math.max(0, shown + at - Date.now()));
      await answersInView(panel, at);
    }
  } finally {
    await w.remove();
  }
}

const SIZES = [
  ["on a 2553×1382 screen at 150 %", { viewport: { width: 1702, height: 921 }, deviceScaleFactor: 1.5, isMobile: false, hasTouch: false }],
  ["on a 1366×768 laptop", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false }],
  ["on a 1366×768 laptop in dark mode", { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, colorScheme: "dark" }],
  ["on a phone at 125 % text", { viewport: { width: 390, height: 844 } }, 20],
];

for (const [where, use, textSize] of SIZES)
  test.describe(where, () => {
    test.use(use);
    test("after a sourced answer, the offer of a person shows its Yes and No, 0.6 s and 2 s after it appears", async ({ page, request }) => {
      await offerAfterASourcedAnswer(page, request, textSize);
    });
  });
