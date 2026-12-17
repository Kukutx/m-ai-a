// Quick replies (1.0.51) on their page: moved and deleted with the buttons of each reply. These run under safely(),
// which keeps the clicked button busy until they end; each acts once, and is not taken for a second click.
import { expect, seed, signIn, test } from "./helpers.js";

const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test("a quick reply moves down and up with its arrows, and Delete deletes it after asking", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const made = [];
  for (const title of [`Opening hours ${stamp}`, `Documents to bring ${stamp}`]) made.push(await api(request, "POST", "/saved-replies", { title, body: "Example text.", personal: false }));
  const team = async () => (await api(request, "GET", "/saved-replies")).filter((r) => !r.personal).map((r) => r.id);
  const at = async (r) => (await team()).indexOf(r.id);
  try {
    await signIn(page);
    await page.goto("/admin/#/replies");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    const [one, two] = made;
    const start = await at(one);
    expect(await at(two)).toBe(start + 1);
    // Down: saved, and the page shows the new order.
    await page.getByRole("button", { name: `Move down: ${one.title}` }).click();
    await expect.poll(() => at(one)).toBe(start + 1);
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveText([two.title, one.title]);
    // Up again.
    await page.getByRole("button", { name: `Move up: ${one.title}` }).click();
    await expect.poll(() => at(one)).toBe(start);
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveText([one.title, two.title]);
    // Deleted after asking: gone from the page and from the server.
    await page.getByRole("button", { name: `Delete: ${one.title}` }).click();
    await page.getByRole("dialog", { name: `Delete the quick reply «${one.title}»?` }).getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveText([two.title]);
    expect(await at(one)).toBe(-1);
    // Cancel deletes nothing.
    await page.getByRole("button", { name: `Delete: ${two.title}` }).click();
    await page.getByRole("dialog", { name: `Delete the quick reply «${two.title}»?` }).getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveText([two.title]);
    expect(await at(two)).toBeGreaterThanOrEqual(0);
  } finally {
    const left = await team();
    for (const r of made) if (left.includes(r.id)) await api(request, "DELETE", `/saved-replies/${r.id}`);
  }
});
