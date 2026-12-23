import { expect, openPage, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

// Channels (1.0.52) on a phone: a channel's connection form fits the dialog, and a saved secret's hint keeps its link
// («Where to find it») after «Saved: leave empty to keep it.», not the link's address as text; a value to copy takes the
// whole width, «Copy» under it.

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
// A phone with its text at 125 % (Chrome on Android zooms the page by the text scale): 390 px are 312 CSS px.
test.use({ viewport: { width: 312, height: 675 } });

test("a channel's connection form fits a phone, a saved secret's hint with its link", async ({ page, request }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: headers() })).json();
  const name = `WhatsApp on a phone ${Date.now().toString(36)}`;
  const created = await request.post("/v1/admin/widgets", { headers: headers(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).widget.id;
  try {
    // Not connected yet: the list says it once, in the badge.
    await signIn(page);
    await page.goto("/admin/#/channels");
    await expect(page.locator("tr", { hasText: name }).locator(".row-head-line")).toHaveText(/^\s*not connected\s*$/i);
    // Saved while off: nothing is sent to the provider.
    const saved = await request.put(`/v1/admin/widgets/${id}/channel`, { headers: headers(), data: { provider: "whatsapp", settings: { phoneNumberId: "100000000000001" }, secrets: { accessToken: "e2e-token-not-real" } } });
    expect(saved.status()).toBe(200);
    await page.reload();
    // The menu is a drawer on a phone.
    await page.locator(".mobilebar button[aria-label='Menu']").click();
    await openPage(page, "channels");
    await (await openRow(page.locator("tr", { hasText: name }))).getByRole("button", { name: "Set up" }).click();
    const form = page.locator("dialog[open]");
    await expect(form.locator('input[name="secrets.accessToken"]')).toBeVisible();
    // Nothing in the dialog is wider than it: every field can be read to its end.
    const wider = await form.evaluate((d) => {
      const right = d.getBoundingClientRect().right;
      return [...d.querySelectorAll("fieldset, input, select, textarea, .hint")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > right + 0.5).map((el) => el.getAttribute("name") ?? el.className);
    });
    expect(wider).toEqual([]);
    expect(await form.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
    // A value to copy takes the whole width, with «Copy» under it: not a narrow column beside the button.
    const address = form.locator("fieldset.field", { has: page.locator("legend", { hasText: "Address to paste at the provider" }) });
    const [box, code, copy] = await Promise.all([address.boundingBox(), address.locator("code").boundingBox(), address.getByRole("button", { name: "Copy" }).boundingBox()]);
    expect(code.width).toBeGreaterThan(box.width * 0.8);
    expect(copy.y).toBeGreaterThanOrEqual(code.y + code.height - 1);
    const hint = form.locator('input[name="secrets.accessToken"] + .hint');
    await expect(hint).toContainText("Saved: leave empty to keep it. A system user's permanent token");
    await expect(hint.getByRole("link", { name: "Where to find it" })).toHaveAttribute("href", /^https:\/\/developers\.facebook\.com\//);
    await expect(hint).not.toContainText("https://");
  } finally {
    await request.delete(`/v1/admin/widgets/${id}`, { headers: headers() });
  }
});
