// The foot of the Inbox's views (1.0.56): Available, Alerts, Unanswered after and Quick replies are rows of one grid, with
// one left edge, one height and the text of the views above them, each with its value or switch at its end; a name on two
// lines has room over and under it. The switch's knob sits in the middle of its track, and pressing the switch moves nothing: what «away» means shows over the rows.
import { allowConsoleError, expect, expectAccessible, seed, signInAs, test } from "./helpers.js";

/** The Inbox drawn whole, its views in sight (behind the list's title on a narrower window). */
async function inbox(page, width, height, lang = "it") {
  await page.setViewportSize({ width, height });
  // Read again whole for another language.
  if (lang !== "it") await page.goto("about:blank");
  await page.goto("/admin/#/inbox");
  const shown = page.locator("section.page:not(.pending):not([aria-busy])");
  await expect(shown.locator(".ib")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  if (width < 1280) await shown.locator(".ib-views-btn").click();
  await expect(shown.getByRole("switch", { name: lang === "it" ? "Disponibile" : "Available" })).toBeVisible();
  // The panel is placed on the frame after it opens.
  await page.waitForTimeout(100);
  return shown;
}

const round = (n) => Math.round(n * 10) / 10;
const rows = (shown) =>
  shown.locator(".ib-foot-link").evaluateAll((els) =>
    els.map((el) => {
      const box = (x) => (x ? x.getBoundingClientRect() : null);
      const [r, words, icon, name, end] = [box(el), box(el.querySelector(".ib-foot-text")), box(el.querySelector(".icon")), box(el.querySelector(".ib-foot-name")), box(el.querySelector(".ib-foot-value") ?? el.querySelector("input"))];
      const s = getComputedStyle(el.querySelector(".ib-foot-name"));
      return { text: el.querySelector(".ib-foot-name").textContent, value: el.querySelector(".ib-foot-value")?.textContent ?? null, left: r.left, top: r.top, right: r.right, height: r.height, icon: { left: icon.left, width: icon.width, middle: icon.top + icon.height / 2 }, name: { left: name.left, top: name.top }, words: { over: words.top - r.top, under: r.bottom - words.bottom, lines: Math.round(words.height / parseFloat(s.lineHeight)) }, end: end && end.right, size: s.fontSize, color: s.color, weight: s.fontWeight };
    }),
  );

/** How far the knob's centre is from the track's, up and down, and how far its edge is from the track's end, in pixels. */
const knob = (shown) =>
  shown.getByRole("switch", { name: "Disponibile" }).evaluate((el) => {
    const track = el.getBoundingClientRect();
    const [s, k] = [getComputedStyle(el), getComputedStyle(el, "::before")];
    const px = parseFloat;
    // Where the knob is drawn: its place in the track's padding box, moved by its transform.
    const shift = new DOMMatrix(k.transform === "none" ? undefined : k.transform);
    const top = px(s.borderTopWidth) + px(k.top) + shift.f;
    const left = px(s.borderLeftWidth) + px(k.left) + shift.e;
    return { off: top + px(k.height) / 2 - track.height / 2, before: left, after: track.width - left - px(k.width), above: top };
  });

for (const [width, height, tall] of [
  [1526, 790, (em) => 2.5 * em + 1],
  [1366, 768, (em) => 2.5 * em + 1],
  [2576, 1290, (em) => 1.5 * em + 12],
  [1093, 614, (em) => 2.5 * em + 4],
]) {
  test(`at ${width} × ${height} the four rows share their edge, height and text, a name on two lines has room around it, and the switch its middle`, async ({ page }) => {
    await signInAs(page, "admin", { lang: "it" });
    const shown = await inbox(page, width, height);
    const all = await rows(shown);
    expect(all.map((r) => r.text)).toEqual(["Disponibile", "Avvisi", "Senza risposta dopo", "Risposte rapide"]);
    expect(all.map((r) => r.value)).toEqual([null, "spenti", expect.stringMatching(/^\d+\s?h$/), null]);
    const view = await shown.locator('.ib-view[data-view="assigned"], .ib-view:not(.current)').first().evaluate((el) => ({ size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight, left: el.getBoundingClientRect().left }));
    // In the panel two of them are side by side: two columns, each with its edge.
    const columns = [...new Set(all.map((r) => round(r.left)))];
    expect(columns).toHaveLength(width < 1280 ? 2 : 1);
    expect(columns[0]).toBe(round(view.left));
    // On one line all have one height, whatever stands beside the name; two lines end short of the row's edges.
    const [one, two] = [all.filter((r) => r.words.lines === 1), all.filter((r) => r.words.lines === 2)];
    expect(one.length + two.length, JSON.stringify(all.map((r) => r.words.lines))).toBe(4);
    expect([...new Set(one.map((r) => round(r.height)))], JSON.stringify(all.map((r) => r.height))).toEqual([round(tall(parseFloat(view.size)))]);
    for (const r of two) expect(Math.min(r.words.over, r.words.under), JSON.stringify(r)).toBeGreaterThanOrEqual(3);
    for (const r of all) {
      expect({ size: r.size, color: r.color, weight: r.weight }, r.text).toEqual({ size: view.size, color: view.color, weight: view.weight });
      expect(r.icon.width, r.text).toBe(18);
      expect(round(r.icon.left - r.left), r.text).toBe(round(all[0].icon.left - all[0].left));
      expect(round(r.name.left - r.left), r.text).toBe(round(all[0].name.left - all[0].left));
      expect(Math.abs(r.icon.middle - (r.top + r.height / 2)), r.text).toBeLessThanOrEqual(0.5);
    }
    const available = shown.getByRole("switch", { name: "Disponibile" });
    for (const on of [true, false]) {
      await expect(available).toBeChecked({ checked: on });
      // The knob's way is .15 s.
      await expect.poll(async () => { const k = await knob(shown); return round(Math.abs((on ? k.after : k.before) - k.above)); }).toBeLessThanOrEqual(0.5);
      expect(Math.abs((await knob(shown)).off)).toBeLessThanOrEqual(0.5);
      await available.click();
    }
    await expect(available).toBeChecked();
  });
}

for (const [width, height] of [
  [1526, 790],
  [390, 844],
]) {
  test(`at ${width} × ${height} pressing «Disponibile» twice moves no row, and what «Assente» means is read with it`, async ({ page }) => {
    await signInAs(page, "admin", { lang: "it" });
    const shown = await inbox(page, width, height);
    const available = shown.getByRole("switch", { name: "Disponibile" });
    const places = () => shown.locator(".ib-rail .ib-view, .ib-rail .ib-foot-link, .ib-rail").evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())));
    const before = await places();
    await page.evaluate(() => {
      window.__moved = [];
      const rail = document.querySelector("section.page:not(.pending) .ib-rail");
      const at = () => JSON.stringify([...rail.querySelectorAll(".ib-view, .ib-foot-link")].map((el) => el.getBoundingClientRect()));
      const first = at();
      const frame = () => {
        if (at() !== first) window.__moved.push(performance.now());
        window.__frame = requestAnimationFrame(frame);
      };
      frame();
    });
    await available.click();
    await expect(available).not.toBeChecked();
    const said = shown.getByText("Assente: per i visitatori non risulti disponibile. Continui a vedere le richieste e a rispondere.");
    await expect(said).toBeVisible();
    await expect(said).toBeInViewport({ ratio: 1 });
    await expect(available).toHaveAccessibleDescription(/^Assente: per i visitatori non risulti disponibile/);
    expect(await places()).toEqual(before);
    if (width > 900) await expectAccessible(page, { include: ".ib-rail-foot" });
    await available.click();
    await expect(available).toBeChecked();
    await expect(said).toHaveCount(0);
    await expect(available).toHaveAccessibleDescription("");
    expect(await places()).toEqual(before);
    expect(await page.evaluate(() => (cancelAnimationFrame(window.__frame), window.__moved))).toEqual([]);
  });
}

