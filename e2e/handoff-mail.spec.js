import { readFileSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { handoffWidget } from "./handoff-widget.js";

// E-mail to the office (1.0.55) in the console, in Italian, against the server's mail sink (e2e/start-server.mjs): the
// setting on Operator hours, its checks, the test e-mail, a role that only reads it; and a contact left by a visitor
// reaching the office's address without anything the visitor wrote. The addresses are the organization's: emptied in
// `finally`.

const MARK = "ZQX-e2e-visitor-words";
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const unique = (who) => `${who}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.org`;

/** The e-mails the server sent to this address so far. */
const mailsTo = (address) =>
  readFileSync(join(import.meta.dirname, ".mail.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((m) => m.to.includes(address));

const setAddresses = async (request, addresses) => {
  const res = await request.put("/v1/admin/handoff-mail", { headers: headers(), data: { addresses } });
  expect(res.status(), await res.text()).toBe(200);
};

test("the setting on Operator hours: checked, saved, a test e-mail to each saved address", async ({ page, request }) => {
  const office = unique("ufficio");
  const desk = unique("sportello");
  try {
    await signIn(page, { lang: "it" });
    await openPage(page, "hours");
    const card = page.locator("#handoff-mail");
    await expect(card.getByRole("heading", { name: "E-mail all'ufficio" })).toBeVisible();
    // The server has mail (the sink): no warning. Off by default: no address, and the test needs a saved one.
    await expect(card.locator(".notice.warn")).toHaveCount(0);
    await expect(card).not.toContainText("null");
    const list = card.getByRole("textbox", { name: "Indirizzi" });
    await expect(list).toHaveValue("");
    const test = card.getByRole("button", { name: "Invia un'e-mail di prova" });
    await expect(test).toBeDisabled();
    await expect(card.getByRole("combobox", { name: "Promemoria se nessuno prende in carico la richiesta" })).toHaveValue("15");

    // A wrong address is said at the field (the browser logs the server's 400).
    allowConsoleError(page, /status of 400 .*\/v1\/admin\/handoff-mail/);
    await list.fill(`${office}\nnon un indirizzo`);
    await card.getByRole("button", { name: "Salva" }).click();
    await expect(card.getByRole("alert")).toContainText("scrivi indirizzi e-mail come ufficio@example.org");
    await expect(list).toHaveAttribute("aria-invalid", "true");

    await list.fill(`${office.toUpperCase()}\n${desk}, ${office}`);
    await card.getByRole("combobox", { name: "Promemoria se nessuno prende in carico la richiesta" }).selectOption("30");
    await card.getByRole("button", { name: "Salva" }).click();
    // As every console save: «Saved at …» by the button and «Saved.» at the bottom.
    await expect(card.locator(".save-bar .save-status")).toHaveText(/^Salvato alle /);
    await expect(page.locator(".toast-text")).toHaveText("Salvato.");
    await expect(list).toHaveValue(`${office}\n${desk}`);
    await expectAccessible(page, { include: "#handoff-mail" });

    // Typed but not saved: the test says to save first.
    await list.fill(`${office}\n${unique("altro")}`);
    await test.click();
    await expect(card.getByRole("alert")).toHaveText("Prima salva gli indirizzi: la prova va a quelli salvati.");
    await list.fill(`${office}\n${desk}`);
    await test.click();
    await expect(card.locator(".notice").last()).toHaveText("E-mail di prova inviata a 2 indirizzi. Controlla la posta in arrivo e la cartella spam.");
    await expect.poll(() => mailsTo(office).length + mailsTo(desk).length).toBe(2);
    expect(mailsTo(office)[0].subject).toMatch(/^Test: e-mail to the office for /);

    // Read again after a reload.
    await page.reload();
    await openPage(page, "hours");
    await expect(card.getByRole("textbox", { name: "Indirizzi" })).toHaveValue(`${office}\n${desk}`);
    await expect(card.getByRole("combobox", { name: "Promemoria se nessuno prende in carico la richiesta" })).toHaveValue("30");
  } finally {
    await setAddresses(request, []);
  }
});

test("a role that only reads settings sees the addresses, without Save or the test", async ({ page, request }) => {
  const office = unique("ufficio");
  try {
    await setAddresses(request, [office]);
    await signInAs(page, "agent", { lang: "it" });
    await openPage(page, "hours");
    const card = page.locator("#handoff-mail");
    await expect(card.getByRole("textbox", { name: "Indirizzi" })).toHaveValue(office);
    await expect(card.getByRole("button", { name: "Salva" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Invia un'e-mail di prova" })).toHaveCount(0);
  } finally {
    await setAddresses(request, []);
  }
});

test("a contact left by a visitor reaches the office: the channel and a link, nothing the visitor wrote", async ({ request }) => {
  test.setTimeout(150_000);
  const office = unique("ufficio");
  const w = await handoffWidget(request, { confirm: false });
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...current.features, contactForm: true } });
    await setAddresses(request, [office]);
    const origin = { origin: `http://localhost:${process.env.E2E_PORT ?? 8788}` };
    const session = await request.post("/v1/sessions", { headers: origin, data: { widgetId: w.widget.id, anonymousId: `visitor-${Date.now()}-abcdefghijkl` } });
    expect(session.status(), await session.text()).toBe(201);
    const auth = { ...origin, authorization: `Bearer ${(await session.json()).token}` };
    const conv = (await (await request.post("/v1/conversations", { headers: auth, data: {} })).json()).id;
    expect((await request.post(`/v1/conversations/${conv}/handoff`, { headers: auth, data: { reason: `Motivo ${MARK}` } })).status()).toBe(200);
    const left = await request.post(`/v1/conversations/${conv}/handoff/contact`, { headers: auth, data: { email: "mario.zqxe2e@example.com", phone: "+39 06 7777 3333", message: `Messaggio ${MARK}` } });
    expect(left.status(), await left.text()).toBe(200);
    // About 30 seconds after the contact, at the next round (every 10 seconds).
    await expect.poll(() => mailsTo(office).filter((m) => /contact/.test(m.subject)).length, { timeout: 120_000, intervals: [2_000] }).toBe(1);
    const mail = mailsTo(office).find((m) => /contact/.test(m.subject));
    expect(mail.subject).toBe("A contact was left for the team: Handoff test");
    expect(mail.text).toContain(`/admin/#/inbox?tab=waiting&c=${conv}`);
    for (const m of mailsTo(office)) {
      const all = JSON.stringify(m);
      expect(all).not.toContain(MARK);
      expect(all).not.toContain("zqxe2e");
      expect(all).not.toContain("7777");
    }
  } finally {
    await setAddresses(request, []);
    await w.remove();
  }
});
