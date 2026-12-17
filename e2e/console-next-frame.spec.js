// The new console's frame (React, preview at /console/, e2e/preview.js): the sign-in page's landmark, the side menu
// as a named landmark with named lists, menu entries that wrap instead of being cut under increased text spacing, the
// phone's menu opening on the current page, a visible focus on every field in Windows contrast themes, and visitor ids
// shown whole on a narrow phone (plan §45 A2–A7, A10).
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

const key = () => seed(preview.state).adminKey;
const PW = "a quiet bookshelf in the corner";
const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key()}` }, data });

/** A new person with this role and a password (no second factor); their e-mail. */
async function person(request, baseURL, role) {
  const email = `${role}-frame-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const res = await admin(request, "POST", "/users", { email, name: "Anna Rossi", role });
  expect(res.status(), await res.text()).toBe(201);
  const link = await (await admin(request, "POST", `/users/${(await res.json()).id}/password-link`, { purpose: "invite", send: false })).json();
  const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
  const set = await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } });
  expect(set.status(), await set.text()).toBe(200);
  return email;
}

/** Signs in with e-mail and password on the sign-in shown at `path`. */
async function signInWithPassword(page, path, email) {
  await page.goto(path);
  await page.locator("#signin-email").fill(email);
  await page.locator("#signin-password").fill(PW);
  await page.locator("#signin-password").press("Enter");
}

/** Moves inside the console to `path`, as a link in a page would (the address bar would load the page again). */
const moveTo = (page, path) =>
  page.evaluate((to) => {
    history.pushState(history.state, "", to);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, path);

/** Signs in with the seeded admin key on the sign-in shown at `path`, and waits for the page's own title. */
async function signIn(page, path, title) {
  await page.goto(path);
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay)).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key());
  await field.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

/** axe's landmark rules (best practices included): every part of the page in a landmark, one main, none repeated. */
async function landmarkProblems(page) {
  const { violations } = await new AxeBuilder({ page }).withRules(["region", "landmark-one-main", "landmark-unique", "landmark-no-duplicate-main", "landmark-complementary-is-top-level", "landmark-main-is-top-level"]).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
}

/** WCAG 1.4.12's text spacing, as the bookmarklet testers use: line height 1.5, paragraphs 2, letters 0.12, words 0.16. */
const TEXT_SPACING = "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }";

test.describe("laptop", () => {
  test.use({ viewport: { width: 1366, height: 768 }, colorScheme: "light" });

  test("A5: the sign-in page has its main landmark, and every part of it is in a landmark", async ({ page }) => {
    await page.goto("/console/overview");
    await expect(page.locator("#signin-key").or(page.locator("#signin-email"))).toBeVisible();
    await expect(page.getByRole("main")).toHaveCount(1);
    expect(await landmarkProblems(page)).toEqual([]);
  });

  test("A3, A7: the side menu is a landmark named Main menu, and each group's list is named by its title", async ({ page }) => {
    await signIn(page, "/console/overview", "Overview");
    const menu = page.getByRole("complementary", { name: "Main menu" });
    await expect(menu).toBeVisible();
    // The organisation's name and the account button are inside it: nothing of the frame is outside a landmark.
    await expect(menu.getByRole("button", { name: /Admin key/ })).toBeVisible();
    expect(await landmarkProblems(page)).toEqual([]);
    const pages = menu.getByRole("navigation", { name: "Pages" });
    for (const group of ["Activity", "Build", "Deploy", "Administration"]) {
      const list = pages.getByRole("list", { name: group, exact: true });
      await expect(list, group).toBeVisible();
      expect(await list.getByRole("listitem").count(), group).toBeGreaterThan(0);
    }
  });

  test("A4: with text spacing increased, every menu entry shows whole (Italian, the longest titles)", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page, "/console/overview", "Panoramica");
    await page.addStyleTag({ content: TEXT_SPACING });
    const menu = page.getByRole("navigation", { name: "Pagine" });
    // Every closed group opened, so each entry is measured.
    for (const fold of await menu.locator("[aria-expanded='false']").all()) await fold.click();
    const links = menu.getByRole("link");
    expect(await links.count()).toBeGreaterThan(10);
    const cut = await links.evaluateAll((els) =>
      els
        .filter((a) => {
          const label = a.querySelector("span:last-child") ?? a;
          return label.scrollWidth > label.clientWidth + 1 || a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1;
        })
        .map((a) => a.textContent),
    );
    expect(cut, "menu entries cut off").toEqual([]);
  });

  test("A2: in a Windows contrast theme, a focused field and a focused menu entry show their focus", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await signIn(page, "/console/gallery", "Components");
    const outline = (locator) => locator.evaluate((el) => ({ style: getComputedStyle(el).outlineStyle, width: parseFloat(getComputedStyle(el).outlineWidth) }));
    const shown = { style: "solid", width: expect.any(Number) };
    for (const field of [page.locator("#gallery-primary"), page.locator("#gallery-textarea"), page.locator("select").first()]) {
      await expect(field).toBeVisible();
      await field.focus();
      const got = await outline(field);
      expect(got, await field.evaluate((el) => el.outerHTML.slice(0, 120))).toEqual(shown);
      expect(got.width).toBeGreaterThanOrEqual(1);
    }
    // The menu's entries draw their focus as a ring, which a contrast theme drops: by keyboard, an outline shows.
    await page.getByRole("link", { name: "Back to the console" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    const entry = page.getByRole("navigation", { name: "Pages" }).getByRole("link").first();
    await entry.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(entry).toBeFocused();
    const got = await outline(entry);
    expect(got.style).toBe("solid");
    expect(got.width).toBeGreaterThanOrEqual(1);
  });
});

