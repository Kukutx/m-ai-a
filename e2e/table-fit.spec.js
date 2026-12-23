// A list with row actions in a window of 901 to 1100 px (1.0.57), where the menu stands beside a narrow page, with the
// console's frame and without, long names, light and dark. Conversations fits its card, its dates whole. Any other list
// may scroll under its actions, which stay at the very edge of the card: nothing of the columns under them shows again
// to their right, in the rows or in the head.
import { expect, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const WIDTHS = [901, 950, 1024, 1100];
const LONG = "Servizi demografici e sportello polifunzionale";

async function open(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(shown(page)).toHaveAttribute("data-route", `#/${view}`);
  await expect(shown(page).locator(".loading")).toHaveCount(0);
}

/** For each list with row actions: how far it passes its card's text, and what stays uncovered right of its pinned column. */
const lists = (page) =>
  shown(page).evaluate((root) =>
    [...root.querySelectorAll(".card table")]
      .filter((t) => t.checkVisibility() && t.querySelector("td.row:last-child"))
      .map((t) => {
        const card = t.closest(".card");
        card.scrollLeft = 0;
        const s = getComputedStyle(card);
        const edge = card.getBoundingClientRect().right - parseFloat(s.borderRightWidth);
        const past = Math.round(t.getBoundingClientRect().right - (edge - parseFloat(s.paddingRight)));
        const pinned = [t.querySelector("thead th:last-child"), t.querySelector("tbody td.row:last-child")].filter(Boolean);
        // Only while columns pass under the pinned one: a table that fits ends with it.
        const bare = past > 0 ? pinned.map((c) => Math.round(Math.min(edge, t.getBoundingClientRect().right) - c.getBoundingClientRect().right)) : [0];
        const clear = pinned.filter((c) => /^rgba\(.*, 0(\.\d+)?\)$|transparent/.test(getComputedStyle(c).backgroundColor)).length;
        return { past, bare: Math.max(...bare), clear };
      }),
  );

const conversation = (i, more) => ({
  id: `conv_fit_${i}`, title: `${LONG}: come si rinnova la carta d'identità ${i}`, subjectKind: "anonymous", subjectId: "anon:oBvT_nvufZJxjAXS7Kq2", assistantId: "asst_fit",
  widgetId: seed().widgetId, messageCount: 12, mode: "ai", createdAt: "2026-12-23T08:44:00.000Z", updatedAt: "2026-12-23T08:44:00.000Z", ...more,
});

for (const frame of [true, false]) {
  for (const colorScheme of ["light", "dark"]) {
    test(`lists with row actions from 901 to 1100 px, ${frame ? "in the frame" : "without the frame"}, ${colorScheme}`, async ({ page, request }) => {
      test.setTimeout(120_000);
      const made = [];
      const post = async (path, data) => {
        const res = await request.post(`/v1/admin${path}`, { headers: headers(), data });
        expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
        const body = await res.json();
        made.push(`${path}/${(body.widget ?? body).id}`);
        return body.widget ?? body;
      };
      const before = (await (await request.get("/v1/admin/settings/console-frame", { headers: headers() })).json()).enabled ?? false;
      try {
        const source = await post("/sources", { name: `${LONG} fonti`, type: "manual" });
        const assistant = await post("/assistants", { name: `${LONG} assistente`, sourceIds: [source.id] });
        await post("/widgets", { name: `${LONG} sito`, assistantId: assistant.id, allowedOrigins: ["https://www.servizi-demografici.example.com"] });
        await post("/webhooks", { url: "https://hooks.servizi-demografici.example.com/ricezione/eventi", description: LONG, events: ["conversation.created", "handoff.requested"] });
        await post("/actions", { name: "cerca_appuntamento_sportello_polifunzionale", title: `${LONG} azione`, description: LONG, url: "https://api.example.com/v1/appuntamenti", parameters: { type: "object", properties: {} } });
        expect((await request.patch("/v1/admin/settings/console-frame", { headers: headers(), data: { enabled: frame } })).ok()).toBe(true);
        const items = [conversation(1), conversation(2, { title: null, handoffRequestedAt: "2026-12-23T08:00:00.000Z", handoffEnded: "resolved", handoffResolvedAt: "2026-12-23T08:14:00.000Z", handoffResolvedBy: "Maria Antonietta Bianchi" }), conversation(3, { title: "Orari" })];
        await page.route("**/v1/admin/conversations?*", (r) => r.fulfill({ json: { items, nextCursor: null } }));
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width: 1100, height: 800 });
        await signIn(page, { lang: "it" });
        for (const view of ["conversations", "knowledge", "widgets", "assistants", "actions", "webhooks", "team", "audit"]) {
          await open(page, view);
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 800 });
            const seen = await lists(page);
            if (view !== "team") expect(seen.length, `${view}: no list measured`).toBeGreaterThan(0);
            for (const list of seen) {
              expect.soft(list.bare, `${view} at ${width}: px uncovered right of the actions`).toBeLessThanOrEqual(1);
              expect.soft(list.clear, `${view} at ${width}: see-through pinned cells`).toBe(0);
              if (view === "conversations") expect.soft(list.past, `${view} at ${width}: px wider than its card`).toBeLessThanOrEqual(0);
            }
            if (view !== "conversations") continue;
            const dates = await shown(page).locator(".cv-when").evaluateAll((all) => all.map((d) => ({ text: d.textContent, lines: new Set([...d.getClientRects()].map((r) => Math.round(r.top))).size, under: d.closest("tr").querySelector("td.row").getBoundingClientRect().left - d.getBoundingClientRect().right })));
            expect(dates).toHaveLength(items.length);
            expect.soft(dates.filter((d) => d.lines > 2 || d.under < 0), `dates at ${width}`).toEqual([]);
          }
          await page.setViewportSize({ width: 1100, height: 800 });
        }
      } finally {
        await request.patch("/v1/admin/settings/console-frame", { headers: headers(), data: { enabled: before } });
        for (const path of made.reverse()) await request.delete(`/v1/admin${path}`, { headers: headers() });
      }
    });
  }
}
