import { allowConsoleError, expect, seed, test as base, withTestDatabase } from "./helpers.js";

// A widget created from the Public services template (1.0.56), as quick setup creates it, in a real browser: the
// conversation stays in the open tab, and the first close asks whether to keep it on the device. Yes keeps that one only,
// for the default days; No, closing without choosing and closing the tab leave nothing of it on the device. With no office
// open, a request left for the team stays with the team whatever the answer.

const ORIGIN = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
const FIRST = "Quali documenti servono per la carta d'identità?";
const SECOND = "Quando è aperto lo sportello?";
const QUESTION = "Conservare questa conversazione su questo dispositivo per 7 giorni?";

/**
 * An assistant and a widget created from the template with what quick setup sends. Both go after the test, with the team's
 * hours it set: in a fixture, so that a test out of time says where it stopped.
 */
async function presetWidget({ request }, use) {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.status() === 204 ? null : res.json();
  };
  const t = (await admin("GET", "/assistant-templates?locale=it")).find((x) => x.id === "public-services");
  const { instructions, greeting, suggestions, placeholder, disclaimer, handoff, style } = t.assistant;
  const assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it", instructions, greeting, suggestions, placeholder, disclaimer, handoff, style, templateId: t.id });
  const { widget } = await admin("POST", "/widgets", {
    name: "Template test",
    assistantId: assistant.id,
    allowedOrigins: [ORIGIN],
    defaultLocale: "it",
    theme: { teaser: t.widget.teaser, preset: t.widget.preset, ...t.widget.theme },
    features: { helpCenter: t.widget.helpCenter, ...t.widget.features, attachments: false },
  });
  await use({ id: widget.id, widget, admin });
  await admin("PUT", "/operator-hours", { hours: null });
  await request.delete(`/v1/admin/widgets/${widget.id}`, { headers });
  await request.delete(`/v1/admin/assistants/${assistant.id}`, { headers });
}

const test = base.extend({ w: presetWidget });
test.use({ locale: "it-IT", timezoneId: "Europe/Rome" });

/** Opens the chat: on the start tab (the template has the help center's tabs), then into the conversation or a new one; `home` false: it opens on the chat (a conversation with a person's reply, or one gone meanwhile). */
async function openChat(page, id, home = true) {
  if (!page.url().includes(id)) await page.goto(`/demo?widget=${id}&locale=it`);
  await page.getByRole("button", { name: /^Assistente virtuale/ }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  if (home) await panel.locator(".ga-ask").click();
  return panel;
}
const closed = (panel) => expect(panel).not.toHaveClass(/ga-open/);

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
const answer = (panel, name) => card(panel).getByRole("button", { name, exact: true });
const question = (panel, text) => panel.locator(".ga-msg-user").filter({ hasText: text });
const menu = async (panel, name) => {
  await panel.locator("[aria-haspopup=menu]").click();
  await panel.getByRole("menuitem", { name }).click();
};
/** The tab with the conversations, from the one on screen. */
const history = async (panel) => {
  await panel.locator("[data-role=back]").click();
  await panel.locator(".ga-tabs").getByRole("button", { name: "Conversazioni" }).click();
  await expect(panel.locator(".ga-history")).toBeVisible();
};
/** Every item of the widget in the browser's own storage, which outlives the tab. */
const onDevice = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("m-ai-a:")).sort());
const kept = (page, id) => page.evaluate((w) => JSON.parse(localStorage.getItem(`m-ai-a:${w}:kept`) ?? "[]"), id);
const inTab = (page, id, name) => page.evaluate(([w, k]) => sessionStorage.getItem(`m-ai-a:${w}:${k}`), [id, name]);
/** What the server gives for an anonymous id: its conversations, or why it gives none. */
async function reaches(request, id, anonymousId) {
  const s = await request.post("/v1/sessions", { headers: { origin: ORIGIN }, data: { widgetId: id, anonymousId } });
  if (!s.ok()) return (await s.json()).error.details.reason;
  const list = await request.get("/v1/conversations?limit=50", { headers: { authorization: `Bearer ${(await s.json()).token}` } });
  return (await list.json()).items.map((c) => c.id);
}
/** The one conversation the server closed an anonymous id to (null: none, or not closed). */
const closedTo = async (request, id, anonymousId) => (await (await request.post("/v1/sessions", { headers: { origin: ORIGIN }, data: { widgetId: id, anonymousId } })).json()).closedTo;
/** The days of the id closed to conversation `c` are over, on the server. */
const daysOver = (c) => withTestDatabase((sql) => sql`UPDATE closed_identities SET until = now() - interval '1 second' WHERE conversation_id = ${c}`);
/** Fails the test on any browser dialog (a leave-the-page box included). */
const noDialogs = (page) => page.on("dialog", (d) => void d.dismiss().then(() => expect(d.type(), `a ${d.type()} dialog`).toBe("none")));
/** The tab closed as a person closes it, and the next one in the same browser. */
async function nextTab(page) {
  const next = await page.context().newPage();
  noDialogs(next);
  await page.close({ runBeforeUnload: true });
  return next;
}

