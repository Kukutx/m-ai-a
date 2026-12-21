import { answeringAssistant, expect, seed, test } from "./helpers.js";
import { menuSeen, openHistory, openWithHeader, titleSeen } from "./header-parts.js";

// The institutional preset's look (styles/institutional.ts), measured in the browser: 4px corners and a square field,
// the suggested questions as rows with a line and an arrow, answers in full-width boxes, section titles in capitals, the
// header's picture 36px in a ring (40px, whole, for the header's own image), the welcome picture above the greeting, the
// AI notice in the text's size at the start. The look of every public-administration site using it: a redesign of the
// other presets must not change it. The default preset beside it keeps its own look (round corners, cards, bubbles).
const MARK = "https://images.example.test/mark.svg";
const PHOTO = "https://images.example.test/photo.svg";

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
    return { radius: s.borderTopLeftRadius, top: s.borderTopWidth, bottom: s.borderBottomWidth, bg: s.backgroundColor, arrow: !!el.querySelector("svg"), width: Math.round(box(el).width), list: Math.round(box(el.parentElement).width) };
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
    answer: content && { width: Math.round(box(content).width), column: Math.round(box(answer).width), radius: cs(content).borderTopLeftRadius, corner: cs(content).borderTopRightRadius, bg: cs(content).backgroundColor },
    greet: $(".ga-greet > .ga-content") && { width: Math.round(box($(".ga-greet > .ga-content")).width), column: Math.round(box($(".ga-greet")).width) },
    picture: $(".ga-welcome-img") && { bottom: Math.round(box($(".ga-welcome-img")).bottom), height: Math.round(box($(".ga-welcome-img")).height), greeting: Math.round(box($(".ga-welcome h2")).top) },
    notice: $(".ga-disclaimer") && { size: cs($(".ga-disclaimer")).fontSize, text: cs($(".ga-panel")).fontSize, align: cs($(".ga-disclaimer")).textAlign },
    composerRadius: cs($(".ga-composer")).borderTopLeftRadius,
    sendRadius: cs($(".ga-send")).borderTopLeftRadius,
  };
};

