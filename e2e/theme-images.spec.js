import { allowConsoleError, answeringAssistant, expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

// The theme's pictures of 1.0.49 (the header's image, the image beside the answers, the picture above the greeting):
// set in the console's widget form, whose preview shows a frame where each goes, saved, and drawn by the widget on the
// demo page. A widget of its own, so the seeded one stays as the other tests expect it.
const MARK = "https://images.example.test/mark.svg";
const MASCOT = "https://images.example.test/mascot.svg";

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

/** The pictures, served at https://images.example.test/ (the demo page allows images from https sites). */
async function pictures(page) {
  const disc = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="${fill}"/></svg>`;
  await page.route("https://images.example.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: disc(route.request().url().includes("mark") ? "#116777" : "#5dc198") }),
  );
}

test("the console saves the three pictures and previews where each goes; the widget draws them, and empty fields leave them out", async ({ page, request }, info) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const w = await town.widget(request, {}, { name: "Pictures e2e" });
  const theme = async () => (await (await request.get(`/v1/admin/widgets/${w.id}`, { headers })).json()).theme;
  await pictures(page);
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Pictures e2e" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]").last();
  const preview = form.locator(".wl");
  const drawn = (sel) => preview.locator(sel).evaluate((img) => img.complete && img.naturalWidth > 0);
  await expect(preview.locator(".wl-avatar.own")).toHaveCount(0);
  // The start of the conversation, without the welcome page's picture.
  await expect(preview.locator(".wl-chat .wl-bubble")).not.toHaveCount(0);
  await expect(preview.locator(".wl-welcome")).toHaveCount(0);
  // The welcome picture belongs to the welcome page.
  await openCategory(page, "Appearance");
  await form.locator('[name="theme.welcomeStyle"]').selectOption("hero");
  await openCategory(page, "Images");
  // Pictures on an https site show in the preview as the widget shows them on the site (1.0.55; the console's CSP takes them).
  await form.getByLabel("Header image (optional)").fill(MARK);
  await expect(preview.locator(".wl-avatar.own img")).toHaveAttribute("src", MARK);
  await expect.poll(() => drawn(".wl-avatar.own img")).toBe(true);
  await form.getByLabel("Image beside the answers (optional)").fill(MARK);
  await expect(preview.locator(".wl-answer-icon img")).toHaveAttribute("src", MARK);
  await form.getByLabel("Picture in the welcome message (optional)").fill(MASCOT);
  await expect(preview.locator(".wl-welcome img")).toHaveAttribute("src", MASCOT);
  await expect.poll(() => drawn(".wl-welcome img")).toBe(true);
  await expect(form.getByText("The image at the address is not shown in this preview.")).toBeHidden();
  await form.locator('.sf-panel[data-section="images"]').screenshot({ path: info.outputPath("console-pictures.png") });
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(theme).toMatchObject({ headerIconUrl: MARK, messageIconUrl: MARK, welcomeImageUrl: MASCOT });

  // Saved without welcomeStyle, as before 1.0.50, with a welcome picture: hero, the start screen of 1.0.49 with the
  // header's image and the picture above the greeting.
  const older = await theme();
  delete older.welcomeStyle;
  expect((await request.patch(`/v1/admin/widgets/${w.id}`, { headers, data: { theme: older } })).status()).toBe(200);
  expect((await theme()).welcomeStyle).toBe("hero");
  await page.goto(`/demo?widget=${w.id}`);
  await page.locator(".ga-launcher").click();
  const loaded = (sel) => page.locator(sel).first().evaluate((img) => img.complete && img.naturalWidth > 0);
  await expect(page.locator(".ga-avatar.ga-avatar-own img")).toHaveAttribute("src", MARK);
  await expect(page.locator(".ga-welcome > .ga-hello > img.ga-welcome-img")).toHaveAttribute("src", MASCOT);
  await expect(page.locator(".ga-greet")).toHaveCount(0);
  await expect.poll(() => loaded(".ga-welcome-img")).toBe(true);
  // After the panel's open scale transition (160ms): 56px high, at the start of the greeting's line, the greeting beside
  // it (1.0.54; above it, up to 96px, until 1.0.53).
  await expect
    .poll(async () => {
      const [img, h2] = [await page.locator(".ga-welcome-img").boundingBox(), await page.locator(".ga-welcome h2").boundingBox()];
      return Math.round(img.height) === 56 && h2.x >= img.x + img.width && h2.y < img.y + img.height;
    })
    .toBe(true);

  // welcomeStyle bubble (1.0.50), an empty chat as a conversation: the image beside the greeting, no picture above it;
  // the one beside the answer.
  expect((await request.patch(`/v1/admin/widgets/${w.id}`, { headers, data: { theme: { ...(await theme()), welcomeStyle: "bubble" } } })).status()).toBe(200);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/demo?widget=${w.id}`);
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-greet.ga-with-icon > img.ga-msg-icon")).toHaveAttribute("src", MARK);
  await expect(page.locator(".ga-welcome-img")).toHaveCount(0);
  await page.locator(".ga-suggestion").first().click();
  const icon = page.locator(".ga-msg-assistant.ga-with-icon > img.ga-msg-icon").first();
  await expect(icon).toHaveAttribute("src", MARK);
  await expect.poll(() => loaded(".ga-msg-assistant .ga-msg-icon")).toBe(true);
  // The answer starts after the picture, which sits at its top. Measured once the answer is complete (its row of actions
  // is there), both in one step: while an answer comes in, each part draws the message again with a new text box, so a
  // box found a moment earlier can be gone by the time it is measured.
  await expect(page.locator(".ga-msg-assistant.ga-with-icon > .ga-actions").first()).toBeVisible();
  const boxes = (m) => [m.querySelector(":scope > .ga-msg-icon"), m.querySelector(":scope > .ga-content")].map((el) => el.getBoundingClientRect().toJSON());
  const [pic, text] = await page.locator(".ga-msg-assistant.ga-with-icon").first().evaluate(boxes);
  expect(pic.width).toBe(28);
  expect(text.x).toBeGreaterThanOrEqual(pic.x + pic.width);

  // Emptied in the console: left out of the saved theme.
  await page.goto("/admin/");
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Pictures e2e" }).getByRole("button", { name: "Edit" }).click();
  const again = page.locator("dialog[open]").last();
  await openCategory(page, "Appearance");
  await again.locator('[name="theme.welcomeStyle"]').selectOption("hero");
  await openCategory(page, "Images");
  for (const label of ["Header image (optional)", "Image beside the answers (optional)", "Picture in the welcome message (optional)"]) await again.getByLabel(label).fill("");
  await again.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => Object.keys(await theme()).filter((k) => ["headerIconUrl", "messageIconUrl", "welcomeImageUrl"].includes(k))).toEqual([]);
});

