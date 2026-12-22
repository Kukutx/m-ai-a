// The Inbox on the screens people hold (1.0.54, after a review on devices): on a phone at 125 % text and on a tablet
// the list and an open request are no wider than the screen, a row's badges are cut with «…» rather than mid-word, a
// short window held sideways keeps the messages their room, and a wide monitor keeps the conversation in a readable
// column with its details beside it.
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const TITLE = "How do I add the assistant to my website?";
const LONG = 'Add one script tag to any page: `<script src="https://YOUR-SERVER.example.com/widget/loader.js" data-widget-id="wgt_0123456789abcdef0123456789" async></script>`';
let conv = null;

/**
 * A request nobody joined in time, made as people make it: a real answer (with «Details» and «Correct this answer»
 * beside it, and a line with no space to break at), then a request for a person; once per file.
 */
async function request(page) {
  if (conv) return conv;
  conv = await page.evaluate(
    async ({ widgetId, question }) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-inbox-fit-${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const ask = async (content) => {
        const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
        for (let i = 0; i < 200; i++) {
          const r = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
          if (r.status !== "queued" && r.status !== "running") return r.status;
          await new Promise((ok) => setTimeout(ok, 50));
        }
        return "running";
      };
      return { id: conv.id, ended: [await ask(question), await ask("Vorrei parlare con una persona dell'ufficio")] };
    },
    { widgetId: seed().widgetId, question: TITLE },
  );
  expect(conv.ended).toEqual(["completed", "completed"]);
  conv = conv.id;
  await withTestDatabase(async (sql) => {
    const [c] = await sql`SELECT handoff_at FROM conversations WHERE id = ${conv}`;
    const at = c.handoff_at ?? new Date(Date.now() - 4 * 60_000);
    const end = new Date(at.getTime() + 3 * 60_000);
    await sql`UPDATE conversations SET title = ${TITLE}, handoff_at = ${at}, handoff_notified_at = ${at}, handoff_resolved_at = ${end}, handoff_expired_at = ${end}, handoff_wait_ended_at = ${end} WHERE id = ${conv}`;
    await sql`UPDATE messages SET content = content || ${`\n\n${LONG}`} WHERE id = (SELECT id FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' ORDER BY created_at LIMIT 1)`;
  });
  return conv;
}

test.afterAll(async () => {
  if (conv) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${conv}`);
});

/** The console at `px` text (as with a larger default font size, set again at each load) in a window of w × h. */
async function screen(page, w, h, px) {
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate((v) => sessionStorage.setItem("e2e-root-px", String(v)), px);
}
async function signedIn(page) {
  await page.addInitScript(() => {
    const px = sessionStorage.getItem("e2e-root-px");
    if (px) document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`));
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  return request(page);
}
/** An address of the Inbox, loaded anew and drawn whole. */
async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  await page.reload();
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await expect(shown.locator(".ib")).toBeVisible();
  return shown;
}

