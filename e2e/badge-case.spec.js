// Badges start with a capital in every language (1.0.55): the catalogues keep the word in lower case («pronta»), as
// sentences use it too, and the console shows «Pronta» next to «Da fare»; names, codes and typed text keep their case.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const firstLetter = (el) => getComputedStyle(el, "::first-letter").textTransform;

for (const [lang, ready] of [
  ["en", "ready"],
  ["it", "pronta"],
]) {
  test(`a status badge starts with a capital, an access group keeps its own case (${lang})`, async ({ page }) => {
    const name = `Badge case ${lang} ${Date.now()}`;
    const res = await page.request.post("/v1/admin/sources", { headers: auth(), data: { name, type: "manual", access: ["badge-group"] } });
    expect(res.ok(), await res.text()).toBe(true);
    const source = await res.json();
    try {
      await signIn(page, { lang });
      await openPage(page, "knowledge");
      const row = page.locator("main tbody tr").filter({ has: page.getByText(name, { exact: true }) });
      const status = row.locator(".badge").filter({ hasText: ready });
      await expect(status).toHaveText(ready);
      expect(await status.evaluate(firstLetter)).toBe("uppercase");
      const group = row.locator(".badge").filter({ hasText: "badge-group" });
      await expect(group).toHaveText("badge-group");
      expect(await group.evaluate(firstLetter)).toBe("none");
    } finally {
      await page.request.delete(`/v1/admin/sources/${source.id}`, { headers: auth() });
    }
  });
}
