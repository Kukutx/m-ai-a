// Who is signed in, what they may open, and the sign-in page (password, single sign-on or admin key).
import { alertsSignedOut, resumeAlerts } from "./alerts.js";
import { cachedBrand, currentBrand, pageTitle } from "./brand.js";
import { nextAsk } from "./busy.js";
import { readSignInBrand, tx } from "./i18n.js";
import { cancelRefresh, render, route } from "./nav.js";
import { VIEWS } from "./pages.js";
import { WAY_KEY, endSession, fromCard, passwordForm, refusedSignIn, sentence, signInCard, signInErrorText, stepHead, waitForServer, waitToLeave } from "./signin.js";
import { NEVER, askSession, browserSession, changeIdentity, cookieSession, endBrowserSession, fetchOnce, firstSession, forgetKept, handOver, identitySignal, keepLeaving, leavingNow, onIdentityChange, onLookedAtWithoutSession, onSessionGone, onSessionSwitch, onSignInElsewhere, preferNew, prefersNew, previewOn, ranOn, reloadFor, sameOwner, sessionHeaders, signInMethods, tellNewConsole, useSession, watchLooks } from "./session.js";
import { ApiError, KEY, announce, api, busySubmit, errorNotice, errorText, field, getKey, h, hasUnsaved, icon, mayLeave, modal, notice, onConfirmRequired, onSessionEnd, present, quietAnnouncements, secretInput, setBrand, showError, signedInHere, uncopiedSecret, writing } from "./ui.js";

export let me = null;
export const allowed = (perm) => !perm || (me?.permissions ?? []).includes(perm);
/** Owner-only actions (retention, deleting assistants and widgets, admin keys); admin keys count as owners. */
export const isOwner = () => me?.role === "owner";
/** A person, with an account of their own: the provider's staff (`operator`) too; not an admin key or a support session. */
export const isPerson = (who = me) => who?.type === "user" || who?.type === "operator";