async function open(page, widget) {
  await page.route("https://images.example.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: route.request().url().includes("photo")
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320"><rect width="640" height="320" fill="#9cc3e6"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="#116777"/></svg>',
    }),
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
  const w = await town.widget(page.request, { preset: "institutional", welcomeStyle: "hero", subtitle: "Online services", welcomeImageUrl: PHOTO });
  await open(page, w);
  await expect.poll(() => page.locator(".ga-welcome-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  // After the panel's open transition: the picture above the greeting, 96px where there is room.
  await expect.poll(async () => (await page.evaluate(LOOK)).picture.height).toBe(Math.round(Math.min(96, Math.max(56, 768 * 0.11))));
  const start = await page.evaluate(LOOK);
  expect(start.picture.greeting).toBeGreaterThanOrEqual(start.picture.bottom);
  // The AI notice in the text's small size (not smaller), at the start of the line.
  expect(start.notice.align).toBe("start");
  expect(parseFloat(start.notice.size)).toBeGreaterThanOrEqual(parseFloat(start.notice.text) * 0.85);
  expect(start.preset).toBe("institutional");
  expect(start.panelRadius).toBe("4px");
  expect(start.composerRadius).toBe("5.6px");
  expect(start.sendRadius).toBe("4px");
  // The suggested questions as rows: no box, a line under each, as wide as the list.
  expect(start.rows.length).toBeGreaterThan(0);
  for (const r of start.rows) expect(r).toEqual({ radius: "0px", top: "0px", bottom: "1px", bg: "rgba(0, 0, 0, 0)", arrow: true, width: r.list, list: r.list });
  expect(start.title).toEqual({ transform: "uppercase", spacing: expect.stringMatching(/^0\.\d+px$/) });
  // The built-in icon: 36px, round, in a 2px ring of the header's text colour.
  expect(start.avatar).toMatchObject({ width: 36, height: 36, own: false });
  expect(start.avatar.ring).toMatch(/ 0px 0px 0px 2px inset$/);
  await ask(page);
  const answered = await page.evaluate(LOOK);
  // The answer in a box as wide as the conversation, the preset's corners.
  expect(answered.answer.width).toBe(answered.answer.column);
  expect(answered.answer.radius).toBe("4px");
  expect(answered.answer.corner).toBe("4px");
  expect(answered.answer.bg).not.toBe("rgba(0, 0, 0, 0)");

  // The header's own image: 40px, whole, no ring. The greeting as the first message: a short one in a box as wide as the
  // conversation too (a bubble would be as wide as its text), less the message picture's room.
  const own = await town.widget(page.request, { preset: "institutional", headerIconUrl: MARK, welcomeStyle: "bubble" }, { name: "Institutional own image" });
  await open(page, own);
  await expect(page.locator(".ga-avatar.ga-avatar-own img")).toHaveAttribute("src", /./);
  const bubbleStart = await page.evaluate(LOOK);
  expect(bubbleStart.avatar).toMatchObject({ width: 40, height: 40, ring: "none", own: true });
  expect(bubbleStart.greet.width).toBeGreaterThan(bubbleStart.greet.column - 48);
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

// A laptop with a touch screen beside its mouse: the header's buttons are 44 px boxes side by side there too, each its
// own, the mouse still its pointer. Chromium cannot emulate that pair (a touch screen beside a fine pointer), so the
// widget's (any-pointer:coarse) rules are put in force in its style sheets, its (pointer:coarse) ones left as they are.
test("on a laptop with a touch screen the header's buttons are 44 px boxes of their own", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { widgetId } = seed();
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  await expect(page.locator(".ga-panel")).toBeVisible();
  const hybrid = await page.locator(".ga-header").evaluate((header) => {
    const root = header.getRootNode();
    let rules = 0;
    for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets ?? [])])
      for (const rule of sheet.cssRules)
        if (rule instanceof CSSMediaRule && rule.media.mediaText.includes("any-pointer: coarse")) {
          rule.media.mediaText = rule.media.mediaText.replaceAll("(any-pointer: coarse)", "(min-width: 0px)");
          rules += 1;
        }
    return { rules, fine: matchMedia("(pointer:fine)").matches };
  });
  expect(hybrid.rules).toBeGreaterThan(0);
  expect(hybrid.fine).toBe(true);
  const boxes = await page.locator(".ga-header").evaluate((header) => {
    const root = header.getRootNode();
    return [...header.querySelectorAll("button")]
      .filter((b) => b.getClientRects().length)
      .map((b) => {
        const r = b.getBoundingClientRect();
        const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
        const own = [];
        for (let x = r.left + 2; x <= r.right - 2; x += 2) own.push(root.elementFromPoint(x, cy)?.closest("button") === b);
        for (let y = r.top + 2; y <= r.bottom - 2; y += 2) own.push(root.elementFromPoint(cx, y)?.closest("button") === b);
        return { label: b.getAttribute("aria-label"), width: Math.round(r.width), height: Math.round(r.height), own: own.every(Boolean) };
      });
  });
  expect(boxes.length).toBeGreaterThanOrEqual(3);
  for (const b of boxes) expect(b, b.label).toMatchObject({ width: 44, height: 44, own: true });
});

// The desktop panel (400 px): the buttons close together give the assistant's name 180 px at least (the header's alone,
// whatever the font), so a name such as "Assistente virtuale del Comune di Valdoria" takes two lines, never cut where two
// lines hold it. History: no person or expand button, its title on one line. The "More" menu at least 260 px wide, as
// wide as its longest item: each item on one line.
test("institutional on a desktop: the assistant's name has two lines of room, History's title one line, the menu's items one line", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWithHeader(page, { name: "Assistente virtuale del Comune di Valdoria", theme: { preset: "institutional" } });
  const name = await titleSeen(page);
  expect(name.room).toBeGreaterThanOrEqual(180);
  if (name.needs <= 2) expect(name).toMatchObject({ shown: name.needs, cut: false });
  await page.locator(".ga-header [aria-haspopup=menu]").click();
  const menu = await menuSeen(page);
  expect(menu.width).toBeGreaterThanOrEqual(260);
  for (const [item, oneLine] of menu.items) expect(oneLine, item).toBe(true);
  await page.keyboard.press("Escape");
  const buttons = await openHistory(page);
  expect(buttons).not.toContain("Parla con un operatore");
  expect(buttons).not.toContain("Espandi");
  expect(await titleSeen(page)).toMatchObject({ needs: 1, shown: 1, cut: false });
});
