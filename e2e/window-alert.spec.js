// An alert that comes by itself (a visitor asks for a person) while a window is open: it covers none of the window's
// buttons, so a tap meant for «Pause» never lands on the alert's own button, which goes to the Inbox and closes the window
// with nothing done; nor what the window asks, where there is room (lib/saving.js keepOffWindow).
import { expect, fromSources, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const toast = (page) => page.locator(".toast-host");

/** The alert as lib/waiting.js gives it: with a button, and nothing the person did before it. */
const alert = (page) =>
  page.evaluate(async () => {
    const { toast: say } = await import("/admin/lib/saving.js");
    say("New request: Front desk of the town", { tone: "info", onGone: () => {}, action: { label: "Open", run: () => (window.__opened = true) } });
  });
/** Two frames: placed, and looked at again. */
const placed = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * What of the open window lies under the alert: its buttons and links (a press in the middle of what shows of each does not
 * reach it, or some of it is covered), and its words. `room`: the free height under or over the window.
 */
const under = (page) =>
  page.evaluate(() => {
    const host = document.querySelector(".toast-host");
    const t = host.getBoundingClientRect();
    const dlg = [...document.querySelectorAll("dialog[open]")].at(-1);
    const box = dlg.getBoundingClientRect();
    const view = dlg.querySelector(".dlg-body").getBoundingClientRect();
    const shows = (el) => {
      const r = el.getBoundingClientRect();
      const v = el.closest(".dlg-body") ? view : box;
      return { left: Math.max(r.left, v.left), right: Math.min(r.right, v.right), top: Math.max(r.top, v.top), bottom: Math.min(r.bottom, v.bottom) };
    };
    // Not a text for screen readers only, one pixel large.
    const over = (r) => r.right - r.left > 1 && r.bottom - r.top > 1 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
    const own = [...dlg.querySelectorAll("*")].filter((el) => !host.contains(el));
    const name = (el) => el.getAttribute("aria-label") || el.textContent.trim().slice(0, 40);
    const buttons = own.filter((el) => el.matches("button:not(.hint-more), a[href]") && el.getClientRects().length);
    return {
      inWindow: dlg.contains(host),
      buttons: buttons.filter((el) => over(shows(el))).map(name),
      words: own.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && over(shows(el))).map(name),
      room: Math.round(Math.max(innerHeight - box.bottom, box.top)),
      height: Math.round(t.height),
      onScreen: t.top >= 0 && t.bottom <= innerHeight && t.left >= 0 && t.right <= innerWidth,
    };
  });

const WINDOWS = {
  // The real one, from the widgets' list (its row is folded on a phone, so its button is pressed by script).
  pause: async (page) => {
    await page.evaluate(() => (location.hash = "#/widgets"));
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/widgets/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await page.evaluate(() => [...document.querySelectorAll("section.page:not(.pending) button")].find((b) => b.textContent.trim() === "Pause").click());
    return "Pause";
  },
  question: async (page) => {
    await page.evaluate(async () => {
      const { ask, confirmAction } = await import("/admin/lib/ui.js");
      confirmAction(ask("Delete the source “{0}”? Its 214 documents are deleted too. This cannot be undone.", "Rules and forms"), "Delete source").then((ok) => (window.__answer = ok));
    });
    return "Delete source";
  },
  // As lib/auth.js asks again who the person is: a form with one field and a row of buttons that is no bar.
  who: async (page) => {
    await page.evaluate(async () => {
      const { h, modal } = await import("/admin/lib/ui.js");
      const { field } = await import("/admin/lib/form.js");
      const cancel = h("button", { class: "btn", type: "button", text: "Cancel", onclick: () => dlg.close() });
      const form = h(
        "form",
        { onsubmit: (e) => e.preventDefault() },
        h("div", { class: "notice", text: "This action gives access to the console or to restricted content: confirm it is you to go on." }),
        field("Current password", h("input", { type: "password", name: "current" })),
        h("div", { class: "row end" }, cancel, h("button", { class: "btn primary", type: "submit", text: "Confirm" })),
      );
      const dlg = modal("Confirm it is you", form);
      dlg.classList.add("narrow", "confirm-again");
    });
    return "Confirm";
  },
  // As tall as the screen lets a window be: no free place left around it.
  tall: async (page) => {
    await page.evaluate(async () => {
      const { ask, confirmAction, h } = await import("/admin/lib/ui.js");
      confirmAction(ask("Accept the shorter list of “{0}”? The pages below are no longer used.", "The site"), "Accept", { details: h("ul", {}, Array.from({ length: 40 }, (_, i) => h("li", { text: `Page ${i + 1}: forms and opening hours` }))) });
    });
    // Its buttons are at its end.
    await page.evaluate(() => document.querySelector("dialog[open] .dlg-body").scrollTo(0, 1e6));
    await page.waitForTimeout(250);
    return "Accept";
  },
};