/** The provider's console: the customers. `me.providerConsole` says whether it goes on with this sign-in or asks for its own. */
export const PROVIDER_CONSOLE = "/console/platform";
/** The page an address (its #/…) names, "" when it names none. */
const pageIn = (address) => address.replace(/^#\//, "").split(/[/?]/)[0];
/** Whether an address names a page of this console that this person may open. */
const namesPage = (address) => {
  const page = pageIn(address);
  return Object.hasOwn(VIEWS, page) && allowed(VIEWS[page].perm);
};

/** How long a sign-in may take to move to the new console, the question whether it can included: this one opens then. */
const MOVE_MS = 15_000;
/** How long the new console's page may take to load before the page here takes clicks again. */
const LOAD_MS = 5_000;
const notMoved = () => new Promise((r) => setTimeout(r, MOVE_MS, false));

/** The page says that it waits by now. */
const SAID_MS = 3000;
/**
 * For a page that asks by itself who is signed in. `over()`: nobody waits for the answer any more: signed out, signed in as
 * someone else, or something else opened in the place of what was shown (a set-password link). `say()`: from SAID_MS on,
 * or at once with `now`, `show` puts in its place the page of somebody who waits, and returns it; never over a password
 * being typed or a sign-in being sent. Null: nothing is said. `said()`: whether it is.
 */
function asksByItself(show) {
  const asker = identitySignal();
  const app = document.getElementById("app");
  let shown = app?.firstElementChild;
  let card = null;
  let late = false;
  const over = () => asker.aborted || app?.firstElementChild !== shown;
  const say = (now = false) => {
    if (show && (late || now) && !card && !over() && !signingIn()) shown = card = show();
  };
  const slow = setTimeout(() => ((late = true), say()), SAID_MS);
  return { over, say, said: () => !!card, end: () => clearTimeout(slow) };
}

/**
 * Whose this tab's sign-in is. A server that is busy, starts again or is out of reach says nothing against it: it is asked
 * until it answers, and the page says so meanwhile, with a way back to the sign-in. Only a refusal ends it (401, 403).
 */
async function whoIsHere() {
  const asks = asksByItself(() => waitForServer(leaveWaiting, true));
  try {
    for (let i = 0; ; i++) {
      let failed = null;
      const who = await api("GET", "/me", undefined, { once: true }).catch((err) => void (failed = err));
      if (asks.over()) return NEVER;
      // A password begun on the sign-in page meanwhile is not cut short: the tab goes on once it is looked at again.
      if (!getKey() && signingIn()) return useSession(null), NEVER;
      if (who) return who;
      // A fault of the page itself is nothing to wait for.
      if (failed && (refusedSignIn(failed) || !(failed instanceof ApiError))) throw failed;
      asks.say();
      await nextAsk(i, failed?.retryAfter);
      if (asks.over()) return NEVER;
    }
  } finally {
    asks.end();
  }
}

/**
 * Back to sign-in from a page that waits: a sign-out, also while the server does not answer. A tab that does not know which
 * session it ran on ends none, since it may be somebody else's.
 */
function leaveWaiting() {
  const key = getKey();
  const session = key ? null : (cookieSession()?.id ?? ranOn());
  if (session) return void leaveBrowser(session);
  void alertsSignedOut();
  endSession(key);
  toSignInPage(key ? undefined : maybeSignedIn());
}

/** The new console: whoever this browser is signed in as is there, with a sign-out. */
const NEW_CONSOLE = "/console/";
/**
 * What the sign-in page says to whoever asked to be out, when the browser has, or may have, a session all the same. Where
 * the new console is served (`data-new-console`, consolePage.ts) it names that page: with CONSOLE_PREVIEW=platform this one
 * does not look for the browser's session, and would show the sign-in page to somebody still signed in.
 */
const maybeSignedIn = () => ({
  text:
    "newConsole" in document.documentElement.dataset
      ? sentence(tx("This browser may still be signed in. Before you leave this computer, open {0} and, if the console opens there, sign out."), h("a", { href: NEW_CONSOLE, text: NEW_CONSOLE }))
      : tx("This browser may still be signed in. Before you leave this computer, open the console again and, if it opens, sign out."),
  warn: true,
});

/**
 * Out of the browser's session of this id, asked of a page that waits: it is ended as soon as the server answers, and the
 * page says until then that this browser may still be signed in. No look at the tab opens the console on it meanwhile, nor
 * does the page loaded again, which goes on here. Whoever signs in in another tab meanwhile took its place: that session
 * is left alone.
 */
async function leaveBrowser(session) {
  changeIdentity();
  me = null;
  useSession(null);
  keepLeaving(session);
  const card = waitToLeave();
  void alertsSignedOut();
  let settle;
  const elsewhere = new Promise((r) => (settle = r));
  const stop = onSignInElsewhere(() => (keepLeaving(null), settle()));
  let over = false;
  for (let i = 0; leavingNow() === session; i++) {
    let after = null;
    const said = await endBrowserSession(session, true).catch((err) => void (after = err.retryAfter));
    // Somebody signed in while it was asked.
    if (leavingNow() !== session) break;
    if (!said) {
      await Promise.race([nextAsk(i, after), elsewhere]);
      continue;
    }
    over = !!said.over;
    if (over) tellNewConsole("out");
    keepLeaving(null);
  }
  stop();
  // Else something else was opened here meanwhile (a set-password link, say).
  if (card.isConnected) toSignInPage(over ? undefined : maybeSignedIn());
}

/**
 * A page loaded in a tab without a sign-in of its own goes on with the browser's console session, where there is one. A
 * server that does not say is asked until it does: a tab that ran on that session says so meanwhile, with a way to the
 * sign-in page; any other shows the sign-in page, and leaves it once there is an answer, unless something is typed there.
 * `error`: this tab's own sign-in ended, and may have moved into that session: what the sign-in page says of it.
 */
export async function findSession(error = null) {
  // Whoever ran this tab on it had asked to be out before the page was loaded.
  if (leavingNow() !== null) return leaveBrowser(leavingNow());
  const signInAgainPage = () => {
    render(error);
    return document.getElementById("app").firstElementChild;
  };
  const asks = asksByItself(error ? signInAgainPage : ranOn() !== null ? () => waitForServer(leaveWaiting, false) : null);
  try {
    for (let i = 0; ; i++) {
      let after = null;
      const session = await (i ? askSession(fetchOnce) : firstSession()).catch((err) => void (after = err.retryAfter));
      if (asks.over()) return;
      if (session !== undefined) {
        // Not over what is being typed or sent on the sign-in page: the tab goes on once it is looked at again.
        if (signingIn()) return void (session && watchLooks());
        useSession(session);
        if (session) render();
        // The sign-in page is there already for a tab that never ran on it, or whose own sign-in ended a while ago.
        else if (error ? !asks.said() : asks.said()) render(error ?? undefined);
        return;
      }
      watchLooks();
      asks.say(true);
      await nextAsk(i, after);
      if (asks.over()) return;
    }
  } finally {
    asks.end();
  }
}

/** `address`: what the person had opened when they signed in (the sign-in clears it before it ends); `who`: /me, once asked. */
export async function signedIn(address = location.hash, who = null) {
  // Whoever was here before: their requests on the way are cancelled and what was kept for them forgotten, first.
  changeIdentity();
  const asker = identitySignal();
  me = null;
  me = who ?? (await whoIsHere());
  // The provider's staff work in the provider's console: without a page of this one in the address, the sign-in moves
  // there. So it does for a browser that chose the new console: what the address asked is done (a sign-in). A sign-in that
  // cannot move (single sign-on, a passkey as the only second factor) goes on here.
  const toProvider = me.providerConsole === "this-sign-in" && !namesPage(address);
  // Signed in from here on: the card they came from takes no more clicks while the page sees where they go on.
  const shown = [...(document.getElementById("app")?.children ?? [])];
  const still = (yes) => {
    for (const el of shown) el.inert = yes;
  };
  still(true);
  const key = getKey();
  if (key && (toProvider || prefersNew())) {
    let late = false;
    const move = async () => {
      // Answered only once this console has opened instead: the sign-in stays here.
      if (!toProvider && (!(await newConsoleOffered()) || late || asker.aborted)) return false;
      const { ok } = await handOver(key);
      // Also once this console has opened instead: the tab goes on in the browser's cookie, since its own credential is over.
      if (ok && getKey() === key) sessionStorage.removeItem(KEY);
      return ok;
    };
    if (await Promise.race([move(), notMoved()])) {
      location.assign(toProvider ? PROVIDER_CONSOLE : `/console/${location.hash}`);
      // Still here: the load was stopped, or the browser shows this page again as it was left (Back).
      setTimeout(still, LOAD_MS, false);
      return;
    }
    late = true;
  }
  // Signed out, or someone else signed in, while it tried to move: the page is theirs.
  if (asker.aborted) return NEVER;
  setBrand(me.brand, "console");
  const first = Object.entries(VIEWS).find(([, v]) => allowed(v.perm));
  // They asked for this page and not for the customers ("My account" of the provider's console opens it so): it opens.
  if (me.providerConsole && namesPage(address) && location.hash !== address) location.hash = address;
  // An address without a page's name keeps what follows (the days: #/?days=30), as route() does (admin.js).
  const rest = pageIn(location.hash) ? "" : location.hash.replace(/^#?\/?/, "");
  if (!namesPage(location.hash)) location.hash = `#/${first ? first[0] : "overview"}${rest}`;
  render();
}

/** Back from the identity provider: #/login?code=… or #/login?error=…; resolves to an error text, or undefined once signed in. */
export async function finishSso() {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const code = params.get("code");
  history.replaceState(null, "", "/admin/#/");
  if (!code) return params.get("error") ?? "";
  const res = await fetch("/auth/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const data = await res.json().catch(() => null);
  if (!res.ok) return data?.error?.message ?? tx("Sign-in failed");
  sessionStorage.setItem(KEY, data.token);
  sessionStorage.removeItem(WAY_KEY);
  await signedIn();
  return undefined;
}

const WRONG_KEY = () => tx("This key is wrong or has been revoked. Check it, or ask your administrator for a new one.");

/** The admin key field and its checks, shared by the sign-in page and "Sign in again". */
function keyForm({ submitLabel, onKey, submitClass = "btn" }) {
  const input = h("input", { type: "password", name: "adminKey", placeholder: "ga_admin_…", autocomplete: "off", "aria-label": tx("Admin key") });
  const msg = h("div");
  const fail = (content) => {
    msg.replaceChildren(content);
    input.setAttribute("aria-invalid", "true");
    input.focus();
    input.select();
  };
  input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const key = input.value.trim();
          // Nothing to send: say so here, without asking the server.
          if (!key) return fail(notice(tx("Enter the admin key."), true));
          msg.replaceChildren();
          const send = async ({ whose }) => {
            const who = await whose(key);
            sessionStorage.setItem(KEY, key);
            await onKey(who);
            // Signed in with a key now: "Sign in again" offers the key first.
            sessionStorage.removeItem(WAY_KEY);
          };
          await fromCard(msg, send, (err) => {
            sessionStorage.removeItem(KEY);
            fail(err.status === 401 && refusedSignIn(err) ? notice(WRONG_KEY(), true) : errorNotice(err));
          });
        }),
    },
    field(tx("Admin key"), input, tx("Your administrator gives you the key. It is kept only in this browser tab.")),
    msg,
    h("button", { class: submitClass, type: "submit", text: submitLabel }),
  );
  return { form, input, hint: form.querySelector(".hint") };
}