// Every row of the column, and of the panel that holds it on a phone, grows with its words: larger text, longer words or a
// channel's long name never reach the row's edges, and the column has nothing to scroll.
for (const [width, height, px, touch] of [
  [1526, 790, 16, false],
  [1366, 768, 16, false],
  [1526, 790, 20, false],
  [390, 844, 16, true],
  [360, 800, 20, true],
]) {
  test.describe(() => {
    test.use({ hasTouch: touch, isMobile: touch });
    test(`at ${width} × ${height} with ${px} px text${touch ? ", on a phone," : ""} every row has room over and under its words, also longer ones`, async ({ page, request }) => {
      if (px !== 16) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: 13 } });
      const headers = { authorization: `Bearer ${seed().adminKey}` };
      const send = async (method, path, data) => {
        const res = await request.fetch(`/v1/admin${path}`, { method, headers, data });
        expect(res.ok(), await res.text()).toBe(true);
        return res.status() === 204 ? null : res.json();
      };
      const me = await signInAs(page, "admin", { lang: "it" });
      const assistantId = (await send("GET", "/assistants"))[0].id;
      const { widget } = await send("POST", "/widgets", { name: "Sportello telematico dei tributi e delle entrate", assistantId, allowedOrigins: [], defaultLocale: "it" });
      const office = await send("POST", "/teams", { name: "Tributi", memberIds: [me] });
      try {
        for (const lang of ["it", "en"]) {
          if (lang === "en") await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
          const shown = await inbox(page, width, height, lang);
          const look = async (say) => {
            const seen = await shown.locator(".ib-rail :is(.ib-view,.ib-foot-link,.ib-more>summary):visible").evaluateAll((els) =>
              els.map((el) => {
                const name = el.querySelector(".ib-view-name,.ib-foot-text,.ib-more-name");
                const [row, words] = [el.getBoundingClientRect(), name.getBoundingClientRect()];
                return { text: el.textContent.trim(), over: words.top - row.top, under: row.bottom - words.bottom, tall: words.height };
              }),
            );
            expect(seen.length, say).toBeGreaterThanOrEqual(9);
            for (const r of seen) {
              expect(Math.min(r.over, r.under), `${say}: ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(2.9);
              expect(Math.abs(r.over - r.under), `${say}: ${JSON.stringify(r)}`).toBeLessThanOrEqual(2.5);
            }
            return seen;
          };
          await look(`${lang}, as they are`);
          if (width >= 1280) expect(await shown.locator(".ib-rail").evaluate((el) => el.scrollHeight - el.clientHeight), `${lang}: nothing to scroll in the column`).toBeLessThanOrEqual(0);
          await shown.locator(".ib-foot-name").evaluateAll((els) => els.forEach((el) => (el.textContent = "Richieste che nessuno ha ancora preso in carico dopo il tempo indicato qui accanto")));
          await page.waitForTimeout(200);
          const longer = (await look(`${lang}, longer words`)).filter((r) => r.text.startsWith("Richieste che nessuno"));
          expect(longer).toHaveLength(4);
          for (const r of longer) expect(r.tall).toBeGreaterThanOrEqual(2 * 1.25 * 13 * (px / 16));
        }
      } finally {
        await send("DELETE", `/teams/${office.id}`);
        await send("DELETE", `/widgets/${widget.id}`);
      }
    });
  });
}

// The switch says what is stored, or nothing: never a state it does not know, and never one that a press has left behind.
const PRESENCE = "**/v1/admin/me/presence";
/** Holds the answers of `method` until `free()`; `sent` gets the bodies. */
async function hold(page, method) {
  const held = { sent: [], free: null };
  const freed = new Promise((r) => (held.free = r));
  await page.route(PRESENCE, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    held.sent.push(route.request().postDataJSON());
    const response = await route.fetch();
    await freed;
    await route.fulfill({ response });
  });
  return held;
}
const stored = (page) => page.evaluate(async () => (await (await fetch("/v1/admin/me/presence", { headers: { authorization: `Bearer ${sessionStorage.getItem("m-ai-a-admin-key")}` } })).json()).away);

test("«Disponibile» pressed again while the first press is being saved: the last press counts", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  const shown = await inbox(page, 1509, 790);
  const available = shown.getByRole("switch", { name: "Disponibile" });
  await expect(available).toBeChecked();
  const put = await hold(page, "PUT");
  await available.click();
  await expect(available).not.toBeChecked();
  await expect(available).toHaveAttribute("aria-busy", "true");
  await available.click();
  await expect(available).toBeChecked();
  put.free();
  await expect(available).not.toHaveAttribute("aria-busy", /.*/);
  await expect(available).toBeChecked();
  expect(put.sent).toEqual([{ away: true }, { away: false }]);
  await page.unroute(PRESENCE);
  expect(await stored(page)).toBe(false);
});

test("«Disponibile» not saved: it goes back to what is stored, and says so", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  const shown = await inbox(page, 1509, 790);
  const available = shown.getByRole("switch", { name: "Disponibile" });
  allowConsoleError(page, /500 .*\/me\/presence/);
  await page.route(PRESENCE, (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { error: { code: "internal", message: "no" } } }) : route.fallback()));
  await available.click();
  await expect(shown.getByText("Non salvato. Riprova.")).toBeVisible();
  await expect(available).toBeChecked();
  await page.unroute(PRESENCE);
  expect(await stored(page)).toBe(false);
  // Pressed again, it is saved.
  await available.click();
  await expect(shown.getByText("Non salvato. Riprova.")).toBeHidden();
  await expect(available).not.toBeChecked();
  await expect.poll(() => stored(page)).toBe(true);
});

test("«Disponibile» pressed before the page has read it again: the late answer does not undo the press", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  let shown = await inbox(page, 1509, 790);
  await expect(shown.getByRole("switch", { name: "Disponibile" })).toBeChecked();
  // Another view: the page is drawn anew with the state it knows, and reads it again.
  const get = await hold(page, "GET");
  await shown.locator('.ib-view[data-view="resolved"]').click();
  await expect(page.locator('section.page:not(.pending):not([aria-busy])[data-route*="tab=resolved"]')).toBeVisible();
  shown = page.locator("section.page:not(.pending):not([aria-busy])");
  const available = shown.getByRole("switch", { name: "Disponibile" });
  await expect(available).toBeChecked();
  await expect.poll(() => get.sent.length).toBeGreaterThan(0);
  // The read has its answer («available») on the way.
  await page.waitForTimeout(500);
  const saved = page.waitForResponse((r) => r.url().includes("/me/presence") && r.request().method() === "PUT");
  await available.click();
  await saved;
  await expect(available).not.toHaveAttribute("aria-busy", /.*/);
  const late = page.waitForResponse((r) => r.url().includes("/me/presence") && r.request().method() === "GET");
  get.free();
  expect((await (await late).json()).away).toBe(false);
  await page.waitForTimeout(300);
  await expect(available).not.toBeChecked();
  await page.unroute(PRESENCE);
  expect(await stored(page)).toBe(true);
});

test("«Disponibile» that could not be read shows no state, and the switch once it is read", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  let sets = 0;
  allowConsoleError(page, /500 .*\/me\/presence/);
  await page.route(PRESENCE, (route) => {
    if (route.request().method() === "PUT") sets++;
    return route.fulfill({ status: 500, json: { error: { code: "internal", message: "no" } } });
  });
  await page.setViewportSize({ width: 1509, height: 790 });
  // Loaded anew, so nothing read before is known.
  await page.goto("/admin/#/inbox");
  await page.reload();
  const shown = page.locator("section.page:not(.pending):not([aria-busy])");
  await expect(shown.locator(".ib")).toBeVisible({ timeout: 15_000 });
  const row = shown.locator(".ib-presence-switch");
  await expect(shown.getByText("Non è stato possibile leggere se sei disponibile. Riprova più tardi.")).toBeVisible();
  await expect(row).toBeVisible();
  await expect(shown.getByRole("switch", { name: "Disponibile" })).toHaveCount(0);
  // Pressing the row sets nothing.
  const at = await row.boundingBox();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await page.waitForTimeout(300);
  expect(sets).toBe(0);
  // The window seen again reads it.
  await page.unroute(PRESENCE);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(shown.getByRole("switch", { name: "Disponibile" })).toBeChecked();
  await expect(shown.getByText("Non è stato possibile leggere se sei disponibile. Riprova più tardi.")).toBeHidden();
});
