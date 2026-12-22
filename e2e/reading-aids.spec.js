import { expect, expectAccessible, openCategory, seed, signIn, test } from "./helpers.js";

// The reading aids (1.0.55) as a visitor meets them on a website (the demo page, in Italian): the text size in the
// chat's menu and answers read aloud. A browser here has no voice installed, so the page gets a speech synthesis with
// one device voice that the test reads back.

/** Installed before the page's scripts: window.__spoken lists what was read (and "cancel"); __voice.finish() ends a reading. */
function scriptedVoice() {
  const spoken = (window.__spoken = []);
  const voice = { name: "Voce del dispositivo", lang: "it-IT", localService: true, default: true, voiceURI: "device-it" };
  let queue = [];
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
      this.lang = "";
      this.voice = null;
    }
  };
  const synth = {
    getVoices: () => [voice],
    speak(u) {
      spoken.push({ text: u.text, lang: u.lang, voice: u.voice?.name });
      queue.push(u);
    },
    cancel() {
      spoken.push("cancel");
      const was = queue;
      queue = [];
      for (const u of was) u.onerror?.({ error: "interrupted" });
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.__voice = {
    /** The voice reads to the end, as the browser does after the last part. */
    finish: () => {
      const was = queue;
      queue = [];
      for (const u of was) u.onend?.({});
    },
  };
}

/**
 * An Italian assistant whose suggested question its own manual source answers, and a widget of it with `theme`;
 * `texts`: its versions in other languages (the chat's menu lists them). `another(features)` makes a second widget,
 * `call(method, path, body)` calls the admin API, `remove()` deletes them all.
 */
async function italianAssistant(request, theme, texts = undefined) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const call = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  const source = await call("POST", "/sources", { name: `Sportello ${Date.now()}`, type: "manual" });
  await call("PUT", `/sources/${source.id}/documents`, {
    externalId: "carta",
    title: "Come si rinnova la carta d'identità",
    content: "Per rinnovare la carta d'identità prenota un appuntamento allo sportello. Porta una fototessera recente e la carta scaduta.",
  });
  const assistant = await call("POST", "/assistants", { name: `Assistente ${Date.now()}`, suggestions: ["Come rinnovo la carta d'identità?"], mainLanguage: "it", sourceIds: [source.id], texts });
  const ready = async () => (await call("GET", `/assistants/${assistant.id}/suggestions`)).lists.flatMap((l) => l.items.map((i) => i.quotesReady));
  await expect.poll(ready, { timeout: 20_000 }).toEqual([true]);
  const ids = [];
  const make = async (data) => {
    const { widget } = await call("POST", "/widgets", { name: "Reading aids", assistantId: assistant.id, allowedOrigins: [origin], defaultLocale: "it", ...data });
    ids.push(widget.id);
    return widget;
  };
  return {
    widget: await make({ theme }),
    another: (features) => make({ features }),
    call,
    remove: async () => {
      for (const id of ids) await call("DELETE", `/widgets/${id}`);
      await call("DELETE", `/assistants/${assistant.id}`);
      await call("DELETE", `/sources/${source.id}`);
    },
  };
}

async function open(page, widgetId) {
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.locator(".ga-launcher").click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  await expect(panel.locator(".ga-welcome .ga-suggestion").first()).toBeVisible();
  return panel;
}

