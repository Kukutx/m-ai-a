import { allowConsoleError, expect, seed, test } from "./helpers.js";
import { handoffWidget, openChat as openHandoffChat } from "./handoff-widget.js";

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
    await expect(card(panel)).toContainText("Chi usa questo browser potrà riaprirla. Scegliere «Sì» solo su un dispositivo personale, non su un computer pubblico. Il server la conserva a parte, secondo le regole del sito.");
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
    // History on this device does not list it, once the server's list is there.
    await again.locator("[aria-haspopup=menu]").click();
    await again.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(again.locator(".ga-history .ga-empty")).toHaveText("Ancora nessuna conversazione.");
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

test("a Yes the server answers late, after the visitor moved on: nothing is kept, and the id it closed reaches its own conversation only", async ({ page, request }) => {
  const w = await askWidget(request);
  const wid = w.widget.id;
  noDialogs(page);
  const anon = () => page.evaluate((x) => sessionStorage.getItem(`m-ai-a:${x}:anon`), wid);
  const reaches = async (anonymousId) => {
    const s = await request.post("/v1/sessions", { headers: { origin: `http://localhost:${process.env.E2E_PORT ?? 8788}` }, data: { widgetId: wid, anonymousId } });
    expect(s.ok(), await s.text()).toBe(true);
    const list = await request.get("/v1/conversations?limit=50", { headers: { authorization: `Bearer ${(await s.json()).token}` } });
    return (await list.json()).items.map((c) => c.id);
  };
  /** close-identity held until the returned function is called (a weak network). */
  const hold = async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const state = { held: 0, done: 0 };
    await page.route(/\/close-identity$/, async (route) => {
      state.held++;
      await gate;
      await route.continue();
      state.done++;
    });
    return { state, release: () => release() };
  };
  try {
    let panel = await openChat(page, wid);
    await ask(panel, FIRST);
    const id1 = await conversation(page, wid);
    const anon1 = await anon();
    await closeButton(panel).click();
    await expect(card(panel)).toBeVisible();
    const yes = await hold();
    await card(panel).getByRole("button", { name: "Sì, conserva" }).click();
    await expect.poll(() => yes.state.held).toBe(1);
    // Nothing seems to happen: the visitor closes, opens again and asks something new.
    await closeButton(panel).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    panel = await openChat(page, wid);
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await ask(panel, "Quando è aperto lo sportello?");
    const id2 = await conversation(page, wid);
    expect(id2).not.toBe(id1);
    yes.release();
    await expect.poll(() => yes.state.done).toBe(1);
    await page.waitForTimeout(300);
    expect(await kept(page, wid)).toEqual([]);
    await expect(panel.locator(".ga-msg-user").filter({ hasText: "Quando è aperto lo sportello?" })).toBeVisible();
    expect(await reaches(anon1)).toEqual([id1]);
    expect(await reaches(await anon())).toEqual([id2]);
    await page.unroute(/\/close-identity$/);

    // The same through the menu's Keep, then New conversation before the answer.
    const keep = await hold();
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: /Conserva per 7 giorni/ }).click();
    await expect.poll(() => keep.state.held).toBe(1);
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await expect(card(panel)).toHaveCount(0);
    await ask(panel, "Quanto costa il rinnovo?");
    const id3 = await conversation(page, wid);
    keep.release();
    await expect.poll(() => keep.state.done).toBe(1);
    await page.waitForTimeout(300);
    expect(await kept(page, wid)).toEqual([]);
    expect(await reaches(await anon())).toEqual([id3]);
  } finally {
    await page.unroute(/\/close-identity$/).catch(() => {});
    await w.remove();
  }
});