/** The offices closed (they open in three days): before the page opens, as it reads them with its settings. */
async function closeOffices(w) {
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await w.admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: {}, exceptions: [{ date: day, ranges: [{ from: "09:00", to: "10:00" }] }], outsideHours: "message" } });
}
/** A request left for the team in the conversation on screen, with the offices closed. */
async function leaveRequest(panel) {
  await panel.locator('button[aria-label^="Parla con un operatore"]').click();
  await panel.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
  await expect(panel.locator(".ga-wait")).toContainText("Richiesta lasciata");
}

test("the first close asks; Yes: another tab finds that conversation and no other, for 7 days, then neither the device nor the server gives it", async ({ page, request, w }) => {
  noDialogs(page);
  // The default days: not written on the widget.
  expect(w.widget.features).toMatchObject({ storage: "session", keep: true, keepAsk: true });
  expect(w.widget.features).not.toHaveProperty("keepDays");
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  await closeButton(panel).click();
  await answer(panel, "No").click();
  await closed(panel);
  await openChat(page, w.id);
  await ask(panel, SECOND);
  const id = await inTab(page, w.id, "conversation");
  await closeButton(panel).click();
  await expect(card(panel)).toContainText("Scegliere «Sì» solo su un dispositivo personale, non su un computer pubblico.");
  expect(await onDevice(page)).toEqual([]);
  await answer(panel, "Sì, conserva").click();
  await closed(panel);
  expect(await onDevice(page)).toEqual([`m-ai-a:${w.id}:kept`]);
  const [record] = await kept(page, w.id);
  expect(record.c).toBe(id);
  expect(Math.round((record.u - record.t) / 86_400_000)).toBe(7);
  expect(await reaches(request, w.id, record.a)).toEqual([id]);

  const next = await nextTab(page);
  const panel2 = await openChat(next, w.id);
  await expect(question(panel2, SECOND)).toBeVisible();
  await history(panel2);
  await expect(panel2.locator(".ga-history-open")).toHaveCount(1);
  // Its days over: on the server, whatever the device says, then on the device.
  await daysOver(id);
  expect(await reaches(request, w.id, record.a)).toBe("identity_ended");
  const late = await nextTab(next);
  const panel3 = await openChat(late, w.id, false);
  await expect(panel3.locator(".ga-greet")).toBeVisible();
  await expect(panel3.locator(".ga-msg-user")).toHaveCount(0);
  await expect.poll(() => onDevice(late)).toEqual([]);
});

test("No: nothing of it stays on the device nor in the tab, and the server gives it to nobody", async ({ page, request, w }) => {
  noDialogs(page);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  const anon = await inTab(page, w.id, "anon");
  await closeButton(panel).click();
  await answer(panel, "No").click();
  await closed(panel);
  for (const k of ["conversation", "anon", "session", "aside"]) expect(await inTab(page, w.id, k), k).toBeNull();
  expect(await onDevice(page)).toEqual([]);
  await expect.poll(() => reaches(request, w.id, anon)).toBe("identity_ended");
});

