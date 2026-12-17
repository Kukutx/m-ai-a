// Team, without e-mail on the server: a person's link is handed over by hand, and a new one ends the one given
// before. The button says «Nuovo link» (not «Copia link», which read as copying the same link) and asks first.
import { expect, seed, signInAs, test } from "./helpers.js";

const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });

test("«Nuovo link» says the link given before stops working, and makes none when the answer is no", async ({ page, request }) => {
  const email = `invitata-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const res = await admin(request, "POST", "/users", { email, name: "Invitata Esempio", role: "agent" });
  expect(res.status(), await res.text()).toBe(201);
  const person = await res.json();
  try {
    // As on a server with no e-mail set up.
    await page.route("**/auth/methods", async (route) => {
      const r = await route.fetch();
      const json = await r.json();
      await route.fulfill({ response: r, json: { ...json, password: { ...(json.password ?? {}), forgotPassword: false } } });
    });
    const links = [];
    page.on("request", (r) => r.method() === "POST" && /\/password-link$/.test(r.url()) && links.push(r.url()));
    await signInAs(page, "owner", { lang: "it" });
    await page.goto("/admin/#/team");
    const row = page.locator("section.page:not(.pending)").getByRole("row").filter({ hasText: email });
    const button = row.getByRole("button", { name: "Nuovo link" });
    await expect(button).toBeVisible();
    await expect(row.getByRole("button", { name: "Copia link" })).toHaveCount(0);

    await button.click();
    const ask = page.getByRole("dialog");
    await expect(ask).toContainText("Un nuovo link per Invitata Esempio?");
    await expect(ask).toContainText("Il link dato prima smette di funzionare.");
    await ask.getByRole("button", { name: "Annulla" }).click();
    await expect(ask).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(links).toEqual([]);

    await button.click();
    await page.getByRole("dialog").getByRole("button", { name: "Nuovo link" }).click();
    const shown = page.getByRole("dialog").filter({ hasText: "Link per impostare la password" });
    await expect(shown).toBeVisible();
    await expect(shown).toContainText("Un nuovo link annulla questo.");
    expect(links).toHaveLength(1);
  } finally {
    await admin(request, "DELETE", `/users/${person.id}`);
  }
});
