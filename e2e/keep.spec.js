import { expect, seed, test } from "./helpers.js";

// Keeping a conversation on this device (1.0.49) in a real browser, on a widget that keeps the rest only in the open tab:
// nothing in localStorage until the visitor chooses, the menu item by keyboard, the conversation back in a new tab (as
// after the browser is closed), History with only what was kept, stopping and the end of the days. The close question is
// off (its flows: keep-ask.spec.js): the chat asks nothing, and what the device keeps opens that conversation only.

test.use({ locale: "it-IT", timezoneId: "Europe/Rome" });

const KEEP = { storage: "session", history: true, keep: true, keepDays: 7 };
const FIRST = "Quali documenti servono per la carta d'identità?";
const SECOND = "Quando è aperto l'ufficio anagrafe?";

/** An Italian assistant and a widget of their own with `features`; `remove()` deletes both. */
async function keepWidget(request, features = KEEP) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  const assistant = await admin("POST", "/assistants", { name: `Comune ${Date.now()}`, greeting: "Buongiorno, come posso aiutarti?", mainLanguage: "it" });
  const { widget } = await admin("POST", "/widgets", { name: "Keep test", assistantId: assistant.id, allowedOrigins: [origin], defaultLocale: "it", features });
  return {
    widget,
    remove: async () => {
      await request.delete(`/v1/admin/widgets/${widget.id}`, { headers });
      await request.delete(`/v1/admin/assistants/${assistant.id}`, { headers });
    },
  };
}

/** Opens the demo page in Italian and the chat; its panel. */
async function openChat(page, widgetId) {
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  return panel;
}

async function ask(panel, text) {
  const input = panel.getByRole("textbox");
  await input.fill(text);
  await input.press("Enter");
  await expect(panel.locator(".ga-msg-user").filter({ hasText: text })).toBeVisible();
  await expect(panel.locator(".ga-msg-assistant").last()).toBeVisible();
  await expect(panel.getByRole("button", { name: "Interrompi la risposta" })).toHaveCount(0, { timeout: 20_000 });
}

/** The widget's items in localStorage. */
const stored = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("m-ai-a:")).sort());
const keptRecord = (page, widgetId) => page.evaluate((w) => JSON.parse(localStorage.getItem(`m-ai-a:${w}:kept`) ?? "null"), widgetId);
const menuButton = (panel) => panel.locator("[aria-haspopup=menu]");
const keepItem = (panel) => panel.getByRole("menuitem", { name: /^(Conserva per 7 giorni|Non conservare più)$/ });
/** What the server gives for an anonymous id: its conversations' titles, or why it gives none. */
async function reaches(request, widgetId, anonymousId) {
  const s = await request.post("/v1/sessions", { headers: { origin: `http://localhost:${process.env.E2E_PORT ?? 8788}` }, data: { widgetId, anonymousId } });
  if (!s.ok()) return (await s.json()).error.details.reason;
  const list = await request.get("/v1/conversations?limit=50", { headers: { authorization: `Bearer ${(await s.json()).token}` } });
  return (await list.json()).items.map((c) => c.title);
}