test("a request for a person, then New conversation: both in History, and the person's reply is there", async ({ page, request }) => {
  const w = await handoffWidget(request);
  const wid = w.widget.id;
  noDialogs(page);
  try {
    const current = await w.admin("GET", `/widgets/${wid}`);
    await w.admin("PATCH", `/widgets/${wid}`, { features: { ...current.features, ...ASK } });
    const { panel, person } = await openHandoffChat(page, wid);
    await ask(panel, FIRST);
    const waiting = await conversation(page, wid);
    await person.click();
    await panel.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
    await expect(panel.locator(".ga-wait")).toBeVisible();

    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await ask(panel, "Quando è aperto lo sportello?");
    const next = await conversation(page, wid);
    expect(next).not.toBe(waiting);

    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(panel.locator(".ga-history-item")).toHaveCount(2);

    await w.admin("POST", `/conversations/${waiting}/assign`, { displayName: "Maria Rossi" });
    await w.admin("POST", `/conversations/${waiting}/reply`, { content: "Buongiorno, la aiuto io." });
    await panel.locator(".ga-history-item").filter({ hasText: "carta d'identità" }).first().click();
    await expect(panel.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
  } finally {
    await w.remove();
  }
});

for (const choice of ["No", "Sì, conserva"])
  test(`a request left while nobody can answer, the chat closed with «${choice}»: the request stays with the team, and its reply is there ${choice === "No" ? "in this tab" : "in a new tab"} (1.0.56)`, async ({ page, context, request }) => {
    const w = await handoffWidget(request);
    const wid = w.widget.id;
    noDialogs(page);
    try {
      const current = await w.admin("GET", `/widgets/${wid}`);
      await w.admin("PATCH", `/widgets/${wid}`, { features: { ...current.features, ...ASK } });
      // Outside the hours: open only in three days; a request is taken all the same.
      const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      await w.admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: {}, exceptions: [{ date: day, ranges: [{ from: "09:00", to: "10:00" }] }], outsideHours: "message" } });
      const panel = await openChat(page, wid);
      await ask(panel, FIRST);
      const waiting = await conversation(page, wid);
      await panel.locator('button[aria-label^="Parla con un operatore"]').click();
      await panel.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
      await expect(panel.locator(".ga-wait")).toContainText("Richiesta lasciata al team");

      await closeButton(panel).click();
      await expect(card(panel)).toContainText("La richiesta resta attiva in ogni caso. Se la conversazione non viene conservata, la risposta si potrà leggere solo finché questa scheda è aperta.");
      await card(panel).getByRole("button", { name: choice, exact: true }).click();
      await expect(panel).not.toHaveClass(/ga-open/);
      expect(await kept(page, wid)).toEqual(choice === "No" ? [] : [waiting]);
      expect(await w.admin("GET", `/conversations/${waiting}`)).toMatchObject({ handoffEnded: null, waitingSince: expect.any(String) });

      let tab = page;
      if (choice !== "No") {
        tab = await context.newPage();
        await page.close();
      }
      await w.admin("POST", `/conversations/${waiting}/assign`, { displayName: "Maria Rossi" });
      await w.admin("POST", `/conversations/${waiting}/reply`, { content: "Buongiorno, la aiuto io." });
      if (choice === "No") await tab.getByRole("button", { name: /^Assistente virtuale/ }).click();
      else await openChat(tab, wid);
      await expect(tab.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
    } finally {
      await w.admin("PUT", "/operator-hours", { hours: null });
      await w.remove();
    }
  });

