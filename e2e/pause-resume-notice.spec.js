// Resume from the Widgets list offers to remove the notice with the pause: kept unless asked (it may say more than the
// pause), removed with every language's when asked, the widget resumed either way.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const widgetRow = (page, name) => page.locator("section.page:not(.pending) tr", { has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });

test("Resume in the list keeps the notice unless asked, and removes every notice when asked", async ({ page, request, baseURL }) => {
  const widgets = await (await request.get("/v1/admin/widgets", { headers: headers() })).json();
  const assistantId = widgets.find((w) => w.id === seed().widgetId).assistantId;
  const stamp = Date.now() % 100000;
  const ids = [];
  const make = async (name) => {
    const res = await request.post("/v1/admin/widgets", {
      headers: headers(),
      data: { assistantId, name, allowedOrigins: [new URL(baseURL).origin], theme: { notice: "The office is closed until 18:00." }, texts: { it: { notice: "Ufficio chiuso fino alle 18.", subtitle: "Sportello anagrafe" } } },
    });
    expect(res.status(), await res.text()).toBe(201);
    const { widget } = await res.json();
    ids.push(widget.id);
    expect((await request.post(`/v1/admin/widgets/${widget.id}/pause`, { headers: headers(), data: { mode: "notice" } })).status()).toBe(200);
    return widget.id;
  };
  const read = async (id) => (await request.get(`/v1/admin/widgets/${id}`, { headers: headers() })).json();
  const kept = `Resume keeps notice ${stamp}`;
  const dropped = `Resume removes notice ${stamp}`;
  const keptId = await make(kept);
  const droppedId = await make(dropped);
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const confirm = page.getByRole("dialog", { name: /^Resume "/ });

    // Not asked: resumed, the notices stay.
    await widgetRow(page, kept).getByRole("button", { name: "Resume" }).click();
    const box = confirm.getByRole("checkbox", { name: "Remove the notices too" });
    await expect(box).not.toBeChecked();
    await confirm.getByRole("button", { name: "Resume" }).click();
    await expect(widgetRow(page, kept).getByRole("button", { name: "Pause" })).toBeVisible();
    let w = await read(keptId);
    expect(w.paused).toBeFalsy();
    expect(w.theme.notice).toBe("The office is closed until 18:00.");
    expect(w.texts.it.notice).toBe("Ufficio chiuso fino alle 18.");

    // Asked: resumed, the main notice and the language's gone, its other texts kept.
    await widgetRow(page, dropped).getByRole("button", { name: "Resume" }).click();
    await confirm.getByRole("checkbox", { name: "Remove the notices too" }).check();
    await confirm.getByRole("button", { name: "Resume" }).click();
    await expect(widgetRow(page, dropped).getByRole("button", { name: "Pause" })).toBeVisible();
    w = await read(droppedId);
    expect(w.paused).toBeFalsy();
    expect(w.theme.notice ?? "").toBe("");
    expect(w.texts.it?.notice ?? "").toBe("");
    expect(w.texts.it?.subtitle).toBe("Sportello anagrafe");
  } finally {
    for (const id of ids) await request.delete(`/v1/admin/widgets/${id}`, { headers: headers() });
  }
});
