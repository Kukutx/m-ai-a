// Signing in with the console's own accounts: e-mail and password, forgot password, set-password links.
// Single sign-on and admin keys stay in auth.js; every way ends in the same session token in tab storage.
import { goesOnElsewhere, signInBrand, signedIn } from "./auth.js";
import { brandName, currentBrand, signInTexts } from "./brand.js";
import { fetchRead, nextAsk, retryAfter } from "./busy.js";
import { tx } from "./i18n.js";
import { render } from "./nav.js";
import { fetchOnce, saidByServer } from "./session.js";
import { ApiError, KEY, announce, authHeaders, brand, busy, busySubmit, copyButton, errorNotice, field, fmtDate, h, icon, langSelect, modal, notice, supportLine } from "./ui.js";

/** Where a set-password link's token is kept in this tab once it is out of the address bar. */
const LINK_KEY = "m-ai-a-set-password";
/** How this tab signed in ("password"), so that "Sign in again" offers the same way. */
export const WAY_KEY = "m-ai-a-sign-in-way";

const unreachable = () => {
  throw new ApiError(0, { error: { code: "unreachable", message: "network error" } });
};
/** POST to a sign-in route: JSON in and out; a refusal throws ApiError (status, code, details). */
async function authPost(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(unreachable);
  const data = res.status === 202 || res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new ApiError(res.status, data), { retryAfter: retryAfter(res) });
  return data;
}

/** Whose this credential is, asked with it before the tab takes it. No answer in time is that of a server out of reach. */
async function whoseIs(credential) {
  const res = await fetchOnce("/v1/admin/me", { headers: authHeaders(credential) }).catch(unreachable);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new ApiError(res.status, data), { retryAfter: retryAfter(res) });
  return data ?? unreachable();
}
/** A failure that says nothing against the credential: the server is busy, starts again or is out of reach, or a page came in the place of its answer. */
const passing = (err) => err instanceof ApiError && (err.status === 0 || err.status === 429 || err.status >= 500 || !saidByServer(err));
/** How often whose it is is asked again of a busy server (nextAsk), and how long a right sign-in waits. */
const TRIES = 3;
const PATIENCE_MS = 120_000;
/** The page says that it waits by now, also while the first request is still without an answer. */
const SAID_MS = 5000;
/** The server itself refuses the sign-in; everything else (a busy server, one out of reach, a proxy's page) says nothing about it. */
export const refusedSignIn = (err) => err instanceof ApiError && (err.status === 401 || err.status === 403) && saidByServer(err);

/** The tab goes on with this session. */
function takeSession(token) {
  sessionStorage.setItem(KEY, token);
  sessionStorage.setItem(WAY_KEY, "password");
}

/** Ends on the server a session this tab does not go on with (an admin key is none). */
export function endSession(credential) {
  if (!credential?.startsWith("ga_cs_")) return;
  void fetch("/v1/admin/logout", { method: "POST", headers: authHeaders(credential), keepalive: true }).catch(() => {});
}

/** How a sign-in stops that nobody waits for any more: nothing is said of it. */
const LEFT = new Error("left");
/** The sign-in sent last in this tab, as a number. */
let sent = 0;
/** The cards with a request on its way that may use their sign-in up (a code, a passkey, «Later»). */
const settling = new WeakSet();
/**
 * Everything a card of the sign-in sends goes through here (`from`: anything on it; the page's or the dialog's): an
 * answer that comes once the card is gone (Back to sign-in, another step, the dialog closed), or once another sign-in was
 * sent from it, goes nowhere. Nothing of it is shown or kept, and a session it opened ends on the server.
 * `send` gets `post(path, body)`, a request of the sign-in; `settle(path, body)`, one that may use the sign-in up: until
 * it is answered the card sends nothing else, since a right answer would be dropped for one that cannot come any more; and
 * `whose(credential, waiting)`, asked before the tab takes one. `failed(err)` hears of a failure only while the card is there.
 */
export async function fromCard(from, send, failed) {
  if (settling.has(from)) return;
  const mine = ++sent;
  let card = from;
  let holds = false;
  // A dialog that is closed leaves the page a moment later.
  const here = () => mine === sent && card.isConnected && !card.closest("dialog:not([open])");
  const goOn = () => {
    if (!here()) throw LEFT;
  };
  const post = async (path, body) => {
    // Something else may have been waited for since (the passkey's own window).
    goOn();
    const step = await authPost(path, body);
    if (!here()) endSession(step?.token);
    goOn();
    return step;
  };
  const settle = async (path, body) => {
    // Not for one that was taken over: the card is then held by the one that took over.
    goOn();
    settling.add(from);
    holds = true;
    return post(path, body);
  };
  // A busy server is asked again. A right sign-in (`waiting`: shows that it waits, on a card of its own) is not lost by it:
  // it goes on as soon as the server answers, also in a page loaded again by then; leaving the card ends it as ever.
  const whose = async (credential, waiting = null) => {
    const until = Date.now() + (waiting ? PATIENCE_MS : 0);
    const reload = ({ type }) => {
      if (!here()) return;
      if (type === "pagehide") takeSession(credential);
      // Shown again as it was left: still waiting.
      else sessionStorage.removeItem(KEY);
    };
    const events = waiting ? ["pagehide", "pageshow"] : [];
    for (const type of events) window.addEventListener(type, reload);
    let said = !waiting;
    const say = () => {
      if (said || !here()) return;
      said = true;
      ({ card, failed } = waiting());
    };
    const slow = setTimeout(say, SAID_MS);
    try {
      for (let i = 0; ; i++) {
        goOn();
        let after = null;
        const who = await whoseIs(credential).catch((err) => {
          goOn();
          if (!passing(err) || (i >= TRIES && Date.now() >= until)) throw err;
          after = err.retryAfter;
        });
        goOn();
        if (who) return who;
        if (i === 2) say();
        // Whoever has just sent a key hears soon that it could not be checked.
        await nextAsk(i, waiting && after);
      }
    } catch (err) {
      endSession(credential);
      // The person typed all of it right: said as the end of this sign-in, not as an error of theirs.
      throw waiting && refusedSignIn(err) ? Object.assign(err, { signInOver: true }) : err;
    } finally {
      clearTimeout(slow);
      for (const type of events) window.removeEventListener(type, reload);
    }
  };
  try {
    await send({ post, settle, whose });
  } catch (err) {
    if (here()) failed(err);
  } finally {
    if (holds) settling.delete(from);
  }
}
/** For a form that says by itself why it failed. */
const itself = (err) => {
  throw err;
};

const reason = (err) => (err instanceof ApiError ? err.details?.reason : null);

/** Passkeys work only on https:// (or localhost) in a browser that has WebAuthn. */
export const passkeysAvailable = () => window.isSecureContext && typeof window.PublicKeyCredential === "function";

