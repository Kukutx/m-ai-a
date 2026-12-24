// Conversations on a phone with large text (390 px, text at 125 %): each conversation is a compact item (1.0.55), its
// channel on the one line under the title with the messages and the time. A long channel name is cut short there, whole
// on hover, and its dot sits on that line, as the Inbox does. Under the title, that the visitor was signed in.
import { expect, seed, signIn, test } from "./helpers.js";

test("a long channel name on a phone: one line under the title, cut short and whole on hover, its dot on that line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page);
  const question = `When is the help desk open ${Date.now()}`;
  await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-dot-visitor-${Date.now()}` });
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
  // The widget's name as a long one, here only: longer than the phone's line.
  await page.route("**/v1/admin/widgets", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const list = await response.json();
    await route.fulfill({ response, json: list.map((w) => (w.id === seed().widgetId ? { ...w, name: "One-stop desk of the example website for businesses and certificates" } : w)) });
  });
  // On a phone the menu is folded away: the address leads to the page.
  await page.evaluate(() => (location.hash = "#/conversations"));
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/conversations/);
  const cell = page.locator("tr", { hasText: question }).locator('td[data-label="Channel"]');
  await expect(cell).toContainText("One-stop desk");
  // An anonymous visitor is the usual one and takes no line; a signed-in one is said (below), without the long id.
  const who = page.locator("tr", { hasText: question }).locator(".cv-who");
  await expect(who).toHaveCount(0);
  const { dot, line, lines, cut, whole } = await cell.evaluate((td) => {
    const mark = td.querySelector(".ib-dot");
    const box = td.querySelector("[title]");
    const text = [...td.querySelectorAll("*")].flatMap((n) => [...n.childNodes]).find((n) => n.nodeType === 3 && n.textContent.includes("One-stop"));
    const range = document.createRange();
    range.selectNodeContents(text);
    const rects = [...range.getClientRects()];
    const tops = [...new Set(rects.map((r) => Math.round(r.top)))];
    const d = mark.getBoundingClientRect();
    return { dot: (d.top + d.bottom) / 2, line: (rects[0].top + rects[0].bottom) / 2, lines: tops.length, cut: box.scrollWidth > box.clientWidth, whole: box.title };
  });
  expect(lines, "the name takes one line").toBe(1);
  expect(cut, "the name is cut short").toBe(true);
  expect(whole).toContain("One-stop desk of the example website for businesses and certificates");
  // The messages and the time stay on that line, inside the item.
  const row = page.locator("tr", { hasText: question });
  const when = row.locator('td[data-label="Last activity"]');
  await expect(when).toBeVisible();
  const [rowBox, cellBox, whenBox] = await Promise.all([row.boundingBox(), cell.boundingBox(), when.boundingBox()]);
  expect(Math.abs(whenBox.y - cellBox.y)).toBeLessThanOrEqual(3);
  expect(whenBox.x + whenBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  expect(Math.abs(dot - line), `dot at ${Math.round(dot)}, first line at ${Math.round(line)}`).toBeLessThanOrEqual(3);
  await page.unroute("**/v1/admin/widgets");
  await page.route(/\/v1\/admin\/conversations(\?|$)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, items: body.items.map((c) => ({ ...c, subjectKind: "user", subjectId: "user:4711" })) } });
  });
  await page.reload();
  await expect(who).toHaveText("signed in", { useInnerText: true });
  await expect(who).toHaveAttribute("title", "user:4711");
  await page.unrouteAll({ behavior: "wait" });
});