test("closed without choosing: it goes on in this tab, a tap away; the tab closed with the chat open asks nothing, and nothing of it is left", async ({ page, w }) => {
  noDialogs(page);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  await closeButton(panel).click();
  await expect(card(panel)).toBeVisible();
  await closeButton(panel).click();
  await closed(panel);
  expect(await onDevice(page)).toEqual([]);
  await openChat(page, w.id);
  await panel.getByRole("button", { name: "Continua la conversazione precedente" }).click();
  await expect(question(panel, FIRST)).toBeVisible();
  // Another one, answered, and the tab closed with the chat open.
  await menu(panel, "Nuova conversazione");
  await ask(panel, SECOND);
  await history(panel);
  await expect(panel.locator(".ga-history-open")).toHaveCount(2);
  await panel.locator(".ga-history-open").filter({ hasText: "carta d'identità" }).click();
  await expect(question(panel, FIRST)).toBeVisible();
  const next = await nextTab(page);
  await next.goto(`/demo?widget=${w.id}&locale=it`);
  expect(await onDevice(next)).toEqual([]);
  const panel2 = await openChat(next, w.id);
  await expect(panel2.locator(".ga-greet")).toBeVisible();
  await expect(panel2.locator(".ga-msg-user")).toHaveCount(0);
  await expect(panel2.getByRole("button", { name: "Continua la conversazione precedente" })).toHaveCount(0);
});

test("a second tab open on the kept one, which this tab stops keeping: gone there and from the device, it goes on here; the copy the device had opens nothing", async ({ page, request, w }) => {
  noDialogs(page);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  const id = await inTab(page, w.id, "conversation");
  // From the menu, with the question on: the server closes the id to it before the device writes it.
  const closing = page.waitForResponse((r) => r.url().endsWith("/close-identity"));
  await menu(panel, /^Conserva per 7 giorni/);
  expect((await (await closing).json()).conversationId).toBe(id);
  await expect(panel.locator(".ga-banner")).toContainText("La conversazione resta su questo dispositivo");
  const [record] = await kept(page, w.id);
  expect(record).toMatchObject({ c: id, v: 2 });
  expect(await reaches(request, w.id, record.a)).toEqual([id]);

  const other = await page.context().newPage();
  const panelB = await openChat(other, w.id);
  await expect(question(panelB, FIRST)).toBeVisible();

  await menu(panel, /^Non conservare più/);
  await expect(panel.locator(".ga-banner")).toContainText("La conversazione non è più conservata su questo dispositivo");
  await expect(panelB.locator(".ga-msg-user")).toHaveCount(0);
  expect(await onDevice(page)).toEqual([]);
  await expect.poll(() => reaches(request, w.id, record.a)).toBe("identity_ended");
  // Here it goes on, also after a reload, under an id of its own.
  await ask(panel, SECOND);
  await page.reload();
  const again = await openChat(page, w.id);
  await expect(question(again, FIRST)).toBeVisible();
  await expect(question(again, SECOND)).toBeVisible();
  expect(await inTab(page, w.id, "conversation")).toBe(id);
  expect(await inTab(page, w.id, "anon")).not.toBe(record.a);
});