/** "Other ways to sign in": a fold that starts closed, with a key in front and an arrow that turns when open. */
const otherWays = (...content) =>
  h("details", { class: "fold other-ways" }, h("summary", {}, h("span", { class: "other-ways-key" }, icon("key")), h("span", { text: tx("Other ways to sign in") }), icon("down")), ...content);

/** Where the provider's console sends whoever it is not for (CLASSIC_SIGN_IN in the new console's session/api.ts). */
const SENT_HERE = "#/sign-in-here";

/** The first empty field of a form on screen (the e-mail, or the password once the e-mail is there). */
const firstEmpty = (el) => [...el.querySelectorAll("input")].find((i) => !i.value && !i.readOnly && (i.checkVisibility?.() ?? i.offsetParent !== null)) ?? el.querySelector("input");

/**
 * The sign-in page: e-mail and password first where the organization allows them, single sign-on below,
 * the admin key folded under "Other ways to sign in" (it is for automation and emergencies). With no
 * other way set up, the key form is the page. On a new installation (no account has a password yet and
 * there is no single sign-on) the key comes first and the password form is folded.
 */
/**
 * Whether this browser lacks something the console's pages are drawn with (the guides name the first versions with all of
 * it, «Signing in to the console»): asked of the browser itself, never read from its name.
 */
