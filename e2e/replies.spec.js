// Quick replies (1.0.51) on their page: moved and deleted with the buttons of each reply. These run under safely(),
// which keeps the clicked button busy until they end; each acts once, and is not taken for a second click. A move is
// made from the list as saved now, the focus stays with the reply moved, and a reply already deleted is just gone.
import { allowConsoleError, expect, seed, signIn, test } from "./helpers.js";

const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/** Team quick replies made for one test, and their place in the team's list as saved now. */
async function teamReplies(request, titles) {
  const made = [];
  for (const title of titles) made.push(await api(request, "POST", "/saved-replies", { title, body: "Example text.", personal: false }));
  const team = async () => (await api(request, "GET", "/saved-replies")).filter((r) => !r.personal).map((r) => r.id);
  return {
    made,
    team,
    at: async (r) => (await team()).indexOf(r.id),
    remove: async () => {
      const left = await team();
      for (const r of made) if (left.includes(r.id)) await api(request, "DELETE", `/saved-replies/${r.id}`);
    },
  };
}

async function openReplies(page) {
  await signIn(page);
  await page.goto("/admin/#/replies");
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
}

/** What the page said last in its status line. */
const said = (page) => page.locator("[role=status][aria-live=polite]");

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

test("moved up by keyboard to the top, a quick reply keeps the focus on its own buttons, and each move is said", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const r = await teamReplies(request, [`Parking ${stamp}`, `Payments ${stamp}`]);
  const [, two] = r.made;
  try {
    await openReplies(page);
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id);
    await page.getByRole("button", { name: `Move up: ${two.title}` }).focus();
    // Up to the top, one Enter at a time: the same reply's ↑ keeps the focus, and at the top, where ↑ is off, its ↓.
    for (let place = await r.at(two); place > 0; place--) {
      await page.keyboard.press("Enter");
      await expect(page.locator(".rp-item b").nth(place - 1)).toHaveText(two.title);
      await expect.poll(focused).toBe(place > 1 ? `Move up: ${two.title}` : `Move down: ${two.title}`);
      await expect(said(page)).toHaveText(`Quick reply “${two.title}” moved up.`);
    }
    expect(await r.at(two)).toBe(0);
  } finally {
    await r.remove();
  }
});

test("the arrows move a quick reply after someone else deleted another one meanwhile", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const r = await teamReplies(request, [`Closing ${stamp}`, `Checking ${stamp}`, `Appointment ${stamp}`]);
  const [gone, stays, moved] = r.made;
  try {
    await openReplies(page);
    await api(request, "DELETE", `/saved-replies/${gone.id}`);
    await page.getByRole("button", { name: `Move up: ${moved.title}` }).click();
    await expect.poll(async () => (await r.at(moved)) - (await r.at(stays))).toBe(-1);
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveText([moved.title, stays.title]);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    await r.remove();
  }
});

test("Delete on a quick reply someone else already deleted: it goes from the list, without an error", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const r = await teamReplies(request, [`Lost card ${stamp}`]);
  const [one] = r.made;
  try {
    await openReplies(page);
    await api(request, "DELETE", `/saved-replies/${one.id}`);
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/saved-replies\/[\w-]+$/);
    await page.getByRole("button", { name: `Delete: ${one.title}` }).click();
    await page.getByRole("dialog", { name: `Delete the quick reply «${one.title}»?` }).getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".rp-item b").filter({ hasText: stamp })).toHaveCount(0);
    await expect(said(page)).toHaveText(`Quick reply “${one.title}” deleted.`);
  } finally {
    await r.remove();
  }
});

test("↑ on a quick reply someone else already moved to the top leaves it at the top", async ({ page, request }) => {
  const stamp = Date.now().toString(36);
  const made = [];
  for (const title of [`MvA ${stamp}`, `MvB ${stamp}`, `MvC ${stamp}`]) made.push(await api(request, "POST", "/saved-replies", { title, body: "Example text.", personal: false }));
  const team = async () => (await api(request, "GET", "/saved-replies")).filter((r) => !r.personal).map((r) => r.id);
  const [a, b, c] = made;
  try {
    await signIn(page);
    await page.goto("/admin/#/replies");
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    const titles = page.locator(".rp-item b").filter({ hasText: stamp });
    await expect(titles).toHaveText([a.title, b.title, c.title]);
    await api(request, "PUT", "/saved-replies/order", { ids: [c.id, a.id, b.id] });
    await page.getByRole("button", { name: `Move up: ${c.title}` }).click();
    await expect(titles).toHaveText([c.title, a.title, b.title]);
    expect((await team()).indexOf(c.id)).toBe(0);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    const left = await team();
    for (const r of made) if (left.includes(r.id)) await api(request, "DELETE", `/saved-replies/${r.id}`);
  }
});

test("zh: the Variables line joins its sentences without a space after Chinese punctuation", async ({ page }) => {
  await signIn(page, { lang: "zh" });
  await page.goto("/admin/#/replies");
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await page.getByRole("button", { name: "新建快捷回复" }).first().click();
  const hint = page.locator("dialog[open] .hint, dialog[open] label span").filter({ hasText: "变量" }).first();
  await expect(hint).toHaveText(/^变量：\{operator\} [^ ]+。方括号/);
});
