// One sign-in design in both consoles (1.0.57): the classic console's page (/admin/) and the new console's (/console/)
// are drawn with the same settings, and the parts of the page stand in the same place, with the same size, text, colour
// and corners. Sign-in, code and recovery code step; from a 1366x768 window to a 2576x1300 one and a 390 px phone; light
// and dark; with the installation's mark, picture and background, and with none. Then every other step in a few of these
// windows: a wrong password, a wrong code, the last try, too many wrong codes, the first set-up of the authenticator app
// with its recovery codes, a forgotten password; fields left empty, an address that is not one, a server that is busy or
// away, the choice of the organization, single sign-on, the admin key. Every field is read with its name, its icon, the
// line under it and what is said when it is wrong. No picture is compared: a part is read by its box and its computed
// style. The panel beside the form: one even tint, as tall as the form's card, the picture
// centred in it and large; a background shows only without a picture. And once settled, nothing moves by itself.
// SIGN_IN_SHOTS=<folder>: also saves both pages of each case, to look at side by side.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./helpers.js";
import { moving, movingWhilePressed } from "./still.js";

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
const RECOVERY_CODES = ["7KQ4-M2XD-9PRT", "3WCH-H6NB-Z8FJ", "D3VS-Q5MY-X2GM", "K7TP-R8CW-N4HE", "B5JM-T9QA-F4YW", "W6RD-M7EZ-C3KS", "S9HP-V2NB-G8XQ", "P4TZ-J6KM-A3VR", "E8YN-Q2WD-H5CB", "Z7GF-X3RT-M9KP"];
/** Not a working QR code: its shape. */
const QR = svg(29, 29, '<path d="M2 2h7v7H2zM20 2h7v7h-7zM2 20h7v7H2zM12 4h3v3h-3zM12 12h6v3h-6zM20 13h3v6h-3zM13 20h4v5h-4zM21 22h5v3h-5z"/>');
/** The steps after a right password on an account without a second factor. */
const SET_UP = ["set-up", "app", "app-wrong-code", "recovery-codes"];

/**
 * A part's place in each console. `text` false: its words are compared in its parts, or are written differently on
 * purpose (the language menu). `ink`: a link is compared by its words' box, since the new console gives it a taller
 * area to press around the same words. `first`: only its first words, in their own style. `box`: only where it stands
 * and how large it is (a control each console draws its own way). `begins`: its line begins with the same sentence, and
 * goes on with what is true in each.
 */
