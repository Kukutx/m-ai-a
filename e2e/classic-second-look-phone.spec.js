// What a person reads and presses in the classic console's windows on a phone, with the text at 125 % (1.0.59): a long
// name shows from its start when its window opens, a visitor's code goes on to the next line at the edge, and the actions
// beside a message are words, as in the Inbox, with a finger's 44 px. A newer version of the console is offered in the bar at
// the top, which keeps its height and its buttons' places.
import { goTo } from "./dialog-actions.js";
import { expect, seed, signIn, test } from "./helpers.js";
import { namedAsSeen, offerMovesNothing, upgradable } from "./upgrade.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const larger = async (page) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });

/** A conversation with an answered question of a visitor whose code is as long as a site's may be. */
async function conversation(page, question) {
  await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-visitor-3f0c2a9d41b84e6fa7d5${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
      for (let i = 0; i < 100; i++) {
        const { status } = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (status !== "queued" && status !== "running") return;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`run ${run.id} did not end`);
    },
    [seed().widgetId, question],
  );
}

for (const width of [360, 390]) {
  test(`a conversation at ${width} px: the visitor's code whole, and the actions beside the answer words of 44 px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await larger(page);
    // An answer whose run and source have the widest codes there can be: how wide a real one is changes with its letters.
    await page.route("**/v1/admin/conversations/*/runs", async (route) => {
      const response = await route.fetch();
      const traces = await response.json();
      const wide = "W".repeat(40);
      for (const t of traces.items) Object.assign(t, { runId: `run_${wide}`, sources: [{ title: "Hours", url: `https://example.org/${wide}`, snippet: "Monday" }] });
      await route.fulfill({ response, json: traces });
    });
    await signIn(page);
    const question = `Until when is the office open? ${Date.now()}`;
    await conversation(page, question);
    await goTo(page, "conversations");
    await page.getByRole("button", { name: question }).first().click();
    const dialog = page.getByRole("dialog");
    const code = dialog.locator("p .mono");
    await expect(code).toHaveText(/e2e-visitor-3f0c2a9d41b84e6fa7d5\d+$/);
    // Whole within the window, and the window has nothing to the side.
    const seen = await code.evaluate((el) => {
      const body = el.closest(".dlg-body");
      const room = body.getBoundingClientRect().right - parseFloat(getComputedStyle(body).paddingRight);
      return { past: Math.max(...[...el.getClientRects()].map((r) => r.right)) - room, aside: body.scrollWidth - body.clientWidth };
    });
    expect(seen.past).toBeLessThanOrEqual(0.5);
    expect(seen.aside).toBeLessThanOrEqual(0);
    // Underlined, as in the Inbox: without a frame nothing else says that they can be pressed.
    for (const name of ["Details", "Correct this answer"]) {
      const word = dialog.locator(".who").getByRole("button", { name }).first();
      expect((await word.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await word.evaluate((el) => ((s) => [s.borderTopWidth, s.backgroundColor, s.textDecorationLine])(getComputedStyle(el))), name).toEqual(["0px", "rgba(0, 0, 0, 0)", "underline"]);
    }
    // What the answer was made with: nothing to the side there either.
    await dialog.getByRole("button", { name: "Details" }).first().click();
    const details = page.locator("dialog[open]").last();
    await expect(details).toContainText("run_WWW");
    await expect(details).toContainText("https://example.org/WWW");
    expect(await details.locator(".dlg-body").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("a widget and an assistant with a long name open on its start, and what is typed goes on at its end", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await larger(page);
  const name = `Citizens' desk of the seaside town, opening hours and appointments ${Date.now() % 100000}`;
  const make = async (path, data) => {
    const r = await request.post(`/v1/admin/${path}`, { headers: auth(), data });
    expect(r.ok(), await r.text()).toBe(true);
    const body = await r.json();
    return body.widget ?? body;
  };
  const a = await make("assistants", { name });
  const w = await make("widgets", { assistantId: a.id, name, allowedOrigins: [] });
  try {
    await signIn(page);
    for (const [view, id] of [
      ["widgets", w.id],
      ["assistants", a.id],
    ]) {
      await page.goto(`/admin/#/${view}?open=${id}`);
      const field = page.locator("dialog[open]").getByRole("textbox", { name: "Name", exact: true });
      await expect(field).toBeFocused();
      // Longer than its field, so its start is something to see; and it stays there once drawn.
      expect(await field.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(true);
      expect(await field.evaluate((el) => new Promise((seen) => requestAnimationFrame(() => requestAnimationFrame(() => seen(el.scrollLeft)))))).toBe(0);
      await page.keyboard.type(" b");
      await expect(field).toHaveValue(`${name} b`);
      expect(await field.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await field.fill(name);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  } finally {
    await request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
    await request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

for (const width of [360, 390])
  test(`a newer console on a phone of ${width} px: an icon in the bar, for which only the name gives way`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await larger(page);
    const server = await upgradable(page);
    await signIn(page, { lang: "it" });
    await goTo(page, "conversations");
    await page.evaluate(() => scrollTo(0, 40));
    const icon = page.locator(".mobilebar .update-open");
    await offerMovesNothing(
      page,
      async () => {
        server.version = "99.0.0";
        await server.later();
      },
      icon,
    );
    const box = await icon.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await icon.tap();
    const panel = page.locator(".update-panel");
    await expect(panel).toBeVisible();
    await namedAsSeen(page, 0);
    await expect(panel).toContainText("È disponibile una versione aggiornata della console.");
    const [at, bar] = [await panel.boundingBox(), await page.locator(".mobilebar").boundingBox()];
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(width);
    expect(at.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    for (const name of ["Ricarica", "Più tardi"]) expect((await panel.getByRole("button", { name }).boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(width / 2, 700);
    await expect(panel).toBeHidden();
    await expect(icon).toBeFocused();
    await icon.tap();
    await panel.getByRole("button", { name: "Più tardi" }).click();
    await expect(icon).toHaveCount(0);
  });