const fontSize = (locator) => locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test("institutional style: the visitor picks a larger text in the menu by keyboard, kept for the next visit; the launcher keeps its size", async ({ page, request }) => {
  const w = await italianAssistant(request, { preset: "institutional" });
  try {
    let panel = await open(page, w.widget.id);
    const input = panel.getByRole("textbox");
    const normal = await fontSize(input);
    const launcherSize = async () => {
      const { width, height } = await page.locator(".ga-launcher").boundingBox();
      return { width, height };
    };
    const launcher = await launcherSize();

    const more = panel.getByRole("button", { name: "Altre azioni" });
    await more.focus();
    await page.keyboard.press("Enter");
    const sizes = panel.getByRole("group", { name: "Dimensione del testo" });
    await expect(sizes).toBeVisible();
    await expect(sizes.getByRole("menuitemradio", { name: "Normale" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("End");
    const larger = sizes.getByRole("menuitemradio", { name: "Molto grande" });
    await expect(larger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(larger).toHaveAttribute("aria-checked", "true");
    await expect(sizes.getByRole("menuitemradio", { name: "Normale" })).toHaveAttribute("aria-checked", "false");
    // The menu stays open, the text grows at once by 30 %; the button on the page does not.
    await expect(sizes).toBeVisible();
    await expect.poll(() => fontSize(input)).toBeCloseTo(normal * 1.3, 0);
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(sizes).toBeHidden();
    await expect(more).toBeFocused();
    expect(await launcherSize()).toEqual(launcher);

    // The next visit starts with the same size.
    panel = await open(page, w.widget.id);
    await expect.poll(() => fontSize(panel.getByRole("textbox"))).toBeCloseTo(normal * 1.3, 0);
    await panel.getByRole("button", { name: "Altre azioni" }).click();
    await expect(panel.getByRole("menuitemradio", { name: "Molto grande" })).toHaveAttribute("aria-checked", "true");
    await panel.getByRole("menuitemradio", { name: "Normale" }).click();
    await expect.poll(() => fontSize(panel.getByRole("textbox"))).toBeCloseTo(normal, 1);
  } finally {
    await w.remove();
  }
});

test("institutional style: an answer is read aloud by the device's voice in Italian, and stops on the button or when the chat closes", async ({ page, request }) => {
  const w = await italianAssistant(request, { preset: "institutional" });
  try {
    await page.addInitScript(scriptedVoice);
    const panel = await open(page, w.widget.id);
    await panel.locator(".ga-welcome .ga-suggestion").first().click();
    const answer = panel.locator(".ga-msg-assistant").last();
    await expect(panel.locator(".ga-msg-assistant > .ga-actions").last()).toBeVisible();
    const speak = answer.getByRole("button", { name: "Leggi ad alta voce" });
    await expect(speak).toBeVisible();
    // Beside Copy, in the same row.
    expect(await answer.locator(".ga-actions .ga-icon-btn").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")))).toEqual(
      expect.arrayContaining(["Copia", "Leggi ad alta voce"]),
    );

    await speak.click();
    const stop = answer.getByRole("button", { name: "Interrompi la lettura" });
    await expect(stop).toBeVisible();
    const spoken = await page.evaluate(() => window.__spoken);
    expect(spoken.length).toBeGreaterThan(0);
    expect(spoken.every((s) => s.lang === "it-IT" && s.voice === "Voce del dispositivo")).toBe(true);
    // The answer's words, without the source numbers (the source's title ends with one on screen).
    expect(spoken.map((s) => s.text).join(" ")).toContain("fototessera");
    expect(spoken.map((s) => s.text)).toContain("Come si rinnova la carta d'identità");
    expect(spoken.filter((s) => /\d$/.test(s.text))).toEqual([]);
    await expectAccessible(page);

    await stop.click();
    await expect(answer.getByRole("button", { name: "Leggi ad alta voce" })).toBeVisible();
    expect(await page.evaluate(() => window.__spoken.at(-1))).toBe("cancel");

    // Read to the end: the button is the speaker again.
    await answer.getByRole("button", { name: "Leggi ad alta voce" }).click();
    await expect(stop).toBeVisible();
    await page.evaluate(() => window.__voice.finish());
    await expect(answer.getByRole("button", { name: "Leggi ad alta voce" })).toBeVisible();

    // Closing the chat stops the reading.
    await answer.getByRole("button", { name: "Leggi ad alta voce" }).click();
    await expect(stop).toBeVisible();
    await page.evaluate(() => window.__spoken.splice(0));
    await panel.getByRole("button", { name: "Chiudi la chat" }).first().click();
    await expect.poll(() => page.evaluate(() => window.__spoken)).toEqual(["cancel"]);
  } finally {
    await w.remove();
  }
});

test("default style: no text sizes, no speaker and no extra file until the widget turns them on", async ({ page, request }) => {
  const w = await italianAssistant(request, undefined);
  try {
    await page.addInitScript(scriptedVoice);
    const loaded = [];
    page.on("request", (r) => loaded.push(new URL(r.url()).pathname));
    let panel = await open(page, w.widget.id);
    await panel.locator(".ga-welcome .ga-suggestion").first().click();
    await expect(panel.locator(".ga-msg-assistant > .ga-actions").last()).toBeVisible();
    await expect(panel.locator(".ga-speak")).toHaveCount(0);
    await expect(panel.locator(".ga-text-group")).toHaveCount(0);
    expect(loaded.filter((p) => /\/access\.[0-9a-f]+\.js$/.test(p))).toEqual([]);

    // Turned on in the widget's settings: both are offered, with the default style too.
    const on = await w.another({ largerText: true, readAloud: true });
    panel = await open(page, on.id);
    await expect(panel.getByRole("button", { name: "Altre azioni" })).toBeVisible();
    await panel.getByRole("button", { name: "Altre azioni" }).click();
    await expect(panel.getByRole("group", { name: "Dimensione del testo" })).toBeVisible();
    await page.keyboard.press("Escape");
    await panel.locator(".ga-welcome .ga-suggestion").first().click();
    await expect(panel.locator(".ga-msg-assistant").last().getByRole("button", { name: "Leggi ad alta voce" })).toBeVisible();
    expect(loaded.filter((p) => /\/access\.[0-9a-f]+\.js$/.test(p))).toHaveLength(1);
  } finally {
    await w.remove();
  }
});

/** The chat's name and greeting in seven more languages: with Italian, the eight a public service's widget may offer. */
const EIGHT = Object.fromEntries(
  [
    ["en", "Virtual assistant", "Hello, how can I help?"],
    ["fr", "Assistant virtuel", "Bonjour, comment puis-je vous aider ?"],
    ["es", "Asistente virtual", "Hola, ¿en qué puedo ayudarte?"],
    ["ar", "المساعد الافتراضي", "مرحبا، كيف يمكنني مساعدتك؟"],
    ["uk", "Віртуальний помічник", "Вітаю, чим можу допомогти?"],
    ["sq", "Asistenti virtual", "Përshëndetje, si mund t'ju ndihmoj?"],
    ["ro", "Asistent virtual", "Bună ziua, cu ce vă pot ajuta?"],
  ].map(([lang, name, greeting]) => [lang, { name, greeting }]),
);

test("eight languages at Extra large: the menu stays inside the chat and scrolls, every item reachable by keyboard", async ({ browser, request }) => {
  // Two screens, each a new visitor with an answer to make the menu its longest.
  test.setTimeout(120_000);
  const w = await italianAssistant(request, { preset: "institutional" }, EIGHT);
  try {
    for (const [width, height, textScale] of [
      [1366, 768, 1],
      [390, 844, 1.25],
    ]) {
      const context = await browser.newContext({ viewport: { width, height }, baseURL: test.info().project.use.baseURL, locale: "it-IT" });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * textScale), fixed: Math.round(13 * textScale) } });
      const panel = await open(page, w.widget.id);
      // In a conversation, where the menu has the most to offer.
      await panel.locator(".ga-welcome .ga-suggestion").first().click();
      await expect(panel.locator(".ga-msg-assistant > .ga-actions").last()).toBeVisible();
      const more = panel.getByRole("button", { name: "Altre azioni" });
      await more.click();
      await panel.getByRole("menuitemradio", { name: "Molto grande" }).click();
      await page.keyboard.press("Escape");
      await more.focus();
      await page.keyboard.press("Enter");
      const menu = panel.locator("#ga-menu");
      await expect(menu).toBeVisible();
      // Eight languages and three sizes, larger: taller than the room, so it scrolls within the panel.
      await expect(menu.locator(".ga-menu-group:not(.ga-text-group) [role=menuitemradio]")).toHaveCount(8);
      const [box, room] = await Promise.all([menu.boundingBox(), panel.boundingBox()]);
      expect(box.y + box.height, `${width}px`).toBeLessThanOrEqual(room.y + room.height + 1);
      expect(await menu.evaluate((m) => m.scrollHeight > m.clientHeight)).toBe(true);
      const inView = async () => {
        const item = await page.evaluateHandle(() => document.querySelector("[data-m-ai-a]").shadowRoot.activeElement);
        return item.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const m = el.closest("#ga-menu").getBoundingClientRect();
          return r.top >= m.top - 1 && r.bottom <= m.bottom + 1;
        });
      };
      // The last language and, back at the top, the sizes: each in view once focused.
      await page.keyboard.press("End");
      expect(await inView(), `${width}px, last language`).toBe(true);
      await page.keyboard.press("Home");
      expect(await inView(), `${width}px, first item`).toBe(true);
      const normal = panel.getByRole("menuitemradio", { name: "Normale" });
      await normal.focus();
      expect(await inView(), `${width}px, Normale`).toBe(true);
      await page.keyboard.press("Enter");
      await expect(normal).toHaveAttribute("aria-checked", "true");
      await context.close();
    }
  } finally {
    await w.remove();
  }
});