test("a person asked for and waited for: the close asks nothing, and the conversation stays in the tab", async ({ page, w }) => {
  noDialogs(page);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  const id = await inTab(page, w.id, "conversation");
  await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
  await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
  await expect(panel.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
  await closeButton(panel).click();
  await closed(panel);
  await expect(card(panel)).toHaveCount(0);
  expect(await inTab(page, w.id, "conversation")).toBe(id);
  expect(await onDevice(page)).toEqual([]);
});

for (const choice of ["No", "Sì, conserva"])
  test(`offices closed, a request left, the close answered «${choice}»: the request stays with the team; ${choice === "No" ? "this tab holds the conversation, and once it is closed the device holds nothing; the server ends its id with the days" : "the reply is found in another tab"}`, async ({ page, request, w }) => {
    noDialogs(page);
    await closeOffices(w);
    const panel = await openChat(page, w.id);
    await ask(panel, FIRST);
    const id = await inTab(page, w.id, "conversation");
    const anon = await inTab(page, w.id, "anon");
    await leaveRequest(panel);
    await closeButton(panel).click();
    await expect(card(panel)).toContainText("La richiesta resta attiva in ogni caso.");
    await answer(panel, choice).click();
    await closed(panel);
    const open = async () => expect(await w.admin("GET", `/conversations/${id}`)).toMatchObject({ handoffEnded: null, waitingSince: expect.any(String) });
    await open();

    if (choice === "No") {
      // The tab holds what it held: the conversation under its own id, and the request it follows; the device nothing.
      expect(await inTab(page, w.id, "conversation")).toBe(id);
      expect(await inTab(page, w.id, "anon")).toBe(anon);
      expect(JSON.parse(await inTab(page, w.id, "handoff"))).toMatchObject({ c: id });
      expect(await onDevice(page)).toEqual([]);
      await expect.poll(() => closedTo(request, w.id, anon)).toBe(id);
      await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
      await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
      const again = await openChat(page, w.id, false);
      await expect(again.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
      // The next conversation under another id; History in this tab still has the first.
      await menu(again, "Nuova conversazione");
      await ask(again, SECOND);
      expect(await inTab(page, w.id, "anon")).not.toBe(anon);
      await history(again);
      await expect(again.locator(".ga-history-open")).toHaveCount(2);
      await again.locator(".ga-history-open").filter({ hasText: FIRST }).click();
      await expect(again.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.");
    } else expect((await kept(page, w.id)).map((k) => k.c)).toEqual([id]);

    const next = await nextTab(page);
    await next.goto(`/demo?widget=${w.id}&locale=it`);
    expect(await onDevice(next)).toEqual(choice === "No" ? [] : [`m-ai-a:${w.id}:kept`]);
    if (choice !== "No") {
      await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
      await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
    }
    const panel2 = await openChat(next, w.id);
    if (choice === "No") {
      await expect(panel2.locator(".ga-greet")).toBeVisible();
      await expect(panel2.locator(".ga-msg-user")).toHaveCount(0);
      await history(panel2);
      await expect(panel2.locator(".ga-history .ga-empty")).toHaveText("Ancora nessuna conversazione.");
      await expect(panel2.locator(".ga-history-open")).toHaveCount(0);
      await daysOver(id);
      expect(await reaches(request, w.id, anon)).toBe("identity_ended");
    } else await expect(panel2.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
  });

test("one tab, a request left, then «Cancella conversazione»: nothing of it is left here; the server ends its id with the days, also when the team closes the request", async ({ page, request, w }) => {
  noDialogs(page);
  allowConsoleError(page, /status of 409/);
  await closeOffices(w);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  const id = await inTab(page, w.id, "conversation");
  const anon = await inTab(page, w.id, "anon");
  await leaveRequest(panel);
  await menu(panel, "Cancella conversazione");
  await panel.locator(".ga-banner").getByRole("button", { name: "Cancella conversazione" }).click();
  await expect(question(panel, FIRST)).toHaveCount(0);
  await expect(panel.locator(".ga-banner")).toContainText("Conversazione cancellata da questo dispositivo, ma un'altra scheda aperta su di essa può ancora mostrarla.");
  for (const k of ["conversation", "anon", "session", "aside"]) expect(await inTab(page, w.id, k), k).toBeNull();
  expect(await onDevice(page)).toEqual([]);
  await expect.poll(() => closedTo(request, w.id, anon)).toBe(id);
  await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
  await w.admin("POST", `/conversations/${id}/release`, { resolve: true });
  expect(await closedTo(request, w.id, anon)).toBe(id);
  await daysOver(id);
  expect(await reaches(request, w.id, anon)).toBe("identity_ended");
  // Here the next question is another visitor's, as far as the server knows.
  await ask(panel, SECOND);
  expect(await inTab(page, w.id, "anon")).not.toBe(anon);
});

for (const choice of ["No", "Cancella conversazione", "Non conservare più"])
  test(`two tabs on one conversation, a request left in one: «${choice}» in the other, which does not know, ends nothing at once on the server, and the person's reply comes to the tab that asked`, async ({ page, w }) => {
    noDialogs(page);
    // This tab hears of nothing that happens in the other one (no server events, no word between the tabs), and the
    // server does not end the id at once. Told by the other tab, «No» leaves the conversation here (keep-ask.spec.js).
    await page.addInitScript(() => delete window.BroadcastChannel);
    await page.route("**/v1/conversations/*/events*", (r) => r.abort());
    allowConsoleError(page, /ERR_FAILED|status of 409/);
    await closeOffices(w);
    const panel = await openChat(page, w.id);
    await ask(panel, FIRST);
    const id = await inTab(page, w.id, "conversation");
    if (choice !== "No") {
      await menu(panel, /^Conserva per 7 giorni/);
      await expect.poll(() => onDevice(page)).toEqual([`m-ai-a:${w.id}:kept`]);
    }
    // The browser gives a page opened by this one a copy of the tab's storage, as «Duplicate tab» does.
    const opened = page.context().waitForEvent("page");
    await page.evaluate(() => void window.open(location.href));
    const other = await opened;
    noDialogs(other);
    const panelB = await openChat(other, w.id);
    await expect(question(panelB, FIRST)).toBeVisible();
    expect(await inTab(other, w.id, "anon")).toBe(await inTab(page, w.id, "anon"));
    if (choice === "No") {
      await closeButton(panel).click();
      await expect(card(panel)).toBeVisible();
    }
    await leaveRequest(panelB);

    const told = page.waitForResponse((r) => r.url().endsWith("/v1/sessions/end"));
    if (choice === "No") await answer(panel, "No").click();
    else if (choice === "Cancella conversazione") {
      await menu(panel, choice);
      await panel.locator(".ga-banner").getByRole("button", { name: choice }).click();
    } else await menu(panel, /^Non conservare più/);
    expect((await told).status()).toBe(409);
    expect(await onDevice(page)).toEqual([]);
    if (choice !== "Non conservare più") expect(await inTab(page, w.id, "anon")).toBeNull();
    // What this tab can say without knowing of the request: said where the chat stays open, nothing left for later where it closed.
    if (choice === "No") {
      await closed(panel);
      await openChat(page, w.id, false);
      await expect(panel.locator(".ga-ask")).toBeVisible();
      await expect(panel.locator(".ga-banner")).toHaveCount(0);
    } else
      await expect(panel.locator(".ga-banner")).toContainText(
        choice === "Cancella conversazione" ? "Conversazione cancellata da questo dispositivo, ma un'altra scheda aperta su di essa può ancora mostrarla." : "La conversazione non è più conservata su questo dispositivo",
      );
    await expect(panel.locator(".ga-banner").filter({ hasText: /richiest/i })).toHaveCount(0);

    await w.admin("POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" });
    await w.admin("POST", `/conversations/${id}/reply`, { content: "Buongiorno, la aiuto io." });
    await expect(panelB.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.", { timeout: 15_000 });
    // Also on the tab's next page.
    await other.reload();
    const again = await openChat(other, w.id);
    await expect(again.locator(".ga-msg-assistant").last()).toContainText("Buongiorno, la aiuto io.");
  });

test.describe("a phone, 390 px with the text at 125 % (Chrome zooms the page by it), the browser's bars in sight", () => {
  test.use({ viewport: { width: 312, height: 531 }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true });

  test("offices closed, a request left: the question at the close and both answers are in sight", async ({ page, w }) => {
    await closeOffices(w);
    const panel = await openChat(page, w.id);
    await ask(panel, FIRST);
    await leaveRequest(panel);
    await closeButton(panel).click();
    for (const part of [panel.locator(".ga-resume-q"), answer(panel, "Sì, conserva"), answer(panel, "No")]) await expect(part).toBeInViewport({ ratio: 1 });
  });
});

test("the browser's storage full: Yes says it did not work, the card stays and nothing is written; No still lets it go", async ({ page, request, w }) => {
  noDialogs(page);
  allowConsoleError(page, /QuotaExceeded/);
  const panel = await openChat(page, w.id);
  await ask(panel, FIRST);
  const anon = await inTab(page, w.id, "anon");
  // Filled to its last character by the site itself.
  await page.evaluate(() => {
    let fill = "";
    for (let n = 1 << 23; n >= 1; n >>= 1)
      try {
        localStorage.setItem("site", fill + "x".repeat(n));
        fill += "x".repeat(n);
      } catch {
        /* less */
      }
  });
  await closeButton(panel).click();
  await answer(panel, "Sì, conserva").click();
  await expect(panel.locator(".ga-banner")).toBeVisible();
  await expect(card(panel)).toBeVisible();
  await expect(panel).toHaveClass(/ga-open/);
  expect(await onDevice(page)).toEqual([]);
  await answer(panel, "No").click();
  await closed(panel);
  await expect.poll(() => reaches(request, w.id, anon)).toBe("identity_ended");
  expect(await inTab(page, w.id, "conversation")).toBeNull();
});