let webauthn = null;
/** The browser side of passkeys (@simplewebauthn/browser), loaded the first time it is needed. */
export function loadWebAuthn() {
  webauthn ??= new Promise((resolve, reject) => {
    const s = h("script", { src: "/admin/vendor/webauthn.js" });
    s.onload = () => (globalThis.SimpleWebAuthnBrowser ? resolve(globalThis.SimpleWebAuthnBrowser) : reject(new Error("passkeys unavailable")));
    s.onerror = () => {
      webauthn = null;
      reject(new Error("passkeys unavailable"));
    };
    document.head.append(s);
  });
  return webauthn;
}

/** A passkey prompt the person closed or that timed out, in words (null for other errors). */
export const passkeyCancelText = (err) =>
  err?.name === "NotAllowedError" || err?.name === "AbortError" ? tx("The passkey was not used. Try again, or use another way.") : err?.name === "InvalidStateError" ? tx("This passkey is already registered.") : null;

/** The sign-in failures this page explains itself; others go to errorNotice. */
export function signInErrorText(err) {
  // An action confirmed with a code names what is wrong with it as the refusal's cause.
  switch (reason(err) === "step_up" ? err.details.cause : reason(err)) {
    case "sign_in_failed":
      return tx("E-mail or password is wrong, or there were too many attempts. Wait a few minutes and try again.");
    // Only after the right password (the server says so for no one else).
    case "account_disabled":
      return tx("Your access has been deactivated: ask an owner or administrator.");
    case "tenant_required":
      return err.details?.organizations?.length
        ? tx("This e-mail and password work in more than one organization: choose one, then sign in.")
        : tx("This e-mail and password work in more than one organization: enter the organization id.");
    case "link_invalid":
      return tx("This link has expired, was used or was replaced. Ask whoever invited you for a new one.");
    case "passwords_off":
      return tx("Your organization does not allow passwords: sign in with single sign-on, or ask an owner.");
    case "password_rule":
      return RULES()[err.details.rule] ?? tx("This password cannot be used: choose another one.");
    case "pending_expired":
      return tx("This sign-in has expired. Start again.");
    case "factor_added":
      return tx("This sign-in has ended: two-step verification was set up meanwhile (in another tab, say). Sign in again and use it.");
    case "code_wrong":
      return tx("The code is wrong. Check that your phone's time is correct.");
    case "code_used":
      return tx("This code was already used. Wait for the next code (at most 30 seconds).");
    case "code_limit":
      return tx("Too many codes or passwords in a short time. Wait a few minutes and try again.");
    case "too_many_codes":
      return tx("Too many wrong codes. For your safety, sign in again from the start.");
    case "held": {
      const minutes = Math.ceil((err.retryAfter ?? 60) / 60);
      return minutes > 1 ? tx("Too many wrong codes. Wait {0} minutes and try again.", minutes) : tx("Too many wrong codes. Wait one minute and try again.");
    }
    case "not_postponable":
      return tx("Two-step verification is required now: set it up.");
    case "secret_unreadable":
      return tx("Your authenticator app cannot be checked on this server. Use a recovery code, or ask an administrator to reset your two-step verification.");
    case "no_passkey":
      return tx("No passkey of this account works on this address of the console. Use a code.");
    case "passkey_invalid":
      return tx("The passkey could not be checked. Start adding it again.");
    case "passkey_exists":
      return tx("This passkey is already registered.");
    default:
      if (err instanceof ApiError && err.status === 429) return tx("Too many attempts from this network. Wait a few minutes and try again.");
      return null;
  }
}
/** A refused code's message. With one try left it says that first, on a line of its own: the next wrong code ends the sign-in. */
function lastTry(err, text) {
  const box = notice(text, true);
  if (err.details?.left === 1) box.prepend(h("strong", { style: "display:block;margin-bottom:4px", text: tx("Last try: if the next code is wrong too, you will have to start the sign-in again.") }));
  return box;
}
/** Refusals after which this sign-in cannot go on: only going back is left. */
const ENDED = new Set(["pending_expired", "too_many_codes", "factor_added"]);
/** What was typed is wrong: its field is marked, with the focus, until it is typed in again. */
const MISTYPED = new Set(["sign_in_failed", "code_wrong", "code_used"]);
const RULES = () => ({
  too_short: tx("Too short: use at least 15 characters."),
  too_long: tx("Too long: use at most 128 characters."),
  contains_email: tx("Do not use your e-mail address in the password."),
  contains_org: tx("Do not use the organization's name in the password."),
  common: tx("This password is too common: choose another one."),
});
const failure = (err) => {
  const text = passkeyCancelText(err) ?? signInErrorText(err) ?? (err.signInOver ? tx("This sign-in has expired. Start again.") : null);
  return text ? lastTry(err, text) : errorNotice(err);
};

const passwordInput = (autocomplete, name = "password") => h("input", { type: "password", name, autocomplete, required: true, maxlength: 1024, spellcheck: "false", autocapitalize: "off" });

let ids = 0;
/**
 * A password field with "Show" at its end: it shows or hides what is typed, and aria-pressed says which. The field
 * takes its name from the label's text alone (not "Show"), and its hint and `describedBy` describe it.
 */
function passwordField(label, input, hint, describedBy) {
  const id = `password-${++ids}`;
  const name = h("span", { id: `${id}-name`, text: label });
  const note = hint ? h("span", { class: "hint", id: `${id}-hint`, text: hint }) : null;
  input.dataset.label = label;
  input.setAttribute("aria-labelledby", name.id);
  const described = [note?.id, describedBy].filter(Boolean).join(" ");
  if (described) input.setAttribute("aria-describedby", described);
  const show = h("button", { class: "login-reveal", type: "button", "aria-pressed": "false", "aria-describedby": name.id, text: tx("Show") });
  show.onclick = () => {
    const shown = input.type === "password";
    input.type = shown ? "text" : "password";
    show.setAttribute("aria-pressed", String(shown));
  };
  return h("label", { class: "password-field" }, name, input, show, note);
}

/** A translated sentence with elements in place of {0}, {1}… (an address in bold, say). */
export function sentence(text, ...parts) {
  return text.split(/\{(\d)\}/).map((piece, i) => (i % 2 ? parts[Number(piece)] : piece)).filter((piece) => piece !== "");
}
const strong = (text) => h("strong", { dir: "auto", text });

/** "Back to sign-in" above a step: a link-like button (the steps are not pages of their own). */
export const backLink = (onclick, label = tx("Back to sign-in")) => h("button", { class: "login-back", type: "button", onclick }, icon("back"), h("span", { text: label }));

/** Two letters for an e-mail address (mario.rossi@… → MR, sara@example.com → SE). */
function initials(email) {
  const [local = "", domain = ""] = email.split("@");
  const words = local.split(/[._+-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? domain[0] ?? "")).toUpperCase();
}


/** An installation's image on the sign-in page; one that does not load is left out, with what it belongs to. */
function pageImage(src, props, onMissing) {
  const img = h("img", { src, decoding: "async", ...props });
  img.addEventListener("error", () => (onMissing ? onMissing() : img.remove()), { once: true });
  return img;
}