for (const how of ["told", "cut", "failed"])
  test(`two tabs: a request ${how === "failed" ? "that fails" : "left"} in the duplicate while the first asks at its close; «No» there${{ told: " leaves the reply its way", cut: ", before the server's word of it, leaves the reply its way", failed: " deletes the conversation" }[how]} (1.0.56)`, async ({ page, context, request }) => {
    const w = await handoffWidget(request);
    const wid = w.widget.id;
    noDialogs(page);
    try {
      const current = await w.admin("GET", `/widgets/${wid}`);
      await w.admin("PATCH", `/widgets/${wid}`, { features: { ...current.features, ...ASK } });
      const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      await w.admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: {}, exceptions: [{ date: day, ranges: [{ from: "09:00", to: "10:00" }] }], outsideHours: "message" } });
      // The server's word of the request does not come to this tab (its events are cut): the tab that asks says so itself.
      if (how === "cut") {
        allowConsoleError(page, /ERR_FAILED \S+\/v1\/conversations\/\w+\/events$/);
        await page.route("**/v1/conversations/*/events", (r) => r.abort());
      }
      const panel = await openChat(page, wid);
      await ask(panel, FIRST);
      const id = await conversation(page, wid);
      const copy = await page.evaluate((x) => Object.fromEntries(Object.keys(sessionStorage).filter((k) => k.startsWith(`m-ai-a:${x}:`)).map((k) => [k, sessionStorage.getItem(k)])), wid);
      await closeButton(panel).click();
      await expect(card(panel)).toBeVisible();

      const twin = await context.newPage();
      noDialogs(twin);
      await twin.addInitScript((entries) => {
        for (const [k, v] of Object.entries(entries)) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
      }, copy);
      const panel2 = await openChat(twin, wid);
      const stays = card(panel).getByText("La richiesta resta attiva in ogni caso.");
      if (how === "failed") {
        allowConsoleError(twin, /503|401/); // refused here, then the identity ended by the other tab
        let refuse;
        const held = new Promise((r) => (refuse = r));
        await twin.route("**/v1/conversations/*/handoff", async (r) => {
          await held;
          await r.fulfill({ status: 503, json: { error: { code: "internal_error", message: "no" } } });
        });
        await panel2.locator('button[aria-label^="Parla con un operatore"]').click();
        await panel2.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
        // On its way: the card says so. Refused: no more, and the conversation ends as asked.
        await expect(stays).toBeVisible();
        refuse();
        // A few seconds: one more tab may be asking.
        await expect(stays).toHaveCount(0, { timeout: 15_000 });
        await card(panel).getByRole("button", { name: "No", exact: true }).click();
        await expect(panel).not.toHaveClass(/ga-open/);
        await expect.poll(() => conversation(page, wid)).toBeNull();
        return;
      }
      await panel2.locator('button[aria-label^="Parla con un operatore"]').click();
      await panel2.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
      await expect(panel2.locator(".ga-wait")).toContainText("Richiesta lasciata al team");

      // Also before the server's word: the tab that asks said so.
      await expect(stays).toBeVisible();
      await card(panel).getByRole("button", { name: "No", exact: true }).click();
      await expect(panel).not.toHaveClass(/ga-open/);
      // It ends in neither tab.
      expect(await conversation(page, wid)).toBe(id);

      // The operator's reply reaches the tab that asked, live and after a reload.
      await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
      await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
      await expect(panel2.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
      await twin.reload();
      await expect((await openChat(twin, wid)).locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
    } finally {
      await w.admin("PUT", "/operator-hours", { hours: null });
      await w.remove();
    }
  });

test("No in one tab: a duplicated tab's copy of the conversation's id and session reads nothing more", async ({ page, request }) => {
  const w = await askWidget(request);
  const wid = w.widget.id;
  noDialogs(page);
  try {
    const panel = await openChat(page, wid);
    await ask(panel, FIRST);
    const id = await conversation(page, wid);
    // What a duplicated tab starts with: a copy of this tab's storage.
    const copy = await page.evaluate((x) => Object.fromEntries(Object.keys(sessionStorage).filter((k) => k.startsWith(`m-ai-a:${x}:`)).map((k) => [k, sessionStorage.getItem(k)])), wid);
    const anonymousId = copy[`m-ai-a:${wid}:anon`];
    const token = JSON.parse(copy[`m-ai-a:${wid}:session`]).token;
    expect(anonymousId && token && id).toBeTruthy();

    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "No", exact: true }).click();
    await expect(panel).not.toHaveClass(/ga-open/);
    // The server ended the id: its session and the id itself read nothing.
    await expect
      .poll(async () => (await request.get(`/v1/conversations/${id}/messages`, { headers: { authorization: `Bearer ${token}` } })).status(), { timeout: 10_000 })
      .toBe(401);
    const again = await request.post("/v1/sessions", { headers: { origin: `http://localhost:${process.env.E2E_PORT ?? 8788}` }, data: { widgetId: wid, anonymousId } });
    expect(again.status(), await again.text()).toBe(409);
    expect((await again.json()).error.details.reason).toBe("identity_ended");

    // The duplicated tab, opened now: nothing of the conversation.
    const twin = await page.context().newPage();
    noDialogs(twin);
    await twin.addInitScript((entries) => {
      for (const [k, v] of Object.entries(entries)) sessionStorage.setItem(k, v);
    }, copy);
    const panel2 = await openChat(twin, wid);
    await panel2.locator("[aria-haspopup=menu]").click();
    await panel2.getByRole("menuitem", { name: "Conversazioni" }).click();
    // The list as the server gave it: under a new id, without the conversation.
    await expect(panel2.locator(".ga-history .ga-empty")).toHaveText("Ancora nessuna conversazione.", { timeout: 15_000 });
    await expect(panel2.locator(".ga-history-open").filter({ hasText: "carta d'identità" })).toHaveCount(0);
    expect(await twin.evaluate((x) => sessionStorage.getItem(`m-ai-a:${x}:anon`), wid)).not.toBe(anonymousId);
    await expect(panel2.locator(".ga-msg-user").filter({ hasText: FIRST })).toHaveCount(0);
  } finally {
    await w.remove();
  }
});