const tooOld = () =>
  !("popover" in HTMLElement.prototype) ||
  !("CSSPropertyRule" in globalThis) ||
  !["selector(:has(a))", "(container-type:inline-size)", "(grid-template-rows:subgrid)", "(color:color-mix(in srgb,red,blue))"].every((need) => globalThis.CSS?.supports?.(need) ?? true);

export function loginView(error) {
  signInBrand();
  // After Sign out, "Signed in." must not stay in the status line of the sign-in page.
  quietAnnouncements();
  // A session that ended is not a mistake of the person's: a warning, not an error (read out at once, as an error is).
  const msg = h("div", {}, error?.warn ? h("div", { class: "notice warn", role: "alert" }, ...[error.text].flat()) : error ? notice(error, true) : null);
  // Sent here from the provider's console: where one is now. Nothing about what was typed there.
  const here = !error && location.hash === SENT_HERE ? h("div", { class: "notice", id: "login-here", text: tx("Sign in here: this is your organization's console.") }) : null;
  // Read out with the first field, which takes the focus.
  const start = (field) => {
    if (!field) return;
    if (here) field.setAttribute("aria-describedby", [here.id, field.getAttribute("aria-describedby")].filter(Boolean).join(" "));
    field.focus();
  };
  // Under the heading, with the e-mail and password form: what to enter.
  const lead = h("p", { class: "login-sub", hidden: true, text: tx("Enter the details of your account.") });
  const methods = h("div");
  const others = h("div");
  const { form, input, hint } = keyForm({ submitLabel: tx("Sign in with key"), submitClass: "btn block", onKey: (who) => (msg.replaceChildren(), signedIn(undefined, who)) });
  const load = (again = false) => {
    methods.replaceChildren(h("div", { class: "loading", role: "status" }, h("span", { class: "spinner" }), tx("Loading…")));
    others.replaceChildren();
    // Only a failed request says "could not be loaded": a mistake in showing the answer is not hidden behind it.
    const show = (o) => {
      const parts = [];
      if (o.password?.enabled) parts.push(passwordForm({ forgotPassword: o.password.forgotPassword }));
      if (o.sso?.enabled) parts.push(ssoForm(o.sso, { primary: !parts.length }));
      const ways = parts.flatMap((p, i) => (i ? [h("p", { class: "or", text: tx("or") }), p] : [p]));
      if (o.keyFirst || !parts.length) {
        form.querySelector('[type="submit"]').classList.add("primary");
        // The notice says where the key is; "your administrator gives it to you" would not be true here.
        if (hint) hint.hidden = !!o.keyFirst;
        methods.replaceChildren(...(o.keyFirst ? [notice(tx("No account has a password yet: sign in with the admin key. The installation guide says where to find it."))] : []), form);
        if (parts.length) others.replaceChildren(otherWays(...ways));
        start(input);
        return;
      }
      methods.replaceChildren(...ways);
      // The line that says where one is asks to sign in already.
      lead.hidden = !o.password?.enabled || !!here;
      others.replaceChildren(otherWays(form));
      start(firstEmpty(methods));
    };
    signInMethods().then(show, () => {
      // The page cannot tell which ways this server offers: say so, and keep the key where it usually is.
      const retry = h("button", { class: "btn primary block", type: "button", text: tx("Try again"), onclick: () => load(true) });
      methods.replaceChildren(notice(tx("The ways to sign in could not be loaded. Check the connection and try again."), true), retry);
      others.replaceChildren(otherWays(form));
      if (again) retry.focus();
    });
  };
  load();
  const old = tooOld() ? h("div", { class: "notice warn", text: tx("This browser is too old for the console: some pages will not work. Update it to Chrome or Edge 117, Firefox 128, Safari 17 or later.") }) : null;
  typedSignIn = new Set();
  signInPage = signInCard(null, lead, old, here, msg, methods, others);
  // An address alone does not keep the page: whoever signs in in another tab may go on here.
  signInPage.addEventListener("input", (e) => e.isTrusted && e.target.type !== "email" && typedSignIn.add(e.target));
  return signInPage;
}
/** The sign-in page shown last: on screen (isConnected) until a step after it, a set-password link or the console takes its place. */
let signInPage = null;
/** The fields the person typed in there. */
let typedSignIn = new Set();

/** Single sign-on: one button, and the organization id when several organizations use it. */
function ssoForm(o, { primary }) {
  const tenant = h("input", { name: "tenant", placeholder: "ten_…", "aria-label": tx("Organization id") });
  return h(
    "form",
    {
      onsubmit: (e) => {
        e.preventDefault();
        location.href = `/auth/oidc/start${o.tenantRequired ? `?tenant=${encodeURIComponent(tenant.value.trim())}` : ""}`;
      },
    },
    o.tenantRequired ? field(tx("Organization id"), tenant, tx("Ask your administrator.")) : null,
    h("button", { class: `btn${primary ? " primary" : ""} block`, type: "submit", text: tx("Sign in with single sign-on") }),
  );
}

/**
 * The brand of the pages shown before signing in (the sign-in page, a set-password link and the steps after it):
 * the last one shown here, then the server's (it may have changed). `title` names the page in the tab.
 */
