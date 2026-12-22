import { allowConsoleError, answeringAssistant, expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

// The theme's pictures of 1.0.49 (the header's image, the image beside the answers, the picture above the greeting):
// set in the console's widget form, whose preview shows each where it goes, saved, and drawn by the widget on the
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

/** The preview's frame of a picture at `src` (/admin/preview-picture). */
const frameOf = (page, src) => page.frames().find((f) => f.url().includes("/admin/preview-picture?") && new URL(f.url()).searchParams.get("src") === src);
/** Whether a frame's picture loaded (`drawn`) or failed. */
const inFrame = (page, src) =>
  frameOf(page, src)
    ?.evaluate(() => {
      const img = document.querySelector("img");
      return { drawn: img.complete && img.naturalWidth > 0, failed: img.complete && img.naturalWidth === 0 };
    })
    .catch((err) => err.message);

/**
 * How many pixels of a colour (within a margin) a screenshot of `locator` holds, counted in the console's page (which
 * may load data: images), as the frame's document is drawn on screen.
 */
async function pixels(page, locator, [r, g, b]) {
  const shot = (await locator.screenshot()).toString("base64");
  return page.evaluate(
    async ([png, [r, g, b]]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [img.width, img.height];
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) < 24 && Math.abs(d[i + 1] - g) < 24 && Math.abs(d[i + 2] - b) < 24) n++;
      return n;
    },
    [shot, [r, g, b]],
  );
}

/**
 * The pictures, served at https://images.example.test/, a second origin (the demo page allows images from https sites;
 * the console's preview frames them). Interception reaches the requests of the preview's frames too.
 */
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
  // Each picture the preview's frames load from the other site, and the frames' own answers.
  const loadedInFrame = new Set();
  page.on("requestfinished", (req) => {
    if (req.url().startsWith("https://images.example.test/") && req.frame().url().includes("/admin/preview-picture?")) loadedInFrame.add(req.url());
  });
  const frameAnswers = [];
  page.on("response", (r) => {
    if (r.url().includes("/admin/preview-picture?")) frameAnswers.push(r.status());
  });
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Pictures e2e" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]").last();
  const preview = form.locator(".wl");
  // A frame's picture and caption (its address's query), and its size on the page.
  const framed = async (sel) => Object.fromEntries(new URLSearchParams((await preview.locator(`${sel} iframe`).getAttribute("src")).split("?")[1]));
  const size = async (sel) => {
    const box = await preview.locator(`${sel} iframe`).boundingBox();
    return [Math.round(box.width), Math.round(box.height)];
  };
  await expect(preview.locator(".wl-avatar.own")).toHaveCount(0);
  // The start of the conversation, without the welcome page's picture.
  await expect(preview.locator(".wl-chat .wl-bubble")).not.toHaveCount(0);
  await expect(preview.locator(".wl-welcome")).toHaveCount(0);
  // The welcome picture belongs to the welcome page.
  await openCategory(page, "Appearance");
  await form.locator('[name="theme.welcomeStyle"]').selectOption("hero");
  await openCategory(page, "Images");
  // Pictures on an https site show in the preview as the widget shows them on the site, each in a frame of its own that
  // loads it from its site (1.0.55): the console's own rule still loads only its own images.
  await form.getByLabel("Header image (optional)").fill(MARK);
  await expect(preview.locator(".wl-avatar.own iframe")).toHaveAttribute("sandbox", "");
  expect(await framed(".wl-avatar.own")).toMatchObject({ src: MARK, caption: "Header image" });
  expect(await size(".wl-avatar.own")).toEqual([34, 34]);
  await form.getByLabel("Image beside the answers (optional)").fill(MARK);
  expect(await framed(".wl-answer-icon")).toMatchObject({ src: MARK, caption: "Image beside the answers" });
  expect(await size(".wl-answer-icon")).toEqual([28, 28]);
  await form.getByLabel("Picture in the welcome message (optional)").fill(MASCOT);
  expect(await framed(".wl-welcome")).toMatchObject({ src: MASCOT, caption: "Picture in the welcome message" });
  expect((await size(".wl-welcome"))[1]).toBe(48);
  await expect(preview.locator(".wl-avatar.own svg, .wl-answer-icon svg, .wl-welcome svg")).toHaveCount(0);
  await expect(form.getByText("The image at the address is not shown in this preview.")).toBeHidden();
  // Each frame was let in (a frame of this page: Fetch Metadata) and loaded its picture from the other site.
  await preview.scrollIntoViewIfNeeded();
  await expect.poll(() => [...loadedInFrame].sort()).toEqual([MARK, MASCOT]);
  expect(frameAnswers.length).toBeGreaterThan(0);
  expect(frameAnswers.every((status) => status === 200)).toBe(true);
  // Drawn in its frame, on screen: the discs' colours fill the slots, no picture frame shows.
  await expect.poll(async () => (await inFrame(page, MASCOT))?.drawn).toBe(true);
  expect(await inFrame(page, MARK)).toMatchObject({ drawn: true });
  expect(await pixels(page, preview.locator(".wl-welcome iframe"), [0x5d, 0xc1, 0x98])).toBeGreaterThan(1000);
  expect(await pixels(page, preview.locator(".wl-avatar.own iframe"), [0x11, 0x67, 0x77])).toBeGreaterThan(500);
  expect(await pixels(page, preview.locator(".wl-welcome iframe"), [0x8a, 0x8f, 0x98])).toBe(0);
  await preview.screenshot({ path: info.outputPath("console-preview-framed.png") });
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

