// The example back office (examples/react-admin) with @m-ai-a/react, the real widget and this server: the chat inline in
// the side panel, a signed-in user, the page's context and tool, page changes, and the panel closed and opened again.
// The server has no model provider, so answers quote the seeded knowledge; nothing calls a paid model.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, seed, test } from "./helpers.js";

const example = join(import.meta.dirname, "..", "examples", "react-admin");
const vite = join(dirname(createRequire(join(example, "package.json")).resolve("vite/package.json")), "bin", "vite.js");
// E2E_PORT + 1 is the new console's preview server (e2e/preview.js).
const port = Number(process.env.E2E_REACT_ADMIN_PORT ?? Number(process.env.E2E_PORT ?? 8788) + 2);
const panelUrl = `http://localhost:${port}`;

/** The example's dev server (the token script runs only there), for this server and widget. */
async function startPanel(server, widgetId, identitySecret) {
  const child = spawn(process.execPath, [vite, "--port", String(port), "--strictPort", "--host", "localhost"], {
    cwd: example,
    env: { ...process.env, VITE_MAIA_SERVER: server, VITE_MAIA_WIDGET: widgetId, MAIA_IDENTITY_SECRET: identitySecret },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`the example's dev server stopped (${child.exitCode})`);
    if (await fetch(panelUrl).then((r) => r.ok, () => false)) return child;
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error("the example's dev server did not start");
}

test("the example admin panel: the assistant inline in its side panel, signed in, with the page's context and tool", async ({ page, request, baseURL }) => {
  test.setTimeout(90_000);
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers })).json();
  const created = await request.post("/v1/admin/widgets", { headers, data: { name: "React admin example", assistantId: assistant.id, allowedOrigins: [panelUrl] } });
  expect(created.status(), await created.text()).toBe(201);
  const { widget, identitySecret } = await created.json();
  const panel = await startPanel(baseURL, widget.id, identitySecret);
  try {
    await page.goto(`${panelUrl}/#/tickets`);
    await expect(page.getByRole("heading", { name: "Tickets" })).toBeVisible();
    const aside = page.getByRole("complementary", { name: "Assistant" });
    const chat = aside.locator(".ga-panel");
    await expect(chat).toBeVisible();
    expect(await page.locator("script[src$='/widget/loader.js']").count()).toBe(1);
    expect(await aside.locator("[data-m-ai-a]").count()).toBe(1);

    // A question as a signed-in user: the session is asked for with the token of the panel's backend, for Ada
    // Example; the question carries the page's labels and its tool, and the answer comes in the panel.
    const session = page.waitForResponse((r) => r.url().endsWith("/v1/sessions") && r.request().method() === "POST");
    const run = page.waitForRequest((r) => /\/v1\/conversations\/[^/]+\/runs$/.test(r.url()) && r.method() === "POST");
    const input = chat.getByRole("textbox").last();
    await input.fill("How do I add the assistant to my website?");
    await input.press("Enter");
    expect(JSON.parse((await session).request().postData())).toHaveProperty("userToken");
    expect((await (await session).json()).subject).toEqual({ id: "user:demo-ada", kind: "user", name: "Ada Example" });
    const body = JSON.parse((await run).postData());
    expect(body.context.attributes).toEqual({ page: "tickets" });
    expect(body.clientTools.map((t) => t.name)).toEqual(["open_ticket"]);
    expect(body.clientTools[0].parameters.required).toEqual(["id"]);
    await expect(chat.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });

    // Another page: the same widget stays (not started again), and the next question says where the user is.
    await page.evaluate(() => (window.__host = document.querySelector("[data-m-ai-a]")));
    await page.getByRole("link", { name: "Two-step verification code not received" }).click();
    await expect(page.getByRole("heading", { name: "Two-step verification code not received" })).toBeVisible();
    expect(await page.evaluate(() => document.querySelector("[data-m-ai-a]") === window.__host)).toBe(true);
    const second = page.waitForRequest((r) => /\/v1\/conversations\/[^/]+\/runs$/.test(r.url()) && r.method() === "POST");
    await page.getByRole("button", { name: "Ask the assistant about it" }).click();
    expect(JSON.parse((await second).postData()).context.attributes).toEqual({ page: "ticket", ticket: "T-1039" });
    await expect(chat.locator(".ga-msg-user").last()).toContainText("Two-step verification code not received");

    // The panel closed: the widget goes. Opened again: it comes back from the same script, with the conversation.
    const toggle = page.getByRole("button", { name: "Assistant", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("[data-m-ai-a]")).toHaveCount(0);
    expect(await page.evaluate(() => typeof window.MAiA)).toBe("undefined");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(aside.locator(".ga-msg-user").first()).toContainText("add the assistant");
    expect(await page.locator("[data-m-ai-a]").count()).toBe(1);
    expect(await page.locator("script[src$='/widget/loader.js']").count()).toBe(1);
    // The focus stays on the button that opened it (the chat in a side panel does not take it).
    await expect(toggle).toBeFocused();
  } finally {
    panel.kill();
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers });
  }
});
