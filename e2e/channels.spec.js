import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";

// Channels (1.0.52) in the console, with the simulator: no outside account and no model (extractive answers).
// A channel starts off, is switched on from its form, answers what is written in Try it with its sources, and a
// request for a person reaches the Inbox marked with the channel.

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const unique = (name) => `${name} ${Date.now().toString(36)}`;

test("a simulator channel starts off, is switched on, answers in Try it and passes a request for a person to the Inbox", async ({ page, request }) => {
  // The whole path of a channel, with the waits of its worker (2 s of quiet before a question).
  test.setTimeout(120_000);
  const name = unique("Simulator e2e");
  await signIn(page);
  await openPage(page, "channels");
  await expect(page.locator("section.page:not(.pending)")).toContainText("Every channel is off until you switch it on.");

  await page.getByRole("button", { name: "New channel" }).click();
  const create = page.locator("dialog[open]");
  await create.locator('input[name="name"]').fill(name);
  await create.locator('select[name="provider"]').selectOption("simulator");
  await create.getByRole("button", { name: "Create" }).click();

  // The connection form opens on the new channel, off.
  const form = page.locator("dialog[open]");
  await expect(form.locator(".top h2")).toHaveText(`Edit ${name}`);
  await expect(form.locator(".badge", { hasText: /^Off$/ })).toBeVisible();
  await expect(form).toContainText("Waiting for the first message (after switching on).");
  await form.locator('input[name="privacyUrl"]').fill("https://www.example.com/privacy");
  await form.getByRole("button", { name: "Switch on" }).click();
  await expect(page.locator("dialog[open] .badge", { hasText: /^On$/ })).toBeVisible();
  await expect(page.locator("dialog[open]")).toContainText("Waiting for the first message: write to the channel from a phone.");
  await expectAccessible(page, { include: "dialog[open]" });
  await page.locator("dialog[open]").getByRole("button", { name: "Close" }).first().click();

  // The list shows it on, with Try it.
  const row = page.locator("tr", { hasText: name });
  await expect(row.locator(".badge", { hasText: /^On$/ })).toBeVisible();
  await row.getByRole("button", { name: "Try it" }).click();
  const tryIt = page.locator("dialog[open]");
  await tryIt.locator('input[name="from"]').fill("+390000000777");
  await tryIt.locator('input[name="text"]').fill("How do I embed the assistant on a website?");
  await tryIt.getByRole("button", { name: "Send", exact: true }).click();
  // The first answer of a conversation opens with the AI notice and the privacy notice, and lists its sources.
  const answer = tryIt.locator(".sim-out").first();
  await expect(answer).toContainText("Privacy notice: https://www.example.com/privacy", { timeout: 20_000 });
  await expect(answer).toContainText("Sources");
  await expect(answer).toContainText(/1\. Embedding the assistant on a website/);
  // The next message can be written while the answers are read.
  await expect(tryIt.locator('input[name="text"]')).toBeEnabled();

  // Only asking for a person: the card at once, with its options as buttons; Yes sends the request.
  await tryIt.locator('input[name="text"]').fill("I want to talk to a person");
  await tryIt.getByRole("button", { name: "Send", exact: true }).click();
  const yes = tryIt.locator(".sim-choices button", { hasText: "Yes, talk to a person" });
  await expect(yes).toBeVisible({ timeout: 20_000 });
  await yes.click();
  await expect(tryIt.locator(".sim-choices button", { hasText: "Cancel the request" })).toBeVisible({ timeout: 20_000 });
  await tryIt.getByRole("button", { name: "Close" }).first().click();

  // In the Inbox, for those who may reply, the person's number (spaced for reading) is the row's name, with the
  // channel's mark before what they asked; the header names the channel once, here in the channel's own name.
  await openPage(page, "inbox");
  const item = page.locator(".ib-item", { hasText: "I want to talk to a person" }).filter({ has: page.locator(".ib-chan", { hasText: "Simulator" }) });
  await expect(item.first()).toBeVisible();
  await expect(item.first().locator(".ib-title")).toHaveText("+39 000 000 0777");
  await item.first().locator(".ib-open").click();
  await expect(page.locator(".ib-head-person")).toHaveText("+39 000 000 0777");
  await expect(page.locator(".ib-head")).toContainText(name);

  // Off again: the list says so and the readiness check names it.
  await openPage(page, "channels");
  await page.locator("tr", { hasText: name }).getByRole("button", { name: "Switch off" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Switch off" }).click();
  await expect(page.locator("tr", { hasText: name }).locator(".badge", { hasText: /^Off$/ })).toBeVisible();
  const list = await (await request.get("/v1/admin/channels", { headers: headers() })).json();
  const id = list.items.find((x) => x.widget.name === name).widget.id;
  const readiness = await (await request.get(`/v1/admin/widgets/${id}/readiness`, { headers: headers() })).json();
  expect(readiness.items.find((i) => i.id === "channel")).toMatchObject({ state: "todo", reason: "off", fix: { page: "channels", id } });
  await request.delete(`/v1/admin/widgets/${id}`, { headers: headers() });
});