export function signInBrand(title = tx("Sign in")) {
  setBrand(cachedBrand("signin") ?? currentBrand(), "signin");
  pageTitle(title);
  readSignInBrand()
    .then((b) => {
      // Signed in meanwhile: the organization's own brand applies.
      if (b && !signedInHere()) setBrand(b, "signin");
    })
    .catch(() => {});
}

/** The sign-in page's message after a session ended (it expired, was revoked, or the key was). */
export const sessionEnded = () => ({ text: tx("Your session ended or the key was revoked: sign in again."), warn: true });

/** Leaves the console for the sign-in page: dialogs close, the key is forgotten. */
function toSignInPage(error) {
  // Nothing asked for the one leaving answers on the sign-in page, or for whoever signs in next.
  changeIdentity();
  // A refresh still waiting (a source that syncs, say) would draw a page over the sign-in card.
  cancelRefresh();
  sessionStorage.removeItem(KEY);
  sessionStorage.removeItem(WAY_KEY);
  useSession(null);
  me = null;
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  render(error);
}

export async function signOut() {
  if (!(await mayLeave(document, { end: true }))) return;
  // This browser keeps no push subscription of theirs (the server forgets its computer with the sign-in).
  await alertsSignedOut();
  const key = getKey();
  // The page's requests still on their way are cancelled before the session ends (they would come back refused).
  changeIdentity();
  const asker = identitySignal();
  // On the browser's console session: the server ends it and clears the cookie.
  if (!key && cookieSession()) {
    const said = await endBrowserSession(cookieSession().id)
      // Signed in again in another tab: the same person asks to be out of that session as well.
      .then((first) => (first.now && sameOwner(first.now) ? endBrowserSession(first.now.id) : first))
      .catch(() => null);
    // Asked again meanwhile: that one says how it went.
    if (asker.aborted) return;
    // This browser is still signed in, and the page says so.
    if (!said) {
      render();
      void resumeAlerts();
      return showError(tx("The sign-out did not reach the server. Check the connection and try again before you leave this device."));
    }
    // Somebody else's by now: theirs goes on.
    if (said.now) return toSignInPage(maybeSignedIn());
    tellNewConsole("out");
  }
  else if (key?.startsWith("ga_cs_") || key?.startsWith("ea_cs_")) await api("POST", "/logout").catch(() => {}); // alias until 1.0.48
  toSignInPage();
}

/**
 * "Try the new console", offered where the new console can confirm a change in this version: on the browser's
 * console session already, with an admin key, or a password sign-in with an authenticator app or no second factor.
 */
export async function newConsoleOffered() {
  if (!(await previewOn())) return false;
  if (!getKey()) return !!cookieSession();
  if (me?.type === "api_key") return true;
  const sec = await api("GET", "/me/security").catch(() => null);
  if (sec?.sessions.find((x) => x.current)?.method !== "password") return false;
  return sec.secondFactors.includes("totp") || (sec.password && !sec.secondFactors.includes("passkey"));
}

/** Hands this tab's sign-in over to the browser's console session, remembers the choice and opens the new console. */
export async function tryNewConsole() {
  if (!(await mayLeave(document, { end: true }))) return;
  const key = getKey();
  if (key) {
    // The requests still on their way carry the credential the hand-over ends: cancelled first.
    changeIdentity();
    const r = await handOver(key);
    if (!r.ok) {
      // Still signed in here: the console is drawn again, then says why.
      render();
      return showError(new ApiError(r.status, r.data));
    }
    sessionStorage.removeItem(KEY);
  }
  preferNew();
  location.assign("/console/");
}

/**
 * "Customers", in the menu of the provider's staff: the provider's console, with this tab's sign-in moved there. No page
 * of that console opens in a tab that still holds this one's credential: when the move fails this console stays, says
 * why, and its menu has the way of a sign-in that cannot move (a link to another tab, admin.js).
 */
export async function openProviderConsole() {
  if (!(await mayLeave(document, { end: true }))) return;
  const key = getKey();
  if (key) {
    // As in tryNewConsole: nothing still on its way carries the credential the hand-over ends.
    changeIdentity();
    const r = await handOver(key);
    if (!r.ok) {
      me = { ...me, providerConsole: "own-sign-in" };
      render();
      return showError(r.status === 409 ? tx("This sign-in cannot move to the provider's console. Choose Customers again: that console opens in another tab, with a sign-in of its own.") : new ApiError(r.status, r.data));
    }
    sessionStorage.removeItem(KEY);
  }
  location.assign(PROVIDER_CONSOLE);
}

