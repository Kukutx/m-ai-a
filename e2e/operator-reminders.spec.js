// The e-mail reminder (1.0.55): off until the person turns it on (the Inbox's Alerts, shown again in My account); then
// a request that has waited, that nobody took and that the person has not opened comes to their address by e-mail, with
// the channel's name and a link to it, never what the visitor wrote; one the person opened in the Inbox does not. The
// server sends e-mail to the sink of e2e/start-server.mjs; the requests are made to have waited in the test database.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const SECRET = "Mario Rossi, via Garibaldi 7, telefono 333 1234567";
const made = [];

test.afterAll(async () => {
  await withTestDatabase(async (sql) => {
    if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`;
    await sql`DELETE FROM operator_reminders`;
  });
});

/** The e-mails the server sent to this address so far. */
const mailsTo = (address) =>
  readFileSync(join(import.meta.dirname, ".mail.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((m) => m.to.includes(address.toLowerCase()));

/** A person on the test site asks for someone from the office, with words of their own; the request's id. */
async function request(page) {
  const id = await page.evaluate(
    async ({ widgetId, reason }) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-reminders-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
      const conv = await post("/v1/conversations", {}, token);
      await post(`/v1/conversations/${conv.id}/handoff`, { reason }, token);
      return conv.id;
    },
    { widgetId: seed().widgetId, reason: SECRET },
  );
  made.push(id);
  return id;
}

test("off until turned on; then a request nobody opened comes by e-mail without the visitor's words, one opened in the Inbox does not", async ({ page }) => {
  test.setTimeout(120_000);
  // The page counts as in front of the person (the reminder's read marks are sent only then).
  await page.addInitScript(() => {
    Document.prototype.hasFocus = () => true;
  });
  const userId = await signInAs(page, "agent");
  const email = await withTestDatabase(async (sql) => (await sql`SELECT email FROM console_users WHERE id = ${userId}`)[0].email);

  // Off until turned on, in the Inbox's Alerts.
  await page.goto("/admin/#/inbox?tab=waiting");
  await page.locator("section.page:not(.pending) .ib-bell").click();
  const dialog = page.getByRole("dialog");
  const box = dialog.getByRole("switch", { name: "E-mail me about requests I have not opened" });
  await expect(box).not.toBeChecked();
  await expect(dialog.getByText("has waited 5 minutes, nobody has taken it and you have not opened it")).toBeVisible();
  await box.check();
  await expect(dialog.getByText("E-mail reminder on.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).first().click();

  // The same in My account.
  await page.goto("/admin/#/account");
  const card = page.locator("section.page:not(.pending) .card.reminder-switch");
  await expect(card.getByRole("heading", { name: "E-mail reminder" })).toBeVisible();
  await expect(card.getByRole("switch", { name: "E-mail me about requests I have not opened" })).toBeChecked();

  const unopened = await request(page);
  const opened = await request(page);
  // The person opens one of them in the Inbox: the console says so.
  const read = page.waitForResponse((r) => r.url().endsWith("/v1/admin/me/reads") && r.request().postDataJSON()?.conversationId === opened);
  await page.goto(`/admin/#/inbox?tab=waiting&c=${opened}`);
  expect((await (await read).json()).read).toBe(true);

  // Both have waited ten minutes, and the reminder was turned on before.
  await withTestDatabase(async (sql) => {
    await sql`UPDATE conversations SET handoff_at = now() - interval '10 minutes' WHERE id IN ${sql([unopened, opened])}`;
    await sql`UPDATE operator_reminders SET since = now() - interval '1 hour' WHERE user_id = ${userId}`;
  });
  // The server looks every 30 seconds.
  await expect.poll(() => mailsTo(email).length, { timeout: 60_000, intervals: [2_000] }).toBe(1);
  const [mail] = mailsTo(email);
  expect(mail.subject).toMatch(/^A request is waiting: /);
  expect(mail.text).toContain(`/admin/#/inbox?tab=waiting&c=${unopened}`);
  expect(mail.text).not.toContain(opened);
  expect(`${mail.subject}\n${mail.text}`).not.toContain("Mario");
  expect(`${mail.subject}\n${mail.text}`).not.toContain("333");
});