test("No, then the page left at once: the server still ends the id, and a copy of its session reads nothing", async ({ page, request }) => {
  const w = await askWidget(request);
  const wid = w.widget.id;
  noDialogs(page);
  try {
    const panel = await openChat(page, wid);
    await ask(panel, FIRST);
    const id = await conversation(page, wid);
    const token = await page.evaluate((x) => JSON.parse(sessionStorage.getItem(`m-ai-a:${x}:session`) ?? "null")?.token, wid);
    expect(token && id).toBeTruthy();
    expect((await request.get(`/v1/conversations/${id}/messages`, { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);
    await closeButton(panel).click();
    await card(panel).getByRole("button", { name: "No", exact: true }).click();
    // Away at once, as with a link of the site: the request that ends the id goes on without the page.
    await page.goto("about:blank");
    await expect
      .poll(async () => (await request.get(`/v1/conversations/${id}/messages`, { headers: { authorization: `Bearer ${token}` } })).status(), { timeout: 10_000 })
      .toBe(401);
  } finally {
    await w.remove();
  }
});

test("a kept conversation, a request for a person in it, then New conversation: both in History, and the person's reply is there", async ({ page, request }) => {
  const w = await handoffWidget(request);
  const wid = w.widget.id;
  noDialogs(page);
  try {
    const current = await w.admin("GET", `/widgets/${wid}`);
    await w.admin("PATCH", `/widgets/${wid}`, { features: { ...current.features, ...ASK } });
    const { panel, person } = await openHandoffChat(page, wid);
    await ask(panel, FIRST);
    const waiting = await conversation(page, wid);
    // Kept from the menu (the server closes its id to it), then a person asked for in it.
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: /Conserva per 7 giorni/ }).click();
    await expect.poll(() => kept(page, wid)).toEqual([waiting]);
    await person.click();
    await panel.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
    await expect(panel.locator(".ga-wait")).toBeVisible();

    // New conversation: its id is closed to the kept one, so the next starts under a new id.
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Nuova conversazione" }).click();
    await ask(panel, "Quando è aperto lo sportello?");
    const next = await conversation(page, wid);
    expect(next).not.toBe(waiting);

    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(panel.locator(".ga-history-item")).toHaveCount(2);

    await w.admin("POST", `/conversations/${waiting}/assign`, { displayName: "Maria Rossi" });
    await w.admin("POST", `/conversations/${waiting}/reply`, { content: "Buongiorno, la aiuto io." });
    await panel.locator(".ga-history-item").filter({ hasText: "carta d'identità" }).first().locator(".ga-history-open").click();
    await expect(panel.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
    expect(await conversation(page, wid)).toBe(waiting);

    // The other one is still listed, under its own id.
    await panel.locator("[aria-haspopup=menu]").click();
    await panel.getByRole("menuitem", { name: "Conversazioni" }).click();
    await expect(panel.locator(".ga-history-item")).toHaveCount(2);
    await panel.locator(".ga-history-item").filter({ hasText: "sportello" }).first().locator(".ga-history-open").click();
    await expect(panel.locator(".ga-msg-user").filter({ hasText: "Quando è aperto lo sportello?" })).toBeVisible();
  } finally {
    await w.remove();
  }
});
