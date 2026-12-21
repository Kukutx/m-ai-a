import { expect, seed, test } from "./helpers.js";

// The question at the first close whether to keep the conversation on this device (features.keepAsk, 1.0.55), in a real
// browser, on a widget that keeps the rest only in the open tab: a close by the visitor asks once; No deletes it from
// this device and a reload shows nothing of it; Yes keeps it for a new tab; a tab closed asks nothing and leaves the
// storage setting to decide.

test.use({ locale: "it-IT", timezoneId: "Europe/Rome" });

const ASK = { storage: "session", history: true, keep: true, keepDays: 7, keepAsk: true };
const FIRST = "Quali documenti servono per la carta d'identità?";
const QUESTION = "Conservare questa conversazione su questo dispositivo per 7 giorni?";

/** An Italian assistant and a widget of their own with `features`; `remove()` deletes both. */
async function askWidget(request, features = ASK) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  const assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, greeting: "Buongiorno, come posso aiutarti?", mainLanguage: "it" });
  const { widget } = await admin("POST", "/widgets", { name: "Keep ask test", assistantId: assistant.id, allowedOrigins: [origin], defaultLocale: "it", features });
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
  if (!page.url().includes(widgetId)) await page.goto(`/demo?widget=${widgetId}&locale=it`);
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

const closeButton = (panel) => panel.getByRole("button", { name: "Chiudi la chat" });
const card = (panel) => panel.getByRole("group", { name: QUESTION });
const kept = (page, widgetId) => page.evaluate((w) => JSON.parse(localStorage.getItem(`m-ai-a:${w}:kept`) ?? "[]").map((k) => k.c), widgetId);
const conversation = (page, widgetId) => page.evaluate((w) => sessionStorage.getItem(`m-ai-a:${w}:conversation`), widgetId);

/** Fails the test on any browser dialog (a leave-the-page box included). */
const noDialogs = (page) => page.on("dialog", (d) => void d.dismiss().then(() => expect(d.type(), `a ${d.type()} dialog`).toBe("none")));

test("a close by the visitor asks once, in the panel; closing again without choosing closes and asks nothing more", async ({ page, request }) => {
  const w = await askWidget(request);
  noDialogs(page);
  try {
    const panel = await openChat(page, w.widget.id);
    // Nothing exchanged yet: the close closes.
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    await openChat(page, w.widget.id);
    await ask(panel, FIRST);

    await closeButton(panel).click();
    await expect(panel).toHaveClass(/ga-open/);
    await expect(card(panel)).toBeVisible();
    await expect(card(panel)).toContainText("Chi usa questo browser potrà riaprirla. Scegli «Sì» solo se usi un tuo dispositivo, non un computer pubblico. Il server la conserva a parte, secondo le regole del sito.");
    // The question first, read with its line, not an answer.
    await expect(card(panel)).toBeFocused();
    await expect(panel.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("keep-ask.png") });

    // Closed again without choosing: not an answer; nothing kept, nothing asked again.
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    expect(await kept(page, w.widget.id)).toEqual([]);
    await openChat(page, w.widget.id);
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    await expect(card(panel)).toHaveCount(0);
  } finally {
    await w.remove();
  }
});

test("No deletes it from this device only: the panel closes, a reload shows nothing of it, the server still has it", async ({ page, request }) => {
  const w = await askWidget(request);
  noDialogs(page);
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    const id = await conversation(page, w.widget.id);
    expect(id).toBeTruthy();
    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "No", exact: true }).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    expect(await kept(page, w.widget.id)).toEqual([]);
    expect(await conversation(page, w.widget.id)).toBeNull();

    await page.reload();
    const again = await openChat(page, w.widget.id);
    await expect(again.locator(".ga-msg-user")).toHaveCount(0);
    // History on this device does not list it.
    await again.locator("[aria-haspopup=menu]").click();
    await again.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(again.locator(".ga-history-open")).toHaveCount(0);

    // The server keeps it under the site's rules (the console's conversation list).
    const res = await request.get(`/v1/admin/conversations/${id}/messages`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).items.some((m) => m.content === FIRST)).toBe(true);
  } finally {
    await w.remove();
  }
});