/**
 * The texts beside the form (the installation's sign-in page in the person's language, else the product's own in it),
 * with the mark above them and the line about whose service it is below. The installation's mark stays when the
 * organization has its own name or logo: those show on the card (signInOrganization), as a tenant's brand on a
 * product's sign-in page; without the installation's mark the organization's (or the product's) heads the texts.
 */
export function signInIntro(b = currentBrand()) {
  const page = b.page ?? {};
  const texts = signInTexts(b);
  // The installation's mark with its name beside it as text (the image is then decorative), or the image alone.
  const mark = page.logo
    ? h(
        "div",
        { class: "brand login-logo" },
        pageImage(page.logo, { alt: page.logoName ? "" : brandName({ page }) }, () => {
          mark.replaceWith(brand(tx("Admin console")));
          document.querySelector(".login-org")?.remove();
        }),
        page.logoName ? h("span", { class: "login-logo-name", text: page.logoName }) : null,
      )
    : brand(tx("Admin console"));
  const service = texts.serviceText || page.serviceLogo
    ? h("p", { class: "login-service" }, page.serviceLogo ? pageImage(page.serviceLogo, { alt: "" }) : null, texts.serviceText ? h("span", { text: texts.serviceText }) : null)
    : null;
  return h(
    "header",
    { class: "login-intro" },
    mark,
    h(
      "div",
      { class: "login-text" },
      // What this page is, once: the product's own mark already says it under its name.
      page.logo || b.subtitle ? h("p", { class: "login-eyebrow", text: b.subtitle || tx("Admin console") }) : null,
      h("p", { class: "login-title", text: texts.title || tx("Manage your digital assistant") }),
      h("p", { class: "login-lead", text: texts.text || tx("Sign in to set up the assistant and follow its work.") }),
    ),
    service,
  );
}

/**
 * The organization's own name and logo at the top of the card, when it has them and the installation's mark heads the
 * page (else that place shows them already); null otherwise.
 */
function signInOrganization(b = currentBrand()) {
  if (!b.page?.logo || !(b.logo || b.name)) return null;
  const row = h("div", { class: "login-org" }, b.name ? h("span", { text: b.name }) : null);
  // With no name beside it, the logo is what names the organization.
  if (b.logo) row.prepend(pageImage(b.logo, { alt: b.name ? "" : tx("Organization logo") }, () => (b.name ? row.firstChild?.remove() : row.remove())));
  return row;
}

/**
 * The panel beside the form (decorative): the installation's picture, still, on one even tint; without a picture, its
 * background (signInDecor). None without either; a picture that does not load gives way to the background, or takes
 * the panel away.
 */
function signInMascot(b = currentBrand()) {
  const { mascot: src, background } = b.page ?? {};
  if (!src && !background) return null;
  const aside = h("div", { class: "login-mascot", "aria-hidden": "true" });
  if (src) {
    const img = pageImage(src, { alt: "" }, () => {
      img.remove();
      if (background) return;
      aside.closest(".login")?.classList.remove("has-mascot");
      aside.remove();
    });
    aside.append(img);
  }
  return aside;
}

/** "Powered by" and the maker's logo (or name), when the installation sets them. */
function poweredBy(b = currentBrand()) {
  const { poweredByName: name, poweredByLogo: logo } = b.page ?? {};
  const line = h("p", { class: "login-powered", hidden: !name && !logo });
  if (line.hidden) return line;
  const text = h("span", { text: name ?? "" });
  // A logo that does not load gives way to the name, or the line goes.
  const img = logo ? pageImage(logo, { alt: name ?? "" }, () => (name ? img.replaceWith(text) : (line.hidden = true))) : null;
  line.append(tx("Powered by"), " ", img ?? text);
  return line;
}

/** The language picker, with a globe in front. */
const languageMenu = () => h("label", { class: "login-lang" }, icon("globe"), langSelect(), icon("down"));

/** Applies the installation's background and picture to the page (`main.login`), or takes them away. */
export function signInDecor(main, b = currentBrand()) {
  const page = b.page ?? {};
  main.classList.toggle("has-mascot", !!(page.mascot || page.background));
  if (page.background) {
    main.classList.add("has-background");
    main.style.setProperty("--login-background", `url("${page.background.replace(/["\\]/g, "")}")`);
  } else {
    main.classList.remove("has-background");
    main.style.removeProperty("--login-background");
  }
}

/**
 * A step's head: its heading (`title`), and optionally "Back to sign-in" above it (`back`) and what to do under it
 * (`lead`: text, or parts from sentence()). A plain title is a head with a heading only.
 */
export const stepHead = (head) => (head && typeof head === "object" ? head : { title: head });

/**
 * A sign-in step on its own card, beside the installation's texts and picture, with "Powered by" and the language
 * picker under it. The head's title is the step's heading and the page's h1 ("Sign in" without one).
 */
export function signInCard(head, ...content) {
  const { title, back = null, lead = null } = stepHead(head);
  const heading = h("h1", { class: "step", id: "login-step", tabindex: "-1", text: title ?? tx("Sign in") });
  const main = h(
    "main",
    { class: "login" },
    signInIntro(),
    h(
      "section",
      { class: "login-panel", "aria-labelledby": "login-step" },
      h(
        "div",
        { class: "login-card" },
        signInOrganization(),
        back,
        heading,
        lead ? h("p", { class: "login-sub" }, ...[lead].flat()) : null,
        ...content,
      ),
      h("footer", { class: "login-foot" }, supportLine(), h("div", { class: "login-foot-row" }, poweredBy(), languageMenu())),
    ),
    signInMascot(),
  );
  signInDecor(main);
  return main;
}

/** Shows a step of the sign-in page and puts screen readers and the keyboard on its heading. */
function showStep(head, ...content) {
  const card = signInCard(head, ...content);
  document.getElementById("app").replaceChildren(card);
  card.querySelector("h1").focus();
  return card;
}

/** Draws the sign-in page's installation parts again (the brand came from the server after the page was drawn). */
document.addEventListener("m-ai-a-brand", () => redrawSignIn());
function redrawSignIn() {
  const main = document.querySelector("main.login");
  if (!main) return;
  main.querySelector(".login-intro")?.replaceWith(signInIntro());
  main.querySelector(".login-powered")?.replaceWith(poweredBy());
  const org = signInOrganization();
  const was = main.querySelector(".login-org");
  if (was && org) was.replaceWith(org);
  else if (was) was.remove();
  else if (org) main.querySelector(".login-card")?.prepend(org);
  const mascot = signInMascot();
  const old = main.querySelector(".login-mascot");
  if (old && mascot) old.replaceWith(mascot);
  else if (old) old.remove();
  else if (mascot) main.append(mascot);
  signInDecor(main);
}

/** The e-mail typed for the sign-in under way: "Back to sign-in" puts it back (this tab's memory only). */
let typedEmail = "";
let prefillEmail = "";
/** The organization chosen in "Switch organization" (1.0.51): the sign-in page opens with it chosen. */
let prefillTenant = null;

