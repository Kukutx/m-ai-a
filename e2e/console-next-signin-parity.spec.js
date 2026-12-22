// One sign-in design in both consoles (1.0.56): the classic console's page (/admin/) and the new console's (/console/)
// are drawn with the same settings, and the parts of the page stand in the same place, with the same size, text and
// look. Sign-in, code and recovery code step; from a 1366x768 window to a 2576x1300 one and a 390 px phone; light and
// dark; with the installation's mark, picture and background, and with none. No picture is compared: a part is read by
// its box and its computed style. The panel beside the form: one even tint, as tall as the form's card, the picture
// centred in it and large; a background shows only without a picture. And once settled, nothing moves by itself.
// SIGN_IN_SHOTS=<folder>: also saves both pages of each case, to look at side by side.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./helpers.js";

const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
const PICTURES = {
  "mark.svg": svg(80, 80, '<circle cx="40" cy="40" r="38" fill="#116777"/><path d="M22 52l12-26 12 18 12-10" fill="none" stroke="#fff" stroke-width="6"/>'),
  "mascot.svg": svg(320, 380, '<ellipse cx="160" cy="220" rx="110" ry="130" fill="#f2c14e"/><circle cx="125" cy="170" r="12" fill="#222"/><circle cx="195" cy="170" r="12" fill="#222"/><path d="M120 230q40 40 80 0" fill="none" stroke="#222" stroke-width="8"/>'),
  "background.svg": svg(1600, 1200, '<rect width="1600" height="1200" fill="#dfeef3"/><path d="M0 900 400 500 800 850 1200 450 1600 800V1200H0Z" fill="#7fb7c7"/><path d="M0 1050 500 750 1000 1000 1600 700V1200H0Z" fill="#3f8a9f"/>'),
  "service.svg": svg(240, 60, '<rect width="240" height="60" rx="6" fill="#0b4f6c"/>'),
  "maker.svg": svg(300, 40, '<rect width="300" height="40" fill="#444"/>'),
};
const PAGE = {
  title: "Gestisci l'assistente digitale", text: "Accedi per configurare l'assistente e seguirne il lavoro.",
  logo: "/parity/mark.svg", logoName: "Assistente", mascot: "/parity/mascot.svg", background: "/parity/background.svg",
  serviceText: "Un servizio di esempio per la prova", serviceLogo: "/parity/service.svg",
  poweredByName: "Esempio", poweredByLogo: "/parity/maker.svg", language: "it", texts: {},
};
const NONE = Object.fromEntries(Object.keys(PAGE).map((k) => [k, null]));

const EMAIL = "anna.rossi@example.org";

/**
 * A part's place in each console. `text` false: its words are compared in its parts, or are written differently on
 * purpose (the language menu). `ink`: a link is compared by its words' box, since the new console gives it a taller
 * area to press around the same words.
 */
const COMMON = {
  mark: [".login-logo img", ".signin-mark img"],
  name: [".login-logo-name", ".signin-mark-name"],
  eyebrow: [".login-eyebrow", ".signin-eyebrow"],
  title: [".login-title", ".signin-title"],
  lead: [".login-lead", ".signin-lead"],
  service: [".login-service", ".signin-service"],
  card: [".login-panel", ".signin-form", { text: false }],
  heading: ["#login-step", ".signin-step"],
  sub: [".login-card > .login-sub", ".signin-sub"],
  foot: [".login-foot", ".signin-foot", { text: false }],
  powered: [".login-powered", ".signin-powered"],
  language: [".login-lang", '.signin-foot-row [data-variant="field"]', { text: false }],
  panel: [".login-mascot", ".signin-panel"],
  picture: [".login-mascot img", ".signin-panel img"],
};
const STEPS = {
  "sign-in": {
    ...COMMON,
    email: ['.login-card input[name="email"]', "#signin-email"],
    password: ['.login-card input[name="password"]', "#signin-password"],
    show: [".login-reveal", '.signin-body [data-slot="input-group-button"]'],
    forgot: [".login-forgot button", ".signin-forgot button", { ink: true }],
    submit: ['.login-card form.signin-form button[type="submit"]', '.signin-body form button[type="submit"]'],
    others: [".other-ways > summary", ".signin-other > summary"],
  },
  code: {
    ...COMMON,
    back: [".login-back", ".signin-back button", { ink: true }],
    account: [".login-account", ".signin-account"],
    code: ['.login-card input[name="code"]', '.signin-body input[name="code"]'],
    submit: ['.login-card form button[type="submit"]', '.signin-body form button[type="submit"]'],
    recovery: [".login-links button", "[data-other-code] button", { ink: true }],
  },
};
STEPS.recovery = { ...STEPS.code, code: ['.login-card input[name="recovery"]', '.signin-body input[name="recovery-code"]'] };