// ------------------------------------------------------------------ confirming again
// On the browser's console session, a call that gives a way in (a key, an invitation, single sign-on...) asks the
// person to confirm it: a code from the authenticator app, the password of a person without a second factor, or the
// key typed again. The proof is for that exact request, once; then the call is sent again.
onConfirmRequired(({ method, path, body, methods }) => {
  const how = methods[0];
  if (!how) {
    showError(tx("This sign-in cannot confirm this action yet. Sign in to the classic console with your password or the admin key to do it."));
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let confirmed = false;
    const input =
      how === "totp"
        ? h("input", { name: "code", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 7, spellcheck: "false", required: true })
        : how === "key"
          ? secretInput({ name: "adminKey", required: true })
          : h("input", { type: "password", name: "current", autocomplete: "current-password", required: true });
    const label = { totp: tx("Code from your authenticator app"), password: tx("Current password"), key: tx("Admin key") }[how];
    // A refused proof names what was asked.
    const wrong = { totp: tx("The code is wrong. Check that your phone's time is correct."), password: tx("The current password is wrong."), key: tx("The admin key is wrong.") }[how];
    const msg = h("div");
    const form = h(
      "form",
      {
        onsubmit: (e) =>
          busySubmit(e, async () => {
            msg.replaceChildren();
            const value = input.value.trim();
            if (how === "totp" && !/^\d{6}$/.test(value.replace(/\s/g, ""))) return msg.replaceChildren(notice(tx("The code must have 6 digits."), true));
            const proof = how === "totp" ? { code: value.replace(/\s/g, "") } : how === "key" ? { key: value } : { password: input.value };
            const res = await fetch("/v1/admin/session/confirm", {
              method: "POST",
              headers: { ...sessionHeaders(), "content-type": "application/json" },
              body: JSON.stringify({ method, path: `/v1/admin${path}`, ...(body !== undefined ? { body } : {}), ...proof }),
            }).catch(() => null);
            if (res?.status === 204) {
              confirmed = true;
              dlg.close();
              return;
            }
            const err = new ApiError(res?.status ?? 0, await res?.json().catch(() => null));
            input.setAttribute("aria-invalid", "true");
            input.select();
            // Why, when the server says it (a code already used, too many of them); else that it is wrong.
            const why = err.details?.reason ? (signInErrorText(err) ?? (err.details.reason === "step_up" ? wrong : null)) : null;
            msg.replaceChildren(why ? notice(why, true) : errorNotice(err));
          }),
      },
      notice(tx("This action gives access to the console or to restricted content: confirm it is you to go on.")),
      field(label, input),
      msg,
      h("div", { class: "row end" }, h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: () => dlg.close() }), h("button", { class: "btn primary", type: "submit", text: tx("Confirm") })),
    );
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    const dlg = modal(tx("Confirm it is you"), form);
    dlg.classList.add("narrow", "confirm-again");
    dlg.addEventListener("close", () => resolve(confirmed));
    input.focus();
  });
});

// ------------------------------------------------------------------ session ended
// When the server refuses the key of a signed-in session (it expired or was revoked), the page and
// any open form stay as they are and a dialog asks to sign in again (the password, or a key): after that, Save works.
let asking = false;
// «Sign in again» closed without signing in: what the page asks by itself (a refresh, a check) is refused without asking
// again, whatever the person clicks or types meanwhile; what they ask for (ui.js, personAsks) asks again.
let setAside = false;
// A request of the person's was refused while the browser's console session was looked for.
let askedMeanwhile = false;
// Where the person was going when the page asked them to sign in: opened once they have.
let goTo = null;
// A question that waits for the person to stop writing.
let putOff = null;
/**
 * Asks, for a refused request: one the page made by itself never cuts into what is being written, and asks at the first
 * pause, unless they signed in again in another tab meanwhile (backAgain).
 */
const askFor = (person) => {
  clearTimeout(putOff);
  if (!me || (setAside && !person)) return;
  if (person || !writing(3000)) return signInAgain(person);
  const again = () => !asking && !signedInHere() && askFor(false);
  putOff = setTimeout(() => (writing(3000) || asking ? again() : backAgain().finally(again)), 250);
};
/**
 * The same once `ready`, unless this tab is signed in again by then, and a turn later: what the request itself says of the
 * refusal is there by then, and signInAgain takes it over.
 */
