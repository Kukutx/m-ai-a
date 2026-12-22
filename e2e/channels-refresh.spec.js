import { expect, openPage, seed, signIn, test, withTestDatabase, withTriggersOff } from "./helpers.js";

// A channel conversation open in the Inbox is read again every 2.5 seconds (1.0.52). What a person opened there (the
// window's «Details», a failed reply's «Technical details») and the button they are on stay as they are while nothing
// they show changes, and when other lines, the window line or the thread change around them.

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("the refresh of a channel conversation leaves open details and the focus where they are", async ({ page, request }) => {
  test.setTimeout(120_000);
  const api = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
    return res.json();
  };
  const until = async (what, read) => {
    for (let i = 0; i < 100; i++) {
      const v = await read();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`still no ${what}`);
  };
  const { assistantId } = await api("GET", `/widgets/${seed().widgetId}`);
  const widgetId = (await api("POST", "/widgets", { kind: "channel", assistantId, name: `Refresh e2e ${Date.now().toString(36)}`, defaultLocale: "en", theme: { privacyUrl: "https://www.example.com/privacy" } })).widget.id;
  await api("PUT", `/widgets/${widgetId}/channel`, { provider: "simulator", settings: {} });
  await api("POST", `/widgets/${widgetId}/resume`);
  const from = "+390000000913";
  const say = (text) => api("POST", `/widgets/${widgetId}/channel/simulate`, { from, text });
  await say("I want to talk to a person");
  const cid = await until("conversation", async () => (await api("GET", `/channels/threads?address=${encodeURIComponent(from)}`)).items.find((t) => t.widgetId === widgetId)?.conversationId);
  const texts = async () => (await api("GET", `/conversations/${cid}/channel?limit=200`)).items;
  // Three replies of a person, all sent; then one failed at the provider and one kept for the person's next message.
  for (const content of ["First reply", "Second reply", "Third reply"]) await api("POST", `/conversations/${cid}/reply`, { content });
  const [first, second, third] = await until("three sent replies", async () => {
    const all = await texts();
    const replies = ["First reply", "Second reply", "Third reply"].map((t) => all.find((o) => o.messageId && o.text.includes(t) && o.state === "sent"));
    return replies.every(Boolean) ? replies : null;
  });
  await withTriggersOff(async (sql) => {
    await sql`UPDATE channel_outbound SET state = 'failed', error = 'provider said 503' WHERE id = ${first.id}`;
    await sql`UPDATE channel_outbound SET state = 'kept' WHERE id = ${second.id}`;
    // The channel's own line «… is answering you» before the replies, failed too.
    await sql`UPDATE channel_outbound SET state = 'failed', error = 'provider said 502' WHERE conversation_id = ${cid} AND source LIKE 'joined:%'`;
  });

  // Each refresh reads the channel state again (something is kept, so it is read every time).
  let reads = 0;
  let asked = 0;
  page.on("request", (r) => {
    if (r.url().includes(`/v1/admin/conversations/${cid}/channel`)) reads++;
    if (r.url().includes(`/v1/admin/conversations/${cid}`)) asked++;
  });
  const refreshes = async (n) => {
    const from = reads;
    await expect.poll(() => reads - from, { timeout: 15_000 }).toBeGreaterThanOrEqual(n);
    // The last read drawn.
    await page.waitForTimeout(300);
  };

  await signIn(page);
  await page.goto(`/admin/#/inbox?tab=mine&c=${cid}`);
  const failed = page.locator(".ib-msg", { hasText: "First reply" }).locator(".delivery.bad");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  const bar = page.locator(".chan-bar-slot details.chan-bar");
  await expect(bar).toContainText("Replies not delivered: 1");
  await bar.locator("summary").click();
  await failed.locator("details summary").click();
  const joined = page.locator(".chan-event .delivery.bad");
  await joined.locator("details summary").click();
  await failed.getByRole("button", { name: "Try again" }).focus();
  // The same button and line, not copies of them: marked to be found again.
  await failed.getByRole("button", { name: "Try again" }).evaluate((b) => (b.dataset.e2eMark = "kept"));
  await joined.evaluate((el) => (el.dataset.e2eMark = "kept"));
  const stillThere = async () => {
    await expect(bar).toHaveAttribute("open", "");
    await expect(failed.locator("details")).toHaveAttribute("open", "");
    await expect(joined.locator("details")).toHaveAttribute("open", "");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Try again");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".ib-msg")?.textContent.includes("First reply"))).toBe(true);
  };

  // Two refreshes with nothing changed: nothing is drawn again.
  await refreshes(2);
  await stillThere();
  expect(await page.evaluate(() => document.activeElement?.dataset.e2eMark)).toBe("kept");
  await expect(joined).toHaveAttribute("data-e2e-mark", "kept");

  // Another reply fails meanwhile: its line and the window line change, the first reply's line stays as it is.
  await withTriggersOff((sql) => sql`UPDATE channel_outbound SET state = 'failed', error = 'provider said 500' WHERE id = ${third.id}`);
  await expect(bar).toContainText("Replies not delivered: 2");
  await refreshes(1);
  await stillThere();
  expect(await page.evaluate(() => document.activeElement?.dataset.e2eMark)).toBe("kept");

  // The person writes again: the thread is drawn anew with their message; what was open and the focus come back.
  await say("Are you there?");
  await expect(page.locator(".ib-msg.visitor", { hasText: "Are you there?" })).toBeVisible({ timeout: 20_000 });
  await refreshes(1);
  await stillThere();

  // The reply under the focus becomes one kept for the person: «Withdraw reply» takes the place of «Try again». The
  // focus is not carried onto that other button: it goes to what the reply shows now, read out.
  await withTestDatabase((sql) => sql`UPDATE channel_outbound SET state = 'kept', error = NULL WHERE id = ${first.id}`);
  const line = page.locator(".ib-msg", { hasText: "First reply" }).locator(".delivery");
  await expect(line).toHaveClass(/warn/);
  await expect(line.getByRole("button", { name: "Withdraw reply" })).toBeVisible();
  await refreshes(1);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BUTTON");
  expect(await line.evaluate((el) => el === document.activeElement)).toBe(true);
  await expect.poll(() => page.evaluate(() => [...document.body.children].some((el) => el.getAttribute("role") === "status" && el.textContent.startsWith("Waiting")))).toBe(true);

  // Leave the Inbox before the channel goes, and wait until the conversation is no longer read.
  await openPage(page, "overview");
  let before = -1;
  await expect.poll(async () => {
    const now = asked;
    const quiet = now === before;
    before = now;
    return quiet;
  }, { intervals: [3_000], timeout: 15_000 }).toBe(true);
  await request.delete(`/v1/admin/widgets/${widgetId}`, { headers: headers() });
});
