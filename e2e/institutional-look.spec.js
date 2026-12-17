import { answeringAssistant, expect, test } from "./helpers.js";

// The institutional preset's look (styles/institutional.ts), measured in the browser: 4px corners, the suggested
// questions as rows, answers in full-width boxes, section titles in capitals, the header's picture 36px in a ring (40px,
// whole, for the header's own image). The look of every public-administration site using it: a redesign of the other
// presets must not change it. The default preset beside it keeps its own look (round corners, cards, bubbles).
const MARK = "https://images.example.test/mark.svg";

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

/** The computed values the look is made of, read in the widget's shadow root. */
const LOOK = () => {
  const root = document.querySelector("[data-m-ai-a]").shadowRoot;
  const $ = (sel) => root.querySelector(sel);
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const box = (el) => el?.getBoundingClientRect();
  const panel = cs($(".ga-panel"));
  const rows = [...root.querySelectorAll(".ga-welcome .ga-suggestion")].map((el) => {
    const s = cs(el);
    return { radius: s.borderTopLeftRadius, top: s.borderTopWidth, bottom: s.borderBottomWidth, bg: s.backgroundColor, width: Math.round(box(el).width), list: Math.round(box(el.parentElement).width) };
  });
  const title = cs($(".ga-section-title"));
  const avatar = $(".ga-avatar");
  const answer = [...root.querySelectorAll(".ga-msg-assistant")].pop();
  const content = answer?.querySelector(":scope > .ga-content");
  return {
    preset: document.querySelector("[data-m-ai-a]").getAttribute("data-ga-preset"),
    panelRadius: panel.borderTopLeftRadius,
    rows,
    title: title && { transform: title.textTransform, spacing: title.letterSpacing },
    avatar: avatar && { width: Math.round(box(avatar).width), height: Math.round(box(avatar).height), ring: cs(avatar).boxShadow, own: avatar.classList.contains("ga-avatar-own") },
    answer: content && { width: Math.round(box(content).width), column: Math.round(box(answer).width), radius: cs(content).borderTopLeftRadius, bg: cs(content).backgroundColor },
    composerRadius: cs($(".ga-composer")).borderTopLeftRadius,
    sendRadius: cs($(".ga-send")).borderTopLeftRadius,
  };
};

async function open(page, widget) {
  await page.route("https://images.example.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="#116777"/></svg>' }),
  );
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/demo?widget=${widget.id}`);
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-panel")).toHaveClass(/ga-open/);
  await expect(page.locator(".ga-welcome .ga-suggestion").first()).toBeVisible();
}

async function ask(page) {
  await page.locator(".ga-welcome .ga-suggestion").first().click();
  await expect(page.locator(".ga-msg-assistant > .ga-actions").first()).toBeVisible();
}

test("institutional: 4px corners, rows, full-width answer boxes, capital section titles, the header's picture in a ring", async ({ page }) => {
  const w = await town.widget(page.request, { preset: "institutional", welcomeStyle: "hero", subtitle: "Online services" });
  await open(page, w);
  const start = await page.evaluate(LOOK);
  expect(start.preset).toBe("institutional");
  expect(start.panelRadius).toBe("4px");
  expect(start.composerRadius).toBe("5.6px");
  expect(start.sendRadius).toBe("4px");
  // The suggested questions as rows: no box, a line under each, as wide as the list.
  expect(start.rows.length).toBeGreaterThan(0);
  for (const r of start.rows) expect(r).toEqual({ radius: "0px", top: "0px", bottom: "1px", bg: "rgba(0, 0, 0, 0)", width: r.list, list: r.list });
  expect(start.title).toEqual({ transform: "uppercase", spacing: expect.stringMatching(/^0\.\d+px$/) });
  // The built-in icon: 36px, round, in a 2px ring of the header's text colour.
  expect(start.avatar).toMatchObject({ width: 36, height: 36, own: false });
  expect(start.avatar.ring).toMatch(/ 0px 0px 0px 2px inset$/);
  await ask(page);
  const answered = await page.evaluate(LOOK);
  // The answer in a box as wide as the conversation, the preset's corners.
  expect(answered.answer.width).toBe(answered.answer.column);
  expect(answered.answer.radius).toBe("4px");
  expect(answered.answer.bg).not.toBe("rgba(0, 0, 0, 0)");

  // The header's own image: 40px, whole, no ring.
  const own = await town.widget(page.request, { preset: "institutional", headerIconUrl: MARK }, { name: "Institutional own image" });
  await open(page, own);
  await expect(page.locator(".ga-avatar.ga-avatar-own img")).toHaveAttribute("src", /./);
  expect((await page.evaluate(LOOK)).avatar).toMatchObject({ width: 40, height: 40, ring: "none", own: true });
});

test("the default preset keeps its own look beside it: round corners, cards, answers in bubbles", async ({ page }) => {
  const w = await town.widget(page.request, { welcomeStyle: "hero" }, { name: "Default look" });
  await open(page, w);
  const start = await page.evaluate(LOOK);
  expect(start.preset).toBe("default");
  expect(start.panelRadius).toBe("18px");
  for (const r of start.rows) expect(r.radius).not.toBe("0px");
  await ask(page);
  // A bubble: its corner by the picture smaller than the others.
  expect((await page.evaluate(LOOK)).answer.radius).toBe("6px");
});