const COMMON = {
  product: [".login-intro > .brand:not(.login-logo) > .mark", ".signin-product > :first-child", { text: false }],
  productName: [".login-intro > .brand:not(.login-logo) > .brand-text", ".signin-product > div", { ink: true, first: true }],
  productSubtitle: [".login-intro > .brand:not(.login-logo) small", ".signin-product > div > :last-child", { ink: true }],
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
  language: [".login-lang select", '.signin-foot-row [data-variant="field"]', { text: false }],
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
    who: [".login-account strong", ".signin-account strong"],
    another: [".login-account button", ".signin-account button", { ink: true }],
    code: ['.login-card input[name="code"]', '.signin-body input[name="code"]'],
    submit: ['.login-card form button[type="submit"]', '.signin-body form button[type="submit"]'],
    recovery: [".login-links button", "[data-other-code] button", { ink: true }],
  },
};
const MESSAGE = { message: [".login-card .notice", '.signin-card [data-slot="alert"]'] };
/** A step's main button outside a form, and its second one. */
const MAIN = [".login-card > .btn.primary, .login-card > div > .btn.primary", '.signin-body > [data-slot="button"][data-variant="flat"]'];
const { sub: _lead, ...TITLED } = COMMON;
const APP = {
  ...TITLED,
  back: STEPS.code.back,
  lead2: [".totp-setup > p", ".signin-sub"],
  qr: [".totp-setup .qr", ".signin-qr"],
  key: [".totp-setup .key", ".signin-key"],
  copy: [".totp-setup > .row > .btn", '.signin-row > [data-slot="button"]'],
  code: STEPS.code.code,
  submit: STEPS.code.submit,
};
/** The steps beyond the everyday ones, each reached as a person does, the server's answers written here. */
const MORE = {
  "wrong-password": { ...STEPS["sign-in"], ...MESSAGE },
  "wrong-code": { ...STEPS.code, ...MESSAGE },
  "last-try": { ...STEPS.code, ...MESSAGE },
  "too-many-codes": { ...COMMON, ...MESSAGE, account: STEPS.code.account, code: STEPS.code.code, submit: MAIN },
  "set-up": {
    ...COMMON,
    ...MESSAGE,
    back: STEPS.code.back,
    submit: MAIN,
    hint: [".login-card > p.small", ".signin-hint"],
    later: [".login-card > .btn.ghost", '.signin-body > [data-variant="ghost"]'],
  },
  app: APP,
  "app-wrong-code": { ...APP, ...MESSAGE },
  "recovery-codes": {
    ...TITLED,
    lead2: [".recovery-codes > p", ".signin-sub"],
    codes: [".recovery-codes > ol", ".signin-codes"],
    copy: [".recovery-codes .btn:nth-child(1)", '.signin-row > [data-slot="button"]:nth-child(1)'],
    print: [".recovery-codes .btn:nth-child(3)", '.signin-row > [data-slot="button"]:nth-child(3)'],
    saved: [".recovery-codes label.check", ".signin-saved"],
    submit: MAIN,
  },
  forgot: { ...COMMON, back: STEPS.code.back, email: ['.login-card input[name="email"]', "#forgot-email"], submit: STEPS.code.submit },
  "link-sent": { ...COMMON, ...MESSAGE, back: STEPS.code.back, again: [".login-card > .btn.block", '.signin-body > [data-slot="button"]'] },
};
/** The admin key's own field; the classic console keeps the key in the tab, the new one does not: each says which. */
const KEY = { key: ['.login-card input[name="adminKey"]', "#signin-key", { begins: true }], keySubmit: ['.login-card form:has(input[name="adminKey"]) button[type="submit"]', 'form:has(#signin-key) button[type="submit"]'] };
const KEY_MESSAGE = { message: ['form:has(input[name="adminKey"]) .notice', 'form:has(#signin-key) [data-slot="alert"]'] };
const { submit: _submit, email: _email, password: _password, show: _show, forgot: _forgot, sub: _sub, ...KEY_PAGE } = STEPS["sign-in"];
/** What a person meets in the first step besides the everyday way in. */
const FIRST = {
  "empty-fields": STEPS["sign-in"],
  "not-an-address": STEPS["sign-in"],
  busy: { ...STEPS["sign-in"], ...MESSAGE, details: [".login-card .notice summary", '.signin-card [data-slot="alert"] summary', { ink: true, before: true, near: 6 }] },
  away: { ...STEPS["sign-in"], ...MESSAGE },
  "choose-organization": {
    ...STEPS["sign-in"],
    ...MESSAGE,
    organization: [".org-choice > legend", "#signin-tenant-name", { ink: true }],
    one: [".org-choice > label:nth-of-type(1)", '.signin-body [role="radiogroup"] > :nth-child(1)', { text: false }],
    oneName: [".org-choice > label:nth-of-type(1) span", '.signin-body [role="radiogroup"] > :nth-child(1) label', { ink: true }],
    oneDot: [".org-choice > label:nth-of-type(1) input", '.signin-body [role="radiogroup"] > :nth-child(1) [role="radio"]', { box: true }],
    two: [".org-choice > label:nth-of-type(2)", '.signin-body [role="radiogroup"] > :nth-child(2)', { text: false }],
  },
  "write-organization": { ...STEPS["sign-in"], ...MESSAGE, tenant: ['.login-card form.signin-form input[name="tenant"]', "#signin-tenant"] },
  sso: {
    ...STEPS["sign-in"],
    or: [".login .or", ".signin-or", { before: true }],
    tenant: ['.login-card form:not(.signin-form) input[name="tenant"]', "#signin-sso-tenant"],
    ssoSubmit: ['.login-card form:not(.signin-form) button[type="submit"]', 'form:has(#signin-sso-tenant) button[type="submit"]'],
  },
  key: { ...STEPS["sign-in"], ...KEY, otherWays: [".other-ways-key svg", ".signin-other-icon svg"] },
  "no-key": { ...STEPS["sign-in"], ...KEY, ...KEY_MESSAGE },
  "wrong-key": { ...STEPS["sign-in"], ...KEY, ...KEY_MESSAGE },
  "key-first": { ...KEY_PAGE, ...KEY, ...MESSAGE },
};
/** An account's passkey: under the app's code, refused there, and as the first way where there is no app. */
const PASSKEY = {
  passkey: { ...STEPS.code, passkey: ['.login-card form > button[type="button"].btn', "#signin-passkey"] },
  "passkey-refused": { ...STEPS.code, ...MESSAGE, passkey: ['.login-card form > button[type="button"].btn', "#signin-passkey"] },
  "passkey-first": { ...COMMON, back: STEPS.code.back, account: STEPS.code.account, who: STEPS.code.who, passkey: ['.login-card form > button[type="button"].btn', "#signin-passkey"], recovery: STEPS.code.recovery },
};
STEPS.recovery = { ...STEPS.code, code: ['.login-card input[name="recovery"]', '.signin-body input[name="recovery-code"]'] };