function askOnce(ready, person) {
  asking = true;
  askedMeanwhile = person;
  ready.then(() =>
    setTimeout(() => {
      asking = false;
      if (!signedInHere()) askFor(askedMeanwhile);
    }),
  );
}
// How the browser's console session that ended was signed in: a tab that found it never signed in itself.
let endedWay = null;
function ended(key, sentOn = cookieSession()?.id ?? null, person = false) {
  // Not signed in yet: this is the sign-in itself, which shows its own message.
  if (!me) return false;
  // A late answer to a request sent with an older key (before "Sign in again"): the session in use is fine.
  if (key !== getKey()) return true;
  if (!key) {
    // The same for one sent on another console session, or on none before this tab found the browser's.
    if (sentOn !== (cookieSession()?.id ?? null)) return true;
    // The browser's console session ended (signed out in another tab, expired, unused too long): the tab leaves it.
    if (cookieSession()) {
      endedWay = cookieSession().method;
      useSession(null);
    }
    // With neither a key nor that session (after "Sign in again" was closed, say), a refused request of the person's asks
    // again, one of the page's own does not; while the dialog is open, a late answer changes nothing.
    if (asking) askedMeanwhile ||= person;
    else askOnce(Promise.resolve(), person);
    return true;
  }
  endedWay = null;
  sessionStorage.removeItem(KEY);
  if (asking) {
    askedMeanwhile ||= person;
    return true;
  }
  // The sign-in of this tab may have moved into the browser's cookie (another tab of it opened the new console): then
  // it goes on there. Someone else may be there as well, so whose session it is comes first (backAgain).
  askOnce(backAgain().catch(() => {}), person);
  return true;
}
onSessionEnd(ended);
// The keep-alive found the browser's console session ended: as a refused request.
onSessionGone(() => ended(null));
/** The question who the browser's session is, while it is on its way: asked once, however often the tab is looked at. */
let looking = null;
onIdentityChange(() => (looking = null));
/**
 * A tab without its sign-in looks for the browser's session: when it is looked at again, since someone may have signed in
 * again in another tab meanwhile, and once its own sign-in ended. The same person goes on where they were, with what was
 * open and typed (drawn afresh when their role or sites changed), but not while they sign in in "Sign in again". For
 * anyone else the page is loaded again, and whoever stays on it keeps being asked to sign in: this tab never runs on a
 * session that is not theirs. A tab with a sign-in of its own (an admin key, say) looks for nothing. The sign-in
 * page goes on with whoever signed in in another tab, but not while something is typed or sent there.
 */
async function backAgain() {
  const before = me;
  const asker = identitySignal();
  // Nor on a session this tab is leaving.
  if (leavingNow() !== null || signedInHere() || signingIn() || !(before || signInPage?.isConnected)) return;
  const asked = (looking ??= browserSession());
  const session = await asked;
  if (looking === asked) looking = null;
  // Signed in here meanwhile (another look may have been faster) or about to, or signed out.
  if (!session || asker.aborted || me !== before || signedInHere() || signingIn()) return;
  if (!before) {
    if (!signInPage?.isConnected) return;
    useSession(session);
    return render();
  }
  if (session.tenantId !== before.tenantId || session.actor.id !== before.id) return void (await reloadFor(session));
  useSession(session);
  // Nothing is typed or sent in the dialog while the page asks who they are now.
  const dlg = againDialog;
  const body = dlg?.querySelector(".dlg-body");
  const at = document.activeElement;
  if (body) body.inert = true;
  try {
    await resumed(before, () => dlg && closeUnasked(dlg));
  } catch {
    // Not told (too many requests, a busy server): the tab is as it was, and asks again when next looked at.
    if (cookieSession()?.id === session.id) useSession(null);
    if (!body) return;
    body.inert = false;
    if (body.contains(at) && !dlg.querySelector(".top").contains(document.activeElement)) at.focus();
  }
}
/**
 * Whether the person is signing in, in "Sign in again" or on the sign-in page: they typed something there, or what they
 * sent is being answered. A password filled in by the browser or a password manager is there before they did anything: it
 * does not count.
 */
const signingIn = () => typingIn(againDialog, typedAgain) || (!!signInPage?.isConnected && typingIn(signInPage, typedSignIn));
const typingIn = (el, typed) => !!el && (!!el.querySelector('[aria-busy="true"]') || [...typed].some((i) => i.isConnected && !!i.value && !i.matches(":autofill")));
/**
 * Closes "Sign in again" though nobody signed in there. The person may be about to type their password (the click into
 * its field is what the tab was looked at again for): the focus goes to the title of what is open, not back into a text,
 * where the password would be read, saved, or sent to a visitor with Enter.
 */