test.describe("menu by role", () => {
  test.use({ viewport: { width: 1366, height: 768 }, colorScheme: "light" });

  test("an operator's menu holds only their work, and a page left out still opens from its address", async ({ page, request, baseURL }) => {
    const email = await person(request, baseURL, "agent");
    await signInWithPassword(page, "/console/conversations", email);
    await expect(page.getByRole("heading", { level: 1, name: "Conversations" })).toBeVisible();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await expect(pages.getByRole("link")).toHaveText(["Inbox", "Operator hours", "Conversations"]);
    await expect(pages.getByRole("button", { name: "Advanced" })).toHaveCount(0);
    // Rights are as before: Knowledge, read-only for them, opens from its address.
    await moveTo(page, "/console/knowledge");
    await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
    await expect(pages.getByRole("link", { name: "Knowledge" })).toHaveCount(0);
  });

  test("an owner's technical pages are under «Avanzate», closed until opened, open while one of them is shown", async ({ page }) => {
    await signIn(page, "/console/overview", "Overview");
    const pages = page.getByRole("navigation", { name: "Pages" });
    const fold = pages.getByRole("button", { name: "Advanced" });
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(pages.getByRole("link", { name: "AI models" })).toBeHidden();
    // Everyday pages lead; the fold is the last group.
    await expect(pages.getByRole("link", { name: "Knowledge" })).toBeVisible();
    await fold.click();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    const advanced = pages.getByRole("list", { name: "Advanced" });
    await expect(advanced.getByRole("link")).toHaveText(["AI models", "Actions", "Playbooks", "MCP servers", "Quality tests", "Webhooks"]);
    // Closed again by the person, it opens by itself once one of its pages is the current one.
    await fold.click();
    await expect(advanced).toBeHidden();
    await moveTo(page, "/console/webhooks");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(advanced.getByRole("link", { name: "Webhooks" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "light" });

  test("A6: the menu opens on the current page's entry", async ({ page }) => {
    await signIn(page, "/console/usage", "Usage");
    await page.getByRole("button", { name: "Open the menu" }).click();
    const menu = page.getByRole("dialog", { name: "Menu" });
    await expect(menu).toBeVisible();
    const current = menu.getByRole("link", { name: "Usage" });
    await expect(current).toHaveAttribute("aria-current", "page");
    await expect(current).toBeFocused();
    // Escape gives the focus back to the button that opened it.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open the menu" })).toBeFocused();
  });

  test("with the text at 125 %, the menu fits the phone: every entry whole, a finger's height, nothing sideways", async ({ page }) => {
    // The browser's own text size (Chrome: Settings, Appearance, Font size), as a person sets it.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page, "/console/usage", "Consumi");
    await page.getByRole("button", { name: "Apri il menu" }).click();
    const menu = page.getByRole("dialog", { name: "Menu" });
    await menu.getByRole("button", { name: "Avanzate" }).click();
    const sizes = await menu.locator("a[data-sidebar='menu-button'], button[aria-expanded]").evaluateAll((els) =>
      els.map((el) => {
        const label = el.querySelector("span") ?? el;
        return { text: el.textContent, height: el.getBoundingClientRect().height, cut: label.scrollWidth > label.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1 };
      }),
    );
    expect(sizes.length).toBeGreaterThan(10);
    expect(sizes.filter((s) => s.cut || s.height < 44)).toEqual([]);
    const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
  });
});

test.describe("narrow phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, colorScheme: "light" });

  test("A10: a visitor's id shows whole in the list of conversations", async ({ page, request, baseURL }) => {
    const visitor = `e2e-frame-${Date.now()}-${Math.random().toString(36).slice(2, 10)}-a-long-visitor-identifier`;
    const started = await request.post("/v1/sessions", { headers: { origin: baseURL }, data: { widgetId: seed(preview.state).widgetId, anonymousId: visitor } });
    expect(started.ok(), await started.text()).toBe(true);
    const { token } = await started.json();
    const made = await request.post("/v1/conversations", { headers: { origin: baseURL, authorization: `Bearer ${token}` }, data: {} });
    expect(made.ok(), await made.text()).toBe(true);
    await signIn(page, "/console/conversations", "Conversations");
    const id = page.locator("main .font-mono", { hasText: visitor }).first();
    await expect(id).toBeVisible();
    // The whole id is on screen, on as many lines as it needs, and nothing scrolls sideways.
    const clipped = await id.evaluate((el) => {
      const line = el.parentElement;
      return line.scrollWidth > line.clientWidth + 1 || getComputedStyle(line).textOverflow === "ellipsis";
    });
    expect(clipped).toBe(false);
    const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
  });
});