/** What a page with the installation's own mark does not show, and one without any image of the installation. */
const PRODUCT = ["product", "productName", "productSubtitle"];
const INSTALLATION = ["mark", "name", "eyebrow", "service", "powered", "panel", "picture"];

/** The column beside the form is a panel from this window width; below it the picture stands under the texts. */
const PANEL_FROM = 1181;

/** Within so many px: two renderings of one design round a line's height or a border differently, by no more than this. */
const NEAR = 3;
/** How far the page goes past its own width: the window without the room both keep for the scroll bar. */
const sideways = (page) => page.evaluate(() => Math.round(document.documentElement.scrollWidth - document.documentElement.getBoundingClientRect().width));

const SIZES = {
  1366: { viewport: { width: 1366, height: 768 } },
  1526: { viewport: { width: 1526, height: 780 } },
  1920: { viewport: { width: 1920, height: 1080 } },
  2576: { viewport: { width: 2576, height: 1300 } },
  390: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

/** The theme as the server writes it on the classic console's page (tokens.js THEME_ATTRIBUTE); none for the default. */
const withTheme = (html, theme) => (theme === "m-ai-a" ? html : html.replace(/<html\b/, `<html data-console-theme="${theme}"`));

/** After a refusal, in both consoles: the field to correct is marked as wrong and has the focus. */
async function toCorrect(field) {
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
}

/** Opens one console's sign-in with the given look, and goes to the step. `text`: the browser's own text size, 1.25 for 125 %. */
async function open(browser, consolePath, { size, scheme, theme, look, step, baseURL, text = 1, who = EMAIL }) {
  const context = await browser.newContext({ ...SIZES[size], baseURL, colorScheme: scheme, locale: "it-IT" });
  const page = await context.newPage();
  if (text !== 1) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
  // A browser without passkeys, but where the step is about one: at the set-up of the second factor only /admin/ offers one.
  if (!PASSKEY[step]) await page.addInitScript(() => delete window.PublicKeyCredential);
  await page.route("**/parity/*.svg", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: PICTURES[new URL(route.request().url()).pathname.split("/").pop()] }));
  await page.route("**/admin/", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: withTheme(await res.text(), theme) });
  });
  await page.route("**/auth/brand", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), page: look, theme, language: "it", supportContact: null } });
  });
  // Not asked of the server: it answers 300 pages in 15 minutes to one address, and this file alone opens more; past them
  // no page shows the sign-in, here and in the files after this one.
  await page.route("**/auth/methods", (route) => {
    const sso = step === "sso";
    return route.fulfill({ json: { sso: { enabled: sso, tenantRequired: sso }, password: { enabled: true, forgotPassword: true }, keyFirst: step === "key-first", consolePreview: true } });
  });
  // Counted too, and both consoles ask it: nobody is signed in in this browser.
  await page.route("**/auth/console-session", (route) => route.fulfill({ json: { session: null } }));
  // The server's answers, written here: no step needs an account.
  const refuse = (route, status, reason, details = {}) => route.fulfill({ status, json: { error: { code: "refused", message: reason, details: { reason, ...details } } } });
  const REFUSED = {
    "wrong-password": (route) => refuse(route, 401, "sign_in_failed"),
    busy: (route) => route.fulfill({ status: 503, json: { error: { code: "busy", message: "the server is busy checking passwords; try again in a moment", details: { reason: "password_queue" } } } }),
    away: (route) => route.abort("connectionrefused"),
    "choose-organization": (route) => refuse(route, 409, "tenant_required", { organizations: [{ id: "ten_1", name: "Ente di esempio" }, { id: "ten_2", name: "Azienda di prova" }] }),
    "write-organization": (route) => refuse(route, 409, "tenant_required"),
  };
  await page.route("**/auth/password", (route) =>
    REFUSED[step]
      ? REFUSED[step](route)
      : route.fulfill({ json: SET_UP.includes(step) ? { next: "setup", pending: "parity", postponable: true, dueAt: "2026-12-29T10:00:00Z", afterReset: true } : { next: "second-factor", pending: "parity", methods: step === "passkey-first" ? ["passkey", "recovery"] : PASSKEY[step] ? ["totp", "passkey", "recovery"] : ["totp", "recovery"], expiresIn: 300 } }),
  );
  await page.route("**/auth/passkey/options", (route) => refuse(route, 409, "no_passkey"));
  await page.route("**/auth/second-factor", (route) => (step === "too-many-codes" ? refuse(route, 410, "too_many_codes") : refuse(route, 401, "code_wrong", { left: step === "last-try" ? 1 : 3 })));
  await page.route("**/auth/setup/totp", (route) => route.fulfill({ json: { secret: "KM3U 7AX7 IFAP BH2V 42FY FM62 7CL5 Y3EQ", uri: "otpauth://totp/example", qrSvg: `data:image/svg+xml,${encodeURIComponent(QR)}` } }));
  await page.route("**/auth/setup/totp/confirm", (route) =>
    step === "recovery-codes" ? route.fulfill({ json: { next: "done", token: "parity", user: { email: EMAIL }, recoveryCodes: RECOVERY_CODES } }) : refuse(route, 401, "code_wrong", { left: 3 }),
  );
  await page.route("**/auth/forgot-password", (route) => route.fulfill({ status: 202, body: "" }));
  await page.goto(consolePath);
  const [email, password] = consolePath === "/admin/" ? [page.locator('.login-card input[name="email"]'), page.locator('.login-card input[name="password"]')] : [page.locator("#signin-email"), page.locator("#signin-password")];
  const key = page.locator('input[name="adminKey"], #signin-key');
  await expect(step === "key-first" ? key : email).toBeVisible();
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const code = page.locator('input[name="code"]');
  const typeCode = async () => {
    await code.fill("123456");
    await code.press("Enter");
  };
  if (step === "forgot" || step === "link-sent") {
    await email.fill(EMAIL);
    await press("Password dimenticata?");
    await expect(page.getByRole("heading", { level: 1, name: "Password dimenticata?" })).toBeVisible();
    if (step === "link-sent") {
      await press("Invia il link");
      await expect(page.getByRole("heading", { level: 1, name: /^Controlla la tua e-\u2060?mail$/ })).toBeVisible();
    }
  } else if (step === "empty-fields" || step === "not-an-address") {
    if (step === "not-an-address") {
      await email.fill("anna.rossi");
      await password.fill("a quiet bookshelf in the corner");
    }
    await press("Accedi");
    await toCorrect(email);
  } else if (["key", "no-key", "wrong-key"].includes(step)) {
    await page.locator(".other-ways > summary, .signin-other > summary").click();
    if (step === "wrong-key") await key.fill("ga_admin_not-a-key-of-this-server");
    if (step !== "key") {
      await press("Accedi con la chiave");
      await expect(page.getByRole("alert")).toBeVisible();
      await toCorrect(key);
    }
  } else if (["busy", "away", "choose-organization", "write-organization"].includes(step)) {
    await email.fill(who);
    await password.fill("a quiet bookshelf in the corner");
    await press("Accedi");
    await expect(page.locator('.login-card .notice, .signin-card [data-slot="alert"]')).toBeVisible();
    if (step === "choose-organization") await expect(page.locator('.org-choice input, .signin-body [role="radio"]').first()).toBeFocused();
  } else if (!["sign-in", "sso", "key-first"].includes(step)) {
    await email.fill(who);
    await password.fill("a quiet bookshelf in the corner");
    await password.press("Enter");
    if (step === "wrong-password") {
      await expect(page.getByRole("alert")).toBeVisible();
      await toCorrect(password);
    }
    else if (SET_UP.includes(step)) {
      await expect(page.getByRole("heading", { level: 1, name: "Attiva la verifica in due passaggi" })).toBeVisible();
      if (step !== "set-up") {
        await press("App di autenticazione");
        await expect(code).toBeVisible();
        if (step !== "app") await typeCode();
        if (step === "app-wrong-code") {
          await expect(page.getByRole("alert")).toBeVisible();
          await toCorrect(code);
        }
        if (step === "recovery-codes") await expect(page.getByRole("heading", { level: 1, name: "Codici di recupero" })).toBeVisible();
      }
    } else if (PASSKEY[step]) {
      const passkey = page.getByRole("button", { name: "Usa una passkey", exact: true });
      await (step === "passkey-first" ? expect(passkey).toBeFocused() : expect(code).toBeFocused());
      if (step === "passkey-refused") {
        await passkey.click();
        await expect(page.getByRole("alert")).toBeVisible();
      }
    } else {
      await expect(code).toBeVisible();
      if (step === "recovery") await press("Usa un codice di recupero");
      else if (step !== "code") {
        await typeCode();
        await expect(page.getByRole("alert")).toBeVisible();
        if (step === "too-many-codes") await expect(page.getByRole("button", { name: "Torna all'accesso" })).toBeFocused();
        else await toCorrect(code);
      }
    }
  }
  // Fonts and pictures in place, and no ring on the focused field, which each console draws after its own time. After a
  // refusal the new console gives a field the focus in the next frame: taken away before, it would come back.
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((next) => requestAnimationFrame(next));
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.decode().catch(() => undefined)));
    document.activeElement?.blur();
  });
  // Nor a control under the mouse, left where the last button was pressed.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  return { page, context };
}