/** Prepares the sign-in page for another organization of the same e-mail; the caller then signs out. */
const ORGS_KEY = "m-ai-a-admin-orgs";
/**
 * The organizations this e-mail and password opened at sign-in (1.0.51), kept for this tab: the account menu offers
 * them to switch to. The server names them only after the password, never by e-mail alone.
 */
function rememberOrganizations(email, orgs) {
  try {
    sessionStorage.setItem(ORGS_KEY, JSON.stringify({ email: email.toLowerCase(), orgs: orgs.map((o) => ({ id: o.id, name: o.name })) }));
  } catch {
    // Storage refused: the menu offers no switch.
  }
}
/** An organization's name to show; its id when the server gave none. */
export const organizationName = (o) => o.name || o.id;
/** Keeps the name of the organization signed in to, for the switch menu. */
export function learnOrganizationName(email, id, name) {
  const orgs = knownOrganizations(email);
  if (!name || !orgs.some((o) => o.id === id && o.name !== name)) return;
  rememberOrganizations(email, orgs.map((o) => (o.id === id ? { ...o, name } : o)));
}
/** The organizations remembered for this e-mail at sign-in, or none. */
export function knownOrganizations(email) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(ORGS_KEY) ?? "null");
    return kept && email && kept.email === email.toLowerCase() && Array.isArray(kept.orgs) ? kept.orgs : [];
  } catch {
    return [];
  }
}

export function signInTo(email, organization) {
  prefillEmail = email;
  prefillTenant = organization;
}

/**
 * Where the steps after the password show, and what ends them. The page: each step on its own card, and
 * the console opens at the end. "Sign in again" passes its own (auth.js): the steps show in its dialog.
 */
const PAGE = {
  // Screen readers and the keyboard start at the new step; a step with a field focuses it next.
  show: (head, ...content) => void showStep(head, ...content),
  back() {
    prefillEmail = typedEmail;
    render();
  },
  async done(address, who) {
    history.replaceState(null, "", "/admin/#/");
    await signedIn(address, who);
    announce(tx("Signed in."));
  },
};

/** What a page says while a busy server keeps a sign-in waiting. */
const WAITS = () => tx("The server is not answering yet. Your sign-in goes on by itself as soon as it does: stay on this page.");
// Busy: a page that waits is a sign-in under way (signingIn, auth.js).
const busyLine = (text) => h("div", { class: "loading" }, h("span", { class: "spinner", style: "flex:none", "aria-busy": "true" }), text);
const waitingLine = () => busyLine(WAITS());

/** A page that asks by itself: `head` over a line that says so, read out too (the text came with the page, and the focus is on its heading). */
function waitingPage(head, text, longer) {
  const line = busyLine(text);
  const card = showStep(head, line);
  announce(text);
  // An answer that is no answer to the question (another page at this address, say) never ends by itself.
  setTimeout(() => {
    if (!card.isConnected) return;
    line.after(h("p", { class: "small muted", text: longer }));
    announce(longer);
  }, LONG_MS);
  return card;
}
/** The page that waits says `longer` after this long. */
const LONG_MS = 180_000;

/**
 * The console opened while the server does not say who is signed in (whoIsHere and findSession, auth.js): the page asks by
 * itself, and says so. `leave`: Back to sign-in. `known`: there is a sign-in that goes on; else the server has not said yet
 * whether this console goes on with one. Returns the card, gone once something else is shown; the one on screen already
 * stays, with this way back.
 */
export function waitForServer(leave, known) {
  leaveWait = leave;
  if (waitCard?.isConnected) return waitCard;
  signInBrand();
  const text = known ? WAITS() : tx("The server is not answering yet. This page goes on by itself as soon as it does: stay on this page.");
  const longer = tx("This is taking longer than usual. If it goes on, tell whoever runs the server; you can also go back to the sign-in.");
  return (waitCard = waitingPage({ title: tx("Sign in"), back: backLink(() => leaveWait()) }, text, longer));
}
let waitCard = null;
let leaveWait = null;

/** The page of whoever asked to be out while the server has not confirmed it (leaveBrowser, auth.js). Returns the card. */
export function waitToLeave() {
  signInBrand(tx("Signing out"));
  const text = tx("The server has not confirmed the sign-out yet: this browser may still be signed in. It goes on by itself as soon as the server answers: stay on this page until the sign-in shows.");
  // Closing the windows is no way out: the session goes on at the server, and a browser may open them again on it.
  const longer = tx("This is taking longer than usual: tell whoever runs the server. Before you leave this computer, lock it or delete this site's cookies in the browser: closing the windows does not end the sign-in. This page goes on trying.");
  return waitingPage({ title: tx("Signing out") }, text, longer);
}

/**
 * A right sign-in while the server does not say whose it is: the page asks again by itself (fromCard), and says so on a
 * step of its own, because what was typed on the one before is used up.
 */
function waitingView(flow) {
  const back = backTo(flow);
  const body = h("div", {}, waitingLine());
  flow.show({ title: tx("Sign in"), back }, body);
  announce(WAITS());
  return {
    card: back,
    failed: (err) => {
      body.replaceChildren(failure(err));
      endStep(back.parentNode, back);
    },
  };
}

/** Goes on after a correct password: a session, or the next step (a second factor, or its setup). `whose`: fromCard's. */
async function continueSignIn(step, flow, { whose }) {
  if (step.next === "done") {
    // Not before the recovery codes, shown this once: the tab takes the session with them.
    const who = step.recoveryCodes?.length ? null : await whose(step.token, () => waitingView(flow));
    takeSession(step.token);
    typedEmail = "";
    const opened = location.hash;
    if (flow === PAGE) history.replaceState(null, "", "/admin/#/");
    const left = step.recoveryCodesLeft;
    // On a step of its own where the sign-in goes on elsewhere, before it does.
    if (left !== undefined && flow === PAGE && goesOnElsewhere(who, opened)) {
      const go = h("button", { class: "btn primary block", type: "button", text: tx("Continue"), onclick: (e) => busy(e.currentTarget, () => flow.done(opened, who)) });
      return flow.show({ title: tx("Recovery code used") }, ...codesLeft(left), go);
    }
    const finish = async () => {
      const moves = await flow.done(opened, who);
      if (left === undefined) return;
      // «Sign in again» may go on to another page: a dialog opened before that move would close with it.
      if (moves) await new Promise((resolve) => window.addEventListener("hashchange", resolve, { once: true }));
      recoveryCodeUsed(left);
    };
    // Right after setting up a second factor: the recovery codes first, shown this once.
    if (step.recoveryCodes?.length) return flow.show({ title: tx("Recovery codes") }, recoveryCodesPanel(step.recoveryCodes, step.user?.email, finish, { heading: false }));
    return finish();
  }
  if (step.next === "second-factor") return secondFactorView(step, flow);
  return setupView(step, flow);
}

const codesLeft = (left) => [
  h("p", { text: tx("You signed in with a recovery code, which no longer works now. Recovery codes left: {0}.", left) }),
  left < 3 ? notice(tx("Make new recovery codes in My account before they run out."), true) : null,
];