function closeUnasked(dlg) {
  if (!dlg.open) return;
  dlg.close();
  const under = [...document.querySelectorAll("dialog[open]")].at(-1);
  // A page on a phone may show no title (an open conversation).
  for (const el of under ? [under.querySelector(".top h2"), under] : [document.querySelector("section.page:not(.pending) #page-title"), document.querySelector("#main")]) {
    if (!el) continue;
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}
onLookedAtWithoutSession(backAgain);
// The same person goes on with another session of theirs (signed in again in another tab): who are they now?
onSessionSwitch(() => me && resumed(me, undefined, true).catch(() => {}));

/** Signed out of this tab under the page ("Sign in again" closed): the next step asks again, and goes on `to` there after. */
export function askToSignInAgain(to = null) {
  if (!me) return;
  goTo = to;
  if (!asking) signInAgain();
  else askedMeanwhile = true;
}

const sameSites = (a, b) => (!a || !b ? !a && !b : a.length === b.length && a.every((id) => b.includes(id)));
/**
 * The same person in the same role and sites; for admin keys, a key of the same organization and role (a new one after
 * a revoked one, say). A role or sites changed meanwhile count as someone else: the page drawn for them is not theirs.
 */
const sameIdentity = (a, b) =>
  a.tenantId === b.tenantId && a.type === b.type && (a.id === b.id || a.type === "api_key") && a.role === b.role && sameSites(a.widgetScope, b.widgetScope);
const samePerson = (a, b) => a.tenantId === b.tenantId && a.type === b.type && a.id === b.id;

/** Signed in again (in the dialog, which `close` closes, or found on the browser's console session): the page goes on where it was. */
async function resumed(before, close = () => {}, quiet = false, who = null) {
  const next = who ?? (await api("GET", "/me"));
  const to = goTo;
  goTo = null;
  if (!sameIdentity(before, next)) {
    // The same person whose role or sites changed, with something typed or a secret shown once: the page reloads for
    // them, as for a changed role found by a request, so the browser asks first and Stay keeps it. What modules kept is
    // forgotten; their requests on the way are theirs and go on, so a save already sent still answers after Stay.
    if (samePerson(before, next) && (hasUnsaved() || uncopiedSecret())) {
      close();
      forgetKept();
      location.reload();
      return;
    }
    // Someone else, another organization, or nothing typed: start afresh (signedIn forgets what was on screen first).
    close();
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
    // Not drawn for them after all: the sign-in page, not the page of the one before.
    return signedIn().catch((err) => toSignInPage(errorText(err)));
  }
  me = next;
  setBrand(next.brand, "console");
  setAside = false;
  close();
  // The alerts on this computer ended with the sign-in before: registered with this one, when they are on.
  void resumeAlerts();
  // The messages that asked to sign in again are answered now: they go, and so do error dialogs that only said that.
  for (const el of document.querySelectorAll("[data-session-ended]")) {
    const shown = el.closest("dialog.shown-error");
    if (shown) shown.close();
    else el.remove();
  }
  const open = document.querySelector("dialog[open]");
  // Where they were going, asking first about what is typed here (admin.js); else, with nothing typed waiting, the page
  // again with fresh data.
  if (to && to !== location.hash) location.hash = to;
  else if (!open && !hasUnsaved()) route();
  if (!quiet) announce(open || hasUnsaved() ? tx("Signed in again. You can save now.") : tx("Signed in again."));
}

/** "Sign in again" while it is open. */
let againDialog = null;
/** The fields the person typed in there. */
let typedAgain = new Set();
/** `person`: they asked for it just now, so the focus goes to the first field. Else it stays out of it while the focus is in a text: what is being written never ends up in the password. */
function signInAgain(person = false) {
  asking = true;
  const toField = !writing(person ? 3000 : undefined);
  // What the refused request said is said here.
  for (const el of document.querySelectorAll("dialog.shown-error [data-session-ended]")) el.closest("dialog").close();
  const before = me;
  // Signed in with a password: the same person signs in again here, with the second factor if they have one.
  const withPassword = isPerson(before) && !!before.email && (endedWay ?? sessionStorage.getItem(WAY_KEY)) === "password";
  const done = (who) => resumed(before, () => dlg.close(), false, who);
  const body = h("div");
  // The steps after the password (a second factor, its setup) show in this dialog, not on the page.
  const flow = {
    show(head, ...content) {
      const { title, back, lead } = stepHead(head);
      body.replaceChildren(...present(back, h("h3", { tabindex: "-1", text: title }), lead ? h("p", { class: "login-sub" }, ...[lead].flat()) : null, ...content));
      body.querySelector("h3").focus();
    },
    back: () => start(),
    backLabel: tx("Back"),
    done: (_address, who) => done(who),
  };
  const start = (focus = true) => {
    const { form, input } = keyForm({ submitLabel: tx("Sign in"), submitClass: withPassword ? "btn block" : "btn primary block", onKey: done });
    const password = withPassword ? passwordForm({ forgotPassword: false, account: before, flow }) : null;
    body.replaceChildren(
      // Not a mistake of the person's: a warning, as on the sign-in page (read out at once).
      h("div", { class: "notice warn", role: "alert", text: withPassword ? tx("Your session ended. Sign in again to go on: what you typed is kept.") : tx("Your session ended or the key was revoked. Sign in again to go on: what you typed is kept.") }),
      password ?? form,
      // Spread, not null: replaceChildren() would print null as text.
      ...(password ? [otherWays(form)] : []),
      h("p", { class: "small muted", style: "margin-top:14px", text: tx("To sign in with single sign-on or as someone else, go to the sign-in page. Changes not saved yet are lost.") }),
      h("button", { class: "btn ghost", type: "button", text: tx("Go to the sign-in page"), onclick: () => toSignInPage(sessionEnded()) }),
    );
    if (focus) (password ? password.querySelector('input[autocomplete="current-password"]') : input).focus();
  };
  const dlg = (againDialog = modal(tx("Sign in again"), body));
  dlg.classList.add("narrow", "sign-in-again");
  typedAgain = new Set();
  dlg.addEventListener("input", (e) => e.isTrusted && e.target.type !== "email" && typedAgain.add(e.target));
  dlg.addEventListener("close", () => {
    asking = false;
    setAside = !signedInHere();
    goTo = null;
    againDialog = null;
  });
  start(toField);
}