/** How far the page runs past the window's width, and what in the Inbox shows past its right edge (not clipped). */
const sideways = () => {
  // What the page has to stand in: the window without the room of the page's scrollbar, kept also where a page has none.
  const vw = document.documentElement.getBoundingClientRect().width;
  const clipped = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement)
      if (getComputedStyle(a).overflowX !== "visible" && a.getBoundingClientRect().right <= vw + 1) return true;
    return false;
  };
  const past = [...document.querySelectorAll("section.page:not(.pending) .ib *")]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > vw + 1 && !clipped(el);
    })
    .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} «${el.textContent.trim().slice(0, 30)}» to ${Math.round(el.getBoundingClientRect().right)}`);
  return { wider: document.scrollingElement.scrollWidth - vw, past: past.slice(0, 5) };
};

for (const [w, h, px] of [
  [390, 844, 20],
  [360, 640, 16],
  [1024, 768, 16],
  [1024, 768, 20],
]) {
  test(`at ${w} × ${h} with ${px} px text the Inbox is no wider than the screen: the list, the open request, its answer with its buttons and a long line`, async ({ page }) => {
    const cid = await signedIn(page);
    await screen(page, w, h, px);
    await inboxAt(page, "#/inbox?tab=resolved");
    expect(await page.evaluate(sideways), "the list").toEqual({ wider: 0, past: [] });
    const open = await inboxAt(page, `#/inbox?tab=resolved&c=${cid}`);
    const answer = open.locator(".ib-thread .ib-msg.ai").first();
    await expect(answer.getByRole("button", { name: "Correggi questa risposta" })).toBeVisible();
    await expect(answer.getByRole("button", { name: "Dettagli" })).toBeVisible();
    await answer.evaluate((m) => m.scrollIntoView({ block: "center" }));
    expect(await page.evaluate(sideways), "the open request").toEqual({ wider: 0, past: [] });
    // Nor cut at the conversation's edge: the answer's header, its buttons and its text are within the conversation.
    const outside = await answer.evaluate((m) => {
      const t = m.closest(".ib-thread").getBoundingClientRect();
      return [m, ...m.querySelectorAll("*")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (r.right > t.right + 1 || r.left < t.left - 1);
        })
        .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} «${el.textContent.trim().slice(0, 30)}» ${Math.round(el.getBoundingClientRect().left)}–${Math.round(el.getBoundingClientRect().right)} of ${Math.round(t.left)}–${Math.round(t.right)}`)
        .slice(0, 5);
    });
    expect(outside, "the answer within the conversation").toEqual([]);
  });
}

test("from 1024 to 1180 px with 20 px text a row's status is whole or cut with «…», never cut mid-word at the column's edge", async ({ page }) => {
  const cid = await signedIn(page);
  for (const w of [1024, 1180]) {
    await screen(page, w, 820, 20);
    const list = await inboxAt(page, "#/inbox?tab=resolved");
    const row = list.locator(".ib-item").filter({ has: page.locator(`.ib-open[href*="c=${cid}"]`) });
    const cut = await row.evaluate((item) => {
      const box = item.getBoundingClientRect();
      return [...item.querySelectorAll(".ib-open *")]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .filter((el) => el.getBoundingClientRect().right > box.right + 1 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis"))
        .map((el) => `${el.className} «${el.textContent.trim()}»`);
    });
    expect(cut, `${w} px`).toEqual([]);
    await expect(row.locator(".ib-line3 .badge.warn")).toHaveText("Nessuno ha risposto in tempo");
    // Cut or not, whole in its tip.
    await expect(row.locator(".ib-line3 .badge.warn")).toHaveAttribute("title", "Nessuno ha risposto in tempo");
  }
});

/** On a phone's page: the room for the messages between the console's bar and the reply box, and the reply box. */
const room = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector("section.page:not(.pending) .ib-pane");
    const form = pane.querySelector(".ib-composer").getBoundingClientRect();
    const input = pane.querySelector(".ib-input").getBoundingClientRect();
    const send = pane.querySelector('.ib-tools [type="submit"]').getBoundingClientRect();
    const bar = document.querySelector(".mobilebar").getBoundingClientRect();
    return {
      share: (form.top - bar.bottom) / innerHeight,
      form: Math.round(form.height),
      input: Math.round(input.height),
      sendBesideInput: send.top < input.bottom && send.left >= input.right,
      rowSticks: getComputedStyle(pane.querySelector(".ib-head-top")).position === "sticky",
      inSight: form.bottom <= innerHeight + 1,
    };
  });

for (const [w, h, px] of [
  [640, 360, 16],
  [844, 390, 20],
]) {
  test(`a phone held sideways (${w} × ${h}, ${px} px text) keeps most of the screen for the messages: the reply box one line beside its actions, opened to a few once written in`, async ({ page }) => {
    const cid = await signedIn(page);
    await screen(page, w, h, px);
    const open = await inboxAt(page, `#/inbox?tab=resolved&c=${cid}`);
    const r = await room(page);
    expect(r.share, JSON.stringify(r)).toBeGreaterThanOrEqual(0.55);
    expect(r).toMatchObject({ sendBesideInput: true, rowSticks: false, inSight: true });
    // The newest message under the bar or whole above the reply box.
    const last = await open.locator(".ib-thread .ib-msg").last().evaluate((m) => {
      const r = m.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, bar: document.querySelector(".mobilebar").getBoundingClientRect().bottom, form: m.closest(".ib-pane").querySelector(".ib-composer").getBoundingClientRect().top };
    });
    expect(last.top, JSON.stringify(last)).toBeGreaterThanOrEqual(last.bar - 1);
    expect(last.top, JSON.stringify(last)).toBeLessThan(last.form);
    const input = open.locator(".ib-input");
    // Empty, the hint is one line cut with «…» over the box, the box's own hidden; in use, the box's own shows.
    const hint = () =>
      input.evaluate((i) => {
        const b = getComputedStyle(i.form, "::before");
        return {
          over: !["none", "normal"].includes(b.content) && i.form.dataset.hint === i.placeholder && b.whiteSpace === "nowrap" && b.textOverflow === "ellipsis",
          // Over the box itself: as wide and as tall as the box (its bottom is the cell's, where the box sits).
          onBox:
            Math.abs(parseFloat(b.width) + parseFloat(b.paddingLeft) + parseFloat(b.paddingRight) - i.getBoundingClientRect().width) <= 1 &&
            Math.abs(parseFloat(b.height) + parseFloat(b.paddingTop) + parseFloat(b.paddingBottom) - i.getBoundingClientRect().height) <= 1,
          own: getComputedStyle(i, "::placeholder").color,
        };
      });
    expect(await hint()).toEqual({ over: true, onBox: true, own: "rgba(0, 0, 0, 0)" });
    await input.focus();
    expect((await hint()).over, "in use, the box's own hint").toBe(false);
    expect((await hint()).own).not.toBe("rgba(0, 0, 0, 0)");
    // Opened to write, the box does not cover the newest message.
    await expect
      .poll(() => open.locator(".ib-thread .ib-msg").last().evaluate((m) => m.getBoundingClientRect().bottom <= m.closest(".ib-pane").querySelector(".ib-composer").getBoundingClientRect().top + 0.5), "the newest message above the box opened")
      .toBe(true);
    await input.fill("Buongiorno, la aiuto io.\nMi dica pure.");
    await input.blur();
    expect((await room(page)).input, "written in, the reply box shows a few lines").toBeGreaterThan(r.input * 2);
    expect((await room(page)).inSight).toBe(true);
    await input.fill("");
  });
}