/** Once after signing in with a recovery code: how many are left, and where to make new ones. */
function recoveryCodeUsed(left) {
  const dlg = modal(
    tx("Recovery code used"),
    h(
      "div",
      {},
      ...codesLeft(left),
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "button", text: tx("My account"), onclick: () => (dlg.close(), (location.hash = "#/account")) })),
    ),
  );
  dlg.classList.add("narrow");
}

/** "Back to sign-in" above a step on the page; the dialog of "Sign in again" names its own ("Back"). */
const backTo = (flow) => backLink(() => flow.back(), flow.backLabel);

/**
 * The step cannot go on (it expired, or too many wrong codes): its fields and buttons go, and the way back becomes
 * the main button, with the focus (the link above it goes, so the page has one control of that name).
 */
function endStep(card, back) {
  for (const b of card.querySelectorAll("button")) if (b !== back) b.hidden = true;
  for (const i of card.querySelectorAll("input")) i.disabled = true;
  // The lines about those buttons, and the ones that held them, go with them.
  for (const p of card.querySelectorAll(":scope > p.small, .login-links")) p.hidden = true;
  const again = h("button", { class: "btn primary block login-again", type: "button", text: back.textContent, onclick: () => back.click() });
  card.append(again);
  back.hidden = true;
  again.focus();
}

/**
 * After a setup step failed: its message, and only "Back to sign-in" once the step has ended (it expired, or a factor
 * was set up meanwhile in another tab: the server says which).
 */
function setupFailed(err, msg, back) {
  msg.replaceChildren(failure(err));
  if (ENDED.has(reason(err))) endStep(back.parentNode, back);
}

/** A 6-digit code as typed (spaces allowed), or null with the reason shown in `msg`. */
function sixDigits(input, msg) {
  const code = input.value.replace(/\s/g, "");
  if (/^\d{6}$/.test(code)) return code;
  msg.replaceChildren(notice(tx("The code must have 6 digits."), true));
  input.setAttribute("aria-invalid", "true");
  input.select();
  input.focus();
  return null;
}

/** The code of a sign-in's second factor: the authenticator app, a recovery code or a passkey. */
function secondFactorView(step, flow) {
  // One field for the code (it can be pasted), sent only with the button.
  const code = h("input", { name: "code", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 7, required: true, spellcheck: "false", placeholder: "000000" });
  const codeField = field(tx("Verification code"), code, tx("The code changes every 30 seconds."));
  const recovery = h("input", { name: "recovery", autocomplete: "off", maxlength: 20, spellcheck: "false", autocapitalize: "characters" });
  const recoveryField = field(tx("Recovery code"), recovery, tx("One of the codes you saved when you set up two-step verification. Each works once."));
  for (const i of [code, recovery]) i.addEventListener("input", () => i.removeAttribute("aria-invalid"));
  const lead = h("span");
  const submit = h("button", { class: "btn primary block", type: "submit", text: tx("Verify and sign in") });
  let useRecovery = !step.methods.includes("totp");
  const toggle = h("button", { class: "login-link", type: "button" });
  const toggleRow = h("p", { class: "login-links" }, toggle);
  const showMode = () => {
    codeField.hidden = useRecovery;
    recoveryField.hidden = !useRecovery;
    code.required = !useRecovery;
    recovery.required = useRecovery;
    lead.textContent = useRecovery ? tx("Enter one of the recovery codes you saved.") : tx("Open the authenticator app on your phone and enter the 6-digit code it shows.");
    toggle.textContent = useRecovery ? tx("Use the authenticator app") : tx("Use a recovery code");
    toggleRow.hidden = !(step.methods.includes("totp") && step.methods.includes("recovery"));
  };
  toggle.onclick = () => {
    useRecovery = !useRecovery;
    // An error about the other kind of code no longer applies.
    msg.replaceChildren();
    showMode();
    (useRecovery ? recovery : code).focus();
  };
  const msg = h("div");
  showMode();
  const back = backTo(flow);
  const failed = (err) => {
    const r = reason(err);
    msg.replaceChildren(r === "code_wrong" && useRecovery ? lastTry(err, tx("This recovery code is wrong or was already used.")) : failure(err));
    if (ENDED.has(r)) return endStep(back.parentNode, back);
    const input = useRecovery ? recovery : code;
    if (MISTYPED.has(r)) input.setAttribute("aria-invalid", "true");
    input.select();
    input.focus();
  };
  const passkey =
    step.methods.includes("passkey") && passkeysAvailable()
      ? h("button", {
          class: "btn block",
          type: "button",
          text: tx("Use a passkey"),
          onclick: (e) =>
            busy(e.currentTarget, async () => {
              msg.replaceChildren();
              await fromCard(
                back,
                async (card) => {
                  const { startAuthentication } = await loadWebAuthn();
                  const optionsJSON = await card.post("/auth/passkey/options", { pending: step.pending });
                  const response = await startAuthentication({ optionsJSON });
                  await continueSignIn(await card.settle("/auth/passkey", { pending: step.pending, response }), flow, card);
                },
                (err) => {
                  // The server refuses a passkey as it refuses a code; the person typed none.
                  msg.replaceChildren(reason(err) === "code_wrong" ? lastTry(err, tx("The passkey was not accepted. Try again, or use another way.")) : failure(err));
                  if (ENDED.has(reason(err))) endStep(back.parentNode, back);
                },
              );
            }),
        })
      : null;
  // After the password on this page: whose account this is, its address whole, and a way to another one.
  const at = Math.max(0, typedEmail.lastIndexOf("@"));
  const account =
    flow === PAGE && typedEmail
      ? h(
          "div",
          { class: "login-account" },
          h("span", { class: "login-avatar", "aria-hidden": "true", text: initials(typedEmail) }),
          h(
            "div",
            {},
            // An address longer than the line goes on under it from its "@".
            h("strong", { dir: "auto" }, typedEmail.slice(0, at), h("wbr"), typedEmail.slice(at)),
            h("span", { text: tx("Password correct") }),
            h("button", { class: "login-link", type: "button", text: tx("Change account"), onclick: () => ((typedEmail = ""), flow.back()) }),
          ),
        )
      : null;
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          // An authenticator code has 6 digits: say so here rather than send a shorter one.
          const value = useRecovery ? recovery.value.trim() : sixDigits(code, msg);
          if (!value) return;
          await fromCard(back, async (card) => continueSignIn(await card.settle("/auth/second-factor", { pending: step.pending, code: value }), flow, card), failed);
        }),
    },
    // A refused code is said above the field, where the eye starts again.
    msg,
    codeField,
    recoveryField,
    submit,
    passkey,
    toggleRow,
  );
  flow.show({ title: tx("Two-step verification"), back, lead }, account, form);
  // Without an authenticator app, a passkey is the first way offered.
  if (passkey && !step.methods.includes("totp")) {
    codeField.hidden = recoveryField.hidden = true;
    code.required = recovery.required = false;
    passkey.classList.add("primary");
    submit.hidden = true;
    lead.textContent = tx("Confirm with your passkey to finish signing in.");
    toggle.onclick = () => {
      useRecovery = true;
      // The code's button is the main one now.
      passkey.classList.remove("primary");
      recoveryField.hidden = false;
      recovery.required = true;
      submit.hidden = false;
      toggleRow.hidden = true;
      lead.textContent = tx("Enter one of the recovery codes you saved.");
      recovery.focus();
    };
    toggle.textContent = tx("Use a recovery code");
    toggleRow.hidden = !step.methods.includes("recovery");
    passkey.focus();
    return;
  }
  (useRecovery ? recovery : code).focus();
}

