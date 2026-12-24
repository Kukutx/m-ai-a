// Throw-away: "Sign in again" as somebody else with Help open (classic console). Told line by line (REV2 …).
import { adminKeyForm, allowConsoleError, expect, seed, test, title } from "./helpers.js";
const say = (...x) => console.log("REV2", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
const owner = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = async (request, name) => {
  const r = await request.post("/v1/admin/keys", { headers: owner(), data: { name } });
  expect(r.status()).toBe(201);
  return r.json();
};
const enter = async (page, key) => {
  const f = await adminKeyForm(page);
  await f.locator("input").fill(key);
  await f.locator('button[type="submit"]').click();
  await expect(title(page)).toBeVisible();
};
for (const other of [true, false])
  test(`sign in again as ${other ? "somebody else" : "the same"}`, async ({ page, request }) => {
    allowConsoleError(page, /status of 401/);
    const a = await made(request, "Rev A");
    const b = await made(request, "Rev B");
    await page.goto("/admin/");
    await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "it"));
    await page.reload();
    await enter(page, a.key);
    await page.locator(".side .help-open").click();
    const q = page.locator("#help-q");
    await q.fill("zqxsegreto come aggiungo un collega");
    await q.press("Enter");
    await expect(page.locator(".help-turn")).toHaveCount(1);
    await page.waitForTimeout(500);
    await page.route("**/help/ask", (r) => r.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }), { times: 1 });
    await q.fill("zqxsegreto seconda");
    await q.press("Enter");
    const dlg = page.getByRole("dialog", { name: "Accedi di nuovo" });
    await expect(dlg).toBeVisible();
    await dlg.locator('input[name="adminKey"]').fill(other ? b.key : a.key);
    await dlg.getByRole("button", { name: "Accedi", exact: true }).click();
    await expect(dlg).toHaveCount(0);
    await page.waitForTimeout(800);
    const shown = page.locator(".help-panel:not([hidden])");
    say(other ? "somebody else" : "the same", "text there:", (await page.content()).includes("zqxsegreto"), "panel", await shown.count());
    if (!(await shown.count())) await page.locator(".side .help-open").click();
    say("turns after opening Help", await page.locator(".help-turn").count());
  });
