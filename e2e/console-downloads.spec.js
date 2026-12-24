// What the console fetches as a file still works now that every answer of the API that is not JSON comes with
// "Content-Security-Policy: default-src 'none'; sandbox" (an answer opened as a page runs nothing): a visitor's image
// shows in the transcript and opens larger, a visitor's PDF downloads, and the conversations export downloads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const SANDBOX = "default-src 'none'; sandbox";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const PDF = readFileSync(join(import.meta.dirname, "..", "apps", "server", "test", "fixtures", "returns.pdf"));

/**
 * A visitor's question on the demo widget, with an image and a PDF on it. Reading files needs a model that can, which
 * the test server has none of: the two are stored on the question in the test database, as an upload would.
 */
async function questionWithFiles(page, question) {
  const conversationId = await page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-files-visitor-${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
      for (let i = 0; i < 100; i++) {
        const { status } = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (status !== "queued" && status !== "running") return conv.id;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`run ${run.id} did not end`);
    },
    [seed().widgetId, question],
  );
  const suffix = conversationId.slice(-12);
  const files = [
    { id: `att_png_${suffix}`, mediaType: "image/png", name: "screenshot.png", data: PNG },
    { id: `att_pdf_${suffix}`, mediaType: "application/pdf", name: "returns.pdf", data: PDF },
  ];
  await withTestDatabase(async (sql) => {
    const [m] = await sql`SELECT id, tenant_id FROM messages WHERE conversation_id = ${conversationId} AND role = 'user'`;
    for (const f of files) {
      await sql`INSERT INTO attachments (id, tenant_id, conversation_id, message_id, media_type, name, size, data)
                VALUES (${f.id}, ${m.tenant_id}, ${conversationId}, ${m.id}, ${f.mediaType}, ${f.name}, ${f.data.length}, ${f.data})`;
    }
    const listed = files.map((f) => ({ id: f.id, mediaType: f.mediaType, name: f.name, size: f.data.length }));
    await sql`UPDATE messages SET attachments = ${sql.json(listed)} WHERE id = ${m.id}`;
  });
  return conversationId;
}

test("a visitor's image shows and its PDF downloads, and the conversations export downloads, under the sandbox header", async ({ page }) => {
  await signIn(page);
  const question = `Are these the right papers for my return? ${Date.now()}`;
  const conversationId = await questionWithFiles(page, question);

  await page.locator('.nav [data-view="conversations"]').click();
  const served = [];
  page.on("response", (r) => r.url().includes(`/v1/admin/conversations/${conversationId}/attachments/`) && served.push(r));
  await page.getByRole("button", { name: question }).first().click();
  const transcript = page.getByRole("dialog");

  // The image: drawn from the answer, and larger in its own dialog.
  const thumb = transcript.locator(".thumbs img");
  await expect(thumb).toHaveJSProperty("complete", true);
  await expect.poll(() => thumb.evaluate((img) => img.naturalWidth)).toBe(1);
  await transcript.getByRole("button", { name: "Open screenshot.png" }).click();
  const larger = page.getByRole("dialog", { name: "screenshot.png" }).locator("img");
  await expect.poll(() => larger.evaluate((img) => img.naturalWidth)).toBe(1);
  await page.getByRole("dialog", { name: "screenshot.png" }).getByRole("button", { name: "Close" }).first().click();

  // The PDF: downloaded under its name, byte for byte.
  const [pdf] = await Promise.all([page.waitForEvent("download"), transcript.getByRole("button", { name: /^returns\.pdf/ }).click()]);
  expect(pdf.suggestedFilename()).toBe("returns.pdf");
  expect(readFileSync(await pdf.path()).equals(PDF)).toBe(true);
  // Both came with the header that keeps an answer opened as a page from running anything.
  expect(served.map((r) => r.headers()["content-security-policy"])).toEqual([SANDBOX, SANDBOX]);
  await transcript.getByRole("button", { name: "Close" }).first().click();

  // The export: one JSON object per line, this conversation among them, under the same header.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Export the last 30 days" });
  await expect(menu).toContainText("Export the last 30 days:");
  // On a computer each format has its line whole.
  expect(await menu.getByRole("menuitem").evaluateAll((all) => all.map((el) => (el.clientHeight - parseFloat(getComputedStyle(el).paddingTop) * 2) / parseFloat(getComputedStyle(el).lineHeight)).filter((lines) => lines >= 2))).toEqual([]);
  const [ndjson, exported] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse((r) => r.url().includes("/v1/admin/conversations/export")),
    menu.getByRole("menuitem", { name: /^NDJSON/ }).click(),
  ]);
  expect(exported.headers()["content-security-policy"]).toBe(SANDBOX);
  expect(ndjson.suggestedFilename()).toBe("conversations.ndjson");
  const lines = readFileSync(await ndjson.path(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(lines.find((c) => c.id === conversationId)?.messages?.[0]?.content).toBe(question);
});

// Two zones 25 hours apart: at any moment the day of at least one is not the UTC day.
for (const timezoneId of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
  test.describe(`a reader in ${timezoneId}`, () => {
    test.use({ timezoneId });
    test("gets the conversations as a spreadsheet named after their own day", async ({ page }) => {
      await signIn(page);
      await page.locator('.nav [data-view="conversations"]').click();
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: timezoneId, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const before = day();
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("menuitem", { name: "CSV" }).click(),
      ]);
      expect([before, day()].map((d) => `conversations-${d}.csv`)).toContain(file.suggestedFilename());
    });
  });
}