/** Owners and admins without a second factor set one up before they get in (or later, within their 7 days). */
function setupView(step, flow) {
  const msg = h("div");
  const back = backTo(flow);
  const failed = (err) => setupFailed(err, msg, back);
  const later = step.postponable
    ? h("button", {
        class: "btn ghost block",
        type: "button",
        text: tx("Later (due by {0})", fmtDate(step.dueAt)),
        onclick: (e) =>
          busy(e.currentTarget, () => fromCard(back, async (card) => continueSignIn(await card.settle("/auth/setup/postpone", { pending: step.pending }), flow, card), failed)),
      })
    : null;
  flow.show(
    { title: tx("Set up two-step verification"), back, lead: tx("Owners and admins must use two-step verification when they sign in with a password.") },
    // After an owner or admin reset it, say why it is asked again.
    step.afterReset ? notice(tx("Your two-step verification was reset: set it up again.")) : null,
    msg,
    h(
      "button",
      {
        class: "btn primary block",
        type: "button",
        text: tx("Authenticator app"),
        onclick: (e) => busy(e.currentTarget, () => fromCard(back, async ({ post }) => totpSetupView(step, await post("/auth/setup/totp", { pending: step.pending }), flow), failed)),
      },
    ),
    h("p", { class: "small muted", text: tx("An app on your phone that shows a new 6-digit code every 30 seconds.") }),
    passkeysAvailable()
      ? [
          h("button", { class: "btn block", type: "button", text: tx("Passkey"), onclick: () => fromCard(back, () => passkeySetupView(step, flow), failed) }),
          h("p", { class: "small muted", text: tx("This device or a security key confirms it is you, with a fingerprint, face or PIN.") }),
        ]
      : null,
    later,
  );
}

/** "Edge on Windows" from a browser's user agent; null when the browser is not one it knows. */
function agentName(ua) {
  const browser = [
    [/Edg\//, "Edge"],
    [/OPR\/|Opera/, "Opera"],
    [/Firefox\//, "Firefox"],
    [/(Chrome|CriOS)\//, "Chrome"],
    [/Safari\//, "Safari"],
  ].find(([re]) => re.test(ua))?.[1];
  const system = [
    [/Android/, "Android"],
    [/iPhone|iPad|iOS/, "iOS"],
    [/Windows/, "Windows"],
    [/Mac OS X|Macintosh/, "macOS"],
    [/CrOS/, "ChromeOS"],
    [/Linux/, "Linux"],
  ].find(([re]) => re.test(ua))?.[1];
  if (!browser) return null;
  return system ? tx("{0} on {1}", browser, system) : browser;
}

/** "Chrome on Windows" from a browser's user agent; an unknown one is shortened. */
export function browserName(ua) {
  if (!ua) return "—";
  return agentName(ua) ?? (ua.length > 40 ? `${ua.slice(0, 40)}…` : ua);
}

/**
 * The name of a new passkey (this browser and system to start with), then the browser's prompt.
 * `ended(err, msg)` takes over when the step cannot go on any more (sign-in only).
 */
export function passkeyNameForm(onName, { ended } = {}) {
  const name = h("input", { name: "name", maxlength: 64, required: true, value: agentName(navigator.userAgent) ?? tx("Passkey"), autocomplete: "off" });
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          try {
            await onName(name.value.trim());
          } catch (err) {
            if (ended && ENDED.has(reason(err))) return ended(err, msg);
            msg.replaceChildren(failure(err));
          }
        }),
    },
    field(tx("Name of this passkey"), name, tx("So you can tell your passkeys apart, for example Work laptop.")),
    msg,
    h("button", { class: "btn primary block", type: "submit", text: tx("Create passkey") }),
  );
  return { form, focus: () => name.select() };
}

function passkeySetupView(step, flow) {
  const back = backTo(flow);
  const { form, focus } = passkeyNameForm(
    (name) =>
      fromCard(
        back,
        async (card) => {
          const { startRegistration } = await loadWebAuthn();
          const optionsJSON = await card.post("/auth/setup/passkey/options", { pending: step.pending });
          const response = await startRegistration({ optionsJSON });
          await continueSignIn(await card.settle("/auth/setup/passkey", { pending: step.pending, response, name }), flow, card);
        },
        itself,
      ),
    { ended: (err, msg) => setupFailed(err, msg, back) },
  );
  flow.show({ title: tx("Passkey"), back }, form);
  focus();
}

/**
 * The QR code and key of a new authenticator, and the code that confirms it. `ended(err, msg)` takes over
 * when the step cannot go on any more (sign-in only).
 */
export function totpSetupPanel(setup, onCode, { ended } = {}) {
  const code = h("input", { name: "code", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 7, required: true, spellcheck: "false", placeholder: "000000" });
  code.addEventListener("input", () => code.removeAttribute("aria-invalid"));
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const value = sixDigits(code, msg);
          if (!value) return;
          try {
            await onCode(value);
          } catch (err) {
            if (ended && ENDED.has(reason(err))) {
              // The key of an ended setup is of no use any more: only the message stays.
              for (const el of panel.querySelectorAll(":scope > :not(form)")) el.hidden = true;
              return ended(err, msg);
            }
            msg.replaceChildren(failure(err));
            if (MISTYPED.has(reason(err))) code.setAttribute("aria-invalid", "true");
            code.select();
            code.focus();
          }
        }),
    },
    // Above the field, as at the sign-in's code step.
    msg,
    field(tx("Enter the 6-digit code it shows"), code),
    h("button", { class: "btn primary block", type: "submit", text: tx("Confirm") }),
  );
  const panel = h(
    "div",
    { class: "totp-setup" },
    h("p", { text: tx("Scan the QR code with your authenticator app, or type this key:") }),
    h("img", { class: "qr", src: setup.qrSvg, alt: tx("QR code for the authenticator app"), width: 200, height: 200 }),
    h("div", { class: "row" }, h("code", { class: "mono key", text: setup.secret }), copyButton(setup.secret.replace(/\s/g, ""))),
    form,
  );
  return { panel, focus: () => code.focus() };
}

function totpSetupView(step, setup, flow) {
  const back = backTo(flow);
  const { panel, focus } = totpSetupPanel(
    setup,
    (code) => fromCard(back, async (card) => continueSignIn(await card.settle("/auth/setup/totp/confirm", { pending: step.pending, code }), flow, card), itself),
    { ended: (err, msg) => setupFailed(err, msg, back) },
  );
  flow.show({ title: tx("Authenticator app"), back }, panel);
  focus();
}