test("kept from the menu by keyboard: back in a new tab, History lists only it, stopping leaves nothing on the device", async ({ page, request }) => {
  const w = await keepWidget(request);
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    // A second conversation in the same tab: the one kept.
    await menuButton(panel).click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await ask(panel, SECOND);
    expect(await stored(page), "nothing in localStorage before the visitor chooses").toEqual([]);

    // By keyboard: the menu opens on Enter, End reaches Delete conversation (1.0.50) and the item is above it, its line
    // under it is its description.
    await menuButton(panel).focus();
    await page.keyboard.press("Enter");
    // There once the server said the conversation has an id of its own.
    await expect(keepItem(panel)).toBeVisible();
    await page.keyboard.press("End");
    await expect(panel.getByRole("menuitem", { name: "Cancella conversazione" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    const item = keepItem(panel);
    await expect(item).toBeFocused();
    await expect(item).toHaveAccessibleName("Conserva per 7 giorni");
    await expect(item).toHaveAccessibleDescription("Solo su questo dispositivo");
    await page.screenshot({ path: test.info().outputPath("menu-keep.png") });
    await page.keyboard.press("Enter");

    // The notice, polite (no alert), and focus back on the menu button; only the kept record in localStorage.
    const banner = panel.locator(".ga-banner");
    await expect(banner).toContainText("chi lo usa potrà riaprirla.");
    await expect(banner).not.toHaveAttribute("role", "alert");
    await expect(menuButton(panel)).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("kept-notice.png") });
    expect(await stored(page)).toEqual([`m-ai-a:${w.widget.id}:kept`]);
    const [record] = await keptRecord(page, w.widget.id);
    // It opens the conversation kept, not the other one of that tab.
    expect(await reaches(request, w.widget.id, record.a)).toEqual([expect.stringContaining("anagrafe")]);
    // 7 calendar days in the visitor's time zone, shown in figures with the time (1.0.55), the year when it is not this one.
    const shown = await page.evaluate(({ t, u }) => {
      const end = new Date(t);
      end.setDate(end.getDate() + 7);
      const year = new Date(u).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined;
      return {
        // The server's end, a moment sooner than this device's clock says.
        same: end.getTime() - u >= 0 && end.getTime() - u < 60_000,
        text: new Date(u).toLocaleString("it", { day: "numeric", month: "numeric", year, hour: "numeric", minute: "2-digit" }),
        // The menu says it with the weekday and the month in words, as before.
        long: new Date(u).toLocaleString("it", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }),
      };
    }, record);
    expect(shown.same).toBe(true);
    await expect(banner).toContainText(`fino a ${shown.text}`);

    // In this tab, History still finds both; the chat closed asks nothing.
    await menuButton(panel).click();
    await panel.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(panel.locator(".ga-history-open")).toHaveCount(2);
    await panel.getByRole("button", { name: "Chiudi la chat" }).click();
    await expect(panel).not.toHaveClass(/ga-open/);

    // A new tab, as after the browser is closed (its sessionStorage starts empty): the kept conversation is there.
    await page.close();
    const again = await page.context().newPage();
    const panel2 = await openChat(again, w.widget.id);
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: SECOND })).toBeVisible();
    await menuButton(panel2).click();
    await expect(keepItem(panel2)).toHaveAccessibleName("Non conservare più");
    await expect(keepItem(panel2)).toHaveAccessibleDescription(`Conservata fino a ${shown.long}`);
    await again.screenshot({ path: test.info().outputPath("menu-stop.png") });

    // History: the first conversation was not kept.
    await panel2.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(panel2.locator(".ga-history-open")).toHaveCount(1);
    await panel2.locator(".ga-history-open").first().click();
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: SECOND })).toBeVisible();

    // Stop keeping: nothing of the widget is left in localStorage, and the id it was kept with opens nothing; this tab
    // still shows it, and goes on with it.
    await menuButton(panel2).click();
    await keepItem(panel2).click();
    await expect(panel2.locator(".ga-banner")).toContainText("La conversazione non è più conservata su questo dispositivo");
    expect(await stored(again)).toEqual([]);
    await expect.poll(() => reaches(request, w.widget.id, record.a)).toBe("identity_ended");
    await ask(panel2, "E il sabato?");
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: SECOND })).toBeVisible();

    await again.close();
    const third = await page.context().newPage();
    const panel3 = await openChat(third, w.widget.id);
    await expect(panel3.locator(".ga-msg-user")).toHaveCount(0);
    expect(await stored(third)).toEqual([]);
  } finally {
    await w.remove();
  }
});

test("two tabs: one stops keeping, and it goes from the other; past its days nothing comes back and the record goes", async ({ page, request }) => {
  const w = await keepWidget(request);
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    await menuButton(panel).click();
    await keepItem(panel).click();
    await expect(panel.locator(".ga-banner")).toBeVisible();

    const other = await page.context().newPage();
    const panelB = await openChat(other, w.widget.id);
    await expect(panelB.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();

    // Tab A stops keeping: it goes on there, and leaves tab B, which had it from the device.
    await menuButton(panel).click();
    await keepItem(panel).click();
    expect(await stored(page)).toEqual([]);
    await expect(panelB.locator(".ga-msg-user")).toHaveCount(0);
    await expect(panel.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();
    // Kept again from tab A, then its days pass (the record is moved 8 days back).
    await menuButton(panel).click();
    await expect(keepItem(panel)).toHaveAccessibleName("Conserva per 7 giorni");
    await keepItem(panel).click();
    await expect.poll(() => stored(page)).toEqual([`m-ai-a:${w.widget.id}:kept`]);
    await other.evaluate((id) => {
      const key = `m-ai-a:${id}:kept`;
      const back = 8 * 86_400_000;
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).map((k) => ({ ...k, t: k.t - back, u: k.u - back }))));
    }, w.widget.id);
    await page.close();
    await other.close();

    const late = await page.context().newPage();
    const panelC = await openChat(late, w.widget.id);
    await expect(panelC.locator(".ga-msg-user")).toHaveCount(0);
    expect(await stored(late)).toEqual([]);
  } finally {
    await w.remove();
  }
});

test("off by default: no item, nothing in localStorage", async ({ page, request }) => {
  const w = await keepWidget(request, { storage: "session", history: true });
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    await menuButton(panel).click();
    await expect(panel.getByRole("menuitem", { name: "Nuova conversazione" })).toBeVisible();
    await expect(keepItem(panel)).toHaveCount(0);
    expect(await stored(page)).toEqual([]);
  } finally {
    await w.remove();
  }
});