/** The column beside the form is a panel from this window width; below it the picture stands under the texts. */
const PANEL_FROM = 1181;

/** Within so many px: two renderings of one design round a line's height or a border differently, by no more than this. */
const NEAR = 3;

const SIZES = {
  1366: { viewport: { width: 1366, height: 768 } },
  1526: { viewport: { width: 1526, height: 780 } },
  1920: { viewport: { width: 1920, height: 1080 } },
  2576: { viewport: { width: 2576, height: 1300 } },
  390: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

/** The theme as the server writes it on the classic console's page (tokens.js THEME_ATTRIBUTE); none for the default. */
const withTheme = (html, theme) => (theme === "m-ai-a" ? html : html.replace(/<html\b/, `<html data-console-theme="${theme}"`));

/** Opens one console's sign-in with the given look, and goes to the step. */
async function open(browser, consolePath, { size, scheme, theme, look, step, baseURL }) {
  const context = await browser.newContext({ ...SIZES[size], baseURL, colorScheme: scheme, locale: "it-IT" });
  const page = await context.newPage();
  await page.route("**/parity/*.svg", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: PICTURES[new URL(route.request().url()).pathname.split("/").pop()] }));
  await page.route("**/admin/", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: withTheme(await res.text(), theme) });
  });
  await page.route("**/auth/brand", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), page: look, theme, language: "it", supportContact: null } });
  });
  await page.route("**/auth/methods", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), sso: { enabled: false, tenantRequired: false }, password: { enabled: true, forgotPassword: true }, keyFirst: false } });
  });
  // The right password, answered here: the code step needs no account.
  await page.route("**/auth/password", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ next: "second-factor", pending: "parity", methods: ["totp", "recovery"], expiresIn: 300 }) }));
  await page.goto(consolePath);
  const [email, password] = consolePath === "/admin/" ? [page.locator('.login-card input[name="email"]'), page.locator('.login-card input[name="password"]')] : [page.locator("#signin-email"), page.locator("#signin-password")];
  await expect(email).toBeVisible();
  if (step !== "sign-in") {
    await email.fill(EMAIL);
    await password.fill("a quiet bookshelf in the corner");
    await password.press("Enter");
    await expect(page.locator('input[name="code"]')).toBeVisible();
    if (step === "recovery") await page.getByRole("button", { name: "Usa un codice di recupero" }).click();
  }
  // Fonts and pictures in place, and no ring on the focused field, which each console draws after its own time.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.decode().catch(() => undefined)));
    document.activeElement?.blur();
  });
  await page.waitForTimeout(300);
  return { page, context };
}

