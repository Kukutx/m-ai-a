// A team that answers people on a phone 390 px wide with the text at 125 %, in Italian: the request's number and
// its marks on the row, passing it to a colleague and a note for them, each whole on the screen and large enough to tap.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2EIP${randomBytes(8).toString("hex").toUpperCase()}`;
/** Nothing wider than the screen: no sideways scrolling. */
const fitsWidth = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth);
/** The choices whose text does not fit in their own row: it would be written over the next one's. */
const overlapping = (dialog) => dialog.locator(".ib-people label").evaluateAll((els) => els.filter((el) => el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent));
/** Whether an element is whole within the screen. */
const inView = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5;
  });
const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const made = { conversations: [], people: [] };

test.afterEach(async ({ page }) => {
  await page.close();
  await withTestDatabase(async (sql) => {
    if (made.conversations.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made.conversations)}`;
    if (made.people.length) await sql`DELETE FROM console_users WHERE id IN ${sql(made.people)}`;
  });
  made.conversations.length = made.people.length = 0;
});

test("the number, the marks, passing to a colleague and a note fit a phone with larger text", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  const me = await signInAs(page, "agent", { lang: "it" });
  const minutes = (n) => new Date(Date.now() - n * 60_000);
  const cid = id("conv");
  // More colleagues than the screen is high, one with a long name.
  const names = ["Massimiliano Alessandro Quintavalle-Montefeltro", ...Array.from({ length: 24 }, (_, i) => `Collega ${String(i + 1).padStart(2, "0")}`)];
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
    for (const name of names) {
      const user = id("usr");
      made.people.push(user);
      await sql`INSERT INTO console_users ${sql({ id: user, tenant_id: w.tenant_id, name, email: `${user.toLowerCase()}@example.org`, role: "agent" })}`;
    }
    made.conversations.push(cid);
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: seed().widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: "Rinnovo della carta d'identità", created_at: minutes(12), updated_at: minutes(12), handoff_at: minutes(12), handoff_notified_at: minutes(12), handoff_reason: "Vorrei parlare con una persona dello sportello" })}`;
    await sql`UPDATE conversations SET mode = 'human', assignee_id = ${me}, assignee_name = 'Elena', assigned_at = ${minutes(11)} WHERE id = ${cid}`;
    await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: w.tenant_id, conversation_id: cid, role: "user", content: "Quali documenti servono?", status: "complete", created_at: minutes(9) })}`;
  });

  await page.goto("/admin/#/inbox?tab=mine");
  const row = shownAt(page).locator(`.ib-item[data-id="${cid}"]`);
  await expect(row).toBeVisible();
  // The number and both marks whole: none cut by the row.
  expect(await row.locator(".ib-no").textContent()).toMatch(/^n\. \d+$/);
  await expect(row).toContainText("Da leggere");
  await expect(row).toContainText("Attende da");
  for (const part of [".ib-no", ".ib-unread", ".ib-time"]) {
    expect(await row.locator(part).evaluate((el) => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).display === "inline"), part).toBe(true);
    expect(await inView(row.locator(part)), part).toBe(true);
  }
  expect(await fitsWidth(page)).toBe(true);
  await expectAccessible(page, { include: ".ib-page" });

  // On one line, under a title of two, with a long name before it, on a smaller phone too: a mark is there to be seen.
  const passed = id("conv");
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
    made.conversations.push(passed);
    await sql`INSERT INTO conversations ${sql({ id: passed, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: seed().widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: "Orari della biblioteca e dello sportello durante le feste", created_at: minutes(5), updated_at: minutes(5), handoff_at: minutes(5), handoff_notified_at: minutes(5), handoff_reason: "Vorrei parlare con una persona" })}`;
    await sql`UPDATE request_numbers SET number = 12345 WHERE conversation_id = ${passed}`;
    await sql`UPDATE conversations SET mode = 'human', assignee_id = ${made.people[0]}, assignee_name = 'Massimiliano Alessandro', assigned_at = ${minutes(1)} WHERE id = ${passed}`;
    await sql`INSERT INTO team_events (id, tenant_id, conversation_id, kind, actor_name, to_user_id, to_user_name, created_at) SELECT ${id("tev")}, tenant_id, id, 'passed', 'Elena', assignee_id, assignee_name, assigned_at FROM conversations WHERE id = ${passed}`;
  });
  // My own, passed to me by a colleague with a long name: two marks after the number.
  await withTestDatabase((sql) => sql`INSERT INTO team_events (id, tenant_id, conversation_id, kind, actor_name, to_user_id, to_user_name, created_at) SELECT ${id("tev")}, tenant_id, id, 'passed', 'Massimiliano Alessandro Quintavalle', assignee_id, assignee_name, assigned_at FROM conversations WHERE id = ${cid}`);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/admin/#/inbox?tab=active");
  // Under the row's link, which covers it all.
  const drawn = (loc) =>
    loc.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const b = el.getBoundingClientRect();
      return document.elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2).some((x) => el.contains(x));
    });
  const theirs = shownAt(page).locator(`.ib-item[data-id="${passed}"]`);
  // Of a long name, what gives way is the name.
  await expect(theirs.locator(".ib-mark")).toHaveText("Massimiliano Alessandro non l'ha aperta");
  expect(await theirs.locator(".ib-mark > span").evaluateAll((els) => els.map((el) => el.scrollWidth <= el.clientWidth + 1))).toEqual([false, true]);
  for (const part of [".ib-no", ".ib-mark", ".ib-mark > span:last-child", ".ib-time"]) expect(await drawn(theirs.locator(part)), part).toBe(true);
  await expect(row.locator(".ib-mark")).toHaveText("Passata da Massimiliano Alessandro Quintavalle");
  for (const part of [".ib-no", ".ib-by", ".ib-mark"]) expect(await drawn(row.locator(part)), part).toBe(true);
  expect(await inView(row.locator(".ib-mark")), "cut in its own room, not by the row").toBe(true);
  // Opened, and a note on it for me: whose it is and the mark, side by side.
  await withTestDatabase((sql) => sql`INSERT INTO operator_reads (user_id, conversation_id, tenant_id, read_at) SELECT assignee_id, id, tenant_id, now() FROM conversations WHERE id = ${passed}`);
  const noted = await page.request.post(`/v1/admin/conversations/${passed}/notes`, { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { content: "Guarda tu?", mentionIds: [me] } });
  expect(noted.ok(), await noted.text()).toBe(true);
  await page.reload();
  await expect(theirs.locator(".ib-mark")).toHaveText("Nota per te");
  for (const part of [".ib-no", ".ib-by", ".ib-mark"]) expect(await drawn(theirs.locator(part)), part).toBe(true);
  // Of a long name beside it, the name gives way.
  expect(await theirs.locator(":is(.ib-by,.ib-mark)").evaluateAll((els) => els.map((el) => el.scrollWidth <= el.clientWidth + 1))).toEqual([false, true]);
  expect(await fitsWidth(page)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/#/inbox?tab=mine");

  await row.locator(".ib-open").click();
  await expect(shownAt(page).locator(".ib-conv")).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  // Scrolled, the row that stays still says which request it is and whose: two may have the same title.
  const which = shownAt(page).locator(".ib-head-which");
  await expect(which).toHaveText(new RegExp(`^${(await row.locator(".ib-no").textContent()).replace(".", "\\.")} · Tu$`));
  await page.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight));
  await expect(which).toBeInViewport({ ratio: 1 });

  // A note: its dialog shows the text, some colleagues and its button without scrolling the page.
  const noteButton = shownAt(page).getByRole("button", { name: "Nota interna" });
  await expect(noteButton).toBeVisible();
  // As tall as every control of the Inbox on a touch screen.
  expect((await noteButton.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
  await noteButton.click();
  const note = page.getByRole("dialog", { name: "Nota interna" });
  const add = note.getByRole("button", { name: "Aggiungi nota" });
  await expect(add).toBeVisible();
  expect(await inView(add)).toBe(true);
  expect(await fitsWidth(page)).toBe(true);
  expect(await overlapping(note)).toEqual([]);
  await note.getByLabel("Nota", { exact: true }).fill("Ha già il modulo firmato.");
  const someone = note.getByRole("checkbox", { name: /^Massimiliano/ });
  await someone.scrollIntoViewIfNeeded();
  await someone.check();
  await expectAccessible(page, { include: "dialog" });
  await add.click();
  await expect(note).toHaveCount(0);
  const card = shownAt(page).locator(".ib-internal");
  await expect(card).toContainText("Per Massimiliano Alessandro Quintavalle-Montefeltro");
  // As tall as a finger.
  const away = await card.getByRole("button", { name: /^Elimina la nota/ }).boundingBox();
  expect(Math.min(away.width, away.height)).toBeGreaterThanOrEqual(43.5);
  expect(await fitsWidth(page)).toBe(true);

  // Passing it on: the last colleague can be reached, and the button stays in view.
  await shownAt(page).getByRole("button", { name: /^Altre azioni per / }).click();
  await page.getByRole("menuitem", { name: "Trasferisci a…" }).click();
  const move = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
  const submit = move.getByRole("button", { name: "Trasferisci" });
  const last = move.getByRole("radio", { name: /^Collega 24/ });
  // The window scrolls, not a box in it: no name is hidden where nothing says that there is more.
  expect(await move.locator(".ib-people").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  expect(await overlapping(move)).toEqual([]);
  // In a wider window they scroll in a box of their own, each as tall as its text there too.
  await page.setViewportSize({ width: 740, height: 900 });
  expect(await move.locator(".ib-people").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1);
  expect(await overlapping(move)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await last.scrollIntoViewIfNeeded();
  await last.check();
  await expect(move).toContainText("La richiesta passa subito a Collega 24.");
  expect(await inView(submit)).toBe(true);
  expect(await fitsWidth(page)).toBe(true);
  await expectAccessible(page, { include: "dialog" });
  await submit.click();
  await expect(move).toHaveCount(0);
  await expect(shownAt(page).locator(".ib-line3, .ib-conv").first()).toBeVisible();
  await withTestDatabase(async (sql) => {
    const [c] = await sql`SELECT assignee_id FROM conversations WHERE id = ${cid}`;
    expect(c.assignee_id).toBe(made.people.at(-1));
  });
});