test("a tablet held sideways at 20 px text keeps the reply box's actions on one row, Send with them", async ({ page }) => {
  const cid = await signedIn(page);
  await screen(page, 1024, 768, 20);
  const open = await inboxAt(page, `#/inbox?tab=resolved&c=${cid}`);
  const tools = await open.locator(".ib-tools").evaluate((t) => {
    const send = t.querySelector('[type="submit"]').getBoundingClientRect();
    // Each action's middle within Send's height: one row.
    const off = [...t.children].map((c) => c.getBoundingClientRect()).filter((k) => k.width > 0 && Math.abs(k.top + k.height / 2 - (send.top + send.height / 2)) > send.height / 2);
    const pane = t.closest(".ib-pane");
    return { offRow: off.length, thread: Math.round(pane.querySelector(".ib-thread").getBoundingClientRect().height), form: Math.round(pane.querySelector(".ib-composer").getBoundingClientRect().height) };
  });
  expect(tools.offRow, JSON.stringify(tools)).toBe(0);
  // The messages keep more room than the reply box (in pixels it depends on the bar above, which grows with channels
  // where requests wait).
  expect(tools.thread, JSON.stringify(tools)).toBeGreaterThan(tools.form);
});

test("on a 2560 × 1380 monitor the conversation reads in a column of about 52em: its messages, reply box and actions together, the details beside it", async ({ page }) => {
  const cid = await signedIn(page);
  await screen(page, 2560, 1380, 16);
  const open = await inboxAt(page, `#/inbox?tab=resolved&c=${cid}`);
  const m = await open.evaluate((s) => {
    const box = (sel) => s.querySelector(sel)?.getBoundingClientRect() ?? null;
    const thread = s.querySelector(".ib-thread");
    const msgs = [...thread.querySelectorAll(".ib-msg")].map((x) => x.getBoundingClientRect());
    const form = box(".ib-composer .ib-input");
    const send = box('.ib-tools [type="submit"]');
    const title = box(".ib-head-top h2");
    const main = box(".ib-head-top .ib-main");
    const details = box(".ib-details");
    return {
      left: Math.round(Math.min(...msgs.map((r) => r.left))),
      right: Math.round(Math.max(...msgs.map((r) => r.right))),
      form: form && [Math.round(form.left), Math.round(form.right)],
      send: send && Math.round(send.right),
      head: title && main && [Math.round(title.left), Math.round(main.right)],
      details: details && details.width > 0 ? [Math.round(details.left), Math.round(details.width)] : null,
    };
  });
  const width = m.right - m.left;
  expect(width, JSON.stringify(m)).toBeGreaterThanOrEqual(700);
  expect(width, JSON.stringify(m)).toBeLessThanOrEqual(900);
  // The reply box, Send and the header's actions in the same column as the messages.
  expect(Math.abs(m.form[0] - m.left), JSON.stringify(m)).toBeLessThanOrEqual(24);
  expect(Math.abs(m.form[1] - m.right), JSON.stringify(m)).toBeLessThanOrEqual(24);
  expect(m.send, JSON.stringify(m)).toBeLessThanOrEqual(m.right + 24);
  expect(m.head[1], JSON.stringify(m)).toBeLessThanOrEqual(m.right + 24);
  // The details in the room left beside it, wider than their least (320 px) where the monitor has room for it.
  expect(m.details?.[0], JSON.stringify(m)).toBeGreaterThan(m.right);
  expect(m.details[1], JSON.stringify(m)).toBeGreaterThanOrEqual(400);
});