test("the preview draws a picture on the console's own server or framed from an https site, and a picture frame for any other or one that fails", async ({ page, request, baseURL }, info) => {
  await town.widget(request, {}, { name: "Pictures own e2e" });
  // The console loads only its own images (img-src 'self'): its icon is one; a missing one fails to load.
  const csp = (await request.get("/admin/")).headers()["content-security-policy"];
  expect(csp).toContain("img-src 'self' data: blob:;");
  const own = new URL("/admin/icon.svg", baseURL).href;
  const missing = new URL("/admin/no-such-picture.svg", baseURL).href;
  allowConsoleError(page, /status of 404 .*no-such-picture/);
  await pictures(page);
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
  // On a site without https: the picture frame, and the line that says why.
  await form.getByLabel("Image beside the answers (optional)").fill(MARK.replace("https:", "http:"));
  await expect(preview.locator(".wl-answer-icon svg")).toBeVisible();
  await expect(preview.locator(".wl-answer-icon img, .wl-answer-icon iframe")).toHaveCount(0);
  await expect(caption).toBeVisible();
  await form.getByLabel("Image beside the answers (optional)").fill("");
  await expect(caption).toBeHidden();
  // An address being typed is framed only once typing stops: no site is asked for a picture at half an address.
  const asked = [];
  page.on("request", (req) => {
    if (req.url().includes("/admin/preview-picture?")) asked.push(new URL(req.url()).searchParams.get("src"));
  });
  const typed = "https://images.example.test/typed.svg";
  await form.getByLabel("Header image (optional)").fill("");
  await form.getByLabel("Header image (optional)").pressSequentially(typed, { delay: 40 });
  await expect(preview.locator(".wl-avatar.own iframe")).toHaveCount(1);
  expect([...new Set(asked)]).toEqual([typed]);
  await expect(caption).toBeHidden();
  // On the console's server but not there: the frame once it fails, and the line.
  await form.getByLabel("Picture in the welcome message (optional)").fill(missing);
  await expect(preview.locator(".wl-welcome svg")).toBeVisible();
  await expect(preview.locator(".wl-welcome img")).toHaveCount(0);
  await expect(caption).toBeVisible();
  // On an https site but not there: its frame shows the picture frame and the caption in its place.
  const gone = "https://images.example.test/missing.svg";
  allowConsoleError(page, /status of 404 .*missing\.svg/);
  await page.route(gone, (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "missing" }));
  await form.getByLabel("Picture in the welcome message (optional)").fill(gone);
  await expect(preview.locator(".wl-welcome iframe")).toHaveCount(1);
  await preview.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await inFrame(page, gone))?.failed).toBe(true);
  // In the picture's place, the picture frame and the caption, in their grey.
  await expect.poll(() => pixels(page, preview.locator(".wl-welcome iframe"), [0x8a, 0x8f, 0x98])).toBeGreaterThan(20);
  await preview.locator(".wl-welcome iframe").screenshot({ path: info.outputPath("console-frame-missing.png") });
  // The frame's address itself, visited: refused, so it cannot show any picture under the product's address.
  allowConsoleError(page, /status of 400/);
  const frameSrc = `/admin/preview-picture?${new URLSearchParams({ src: MARK, caption: "Icon" })}`;
  const visit = await page.goto(frameSrc);
  expect(visit.status()).toBe(400);
  expect(await visit.text()).not.toContain("images.example.test");
});