for (const [width, height, text] of [[360, 640, 16], [360, 640, 20], [390, 844, 16], [1366, 768, 20]])
  test(`an alert over an open window covers none of its buttons, nor what it asks where there is room: ${width}x${height}, text ${(text / 16) * 100} %`, async ({ page }) => {
    await fromSources(page);
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    await signIn(page);
    for (const [what, open] of Object.entries(WINDOWS)) {
      const answer = await open(page);
      const dialog = page.locator("dialog[open]");
      await expect(dialog.getByRole("button", { name: answer, exact: true })).toBeVisible();
      await alert(page);
      await expect(toast(page)).toBeVisible();
      await placed(page);
      const at = await under(page);
      expect(at, `${what}: ${JSON.stringify(at)}`).toMatchObject({ inWindow: true, buttons: [], onScreen: true });
      if (at.room >= at.height + 12 || what === "who") expect(at.words, `${what}: ${JSON.stringify(at)}`).toEqual([]);
      if (what === "question") {
        // Pressed where it stands, as a hand does: the window's answer, not the alert's.
        const box = await dialog.getByRole("button", { name: answer, exact: true }).boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect.poll(() => page.evaluate(() => window.__answer)).toBe(true);
        expect(await page.evaluate(() => window.__opened)).toBeUndefined();
      } else await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await toast(page).getByRole("button", { name: "Close" }).click();
      await expect(toast(page)).toBeHidden();
    }
  });

test("an alert over a window with no room around it stands where the window says nothing, not on its words", async ({ page }) => {
  await fromSources(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.evaluate(async () => {
    const { h, modal } = await import("/admin/lib/ui.js");
    const dlg = modal(
      "Publish the page",
      h(
        "div",
        {},
        h("p", { text: "This is how the page will look." }),
        // A preview still being drawn: nothing to read there yet.
        h("div", { style: "height:160px" }),
        h("p", { text: "Whoever has the address can read it, search engines too, until it is taken back." }),
        h("div", { class: "row end" }, h("button", { class: "btn", type: "button", text: "Cancel", onclick: () => dlg.close() }), h("button", { class: "btn primary", type: "button", text: "Publish" })),
      ),
    );
  });
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("button", { name: "Publish", exact: true })).toBeVisible();
  // The screen just taller than the window.
  const tall = await dialog.evaluate((d) => Math.ceil(d.getBoundingClientRect().height));
  await page.setViewportSize({ width: 390, height: tall + 60 });
  await alert(page);
  await expect(toast(page)).toBeVisible();
  await placed(page);
  const at = await under(page);
  expect(await dialog.evaluate((d) => d.querySelector(".dlg-body").scrollHeight - d.querySelector(".dlg-body").clientHeight), "the window does not scroll").toBeLessThanOrEqual(1);
  expect(at.room, "no room around the window").toBeLessThan(at.height);
  expect(at, JSON.stringify(at)).toMatchObject({ inWindow: true, buttons: [], words: [], onScreen: true });
});

test("an alert over a window that scrolls goes off the button that comes to rest under it", async ({ page, request }) => {
  const server = await (await request.post("/v1/admin/mcp-servers", { headers: headers(), data: { name: `al${Date.now().toString(36).slice(-6)}`, title: "Alert desk", url: "http://127.0.0.1:9/mcp" } })).json();
  try {
    expect(server.id).toBeTruthy();
    const def = (name) => ({ name, title: null, description: "Looks up a file by its number.", inputSchema: {}, readOnly: false, annotations: {}, digest: `sha256:${"0".repeat(64)}` });
    await page.route(`**/v1/admin/mcp-servers/${server.id}/tools`, (route) =>
      route.fulfill({ json: { canApprove: true, approveBlocked: null, maxPerApproval: 200, tools: Array.from({ length: 12 }, (_, i) => ({ name: `tool_${i}`, state: "new", current: def(`tool_${i}`), approved: null, changes: [], allowed: true, inUse: false })) } }),
    );
    await fromSources(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.evaluate((id) => (location.hash = `#/mcp?tools=${id}`), server.id);
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByRole("button", { name: /^Approve tool_/ })).toHaveCount(12);
    await alert(page);
    await expect(toast(page)).toBeVisible();
    // The middle of the fourth «Approve» brought where the alert stands.
    await dialog.evaluate((d) => {
      const t = d.querySelector(".toast-host").getBoundingClientRect();
      const b = d.querySelectorAll(".rd-list .btn")[3].getBoundingClientRect();
      d.querySelector(".dlg-body").scrollBy({ top: (b.top + b.bottom) / 2 - (t.top + t.bottom) / 2, behavior: "instant" });
    });
    await expect.poll(async () => (await under(page)).buttons, { timeout: 3000 }).toEqual([]);
    await expect(toast(page)).toBeVisible();
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${server.id}`, { headers: headers() });
  }
});