test("Yes keeps it for a new tab; a tab closed with the chat open asks nothing and the tab storage forgets what was not kept", async ({ page, request }) => {
  const w = await askWidget(request);
  noDialogs(page);
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "Sì, conserva" }).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    expect(await kept(page, w.widget.id)).toHaveLength(1);

    // As after the browser is closed: the kept conversation is there; its close asks nothing (kept).
    await page.close({ runBeforeUnload: true });
    const next = await page.context().newPage();
    noDialogs(next);
    const panel2 = await openChat(next, w.widget.id);
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();

    // A new conversation in this tab, answered, and the tab closed with the chat open: no prompt, no dialog.
    await panel2.locator("[aria-haspopup=menu]").click();
    await panel2.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await expect(card(panel2)).toHaveCount(0);
    await ask(panel2, "Quando è aperto lo sportello?");
    await next.close({ runBeforeUnload: true });

    // The next tab gets the kept one back, not the one left unanswered at the close.
    const last = await page.context().newPage();
    noDialogs(last);
    const panel3 = await openChat(last, w.widget.id);
    await expect(panel3.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();
    await expect(panel3.locator(".ga-msg-user").filter({ hasText: "Quando è aperto lo sportello?" })).toHaveCount(0);
  } finally {
    await w.remove();
  }
});

test("off by default: the close closes", async ({ page, request }) => {
  const w = await askWidget(request, { storage: "session", history: true, keep: true });
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    await expect(panel.locator(".ga-keep-ask")).toHaveCount(0);
  } finally {
    await w.remove();
  }
});

test("default `new` start: the way back to the last conversation stays after a reload and on another page of the site, until it is opened", async ({ page, request }) => {
  const w = await askWidget(request, { history: true });
  noDialogs(page);
  const back = (panel) => panel.getByRole("button", { name: "Continua la conversazione precedente" });
  const previous = () => page.evaluate((id) => sessionStorage.getItem(`m-ai-a:${id}:previous`), w.widget.id);
  try {
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    // Opened again: a new start, with one row leading back.
    await openChat(page, w.widget.id);
    await expect(back(panel)).toBeVisible();
    await expect(panel.locator(".ga-msg-user")).toHaveCount(0);
    await closeButton(panel).click();

    // Reloaded: still there, nothing asked.
    await page.reload();
    const reloaded = await openChat(page, w.widget.id);
    await expect(back(reloaded)).toBeVisible();
    await expect(reloaded.locator(".ga-resume")).toHaveCount(0);
    await closeButton(reloaded).click();

    // Another page of the site in this tab: still there; it opens the conversation, and then it is gone.
    await page.goto(`/demo?widget=${w.widget.id}&locale=it&page=2`);
    const other = await openChat(page, w.widget.id);
    await back(other).click();
    await expect(other.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();
    expect(await previous()).toBeNull();
  } finally {
    await w.remove();
  }
});

test("each kept conversation is kept on its own: the next person at this computer reaches the kept one and no other, on the server too", async ({ page, request }) => {
  const w = await askWidget(request);
  noDialogs(page);
  const id = () => conversation(page, w.widget.id);
  try {
    // One kept.
    const panel = await openChat(page, w.widget.id);
    await ask(panel, FIRST);
    const kept1 = await id();
    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "Sì, conserva" }).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    // One declined.
    await openChat(page, w.widget.id);
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await ask(panel, "Quando è aperto lo sportello?");
    const declined = await id();
    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "No", exact: true }).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    // One left without an answer to the question: the tab is closed.
    await openChat(page, w.widget.id);
    await ask(panel, "Quanto costa il rinnovo?");
    const left = await id();
    expect(new Set([kept1, declined, left]).size).toBe(3);
    await page.close({ runBeforeUnload: true });

    // The next person opens the widget in a new tab: the kept conversation, and only it, with the server's own answers.
    const next = await page.context().newPage();
    noDialogs(next);
    const panel2 = await openChat(next, w.widget.id);
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: FIRST })).toBeVisible();
    const token = await next.evaluate((wid) => JSON.parse(sessionStorage.getItem(`m-ai-a:${wid}:session`) ?? "null")?.token, w.widget.id);
    expect(token).toBeTruthy();
    const headers = { authorization: `Bearer ${token}` };
    const list = await request.get("/v1/conversations?limit=50", { headers });
    expect(list.ok(), await list.text()).toBe(true);
    expect((await list.json()).items.map((c) => c.id)).toEqual([kept1]);
    for (const other of [declined, left]) {
      const res = await request.get(`/v1/conversations/${other}/messages`, { headers });
      expect(res.status(), other).toBe(404);
    }
  } finally {
    await w.remove();
  }
});