/**
 * Recovery codes, shown once: copy, download or print them, and say they are saved before going on.
 * `heading: false` where the step's own heading already says "Recovery codes".
 */
export function recoveryCodesPanel(codes, email, onDone, { heading = true } = {}) {
  const text = [tx("Recovery codes for {0}", email ?? ""), ...codes, ""].join("\n");
  const saved = h("input", { type: "checkbox" });
  const go = h("button", { class: "btn primary block", type: "button", text: tx("Continue"), disabled: true, onclick: (e) => busy(e.currentTarget, onDone) });
  saved.onchange = () => {
    go.disabled = !saved.checked;
    if (saved.checked) delete panel.dataset.uncopied;
    else panel.dataset.uncopied = question;
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: "recovery-codes.txt" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // Until they are said to be saved, leaving them asks first (lib/ui.js mayLeave).
  const question = tx("Close without saving the recovery codes? They are not shown again.");
  const panel = h(
    "div",
    { class: "recovery-codes", "data-uncopied": question },
    heading ? h("h2", { text: tx("Recovery codes") }) : null,
    h("p", { text: tx("Each code works once. Keep them somewhere safe: they are shown only now.") }),
    h("ol", { class: "mono codes" }, codes.map((c) => h("li", { text: c }))),
    h("div", { class: "row" }, copyButton(codes.join("\n")), h("button", { class: "btn", type: "button", text: tx("Download"), onclick: download }), h("button", { class: "btn", type: "button", text: tx("Print"), onclick: () => window.print() })),
    h("label", { class: "check" }, saved, tx("I have saved them")),
    go,
  );
  return panel;
}

/**
 * The e-mail and password form of the sign-in page. "Sign in again" passes the person's own e-mail and
 * organization (`account`, the e-mail then cannot change) and its `flow`.
 */
export function passwordForm({ forgotPassword, account = null, flow = PAGE }) {
  const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true, maxlength: 320, spellcheck: "false", autocapitalize: "off", value: account?.email ?? prefillEmail, readonly: !!account });
  prefillEmail = "";
  const password = passwordInput("current-password");
  password.addEventListener("input", () => password.removeAttribute("aria-invalid"));
  const tenant = h("input", { name: "tenant", placeholder: "ten_…", maxlength: 100, autocomplete: "off" });
  const tenantField = field(tx("Organization id"), tenant, tx("Ask your administrator."));
  tenantField.hidden = true;
  // The organizations this e-mail and password open (1.0.51), to choose by name; the id field for older servers.
  const choice = h("fieldset", { class: "box org-choice", hidden: true });
  const chosen = () => choice.querySelector("input:checked")?.value ?? "";
  const offer = (orgs, current = null) => {
    choice.replaceChildren(
      h("legend", { text: tx("Organization") }),
      ...orgs.map((o) => h("label", { class: "check" }, h("input", { type: "radio", name: "organization", value: o.id, checked: o.id === current }), h("span", { dir: "auto", text: organizationName(o) }))),
    );
    choice.hidden = false;
    tenantField.hidden = true;
  };
  if (prefillTenant) {
    offer([prefillTenant], prefillTenant.id);
    prefillTenant = null;
  }
  const msg = h("div");
  const form = h(
    "form",
    {
      class: "signin-form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const send = async (card) => {
            typedEmail = email.value.trim();
            const org = account?.tenantId ?? (!choice.hidden ? chosen() : tenantField.hidden ? "" : tenant.value.trim());
            const step = await card.post("/auth/password", { email: typedEmail, password: password.value, ...(org ? { tenant: org } : {}) });
            password.value = "";
            await continueSignIn(step, flow, card);
          };
          await fromCard(msg, send, (err) => {
            if (reason(err) === "tenant_required") {
              const orgs = err.details?.organizations;
              if (Array.isArray(orgs) && orgs.length) {
                rememberOrganizations(typedEmail, orgs);
                offer(orgs, chosen() || null);
                choice.querySelector("input")?.focus();
              } else {
                tenantField.hidden = false;
                tenant.focus();
              }
            } else if (MISTYPED.has(reason(err))) {
              password.setAttribute("aria-invalid", "true");
              password.select();
              password.focus();
            }
            // Choosing is the next step, not a mistake: said plainly, not as an error.
            msg.replaceChildren(reason(err) === "tenant_required" ? notice(signInErrorText(err)) : failure(err));
          });
        }),
    },
    // A failed attempt is said above the fields, where the eye starts again.
    msg,
    field(tx("E-mail"), email),
    passwordField(tx("Password"), password),
    forgotPassword ? h("p", { class: "login-forgot" }, h("button", { class: "login-link", type: "button", text: tx("Forgot password?"), onclick: () => forgotView(email.value.trim()) })) : null,
    choice,
    tenantField,
    h("button", { class: "btn primary block", type: "submit", text: tx("Sign in") }),
  );
  return form;
}

/**
 * "Forgot password?" has an entry of its own in the browser's history, so Back (also Android's) returns to the sign-in
 * with the address in it, as in the new console, instead of leaving the page. Null while it is not open; else gives the
 * address typed so far.
 */
let forgotAddress = null;
function forgotOpen(address) {
  if (!forgotAddress) history.pushState(history.state, "");
  forgotAddress = address;
}
window.addEventListener("popstate", () => {
  if (!forgotAddress) return;
  prefillEmail = forgotAddress();
  forgotAddress = null;
  render();
});

/** Forgot password: the address, then always the same answer, whether it has an account or not. */
function forgotView(prefill) {
  const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true, maxlength: 320, spellcheck: "false", autocapitalize: "off", value: prefill });
  const msg = h("div");
  forgotOpen(() => email.value.trim());
  const back = backLink(() => history.back());
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const address = email.value.trim();
          const send = async ({ post }) => {
            await post("/auth/forgot-password", { email: address });
            sentView(address);
          };
          await fromCard(msg, send, (err) => msg.replaceChildren(failure(err)));
        }),
    },
    msg,
    field(tx("E-mail"), email),
    h("button", { class: "btn primary block", type: "submit", text: tx("Send the link") }),
  );
  showStep({ title: tx("Forgot password?"), back, lead: tx("Enter your account's e-mail: we send you a link to choose a new password.") }, form);
  email.focus();
}

/** The link is on its way, if the address has an account with a password: the page does not say whether it has. */
function sentView(address) {
  forgotOpen(() => address);
  const back = backLink(() => history.back());
  showStep(
    {
      title: tx("Check your e-mail"),
      back,
      lead: sentence(tx("If {0} belongs to an account with a password, we sent a link there to choose a new password. It works for 30 minutes."), strong(address)),
    },
    notice(tx("Can't find the e-mail? Check the spam folder, or ask for a new link.")),
    h("button", { class: "btn block", type: "button", text: tx("Send the link again"), onclick: () => forgotView(address) }),
  );
}

