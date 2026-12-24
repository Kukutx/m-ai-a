// The classic console's CSV export of Conversations is read by other programs: its header row, the time of a message
// and the «Written by» of a visitor's message stay those of 1.0.53, whatever the page itself calls them. A rename
// comes as a new column, the old one kept for a release.
import { readFileSync } from "node:fs";
import { expect, seed, signIn, test } from "./helpers.js";

test("the CSV export keeps the columns and values of 1.0.53", async ({ page }) => {
  await signIn(page);
  const question = `Where do I renew my identity card ${Date.now()}`;
  await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-csv-visitor-${Date.now()}` });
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
  await page.locator('.nav [data-view="conversations"]').click();
  // One «Export», as in Overview, with the formats in its menu (1.0.59).
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "CSV" }).click(),
  ]);
  const lines = readFileSync(await csv.path(), "utf8").replace(/^\uFEFF/, "").split("\r\n");
  expect(lines[0]).toBe('"Conversation","Visitor","When","Written by","Message","Rating","Comment"');
  const cells = (line) => line.slice(1, -1).split('","');
  const asked = lines.map(cells).find((c) => c[4] === question);
  expect(asked, "the visitor's message is in the file").toBeTruthy();
  expect(asked[1]).toMatch(/^anon:e2e-csv-visitor-/);
  expect(asked[3]).toBe("Visitor");
  // The time as before: ordinary spaces (the no-break ones that keep it on one line are for the screen only).
  expect(asked[2]).not.toContain("\u00a0");
  expect(asked[2]).toMatch(/\d{4}, \d{2}:\d{2}/);
});
