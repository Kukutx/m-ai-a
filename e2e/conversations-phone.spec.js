// Conversations on a phone with large text (390 px, text at 125 %): a conversation's channel shows its dot at the first
// line of its name when the name takes two lines, as the Inbox does, not halfway down the two.
import { expect, seed, signIn, test } from "./helpers.js";

test("a channel's dot sits at the first line of a name on two lines", async ({ page }) => {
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
  // The widget's name as a long one, here only: it takes two lines on the phone.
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
  const { dot, line, lines } = await cell.evaluate((td) => {
    const mark = td.querySelector(".ib-dot");
    const text = [...td.querySelectorAll("*")].flatMap((n) => [...n.childNodes]).find((n) => n.nodeType === 3 && n.textContent.includes("One-stop"));
    const range = document.createRange();
    range.selectNodeContents(text);
    const rects = [...range.getClientRects()];
    const tops = [...new Set(rects.map((r) => Math.round(r.top)))];
    const d = mark.getBoundingClientRect();
    return { dot: (d.top + d.bottom) / 2, line: (rects[0].top + rects[0].bottom) / 2, lines: tops.length };
  });
  expect(lines, "the name takes two lines").toBeGreaterThan(1);
  expect(Math.abs(dot - line), `dot at ${Math.round(dot)}, first line at ${Math.round(line)}`).toBeLessThanOrEqual(3);
  await page.unroute("**/v1/admin/widgets");
});