/** Each part's box, text and look, null where the page does not show it. */
const read = (page, parts, which) =>
  page.evaluate(
    ([parts, which]) =>
      Object.fromEntries(
        Object.entries(parts).map(([part, places]) => {
          const el = document.querySelector(places[which]);
          // The words' own box: from the first letter to the last, whatever holds them.
          const words = [];
          if (el && places[2]?.ink) for (let w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim()) words.push(n);
          const range = document.createRange();
          if (words.length) {
            range.setStart(words[0], 0);
            range.setEnd(words.at(-1), words.at(-1).length);
          }
          const box = words.length ? range.getBoundingClientRect() : el?.getBoundingClientRect();
          if (!el || !box.width || !box.height || getComputedStyle(el).visibility === "hidden") return [part, null];
          const s = getComputedStyle(el);
          return [
            part,
            {
              box: { x: box.x, y: box.y + scrollY, width: box.width, height: box.height },
              text: places[2]?.text === false ? null : (el.textContent ?? "").replace(/\s+/g, " ").trim(),
              look: { size: s.fontSize, weight: s.fontWeight, family: s.fontFamily.split(",")[0].replace(/["']/g, ""), ...(el.matches("input") ? { color: s.color } : {}) },
              field: el.matches("input"),
            },
          ];
        }),
      ),
    [parts, which],
  );

/**
 * The page's own surface, the main button's and the panel's: no picture behind the page, no gradient on the button. The
 * panel's colour, any picture in its background, and what fills it when there is no picture on it (its ::before).
 */
const surfaces = (page, submit, panel) =>
  page.evaluate(
    ([submit, panel]) => {
      const image = (el) => getComputedStyle(el).backgroundImage;
      const main = document.querySelector("main");
      const p = document.querySelector(panel);
      const fill = p && getComputedStyle(p, "::before");
      return {
        page: [image(document.documentElement), image(document.body), image(main)],
        button: image(document.querySelector(submit)),
        panel: p && {
          color: getComputedStyle(p).backgroundColor,
          image: image(p),
          fill: fill.content === "none" ? "none" : [fill.backgroundImage.replace(/^.*\/parity\//, "").replace(/["')]/g, ""), fill.opacity, fill.filter].join(" "),
        },
      };
    },
    [submit, panel],
  );

/** Where each part is, for a page that must stand still. */
const places = (page, parts, which) => read(page, parts, which).then((all) => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v && Object.values(v.box).map((n) => Math.round(n))])));

/** What differs between the two pages, in words: empty when they are one design. */
function differences(classic, next) {
  const out = [];
  for (const [part, a] of Object.entries(classic)) {
    const b = next[part];
    if (!a || !b) {
      if (a || b) out.push(`${part}: only in ${a ? "/admin/" : "/console/"}`);
      continue;
    }
    for (const k of ["x", "y", "width", "height"]) {
      const d = b.box[k] - a.box[k];
      if (Math.abs(d) > NEAR) out.push(`${part}: ${k} ${a.box[k].toFixed(1)} in /admin/, ${b.box[k].toFixed(1)} in /console/`);
    }
    if (a.text !== null && a.text !== b.text) out.push(`${part}: "${a.text}" in /admin/, "${b.text}" in /console/`);
    if (a.text !== null && (a.text !== "" || a.field) && JSON.stringify(a.look) !== JSON.stringify(b.look)) out.push(`${part}: ${JSON.stringify(a.look)} in /admin/, ${JSON.stringify(b.look)} in /console/`);
  }
  return out;
}

const CASES = [];
for (const theme of ["m-ai-a", "institutional"])
  for (const size of [1366, 1920, 390])
    for (const scheme of ["light", "dark"]) CASES.push({ name: `${theme}, ${size} px, ${scheme}`, theme, size, scheme, look: PAGE });
for (const size of [1526, 2576]) CASES.push({ name: `m-ai-a, ${size} px, light`, theme: "m-ai-a", size, scheme: "light", look: PAGE });
CASES.push({ name: "without the installation's images, 1366 px, light", theme: "m-ai-a", size: 1366, scheme: "light", look: NONE });
for (const scheme of ["light", "dark"]) CASES.push({ name: `with a background and no picture, 1366 px, ${scheme}`, theme: "m-ai-a", size: 1366, scheme, look: { ...PAGE, mascot: null } });

for (const { name, ...shown } of CASES) {
  test(`the two sign-ins are one design: ${name}`, async ({ browser, baseURL }) => {
    test.setTimeout(60_000);
    for (const [step, parts] of Object.entries(STEPS)) {
      const both = [];
      for (const [which, path] of ["/admin/", "/console/"].entries()) {
        const { page, context } = await open(browser, path, { ...shown, step, baseURL });
        both.push({ parts: await read(page, parts, which), surfaces: await surfaces(page, parts.submit[which], parts.panel[which]) });
        if (process.env.SIGN_IN_SHOTS) {
          mkdirSync(process.env.SIGN_IN_SHOTS, { recursive: true });
          const kind = shown.look === PAGE ? "" : shown.look === NONE ? "-no-images" : "-no-picture";
          await page.screenshot({ path: join(process.env.SIGN_IN_SHOTS, `${shown.theme}${kind}-${step}-${shown.size}-${shown.scheme}-${which ? "console" : "admin"}.png`) });
        }
        await context.close();
      }
      const [classic, next] = both;
      // Enough of the page was found to compare: a renamed class does not make this pass.
      const missing = Object.entries(classic.parts).filter(([, v]) => !v).map(([k]) => k);
      const mayBeMissing = new Set([...(shown.look === PAGE ? [] : ["mark", "name", "eyebrow", "service", "powered", "panel", "picture"]), ...(shown.size === 390 ? ["lead", "service"] : [])]);
      expect(missing.filter((p) => !mayBeMissing.has(p)), `${step}: parts of /admin/ not found`).toEqual([]);
      expect.soft(differences(classic.parts, next.parts), step).toEqual([]);
      for (const { surfaces: s } of both) {
        expect.soft(s.page, `${step}: no picture behind the page`).toEqual(["none", "none", "none"]);
        expect.soft(s.button, `${step}: no gradient on the main button`).toBe("none");
      }
      expect.soft(next.surfaces.panel, `${step}: the panel's look`).toEqual(classic.surfaces.panel);
      if (SIZES[shown.size].viewport.width < PANEL_FROM || shown.look === NONE) continue;
      for (const [console, { parts: p, surfaces: s }] of [["/admin/", classic], ["/console/", next]]) {
        const panel = p.panel.box;
        const card = p.card.box;
        expect.soft([panel.y, panel.height].map(Math.round), `${step}, ${console}: the panel is as tall as the form's card`).toEqual([card.y, card.height].map(Math.round));
        if (!shown.look.mascot) {
          expect.soft(s.panel.fill, `${step}, ${console}: the background fills the panel`).toContain("background.svg");
          continue;
        }
        expect.soft([s.panel.image, s.panel.fill], `${step}, ${console}: one even tint, nothing behind the picture`).toEqual(["none", "none"]);
        const picture = p.picture.box;
        const middle = (b) => [b.x + b.width / 2, b.y + b.height / 2].map(Math.round);
        expect.soft(middle(picture), `${step}, ${console}: the picture is centred`).toEqual(middle(panel));
        expect.soft(picture.width / panel.width, `${step}, ${console}: the picture fills most of the panel`).toBeGreaterThan(0.75);
      }
    }
  });
}

for (const [which, path] of ["/admin/", "/console/"].entries()) {
  test(`once settled, nothing on ${path} moves by itself, also while the window changes its width`, async ({ browser, baseURL }) => {
    const parts = STEPS["sign-in"];
    const { page, context } = await open(browser, path, { size: 1920, scheme: "light", theme: "m-ai-a", look: PAGE, step: "sign-in", baseURL });
    for (const width of [1920, 1500, 1190, 1180, 1000, 780, 700, 390, 1200, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      // One frame for the new width, then the page must stand still.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const first = await places(page, parts, which);
      await page.waitForTimeout(width === 1920 ? 3_000 : 400);
      expect(await places(page, parts, which), `${width} px`).toEqual(first);
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length), `${width} px: running animations`).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} px: sideways`).toBe(0);
    }
    await context.close();
  });
}