test("the preview draws a picture on the console's own server or an https site, and a frame for any other or one that fails", async ({ page, request, baseURL }) => {
  await town.widget(request, {}, { name: "Pictures own e2e" });
  // The console loads images from itself and from https sites, nothing else (1.0.55).
  const csp = (await request.get("/admin/")).headers()["content-security-policy"];
  expect(csp).toContain("img-src 'self' data: blob: https:;");
  expect(csp).toContain("connect-src 'self';");
  // Its icon is on its own server; a missing one fails to load.
  const own = new URL("/admin/icon.svg", baseURL).href;
  const missing = new URL("/admin/no-such-picture.svg", baseURL).href;
  allowConsoleError(page, /status of 404 .*no-such-picture/);
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Pictures own e2e" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]").last();
  const preview = form.locator(".wl");
  const caption = form.getByText("The image at the address is not shown in this preview.");
  const drawn = (sel) => preview.locator(sel).evaluate((img) => img.complete && img.naturalWidth > 0);
  await openCategory(page, "Appearance");
  await form.locator('[name="theme.welcomeStyle"]').selectOption("hero");
  await openCategory(page, "Images");
  // On the console's own server: the picture itself, with nothing to say about it.
  await form.getByLabel("Header image (optional)").fill(own);
  await expect(preview.locator(".wl-avatar.own img")).toHaveAttribute("src", own);
  await expect.poll(() => drawn(".wl-avatar.own img")).toBe(true);
  await expect(caption).toBeHidden();
  // On a site without https: the frame, and the line that says why.
  await form.getByLabel("Image beside the answers (optional)").fill(MARK.replace("https:", "http:"));
  await expect(preview.locator(".wl-answer-icon svg")).toBeVisible();
  await expect(preview.locator(".wl-answer-icon img")).toHaveCount(0);
  await expect(caption).toBeVisible();
  await form.getByLabel("Image beside the answers (optional)").fill("");
  await expect(caption).toBeHidden();
  // On the console's server but not there: the frame once it fails, and the line.
  await form.getByLabel("Picture in the welcome message (optional)").fill(missing);
  await expect(preview.locator(".wl-welcome svg")).toBeVisible();
  await expect(preview.locator(".wl-welcome img")).toHaveCount(0);
  await expect(caption).toBeVisible();
});