/**
 * The rules of a new password that the page can check while it is typed (the length, the e-mail, the organization's
 * name, the two the same): the server checks them again, and also that it is not a common password.
 */
function passwordChecks(password, again, { email, organisation }) {
  // As the server compares them (auth/password.ts): letters and digits only, without case; parts under 4 are not compared.
  const bare = (text) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const address = email.toLowerCase();
  const local = bare(address.split("@")[0] ?? "");
  const org = bare(organisation ?? "");
  const rules = [
    [tx("15 to 128 characters"), (p) => [...p.normalize("NFKC")].length >= 15 && [...p.normalize("NFKC")].length <= 128],
    [tx("Does not contain your e-mail address"), (p) => !!p && !p.normalize("NFKC").toLowerCase().includes(address) && !(local.length >= 4 && bare(p).includes(local))],
    org.length >= 4 ? [tx("Does not contain the organization's name"), (p) => !!p && !bare(p).includes(org)] : null,
    [tx("The two passwords are the same"), (p) => !!p && p === again.value],
  ].filter(Boolean);
  const items = rules.map(([text]) => {
    const state = h("span", { class: "visually-hidden" });
    // Read out whole (the rule with its state), and only when its state changes.
    return { li: h("li", { "aria-atomic": "true" }, h("i", { "aria-hidden": "true" }), h("span", { text }), state), state, ok: null };
  });
  const list = h("ul", { class: "login-rules", id: `rules-${++ids}`, "aria-label": tx("Password rules"), "aria-live": "polite" }, items.map((i) => i.li));
  const update = () =>
    rules.forEach(([, met], n) => {
      const ok = met(password.value);
      if (items[n].ok === ok) return;
      items[n].ok = ok;
      items[n].li.classList.toggle("ok", ok);
      items[n].state.textContent = ok ? tx("(met)") : tx("(not met yet)");
    });
  password.addEventListener("input", update);
  again.addEventListener("input", update);
  update();
  return list;
}

/** A set-password link that cannot be used: a new one from "Forgot password?", or from whoever sent an invitation. */
function linkInvalidView(leave) {
  const next = h("button", { class: "btn primary block", type: "button", hidden: true });
  showStep(
    {
      title: tx("This link no longer works"),
      back: backLink(() => leave(render)),
      // Before the button: it sends nothing to somebody invited who has no password yet.
      lead: `${tx("It has expired, was already used or was replaced by a newer one.")} ${tx("If it was an invitation, ask whoever invited you to send a new one.")}`,
    },
    next,
  );
  // "Ask for a new link" where the server sends them; the sign-in page otherwise.
  const offer = (forgot) => {
    next.textContent = forgot ? tx("Ask for a new link") : tx("Go to the sign-in page");
    next.onclick = () => leave(forgot ? () => forgotView("") : render);
    next.hidden = false;
  };
  fetchRead("/auth/methods")
    .then((r) => (r.ok ? r.json() : null))
    .then((o) => offer(!!o?.password?.forgotPassword), () => offer(false));
}

/**
 * The page of a set-password link (`#/set-password?token=…`). The token leaves the address bar at once
 * (history, screenshots, a shared screen); this tab keeps it until the password is set.
 */
export async function setPasswordView() {
  const fromUrl = new URLSearchParams(location.hash.split("?")[1] ?? "").get("token");
  if (fromUrl) sessionStorage.setItem(LINK_KEY, fromUrl);
  history.replaceState(null, "", "/admin/#/set-password");
  // The organization's name, logo and colours, as on the sign-in page (and on the steps that follow).
  signInBrand(tx("Set your password"));
  const token = sessionStorage.getItem(LINK_KEY);
  const app = document.getElementById("app");
  // Away from the link to the sign-in page (or `then`): the link is forgotten in this tab.
  const leave = (then = render) => {
    sessionStorage.removeItem(LINK_KEY);
    history.replaceState(null, "", "/admin/#/");
    then();
  };
  const back = () => backLink(() => leave());
  const loading = h("div", { class: "loading", role: "status" }, h("span", { class: "spinner" }), tx("Loading…"));
  app.replaceChildren(signInCard(tx("Set your password"), loading));
  let info = null;
  const check = async ({ post }) => {
    if (!token) throw new ApiError(410, { error: { code: "not_found", details: { reason: "link_invalid" } } });
    info = await post("/auth/password-link/check", { token });
  };
  await fromCard(loading, check, (err) => {
    if (reason(err) === "link_invalid") {
      sessionStorage.removeItem(LINK_KEY);
      return linkInvalidView(leave);
    }
    app.replaceChildren(signInCard({ title: tx("Set your password"), back: back() }, failure(err)));
  });
  if (!info) return;
  const invite = info.purpose === "invite";
  // The organization is named only on an installation with several (older servers do not say: named, as before).
  const org = info.sharedInstallation === false ? null : info.organisation;
  const password = passwordInput("new-password");
  const again = passwordInput("new-password", "again");
  const rules = passwordChecks(password, again, info);
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          if (password.value !== again.value) {
            msg.replaceChildren(notice(tx("The two passwords are not the same."), true));
            again.focus();
            return;
          }
          const send = async (card) => {
            const step = await card.post("/auth/password-link", { token, password: password.value });
            sessionStorage.removeItem(LINK_KEY);
            // The link is used up: a page loaded again from here on (a sign-in that waits) does not ask about it.
            history.replaceState(null, "", "/admin/#/");
            password.value = again.value = "";
            // The second factor names this link's account, not one typed earlier in this tab.
            typedEmail = info.email;
            await continueSignIn(step, PAGE, card);
          };
          await fromCard(msg, send, (err) => {
            if (reason(err) === "link_invalid") {
              sessionStorage.removeItem(LINK_KEY);
              return linkInvalidView(leave);
            }
            msg.replaceChildren(failure(err));
            if (reason(err) === "password_rule") password.focus();
          });
        }),
    },
    // An invitation shows whose account it is; the browser's password manager saves the new password under it.
    invite
      ? field(tx("E-mail"), h("input", { type: "email", name: "email", autocomplete: "username", value: info.email, readonly: true }))
      : h("input", { type: "email", autocomplete: "username", value: info.email, hidden: true, readonly: true, tabindex: "-1", "aria-hidden": "true" }),
    passwordField(invite ? tx("Password") : tx("New password"), password, tx("A sentence you remember works well."), rules.id),
    passwordField(tx("Repeat the password"), again),
    rules,
    msg,
    h("button", { class: "btn primary block", type: "submit", text: invite ? tx("Activate the account") : tx("Save the password") }),
  );
  showStep(
    invite
      ? {
          title: tx("Activate your account"),
          back: back(),
          lead: org ? sentence(tx("You have access to the console of {0}. Choose the password for your first sign-in."), strong(org)) : tx("You have access to the console. Choose the password for your first sign-in."),
        }
      : { title: tx("Choose a new password"), back: back(), lead: org ? sentence(tx("For the account {0} of {1}."), strong(info.email), strong(org)) : sentence(tx("For the account {0}."), strong(info.email)) },
    form,
  );
  password.focus();
}