test("console: the reading aids follow the style chosen until changed there; only a changed one is saved", async ({ page, request }) => {
  const w = await italianAssistant(request, undefined);
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${w.widget.id}`);
    const dialog = page.locator("dialog[open]");
    const larger = dialog.getByRole("checkbox", { name: /^Larger text \(A\+\)/ });
    const aloud = dialog.getByRole("checkbox", { name: /^Read answers aloud/ });
    const style = async (value) => {
      await openCategory(page, "Appearance");
      await dialog.getByLabel("Style", { exact: true }).selectOption(value);
      await openCategory(page, "Messages");
    };
    await openCategory(page, "Messages");
    await expect(larger).not.toBeChecked();
    await expect(aloud).not.toBeChecked();
    await style("institutional");
    await expect(larger).toBeChecked();
    await expect(aloud).toBeChecked();
    // Changed here: it stays as ticked, the other one goes on following the style.
    await aloud.uncheck();
    await style("default");
    await expect(larger).not.toBeChecked();
    await expect(aloud).not.toBeChecked();
    await style("institutional");
    await expect(larger).toBeChecked();
    await expect(aloud).not.toBeChecked();
    // After the save, the widget's readiness check, which opens when the widget is not ready yet.
    const checked = page.waitForResponse((r) => r.url().includes(`/v1/admin/widgets/${w.widget.id}/readiness`));
    await dialog.getByRole("button", { name: "Save" }).click();
    await checked;
    // One widget: "Readiness check: <its name>" (the title short, the name under it).
    const readiness = page.getByRole("dialog", { name: /^Readiness check(: |$)/ });
    if (await readiness.count()) await readiness.getByRole("button", { name: "Close" }).first().click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // The untouched one stays unsaved, so on the site it keeps following the style the page shows (data-preset).
    const features = (await w.call("GET", `/widgets/${w.widget.id}`)).features;
    expect(features).not.toHaveProperty("largerText");
    expect(features.readAloud).toBe(false);
  } finally {
    await w.remove();
  }
});