/**
 * Each part's box, text and look, null where the page does not show it. The words are those on the screen (a hidden
 * button's are not); a field is named by its label. Colours are read as drawn, whatever way they are written. A field
 * brings its own parts, each compared like the others: "… label", "… icon", "… hint" (the line under it) and "… mark"
 * (what is said under it when it is wrong).
 */
const read = (page, parts, which) =>
  page.evaluate(
    ([parts, which]) => {
      /** An icon by its lines, not by its name: every shape with its measures, and how wide the line is. */
      const drawing = (svg) =>
        [...svg.querySelectorAll("*")]
          .map((el) => [el.localName, ...["x", "y", "width", "height", "rx", "cx", "cy", "r", "d"].map((a) => el.getAttribute(a)).filter(Boolean)].join(" "))
          .concat(`line ${parseFloat(svg.ownerDocument === document ? getComputedStyle(svg).strokeWidth : svg.getAttribute("stroke-width"))}`)
          .join("; ");
      const ink = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
      const drawn = (color) => {
        ink.clearRect(0, 0, 1, 1);
        ink.fillStyle = color;
        ink.fillRect(0, 0, 1, 1);
        return [...ink.getImageData(0, 0, 1, 1).data];
      };
      const seen = (el, how = {}) => {
        // The words' own box: from the first letter to the last, whatever holds them; not what a closed fold keeps.
        const words = [];
        if (el) for (let w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim() && n.parentElement.checkVisibility()) words.push(n);
        if (how.first) words.splice(1);
        const range = document.createRange();
        if (words.length) {
          range.setStart(words[0], 0);
          range.setEnd(words.at(-1), words.at(-1).length);
        }
        const box = words.length && how.ink ? range.getBoundingClientRect() : el?.getBoundingClientRect();
        if (!el || !box.width || !box.height || getComputedStyle(el).visibility === "hidden") return null;
        const place = { x: box.x, y: box.y + scrollY, width: box.width, height: box.height };
        if (how.box) return { box: place, text: null, look: null, words: 0, colors: {}, corner: 0 };
        if (el.matches("svg")) return { box: place, text: drawing(el), look: null, words: 0, colors: { text: drawn(getComputedStyle(el).color) }, corner: 0 };
        const s = getComputedStyle(how.first ? words[0].parentElement : el);
        const field = el.matches("input");
        const said = field ? (el.labels[0]?.firstChild.textContent ?? "") : how.first ? words[0].data : (el.innerText ?? "");
        // The new console's «e-mail» has a joiner after its hyphen (U+2060, i18n/index.ts), which is not seen nor read out.
        const text = how.text === false ? null : said.replace(/\u2060/g, "").replace(/\s+/g, " ").trim();
        const surface = drawn(s.backgroundColor);
        // What stands before its words, drawn with borders: a line across the card, a fold's chevron.
        const b = how.before ? getComputedStyle(el, "::before") : null;
        const outer = (side, ...edges) => Math.round(parseFloat(b[side]) + (b.boxSizing === "content-box" ? edges.reduce((sum, k) => sum + parseFloat(b[k]), 0) : 0));
        // How words on more than one line are broken: evenly, without a last word alone, or as they come.
        const wrap = words.length && range.getBoundingClientRect().height > 2 * parseFloat(s.fontSize) ? { wrap: s.textWrapStyle } : {};
        const visible = surface[3] > 0 || (parseFloat(s.borderTopWidth) > 0 && drawn(s.borderTopColor)[3] > 0);
        return {
          box: place,
          text: how.begins && text ? text.split(". ")[0] : text,
          placeholder: field ? el.placeholder : "",
          look: text ? { size: s.fontSize, weight: s.fontWeight, family: s.fontFamily.split(",")[0].replace(/["']/g, ""), ...wrap } : null,
          near: how.near,
          before: b && { width: outer("width", "borderLeftWidth", "borderRightWidth"), height: outer("height", "borderTopWidth", "borderBottomWidth"), look: [b.content, ...["Top", "Right"].map((side) => (parseFloat(b[`border${side}Width`]) > 0 ? b[`border${side}Style`] : "none")), b.transform].join(" ") },
          // How tall its words are together: a label on two lines in one console and on one in the other shows here.
          words: words.length && text ? range.getBoundingClientRect().height : 0,
          colors: {
            text: text ? drawn(s.color) : null,
            surface: how.ink ? null : surface,
            edge: parseFloat(s.borderTopWidth) > 0 ? drawn(s.borderTopColor) : null,
            before: b && drawn(parseFloat(b.borderTopWidth) > 0 ? b.borderTopColor : b.borderRightColor),
            opacity: [Number(s.opacity) * 255],
          },
          corner: visible && !how.ink ? parseFloat(s.borderTopLeftRadius) : 0,
        };
      };
      // The icon before a field, by what it stands for: /admin/ draws it over the label, in the field's own cell of its
      // grid, so its place is worked out from the field's; /console/ has an svg beside the field.
      const icon = (field) => {
        const label = field.labels[0];
        if (which) {
          const svg = field.closest('[data-slot="input-group"]')?.querySelector("svg");
          if (!svg) return null;
          const b = svg.getBoundingClientRect();
          return { box: { x: b.x, y: b.y + scrollY, width: b.width, height: b.height }, text: drawing(svg), look: null, words: 0, colors: { text: drawn(getComputedStyle(svg).color) }, corner: 0 };
        }
        const s = getComputedStyle(label, "::after");
        if (s.content === "none" || s.maskImage === "none") return null;
        const f = field.getBoundingClientRect();
        const [width, height, left, top, bottom] = [s.width, s.height, s.marginLeft, s.marginTop, s.marginBottom].map(parseFloat);
        const mask = /^url\("data:image\/svg\+xml,(.*)"\)$/.exec(s.maskImage)?.[1];
        const moved = new DOMMatrix(s.transform === "none" ? "" : s.transform);
        return {
          box: { x: f.x + left + moved.e, y: f.y + scrollY + top + (f.height - height - top - bottom) / 2 + moved.f, width, height },
          text: [s.alignSelf, s.justifySelf].join() === "center,start" ? (mask ? drawing(new DOMParser().parseFromString(decodeURIComponent(mask), "image/svg+xml").documentElement) : s.maskImage) : `${s.alignSelf}, ${s.justifySelf}`,
          look: null,
          words: 0,
          colors: { text: drawn(s.backgroundColor) },
          corner: 0,
        };
      };
      const lines = (field) => {
        const label = field.labels[0];
        if (!which) return [label.querySelector(".hint:not(.bad)"), label.querySelector(".hint.bad")];
        const read = (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)).filter(Boolean);
        return [read.find((e) => !e.id.endsWith("-mark")) ?? null, read.find((e) => e.id.endsWith("-mark")) ?? null];
      };
      const out = {};
      for (const [part, places] of Object.entries(parts)) {
        const { begins, ...how } = places[2] ?? {};
        const el = document.querySelector(places[which]);
        out[part] = seen(el, how);
        if (!out[part] || how.box || !el.matches("input") || !el.labels[0]) continue;
        const [hint, mark] = lines(el);
        const own = { label: seen(el.labels[0], { first: true, ink: true }), icon: icon(el), hint: hint && seen(hint, { begins }), mark: mark && seen(mark) };
        for (const [name, what] of Object.entries(own)) if (what) out[`${part} ${name}`] = what;
      }
      return out;
    },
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

/** What differs between the two pages, in words: empty when they are one design. */
function differences(classic, next) {
  const out = [];
  for (const part of new Set([...Object.keys(classic), ...Object.keys(next)])) {
    const [a, b] = [classic[part], next[part]];
    if (!a || !b) {
      if (a || b) out.push(`${part}: only in ${a ? "/admin/" : "/console/"}`);
      continue;
    }
    for (const k of ["x", "y", "width", "height"]) {
      const d = b.box[k] - a.box[k];
      if (Math.abs(d) > (a.near ?? NEAR)) out.push(`${part}: ${k} ${a.box[k].toFixed(1)} in /admin/, ${b.box[k].toFixed(1)} in /console/`);
    }
    if (Math.abs(a.words - b.words) > NEAR) out.push(`${part}: words ${a.words.toFixed(1)} px tall in /admin/, ${b.words.toFixed(1)} in /console/`);
    if ((a.placeholder ?? "") !== (b.placeholder ?? "")) out.push(`${part}: the empty field shows "${a.placeholder}" in /admin/, "${b.placeholder}" in /console/`);
    // The fold's chevron follows the browser's text in the new console and not in the classic one: a px or two, no more.
    if (a.before?.look !== b.before?.look || ["width", "height"].some((k) => Math.abs((a.before?.[k] ?? 0) - (b.before?.[k] ?? 0)) > NEAR))
      out.push(`${part}: before its words ${JSON.stringify(a.before)} in /admin/, ${JSON.stringify(b.before)} in /console/`);
    if (a.text !== b.text) out.push(`${part}: "${a.text}" in /admin/, "${b.text}" in /console/`);
    if (JSON.stringify(a.look) !== JSON.stringify(b.look)) out.push(`${part}: ${JSON.stringify(a.look)} in /admin/, ${JSON.stringify(b.look)} in /console/`);
    if (Math.abs(a.corner - b.corner) > 0.5) out.push(`${part}: corners of ${a.corner} px in /admin/, ${b.corner} px in /console/`);
    for (const k of ["text", "surface", "edge", "before", "opacity"]) {
      const [x, y] = [a.colors[k], b.colors[k]];
      if (x && y && x.some((v, i) => Math.abs(v - y[i]) > 3)) out.push(`${part}: ${k} ${x} in /admin/, ${y} in /console/`);
    }
  }
  return out;
}

const CASES = [];
for (const theme of ["m-ai-a", "institutional"])
  for (const size of [1366, 1920, 390])
    for (const scheme of ["light", "dark"]) CASES.push({ name: `${theme}, ${size} px, ${scheme}`, theme, size, scheme, look: PAGE });
for (const size of [1526, 2576]) CASES.push({ name: `m-ai-a, ${size} px, light`, theme: "m-ai-a", size, scheme: "light", look: PAGE });
for (const [size, scheme] of [[1366, "light"], [1366, "dark"], [390, "light"]]) CASES.push({ name: `without the installation's images, ${size} px, ${scheme}`, theme: "m-ai-a", size, scheme, look: NONE });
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
      const mayBeMissing = new Set([...(shown.look === NONE ? INSTALLATION : [...PRODUCT, ...(shown.look === PAGE ? [] : INSTALLATION)]), ...(shown.size === 390 ? ["lead", "service"] : [])]);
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

const SHOWN = [[1366, "light"], [1366, "dark"], [1920, "light"], [390, "light"], [390, "light", 1.25]];
const STEPS_IN = [
  ...SHOWN.map((shown) => ["every other step of the two sign-ins", MORE, ...shown]),
  ...[SHOWN[0], SHOWN[1], SHOWN[4]].map((shown) => ["whatever is met in the first step of the two sign-ins", FIRST, ...shown]),
  ...[SHOWN[0], SHOWN[1], SHOWN[4]].map((shown) => ["a passkey at the code step of the two sign-ins", PASSKEY, ...shown]),
];
for (const [what, steps, size, scheme, text = 1] of STEPS_IN) {
  test(`${what} is one design: ${size} px, ${scheme}${text === 1 ? "" : `, text at ${text * 100} %`}`, async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    for (const [step, parts] of Object.entries(steps)) {
      const both = [];
      for (const [which, path] of ["/admin/", "/console/"].entries()) {
        const { page, context } = await open(browser, path, { size, scheme, theme: "m-ai-a", look: PAGE, step, baseURL, text });
        both.push(await read(page, parts, which));
        if (process.env.SIGN_IN_SHOTS) {
          mkdirSync(process.env.SIGN_IN_SHOTS, { recursive: true });
          await page.screenshot({ path: join(process.env.SIGN_IN_SHOTS, `step-${step}-${size}${text === 1 ? "" : `-${text * 100}`}-${scheme}-${which ? "console" : "admin"}.png`), fullPage: true });
        }
        expect.soft(await sideways(page), `${step}, ${path}: sideways`).toBe(0);
        await context.close();
      }
      const missing = Object.entries(both[0]).filter(([part, v]) => !v && !PRODUCT.includes(part) && !(size === 390 && ["lead", "service"].includes(part))).map(([part]) => part);
      expect.soft(missing, `${step}: parts of /admin/ not found`).toEqual([]);
      expect.soft(differences(both[0], both[1]), step).toEqual([]);
    }
  });
}

for (const [size, text] of [[1366, 1], [1366, 1.25], [390, 1.25]]) {
  test(`the code step names the account whole, also a long address: ${size} px, text at ${text * 100} %`, async ({ browser, baseURL }) => {
    const who = "ufficio.relazioni.pubblico@servizi.comune.example.org";
    const both = [];
    for (const [which, path] of ["/admin/", "/console/"].entries()) {
      const { page, context } = await open(browser, path, { size, text, scheme: "light", theme: "m-ai-a", look: PAGE, step: "code", baseURL, who });
      const address = page.locator(STEPS.code.who[which]);
      await expect(address).toHaveText(who);
      const seen = await address.evaluate((el) => {
        // The lines its letters from one to another stand on, whatever elements each console writes the address in.
        const lines = (from, to) => {
          const tops = new Set();
          const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          for (let start = 0; texts.nextNode(); start += texts.currentNode.data.length) {
            const [a, b] = [Math.max(from - start, 0), Math.min(to - start, texts.currentNode.data.length)];
            if (a >= b) continue;
            range.setStart(texts.currentNode, a);
            range.setEnd(texts.currentNode, b);
            for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
          }
          return tops.size;
        };
        const [at, end] = [el.textContent.indexOf("@"), el.textContent.length];
        return { cut: el.scrollWidth - el.clientWidth, parts: [lines(0, at), lines(at, end)], whole: lines(0, end) };
      });
      expect(seen.cut, `${path}: px of the address out of sight`).toBeLessThanOrEqual(0);
      // At a computer it breaks before its "@" only.
      if (size !== 390) expect(seen.parts, `${path}: the lines of the name and of the domain`).toEqual([1, 1]);
      if (size !== 390) expect(seen.whole, `${path}: the lines of the address`).toBe(2);
      if (process.env.SIGN_IN_SHOTS) await page.screenshot({ path: join(process.env.SIGN_IN_SHOTS, `long-address-${size}-${text * 100}-${which ? "console" : "admin"}.png`) });
      both.push(await read(page, STEPS.code, which));
      await context.close();
    }
    expect(differences(both[0], both[1])).toEqual([]);
  });
}

for (const path of ["/admin/", "/console/"]) {
  test(`Back from «Password dimenticata?» on ${path} returns to the sign-in, the address in it`, async ({ browser, baseURL }) => {
    const { page, context } = await open(browser, path, { size: 1366, scheme: "light", theme: "m-ai-a", look: PAGE, step: "forgot", baseURL });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const signIn = async () => {
      await expect(page.getByRole("heading", { level: 1, name: "Accedi" })).toBeVisible();
      await expect(page.getByLabel("E-mail")).toHaveValue(EMAIL);
      expect(new URL(page.url()).pathname).toBe(path);
    };
    // The browser's own Back, from the first page and from the one after the link is sent; then the page's own way back.
    await page.goBack();
    await signIn();
    await button("Password dimenticata?").click();
    await button("Invia il link").click();
    await expect(page.getByRole("heading", { level: 1, name: /^Controlla la tua e-\u2060?mail$/ })).toBeVisible();
    await page.goBack();
    await signIn();
    await button("Password dimenticata?").click();
    await page.locator(STEPS.code.back[path === "/admin/" ? 0 : 1]).click();
    await signIn();
    await context.close();
  });

  test(`once settled, nothing on ${path} moves by itself, also while the window changes its width`, async ({ browser, baseURL }) => {
    test.setTimeout(90_000);
    const { page, context } = await open(browser, path, { size: 1920, scheme: "light", theme: "m-ai-a", look: PAGE, step: "sign-in", baseURL });
    // A usual laptop window first, then each side of the widths where the page changes its layout.
    for (const width of [1526, 1920, 1401, 1399, 1181, 1180, 761, 760, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(100);
      expect(await moving(page), `${width} px`).toEqual([]);
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length), `${width} px: running animations`).toBe(0);
      expect(await sideways(page), `${width} px: sideways`).toBe(0);
    }
    await page.setViewportSize({ width: 1526, height: 780 });
    await page.waitForTimeout(3_000);
    expect(await moving(page), "some seconds later").toEqual([]);
    expect(await movingWhilePressed(page), "a press moves the page").toEqual([]);
    await context.close();
  });

  test(`the form on ${path} stays in its place when the page scrolls and when a menu holds it still`, async ({ playwright, baseURL }) => {
    // Playwright hides the scroll bars unless told otherwise, and then nothing here could move.
    const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
    try {
      const { page, context } = await open(browser, path, { size: 1526, scheme: "light", theme: "m-ai-a", look: PAGE, step: "sign-in", baseURL });
      const across = () => page.locator(".login-card, .signin-card").evaluate((el) => [el.getBoundingClientRect().left, el.getBoundingClientRect().right].map(Math.round));
      const before = await across();
      await page.setViewportSize({ width: 1526, height: 420 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight > innerHeight), "the page scrolls").toBe(true);
      expect(await across(), "in a window lower than the page").toEqual(before);
      if (path === "/console/") {
        await page.getByRole("button", { name: /Lingua e tema/ }).click();
        await expect(page.getByRole("menu")).toBeVisible();
        expect(await across(), "with the language menu open").toEqual(before);
      }
      await context.close();
    } finally {
      await browser.close();
    }
  });
}
