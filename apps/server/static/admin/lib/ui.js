// Shared building blocks: DOM helper, numbers, API client and its errors, dialogs, unsaved-changes guard,
// form fields, icons, theme and language pickers.
import { LANG, LANGS, plural, setLang, tx } from "./i18n.js";
import { brandLogos, brandName, contactHref, currentBrand, PRODUCT_MARK, useBrand } from "./brand.js";
import { frameBand, frameFooter, mountFrame } from "./frame.js";
import { retryAfter } from "./busy.js";
import { NEVER, cookieSession, identitySignal, onIdentityChange, reloadFor, requestAs, saidByServer, sameOwner, sessionHeaders } from "./session.js";
import { accessChoice, accessTags, askParts, groupsProblem, keyAccessTags, nameList, splitQuestion } from "./words.js";
import { route } from "./nav.js";
import { draftOf, draftTitles, dropDrafts } from "./drafts.js";
import { bareLabel } from "./labels.js";
import { MENU_ICONS } from "./tokens.js";

export const KEY = "m-ai-a-admin-key";
export const app = document.getElementById("app");

// ------------------------------------------------------------------ helpers
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
/** The children that are really there: leaves out null, undefined and false (append() would print them as text). */
export const present = (...kids) => kids.flat().filter((c) => c !== null && c !== undefined && c !== false);
/** A query parameter of the current view (`#/view?name=value`). */
export const hashParam = (name) => new URLSearchParams(location.hash.split("?")[1] ?? "").get(name);
/** The page open now (`#/view/…?…`), as the shell names it. */
export const currentPage = () => (location.hash.replace(/^#\//, "") || "overview").split(/[/?]/)[0];
/**
 * A date and time to the minute (seconds only add noise in lists and messages), with ordinary spaces: for files that
 * other programs read (CSV), as before 1.0.55.
 */
export const fmtDateText = (s) => (s ? new Date(s).toLocaleString(LANG, { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
/**
 * The same on screen, on one line: its spaces are no-break spaces, so a narrow column never splits it (a date without
 * spaces, as «17/12/2026», does not break on its own).
 */
export const fmtDate = (s) => fmtDateText(s).replace(/ /g, "\u00a0");
/** The same for a list that is short of width: the date may leave its time to the next line, each of them whole. */
export const fmtDateTwoLines = (s) => fmtDate(s).replace("\u00a0", " ");
/** A time in few characters, as in mail lists: the time today, the day this year, else the date. */
export function fmtShortWhen(s) {
  if (!s) return "—";
  const d = new Date(s);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(LANG, { day: "numeric", month: "short" });
  return d.toLocaleDateString(LANG, { year: "numeric", month: "numeric", day: "numeric" });
}
/** The browser's IANA time zone for the server's day counts (`tz`); UTC when it has none or gives an offset. */
export const viewerZone = () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && /^[A-Za-z]/.test(zone) ? zone : "UTC";
};
export const getKey = () => sessionStorage.getItem(KEY);
/** Signed in in this tab: with its own credential, or on the browser's console session (CONSOLE_PREVIEW). */
export const signedInHere = () => !!getKey() || !!cookieSession();
/** The credential headers of a request: the tab's own as before, or the browser's console session when the tab has none. */
export const authHeaders = (key = getKey()) => (!key && cookieSession() ? sessionHeaders() : { authorization: `Bearer ${key}` });

/** The server's markers for masked personal data, by type, in the console's language. */
const MASKED = () => ({
  email: tx("[e-mail hidden]"),
  "tax id": tx("[tax ID hidden]"),
  iban: tx("[IBAN hidden]"),
  vat: tx("[VAT number hidden]"),
  card: tx("[card number hidden]"),
  phone: tx("[phone number hidden]"),
});
/** A stored text with its masked-data markers ("[email]", "[tax id]"…) in words. */
export function maskedText(text) {
  const words = MASKED();
  return String(text ?? "").replace(/\[(email|tax id|iban|vat|card|phone)\]/g, (_, kind) => words[kind]);
}

// ------------------------------------------------------------------ numbers
/** A number in the console's language (1,234 / 1.234). */
export const fmtNumber = (n) => Number(n ?? 0).toLocaleString(LANG);
const unit = (u, n, digits = 1) => new Intl.NumberFormat(LANG, { style: "unit", unit: u, unitDisplay: "short", maximumFractionDigits: digits }).format(n);
/** A duration: milliseconds under a second, seconds above, with the unit in the console's language. */
export const fmtDuration = (ms) => (Math.abs(ms) < 1000 ? unit("millisecond", Math.round(ms), 0) : unit("second", ms / 1000));
/** Time that has passed, rounded down: "12 min", "3 h 5 min", "2 days" (at least 1 minute). */
export function fmtElapsed(ms) {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return unit("minute", minutes, 0);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return [unit("hour", hours, 0), minutes % 60 ? unit("minute", minutes % 60, 0) : ""].filter(Boolean).join(" ");
  return unit("day", Math.floor(hours / 24), 0);
}
/** A size in bytes, in the largest unit that keeps it at 1 or more (B, kB, MB…). */
export function fmtBytes(n) {
  const units = ["kilobyte", "megabyte", "gigabyte", "terabyte"];
  let v = Number(n) || 0;
  if (v < 1024) return `${fmtNumber(v)} B`;
  let i = -1;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return unit(units[i], v);
}

/** The largest daily token budget the server can store (a 32-bit integer). */
export const MAX_TOKEN_BUDGET = 2147483647;

/** An access tag in words: public and users have a meaning of their own; other tags are the organization's groups. */
export const accessLabel = (tag) => ({ public: tx("Everyone"), users: tx("Anyone signed in") })[tag] ?? tag;
/**
 * A text with addresses (web addresses, sites, e-mails) or a code name (a tool's, an action's) in a table, with a break
 * point after each run of their punctuation (`://` as one, `/`, `.`, `?`, `&`, `=`, `-`, `_`, `,`), which only a narrow
 * card uses (admin.css .addr), and a list's code name of more than 32 characters (`long`) at any width. The text itself,
 * copied or read aloud, stays the same.
 */
export const address = (text) =>
  h("span", { class: String(text).length > 32 ? "addr long" : "addr" }, String(text).split(/(?<=[/.?&=,_-])(?=[^\s/.?&=,:_-])/).flatMap((part, i) => (i ? [h("wbr"), part] : [part])));

// ------------------------------------------------------------------ screen readers
const HIDDEN_STYLE = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
/** Text only screen readers read, such as the name of a column of buttons. */
export const srOnly = (text) => h("span", { style: HIDDEN_STYLE, text });
/**
 * The names in a table's cell: up to three in full; of a longer list the first two and a button with how many more
 * («+10»), which shows them all and back, so a row stays a row. `draw` makes the text shown (such as `address`); each
 * name keeps its own direction.
 */
export function fewNames(names, draw = (text) => text) {
  const list = (some) => some.flatMap((name, i) => [...(i ? [", "] : []), h("bdi", {}, draw(name))]);
  if (names.length <= 3) return list(names);
  const cell = h("span", {});
  const more = h("button", { class: "more-names", type: "button", onclick: () => show(more.getAttribute("aria-expanded") !== "true") });
  const show = (all) => {
    more.setAttribute("aria-expanded", String(all));
    more.title = all ? "" : names.slice(2).join(", ");
    more.replaceChildren(...(all ? [tx("Show less")] : [`+${names.length - 2}`, srOnly(` ${tx("Show all")}`)]));
    const focused = document.activeElement === more;
    // All of them take the width the column had: the two first stay under them, unseen, and it is they who give it
    // (admin.css .names-all, .names-room), so no column moves.
    if (all) cell.replaceChildren(h("span", { class: "names-all" }, list(names), " ", more), h("span", { class: "names-room", "aria-hidden": "true" }, list(names.slice(0, 2)), ` +${names.length - 2}`));
    else cell.replaceChildren(...list(names.slice(0, 2)), " ", more);
    if (focused) more.focus({ preventScroll: true });
  };
  show(false);
  return [cell];
}
/** The days a page's figures cover, as one control: `pick(days, event)` when one is pressed; `show(days)` marks it once
 * the page has its figures. */
export function periodPick(days, pick) {
  const buttons = [7, 30, 90].map((d) => h("button", { class: "btn", type: "button", text: tx("{0} days", d), "aria-pressed": String(d === days), "data-again": true, onclick: (e) => pick(d, e) }));
  const el = h("div", { class: "period", role: "group", "aria-label": tx("Period") }, buttons);
  return { el, show: (d) => [7, 30, 90].forEach((x, i) => buttons[i].setAttribute("aria-pressed", String(x === d))) };
}

/** Runs `fn` once the page `el` is in takes the place of the one before, before it is painted. */
export function whenShown(el, fn) {
  const page = el.closest(".page");
  if (!page?.classList.contains("pending")) return fn();
  const shown = new MutationObserver(() => {
    if (page.classList.contains("pending")) return;
    shown.disconnect();
    fn();
  });
  shown.observe(page, { attributes: true, attributeFilter: ["class"] });
}

/** A table's header row; an empty label is the column of a row's buttons, named for screen readers. */
export const headRow = (...labels) =>
  h("thead", {}, h("tr", {}, labels.flat().map((t) => (t ? h("th", { scope: "col", text: t }) : h("th", { scope: "col" }, srOnly(tx("Row actions")))))));

let live = null;
let liveTimer;
/**
 * Says a short text to screen readers without moving the focus ("Saved", "3 results"). The region
 * sits in the open dialog when there is one: a modal dialog hides the page behind it from them.
 */
export function announce(text) {
  const host = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
  live ??= h("div", { role: "status", "aria-live": "polite", "aria-atomic": "true", style: HIDDEN_STYLE });
  if (live.parentNode !== host) host.append(live);
  // Emptied first, so the same text said twice is read twice.
  live.textContent = "";
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => (live.textContent = text), 100);
}

/** Empties the status line (and drops a message still on its way): a new screen does not keep the last one's. */
export function quietAnnouncements() {
  clearTimeout(liveTimer);
  if (live) live.textContent = "";
}

/**
 * A link, shown only when it has the keyboard focus, that jumps over the menu to the element with this id. Its address
 * names that element, so assistive technology treats it as a skip link (axe `region`); the hash router never sees it.
 */
export function skipLink(id) {
  const shown = "position:fixed;top:8px;left:8px;z-index:1000;padding:8px 14px;background:var(--panel);color:var(--fg);border:2px solid var(--accent);border-radius:var(--radius-control)";
  return h("a", {
    href: `#${id}`,
    style: HIDDEN_STYLE,
    text: tx("Skip to main content"),
    onfocus: (e) => (e.target.style.cssText = shown),
    onblur: (e) => (e.target.style.cssText = HIDDEN_STYLE),
    onclick: (e) => {
      e.preventDefault();
      document.getElementById(id)?.focus();
    },
  });
}

// ------------------------------------------------------------------ API
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
    this.requestId = body?.error?.requestId;
  }
}

let sessionEnded = () => false;
/**
 * What happens when the server no longer accepts the key of a signed-in session (401); auth.js sets
 * it. It returns true when it took over: the page stays as it is, so nothing typed is lost. It is given the key the
 * request was sent with, without one the id of the browser's console session it was sent on (null: none), and whether
 * the person caused the request (personAsks).
 */
export const onSessionEnd = (handler) => (sessionEnded = handler);

/** Whether `el` is where a person writes. */
const writesIn = (el) => !!el?.matches?.("textarea, [contenteditable], input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=image],[type=file],[type=range],[type=color])");
let typedAt = 0;
document.addEventListener("input", (e) => e.isTrusted && writesIn(e.target) && (typedAt = Date.now()), true);
/** Whether the person is writing: the focus is in a text field and, with `ms`, something was typed in that time and nothing done since. */
export const writing = (ms = Infinity) => writesIn(document.activeElement) && Date.now() - typedAt < ms;
/**
 * The person's acts being handled now: a click that is not one into a text, a form sent, a choice made, Enter (which
 * sends what is written where the page takes it). Each lasts until the last listener has it, with what they awaited that
 * was ready; the timer is for one that stops it on the way.
 */
let acts = 0;
for (const type of ["click", "submit", "change", "keydown"])
  document.addEventListener(
    type,
    (e) => {
      if (!e.isTrusted || (type === "keydown" ? e.key !== "Enter" : type !== "submit" && writesIn(e.target))) return;
      acts++;
      let over = false;
      const end = () => {
        if (over) return;
        over = true;
        acts--;
        if (type !== "keydown" || e.defaultPrevented) typedAt = 0;
      };
      window.addEventListener(type, end, { once: true });
      setTimeout(end);
    },
    true,
  );
/** What the page sends by itself: how far a request was read, this computer's alerts, the news seen. */
const BY_ITSELF = /^\/me\/(?:reads|alerts\/device|whats-new\/seen)$/;
/**
 * Whether the person causes a request that starts now: one made while an act of theirs is handled (it opens, sends or
 * saves something), or one that changes something (a Save goes after its question was answered). Not what the page reads
 * by itself, whatever is clicked or typed meanwhile, nor what it looks up while they write.
 */
const personAsks = (method, path) => acts > 0 || (method !== "GET" && !BY_ITSELF.test(path) && !writing(1500));

/**
 * Whether an answer says the sign-in is no longer accepted: a 401 of the server's own, but for one that refuses the code
 * of an authenticator app typed while signed in (My account): that one is about the code, and its message goes beside the
 * field.
 */
const signInRefused = (res, data) => res.status === 401 && saidByServer(data?.error) && !["code_wrong", "code_used"].includes(data?.error?.details?.reason);

let confirmAgain = null;
/**
 * On the browser's console session, a call that gives a way in is refused until the person confirms it (403
 * confirm_required); auth.js sets the handler, which resolves to true once confirmed, and the call is sent again.
 */
export const onConfirmRequired = (handler) => (confirmAgain = handler);

const unreachable = () => new ApiError(0, { error: { code: "unreachable", message: "network error" } });
/** What a request throws once the console asks to sign in again (see onSessionEnd); `details` say more than that the session ended. */
const signedOut = (data, details) => new ApiError(401, { error: { code: "session_ended", message: data?.error?.message ?? "session ended", details } });

/**
 * A call of the admin API by whoever is signed in. Signed out or in as someone else before it answers, it never
 * resolves (see changeIdentity): nothing done with its answer happens for the next one. `once`, `background`: see
 * requestAs. `again`: sent a second time.
 */
export async function api(method, path, body, { once = false, background = null, again = false } = {}) {
  const form = body instanceof FormData;
  const key = getKey();
  const onCookie = !key && !!cookieSession();
  const asker = cookieSession()?.actor;
  const sentOn = key ? null : (cookieSession()?.id ?? null);
  const asked = personAsks(method, path);
  const signal = identitySignal();
  const { res, data } = await requestAs(
    `/v1/admin${path}`,
    {
      method,
      headers: { ...authHeaders(key), ...(body !== undefined && !form ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    },
    (r) => (r.status === 204 ? null : r.json()),
    { once, background },
  );
  // No answer at all: the network or the server is down.
  if (!res) throw unreachable();
  // The browser's session is someone else's and this page stays that of the one before (they chose so, it was loaded
  // again already, or this tab lost its own session meanwhile): a refused request.
  let notTheirs = null;
  if (onCookie && !again) {
    const details = data?.error?.details;
    // Signed in again in another tab: the same person goes on with that session; anyone else gets the page afresh.
    if (res.status === 409 && details?.reason === "session_changed") {
      if (sameOwner(details.session)) return api(method, path, body, { once, background, again: true });
      if (cookieSession()) await reloadFor(details.session);
      if (signal.aborted) return NEVER;
      notTheirs = method !== "GET" && details.session?.actor?.id !== asker?.id ? { reason: "someone_else" } : {};
    }
    if (res.status === 403 && details?.reason === "confirm_required" && !form && confirmAgain) {
      const confirmed = await confirmAgain({ method, path, body, action: details.action, methods: details.methods ?? [] });
      // Signed out while it was asked: the call is no longer anyone's.
      if (signal.aborted) return NEVER;
      if (confirmed) return api(method, path, body, { again: true });
    }
  }
  const ended = (notTheirs || signInRefused(res, data)) && sessionEnded(key, sentOn, asked);
  if (ended || notTheirs) throw signedOut(data, notTheirs);
  if (!res.ok) throw Object.assign(new ApiError(res.status, data), { retryAfter: retryAfter(res) });
  return data;
}

/**
 * A file of the admin API (an export, an attachment) for whoever is signed in: { res, data }, data read with `read` when
 * the answer is ok and the error's JSON when not. A session that ended, and on the browser's console session a 409
 * session_changed, are met as api() meets them: the console asks to sign in again (`asked`: the person asked for the
 * file) and this throws; the same person goes on with the new session, anyone else gets the page afresh (and this never
 * answers), once: for whoever stays it throws too.
 */
export async function requestFile(path, read, asked = personAsks("GET", path)) {
  const key = getKey();
  const onCookie = !key && !!cookieSession();
  const signal = identitySignal();
  const once = () => {
    const sentOn = key ? null : (cookieSession()?.id ?? null);
    return requestAs(`/v1/admin${path}`, { headers: authHeaders(key) }, (r) => (r.ok ? read(r) : r.json())).then((r) => ({ ...r, sentOn }));
  };
  const answered = ({ res, data, sentOn }) => {
    if (res && signInRefused(res, data) && sessionEnded(key, sentOn, asked)) throw signedOut(data);
    return { res, data };
  };
  const first = await once();
  const details = first.data?.error?.details;
  if (!onCookie || first.res?.status !== 409 || details?.reason !== "session_changed") return answered(first);
  if (sameOwner(details.session)) return answered(await once());
  if (cookieSession()) await reloadFor(details.session);
  if (signal.aborted) return NEVER;
  sessionEnded(key, first.sentOn, asked);
  throw signedOut(first.data);
}

/** Downloads a file the API makes (an export) under the server's file name; errors are thrown as by api(). */
export async function downloadFile(path, fallbackName) {
  const { res, data } = await requestFile(path, (r) => r.blob(), true);
  if (!res) throw unreachable();
  if (!res.ok) throw new ApiError(res.status, data);
  // The answer broke off while it was read.
  if (!data) throw unreachable();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(data);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ------------------------------------------------------------------ errors
export const roleName = (role) => ({ owner: tx("Owner"), admin: tx("Admin"), editor: tx("Editor"), analyst: tx("Analyst"), agent: tx("Agent"), viewer: tx("Viewer") })[role] ?? role;
/** The provider's operators have a platform role instead (the platform organization's people). */
export const platformRoleName = (role) => ({ platform_owner: tx("Provider administrator"), operations: tx("Operations"), support: tx("Support"), billing: tx("Billing"), viewer: tx("Viewer") })[role] ?? role;

/** Plain texts for the API's error codes (stable), in the console's language. */
const ERROR_TEXTS = () => ({
  bad_request: tx("Some values are not valid."),
  unauthorized: tx("Your session ended or the key was revoked: sign in again."),
  session_ended: tx("Your session ended or the key was revoked: sign in again, then try again."),
  invalid_key: tx("This key is wrong or has been revoked. Check it, or ask your administrator for a new one."),
  forbidden: tx("Your role does not allow this. Ask an administrator."),
  not_found: tx("Not found: it may have been deleted in the meantime. Reload the page."),
  conflict: tx("This clashes with something that already exists or is in progress."),
  rate_limited: tx("Too many requests. Wait a moment and try again."),
  busy: tx("The server is busy. Try again in a moment."),
  budget_exceeded: tx("The daily token budget is used up."),
  model_unavailable: tx("No AI model can answer right now. Try again in a moment, or check AI models."),
  internal_error: tx("Something went wrong on the server. Try again; if it keeps happening, tell whoever runs the server."),
  unreachable: tx("The server cannot be reached. Check the connection and try again."),
  timeout: tx("The server did not answer in time. Try again."),
  file_empty: tx("The file is empty."),
  file_unreadable: tx("The file could not be read: it may be damaged or protected by a password, or have no text in it."),
  file_type: tx("This kind of file is not accepted, or its content does not match its name."),
  file_too_large: tx("The file is too large."),
  storage_full: tx("The storage for files is full. Ask whoever manages the server to raise the limit."),
  files_unavailable: tx("Files cannot be added here."),
});
/** Why something clashed (409 `details.reason`). */
const CONFLICTS = () => ({
  user_exists: tx("A person with this e-mail address is already in the team."),
  last_owner: tx("The team needs at least one Owner who is not disabled: make someone else an Owner first."),
  no_password: tx("This person has no password yet: send them an invitation link."),
  has_password: tx("This person already has a password: send them a link to set a new one."),
  passwords_off: tx("This organization does not allow passwords: people sign in with single sign-on."),
  user_disabled: tx("This person is disabled: enable them first."),
  password_changed: tx("Your password was changed meanwhile (in another tab, or with a link): sign in again with the new one."),
  no_session: tx("Your session has ended: sign in again, then add the passkey."),
  email_shared: tx("This e-mail also signs in to another organization on this server: its held attempts end on their own."),
  sso_required: tx("Set up and enable single sign-on first: otherwise people could sign in only with admin keys."),
  sso_owner_required: tx("An Owner must sign in with single sign-on first: otherwise no Owner could sign in."),
  last_sso_owner: tx("While passwords are off, at least one Owner must be able to sign in with single sign-on: turn passwords on first."),
  name_taken: tx("This name is already in use: choose another one."),
  already_handled: tx("Someone else has already handled this. Reload the page to see the current state."),
  not_open: tx("This item is not open any more: it changed meanwhile. Close this window to see the list as it is now."),
  not_a_channel: tx("This widget is for a website: messaging channels are widgets of their own, under Messaging."),
  not_connected: tx("Connect the channel before switching it on."),
  missing_fields: tx("Fill in the required fields before switching the channel on."),
  secret_unreadable: tx("The channel's secrets cannot be read on this server: enter them again."),
  unknown_provider: tx("This server has no adapter for this channel any more: choose another channel."),
  not_simulator: tx("Only the simulator can play a message."),
  changed: tx("This item changed while you were reading it. Close this window to see the list as it is now."),
  already_running: tx("This is already running or waiting to run. Try again once it has finished."),
  mail_not_configured: tx("This server does not send e-mail: the addresses are saved, but nothing goes out. Ask whoever runs the server to set up e-mail."),
  no_addresses: tx("Save the addresses first: the test goes to the saved ones."),
});
/** Actions only an Owner may take (403 `owner_only`, by `details.action`); without one, the admin keys of 1.0.42. */
const OWNER_ONLY = () => ({
  "settings.retention": tx("Only an Owner can change how long conversations are kept."),
  "assistants.delete": tx("Only an Owner can delete an assistant."),
  "widgets.delete": tx("Only an Owner can delete a widget."),
  "keys.admin": tx("Only an Owner can manage keys with full admin access."),
  "sso.issuer": tx("Only an Owner can change or remove the single sign-on provider."),
  "sso.disable": tx("Only an Owner can switch single sign-on off."),
  "sso.settings": tx("Only an Owner can change single sign-on."),
  "settings.local-passwords": tx("Only an Owner can turn passwords on or off."),
  "users.sign-in-reset": tx("Only an Owner can send a set-password link to an Owner or Admin, or reset their two-step verification."),
});
/** What the console calls a value, by its API path, when the form does not say it. */
const FIELD_LABELS = () => ({
  name: tx("Name"),
  title: tx("Label"),
  description: tx("Description"),
  url: tx("URL"),
  email: tx("E-mail"),
  greeting: tx("Greeting"),
  suggestions: tx("Suggested questions"),
  allowedOrigins: tx("Allowed websites"),
  dailyTokenBudget: tx("Daily token budget"),
  retentionDays: tx("Delete conversations after (days)"),
  sector: tx("Type of organization"),
  supportContact: tx("Support contact"),
  "brand.supportContact": tx("Support contact"),
  "style.timeZone": tx("Time zone"),
  inputPricePerMillion: tx("Price per million input tokens"),
  outputPricePerMillion: tx("Price per million output tokens"),
  contextTokens: tx("Context window"),
  model: tx("Model"),
  aliases: tx("Answers for these types"),
  question: tx("Question"),
  signInUrl: tx("Sign-in page address"),
  signInMessage: tx("Message for visitors who are not signed in"),
  "theme.links": tx("Links on the start screen"),
  apiKey: tx("API key"),
  // As the person sees the field, without its «(optional)» (an error names the field, WCAG 3.3.1).
  headers: tx("Headers"),
  "config.headers": tx("Headers"),
  "feed.headers": tx("Headers"),
  clientSecret: tx("Client secret"),
  sourceIds: tx("Knowledge sources"),
  actionIds: tx("Actions"),
  mcpServerIds: tx("MCP servers"),
  playbookIds: tx("Playbooks"),
});
/** How many items a list names that no longer exist (`details[].missing`), and their names as one text, each in quotes. */
const gone = (d) => (Array.isArray(d.missing) ? d.missing.length : 0);
const goneNames = (d) => (gone(d) === 1 ? (d.names ?? d.missing)[0] : nameList(d.names ?? d.missing, LANG, (n) => tx("“{0}”", n)));
/** Items a list names that were deleted meanwhile (1.0.52): per reason, the text for one item and for several. */
const GONE = {
  unknown_source: [(n) => tx("The source “{0}” was deleted. Untick it and save again.", n), (n) => tx("These sources were deleted: {0}. Untick them and save again.", n)],
  unknown_action: [(n) => tx("The action “{0}” was deleted. Untick it and save again.", n), (n) => tx("These actions were deleted: {0}. Untick them and save again.", n)],
  unknown_mcp_server: [(n) => tx("The MCP server “{0}” was deleted. Untick it and save again.", n), (n) => tx("These MCP servers were deleted: {0}. Untick them and save again.", n)],
  unknown_playbook: [(n) => tx("The playbook “{0}” was deleted. Untick it and save again.", n), (n) => tx("These playbooks were deleted: {0}. Untick them and save again.", n)],
};
const goneText = (reason) => (f, d) => GONE[reason][gone(d) === 1 ? 0 : 1](goneNames(d));
/** Refinements with a stable reason (`details[].reason`). */
const REASONS = {
  origin_format: (f) => tx("{0}: write each website as an address such as https://www.example.com.", f),
  origin_wildcard: (f) => tx("{0}: an address with * must look like https://*.example.com.", f),
  origin_public_suffix: (f) => tx("{0}: * cannot cover a shared ending such as .co.uk or .github.io, where anyone can have a site: use your own domain, such as https://*.example.co.uk.", f),
  private_external: () => tx("A model outside your network can answer for Private only when it is approved for confidential data."),
  no_model_left: () => tx("At least one model that can answer now must stay in this type."),
  time_zone: (f) => tx("{0}: not a known time zone (for example Europe/Rome).", f),
  contact_scheme: (f) => tx("{0}: a link must be an https:// address or an e-mail address.", f),
  logo_type: (f) => tx("{0}: the image must be PNG, JPEG or WebP.", f),
  logo_size: (f) => tx("{0}: the image is too large.", f),
  logo_invalid: (f) => tx("{0}: the image is damaged or incomplete.", f),
  // The consoles' frame (1.0.55): its pictures, the band's colour and the logos' names.
  image_type: (f) => tx("{0}: the image must be PNG, JPEG or WebP.", f),
  image_size: (f) => tx("{0}: the image is too large.", f),
  image_invalid: (f) => tx("{0}: the image is damaged or incomplete.", f),
  color: (f) => tx("{0}: write a colour such as #0a6a71.", f),
  band_contrast: (f) => tx("{0}: white text on this colour is not readable enough (at least 4.5:1).", f),
  logo_name: (f) => tx("{0}: a logo needs its name, which is read out in its place.", f),
  unknown_feed: (f) => tx("{0}: this feed no longer exists. Choose another, or None.", f),
  // Items a list names that were deleted meanwhile, by their names in the form (see errorParts), else their ids.
  unknown_source: goneText("unknown_source"),
  unknown_action: goneText("unknown_action"),
  unknown_mcp_server: goneText("unknown_mcp_server"),
  unknown_playbook: goneText("unknown_playbook"),
  sort_needs_waiting: () => tx("The oldest-first order is only for requests that are waiting."),
  text_unstorable: (f) => tx("{0}: contains characters that cannot be saved.", f),
  text_not_visible: (f) => tx("{0}: contains invisible characters, or nothing visible.", f),
  web_url: (f) => tx("{0}: only web addresses starting with https:// or http:// are accepted.", f),
  url_parentheses: (f) => tx("{0}: parentheses in the address must come in pairs.", f),
  privacy_url_needed: () => tx("To ask visitors to confirm they have read the privacy notice, enter its address."),
  channel_setting: (f) => tx("{0}: not a valid value for this channel.", f),
  channel_secret: (f) => tx("{0}: not a secret of this channel.", f),
  channel_provider: (f) => tx("{0}: not a channel this server can connect.", f),
  channel_access: () => tx("A channel is for everyone: nobody signs in on a messaging service."),
  channel_credentials: (f) => tx("{0}: write the address without a user name or password. Tokens and keys go in their own fields.", f),
  channel_host: (f) => tx("{0}: this server calls only the provider's own https:// address. Another address or port must first be allowed by whoever runs the server.", f),
  // A model on AWS Bedrock (1.0.55).
  region_outside_eu: (f) => tx("{0}: In the EU is not true for this AWS Region or inference profile. Use an AWS Region in the EU in the address with the model's eu. profile, or choose another value.", f),
  bedrock_address_required: (f) => tx("{0}: this is an AWS Bedrock key or model, sent only to AWS Bedrock's own address in your AWS Region. Choose AWS Bedrock (Claude) as the provider, or correct the address.", f),
  bedrock_address_path: (f) => tx("{0}: Claude on AWS Bedrock answers at the address ending in /anthropic, for example https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic.", f),
  key_format: (f) => tx("{0}: paste only the key, without spaces or line breaks, quotes, «Bearer» or a variable's name.", f),
  bedrock_address_https: (f) => tx("{0}: AWS Bedrock's address starts with https://, so that the key is never sent unencrypted.", f),
  secret_origin_changed: (f) => tx("{0}: what is saved is sent only to the address it was saved for. Enter it again to use this address.", f),
  placeholder_in_host: (f) => tx("{0}: write the site in the address. Only the path and the query may take values from the arguments.", f),
  country: (f) => tx("{0}: choose a country from the list.", f),
  range_empty: () => tx("The end of the period must come after its start."),
  hours_time: (f) => tx("{0}: write a time such as 09:00 (24-hour clock).", f),
  hours_order: (f) => tx("{0}: the end must come after the start, on the same day. To stay open past midnight, end the day at 24:00 and start the next day at 00:00.", f),
  hours_overlap: (f) => tx("{0}: overlaps another range of the same day.", f),
  hours_date: (f) => tx("{0}: not a day of the calendar.", f),
  hours_duplicate_date: (f) => tx("{0}: this day is already in the list.", f),
  hours_never_open: () => tx("Add at least one range, on a week day or a special day. To stop requests for a person altogether, turn off human handoff in the assistant."),
  office_email: (f) => tx("{0}: write e-mail addresses such as office@example.org, one per line.", f),
  speaks_as_ai: (f) => tx("{0}: a person answers under this name: not a name for the AI assistant or a bot.", f),
  name_is_email: (f) => tx("{0}: visitors would see this e-mail address: write a name.", f),
  range_too_long: (f, d) => tx("This period is too long for these figures: at most {0} days. Choose a longer step (a day or a month) or a shorter period.", fmtNumber(d.maximum)),
};

/** The box of one item of a list in the form (checkboxes named by the list's API path, valued by the item's id). */
const listBoxes = (form, path) => (form && path ? [...form.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(path)}"]`)] : []);
const listBox = (form, path, id) => listBoxes(form, path).find((c) => c.value === id) ?? null;

/** The form control for an API path ("theme.links.2.url"), by its name; the nearest named parent otherwise. */
function findField(form, path) {
  if (!form || !path) return null;
  const named = [...form.querySelectorAll("[name]")];
  for (let p = path; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "") {
    const el = named.find((x) => x.getAttribute("name") === p);
    if (el) return el;
  }
  return null;
}

/** The label of the value at `path`: the form's own label, a known one, or "<list>, line N". */
function pathLabel(path, form) {
  const el = findField(form, path);
  if (el && el.getAttribute("name") === path && el.dataset.label) return el.dataset.label;
  const known = FIELD_LABELS()[path];
  if (known) return known;
  const link = /^theme\.links\.(\d+)(?:\.(\w+))?$/.exec(path);
  if (link) {
    const n = Number(link[1]) + 1;
    return link[2] === "url" ? tx("Start screen link {0}: address", n) : link[2] === "label" ? tx("Start screen link {0}: label", n) : tx("Start screen link {0}", n);
  }
  const item = /^(.+)\.(\d+)$/.exec(path);
  if (item) {
    const base = pathLabel(item[1], form);
    if (base) return tx("{0}, line {1}", base, Number(item[2]) + 1);
  }
  return el?.dataset.label ?? null;
}

/** Why a test call was not made (its `code`), in words; null for any other code. */
export function notCalledText(code) {
  if (code === "secret_unreadable") return tx("Headers not readable: enter them again.");
  if (code === "invalid_arguments") return tx("Not called: the arguments do not match the action's parameters.");
  // In a test both mean that the arguments move the call to another site: the address has to change, not the headers.
  return code === "placeholder_in_host" || code === "secret_origin_changed" ? REASONS.placeholder_in_host(pathLabel("url")) : null;
}

/** The arguments at fault in a test call refused as `invalid_arguments` (its `details`), one line each, named as typed. */
export function argumentProblems(details) {
  return (Array.isArray(details) ? details : []).flatMap((d) =>
    d.code === "unrecognized_keys" && Array.isArray(d.keys)
      ? d.keys.map((k) => tx("{0}: the action has no parameter with this name.", String(k)))
      : [issueText(d, d.path || null) ?? `${d.path || tx("A value")}: ${d.message}`],
  );
}

/** One validation problem in words, or null when its kind is unknown. */
function issueText(d, label) {
  const f = label ?? tx("A value");
  const kind = d.origin;
  const number = kind === "number" || kind === "int" || kind === "bigint";
  const list = kind === "array" || kind === "set";
  switch (d.code) {
    case "too_big":
      if (kind === "string") return tx("{0}: too long (at most {1} characters).", f, fmtNumber(d.maximum));
      if (list) return tx("{0}: too many (at most {1}).", f, fmtNumber(d.maximum));
      if (number) return d.inclusive === false ? tx("{0}: must be less than {1}.", f, fmtNumber(d.maximum)) : tx("{0}: must be at most {1}.", f, fmtNumber(d.maximum));
      return null;
    case "too_small":
      if (kind === "string") return Number(d.minimum) <= 1 ? tx("{0}: required.", f) : tx("{0}: too short (at least {1} characters).", f, fmtNumber(d.minimum));
      if (list) return Number(d.minimum) <= 1 ? tx("{0}: add at least one.", f) : tx("{0}: too few (at least {1}).", f, fmtNumber(d.minimum));
      if (number) return d.inclusive === false ? tx("{0}: must be more than {1}.", f, fmtNumber(d.minimum)) : tx("{0}: must be at least {1}.", f, fmtNumber(d.minimum));
      return null;
    case "invalid_type":
      return tx("{0}: missing or not valid.", f);
    case "invalid_format":
    case "invalid_string":
      if (d.format === "url") return tx("{0}: not a valid web address.", f);
      if (d.format === "email") return tx("{0}: not a valid e-mail address.", f);
      return tx("{0}: not in the expected format.", f);
    case "invalid_value":
    case "invalid_enum_value":
      return tx("{0}: not one of the allowed choices.", f);
    default:
      return REASONS[d.reason]?.(f, d) ?? null;
  }
}

/** An error the browser threw at the console's own code, not one written for the person (those are plain Errors). */
export const isFault = (err) => [TypeError, ReferenceError, RangeError, SyntaxError].some((kind) => err instanceof kind) && !err.field;
/** The server too busy for a request: it says so itself, or what stands in front of it refused it (lib/busy.js), without a code of its own. */
export const serverBusy = (err) => err instanceof ApiError && (err.code ? err.code === "busy" : err.status === 503 || err.status === 508);

/**
 * An error in words for the person: the sentence to show, the fields at fault, and the server's own
 * text (English, technical) when the sentence had to be a generic one.
 */
function errorParts(err, form) {
  if (!(err instanceof ApiError)) {
    // A fault of the console itself says what broke in code: a plain sentence, and its own words folded away.
    if (isFault(err)) return { text: tx("This part of the console did not work. Reload the page; if it keeps happening, tell whoever runs the server."), fields: [], technical: `${err.name}: ${err.message}` };
    return { text: err?.message ?? String(err), fields: [], technical: null };
  }
  const texts = ERROR_TEXTS();
  const d = err.details;
  const raw = [err.message, d && typeof d === "object" ? JSON.stringify(d) : d].filter(Boolean).join("\n");
  if (err.code === "bad_request" && Array.isArray(d) && d.length) {
    const fields = [];
    const unknown = [];
    for (const x of d) {
      const path = x.path ?? "";
      // The caller may name the value itself (x.label), such as one item of a list it sent.
      const label = x.label ?? pathLabel(path, form);
      // Items of a list that no longer exist: named as their boxes in the form name them. One the form has no box for
      // (deleted before the form read its lists) is not named by its id: the form leaves it out of the next save.
      const all = Array.isArray(x.missing) ? x.missing.map(String) : null;
      const gone = Boolean(all && GONE[x.reason] && listBoxes(form, path).length);
      const missing = gone ? all.filter((id) => listBox(form, path, id)) : all;
      const names = missing?.map((id) => listBox(form, path, id)?.closest("label")?.querySelector(".check-name")?.textContent || id);
      const unseen = gone && missing.length < all.length
        ? tx("{0}: an item of this list was deleted meanwhile. Save again to go on without it, or close this window and open it again.", label ?? tx("A value"))
        : null;
      const named = missing?.length ? issueText({ ...x, missing, names }, label) : null;
      const known = unseen ? [named, unseen].filter(Boolean).join("\n") : x.code ? issueText(names ? { ...x, names } : x, label) : null;
      if (!known) unknown.push(`${x.path || "body"}: ${x.message}`);
      // One message per field: the first one this console can say in words.
      const same = fields.find((f) => f.path === path);
      if (same) {
        if (known && same.generic) Object.assign(same, { text: known, generic: false });
        continue;
      }
      // Each deleted item's box names that item alone; the notice names them all.
      const each = gone ? names.map((n) => GONE[x.reason][0](n)) : null;
      fields.push({ path, text: known ?? tx("{0}: this value is not valid.", label ?? tx("A value")), generic: !known, missing, each, gone });
    }
    return { text: [...new Set(fields.map((x) => x.text))].join("\n"), fields, technical: unknown.join("\n") || null };
  }
  // Approving MCP tools (1.0.45): a person, not an admin key.
  if (err.code === "forbidden" && d?.reason === "person_only") return { text: tx("Only a person signed in to the console can do this, not an admin key."), fields: [], technical: null };
  if (err.code === "forbidden" && d?.reason === "owner_only") {
    const text = d.action ? (OWNER_ONLY()[d.action] ?? tx("Only an Owner can do this.")) : OWNER_ONLY()["keys.admin"];
    return { text, fields: [], technical: null };
  }
  if (err.code === "forbidden" && d?.role) return { text: tx("Your role ({0}) does not allow this. Ask an administrator.", roleName(d.role)), fields: [], technical: null };
  if (err.code === "conflict" && CONFLICTS()[d?.reason]) return { text: CONFLICTS()[d.reason], fields: [], technical: null };
  if (err.code === "file_too_large" && d?.limit) return { text: tx("The file is too large (at most {0}).", fmtBytes(d.limit)), fields: [], technical: null };
  // A key, header or secret saved with another server key (SECRET_KEY): it must be entered again where it is edited.
  if (d?.reason === "secret_unreadable") return { text: tx("A saved key or secret cannot be read: enter it again."), fields: [], technical: raw };
  // Sent for the one before, with another person's session in the browser's cookie by now (the page was not left).
  if (err.code === "session_ended" && d?.reason === "someone_else")
    return { text: tx("Nothing was saved: someone else is signed in to this browser now. Sign in again, then try again."), fields: [], technical: null };
  if (err.code === "session_ended" || err.code === "unreachable") return { text: texts[err.code], fields: [], technical: null };
  if (texts[err.code]) return { text: texts[err.code], fields: [], technical: err.code === "internal_error" ? (err.requestId ? `request id: ${err.requestId}` : null) : raw };
  if (serverBusy(err)) return { text: texts.busy, fields: [], technical: null };
  // A code this console does not know (an older or newer server, a proxy): a plain sentence, the rest folded away.
  return {
    text: err.status ? tx("The server could not do this (error {0}). Try again; if it keeps happening, tell whoever runs the server.", err.status) : texts.unreachable,
    fields: [],
    technical: [err.code, raw].filter(Boolean).join("\n") || null,
  };
}

/** The ids of deleted items (a 400's `unknown_*` refinements) that `form` has no box for: a save should leave them out. */
export function goneUnseen(err, form) {
  if (!(err instanceof ApiError) || err.code !== "bad_request" || !Array.isArray(err.details)) return [];
  return err.details.flatMap((x) => (GONE[x.reason] && Array.isArray(x.missing) && listBoxes(form, x.path).length ? x.missing.map(String).filter((id) => !listBox(form, x.path, id)) : []));
}

/** An error as one plain sentence (or a few lines) in the console's language. */
export const errorText = (err) => errorParts(err).text;

/**
 * The server's own words, folded away under "Technical details" (for whoever runs the server), with the console's one
 * disclosure: the chevron line of «Advanced settings» (form.css), smaller and without its rule above.
 */
export const technicalDetails = (text) =>
  text
    ? h(
        "details",
        { class: "fm-more fm-more-inline small" },
        h("summary", {}, h("span", { text: tx("Technical details") })),
        h("code", { style: "display:block;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px", text }),
      )
    : null;

/**
 * An error notice: the plain sentence, and the technical details when there are any. With `form`,
 * the fields at fault are marked (aria-invalid) with their message next to them, and the first gets the focus.
 */
export function errorNotice(err, form) {
  const p = errorParts(err, form);
  if (form) markFields(form, p.fields);
  // A mistake found in the browser (such as JSON that does not parse) stays marked on its control.
  if (form && err?.field instanceof HTMLElement && form.contains(err.field)) {
    markField(err.field, err.message);
    reveal(err.field);
  }
  return h("div", { class: "notice error pre", role: "alert", "data-session-ended": err?.code === "session_ended" }, p.text, technicalDetails(p.technical));
}

let fieldMessages = 0;
/** Controls marked for a browser's refusal (not the server's): their mark goes once they are valid. */
const browserMarks = new WeakSet();
/** Marks one control as wrong, with the reason next to it (after `at`: a box's label); typing in it clears the mark. */
export function markField(el, text, at = el) {
  unmarkField(el);
  const id = `field-error-${++fieldMessages}`;
  const msg = h("span", { class: "hint bad", id, "data-field-error": "", text });
  at.after(msg);
  el.setAttribute("aria-invalid", "true");
  el.dataset.errorId = id;
  el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
  el.addEventListener("input", () => unmarkField(el), { once: true });
  el.addEventListener("change", () => unmarkField(el), { once: true });
}
/** Clears markField's mark. */
export function unmarkField(el) {
  // A mark set again later (the server's, say) is not the browser's.
  browserMarks.delete(el);
  const id = el.dataset.errorId;
  if (!id) return;
  document.getElementById(id)?.remove();
  el.removeAttribute("aria-invalid");
  delete el.dataset.errorId;
  const rest = (el.getAttribute("aria-describedby") ?? "").split(" ").filter((x) => x && x !== id).join(" ");
  if (rest) el.setAttribute("aria-describedby", rest);
  else el.removeAttribute("aria-describedby");
}
function markFields(form, fields) {
  for (const el of form.querySelectorAll("[data-error-id]")) unmarkField(el);
  let first = null;
  for (const { path, text, missing, each, gone } of fields) {
    // Items of a list that no longer exist: each one's box, its own message under its label; else the list's first box.
    const boxes = (missing ?? []).map((id, i) => [listBox(form, path, id), each?.[i] ?? text]).filter(([el]) => el);
    // Deleted items with no box: no other item's box is marked in their place.
    if (gone && !boxes.length) continue;
    for (const [el, says] of boxes.length ? boxes : [[findField(form, path), text]]) {
      if (!el || el.dataset.errorId) continue;
      markField(el, says, missing && el.type === "checkbox" ? (el.closest("label") ?? el) : el);
      first ??= el;
    }
  }
  if (first) reveal(first);
}

/** Gives a control the focus, opening the folded groups around it first («Advanced settings»), so its mark is seen. */
function reveal(el) {
  for (let d = el.closest?.("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  el.focus();
  inSight(el);
  // Once the caller has put the error notice in place (a footer grows with it): the control clear of the footer.
  nextFrame(() => clearOfFooter(el, ".sf-foot, .form-actions"));
}

/**
 * After the focus's own scroll (by the least, or none for a control in sight; for a text field only its caret): its
 * message in sight, then the control's top, from its name when they fit together (see shownPart), each by the least.
 * Where nothing is laid out (tests without a browser), nothing moves.
 */
function inSight(el) {
  if (typeof getComputedStyle !== "function" || !el.getBoundingClientRect) return;
  const scroller = scrollerOf(el);
  // The view less a sticky bar at the form's foot (a page's save bar, a dialog's actions).
  const foot = el.closest?.("form")?.querySelector(".save-bar, .form-actions, .sf-foot");
  const covered = foot && getComputedStyle(foot).position === "sticky" && !foot.contains(el) ? foot.getBoundingClientRect().height : 0;
  const { name, label, said } = shownPart(el, Math.min(scroller?.clientHeight ?? Infinity, globalThis.innerHeight ?? 0) - covered - 16);
  said?.scrollIntoView?.({ block: "nearest" });
  // A box too tall for its window (a long text), its name and its top in sight already: the window stays where it is.
  if (!name && scroller) {
    const view = scroller.getBoundingClientRect();
    if (starts(el, label, view.top, view.bottom - covered)) return;
  }
  (name ?? el).scrollIntoView?.({ block: "nearest" });
}

/** The control's name (`label`) and its top are both in sight, between `top` and `bottom`. */
const starts = (el, label, top, bottom) => !!label && label.getBoundingClientRect().top >= top && el.getBoundingClientRect().top < bottom;

// Tab into a field of a window half under its head: the browser brings only the field's caret into view, so the field
// stayed cut and its name hidden (a select, by its box). After that scroll, the name and the field by the least, as a
// refused field is shown; a click leaves the window where it is.
let tabbing = false;
document.addEventListener("keydown", (e) => (tabbing = e.key === "Tab"), true);
document.addEventListener("pointerdown", () => (tabbing = false), true);
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (!tabbing || !el?.matches?.("input:not([type=checkbox],[type=radio]), select, textarea") || !el.closest?.("dialog .dlg-body")) return;
  nextFrame(() => document.activeElement === el && inSight(el));
});

/**
 * What of a control to keep in sight as it is shown (its mark, the focus): its message (`said`), and its name above it
 * when the name is its own (a field's label, the legend of a group that is only this field), measures (not one with
 * display:none), and fits with the control and its message in `view` px; otherwise `name` is null and the control and
 * its message win, so that a long group's legend far above never pushes them out of sight. `label`: the name, fitting or
 * not. `top`: where that starts.
 */
function shownPart(el, view) {
  const said = document.getElementById(el.dataset.errorId ?? "");
  const own = el.getBoundingClientRect();
  const message = said?.getBoundingClientRect();
  const top = Math.min(own.top, message?.top ?? own.top);
  const bottom = Math.max(own.bottom, message?.bottom ?? own.bottom);
  const label = el.closest?.(".fm-field")?.querySelector(".fm-label") ?? el.labels?.[0] ?? el.closest?.("fieldset.field")?.querySelector(":scope>legend") ?? null;
  const at = label?.getBoundingClientRect();
  const name = at?.height && bottom - Math.min(at.top, top) <= view ? label : null;
  return { name, label: at?.height ? label : null, said, top: name ? Math.min(at.top, top) : top };
}
/** The box a control scrolls in (a dialog's body), or null for the page. */
function scrollerOf(el) {
  let scroller = el.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  return scroller;
}

/** After the next layout (at once where there is none, as in tests without a browser). */
const nextFrame = (fn) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : setTimeout(fn, 0));

/**
 * Scrolls a dialog's body so that a control, with its message, is not under the form's sticky footer (on a phone the
 * footer holds the notice and can take half the dialog).
 */
export function clearOfFooter(el, footer = ".sf-foot") {
  const foot = el.isConnected ? el.closest("form")?.querySelector(footer) : null;
  if (!foot || getComputedStyle(foot).position !== "sticky" || foot.contains(el)) return;
  const scroller = scrollerOf(foot);
  if (!scroller) return;
  const said = document.getElementById(el.dataset.errorId ?? "");
  const bottom = Math.max((el.closest("label") ?? el).getBoundingClientRect().bottom, said?.getBoundingClientRect().bottom ?? 0);
  const free = foot.getBoundingClientRect().top - 8;
  const start = scroller.getBoundingClientRect().top + 8;
  // Never so far that the control leaves the view at its top (a tall text box), nor its name when it fits with it.
  const part = shownPart(el, free - start);
  // Too tall to stand whole over the footer, its name and its top in sight already: it stays, as in inSight.
  if (!part.name && !said && starts(el, part.label, scroller.getBoundingClientRect().top, free)) return;
  const room = part.top - start;
  if (bottom > free && room > 0) scroller.scrollBy({ top: Math.min(bottom - free, room) });
}

// Any control that gets the focus (Tab, a label clicked) is not left under a form's sticky footer either.
document.addEventListener("focusin", (e) => nextFrame(() => e.target instanceof Element && clearOfFooter(e.target)));

/**
 * What a control the browser refuses lacks, in the console's language and words (the browser's own bubble speaks the
 * browser's language, hides when the field scrolls, and cannot point into a closed fold).
 */
export function validityText(el) {
  const v = el.validity;
  if (v.customError) return el.validationMessage;
  if (v.valueMissing) {
    if (el.type === "checkbox") return tx("Tick this box to go on.");
    if (el.type === "radio" || el.tagName === "SELECT") return tx("Choose one of the options.");
    if (el.type === "file") return tx("Choose a file.");
    return tx("Fill in this field.");
  }
  if (v.typeMismatch && el.type === "email") return tx("Enter an e-mail address, such as name@example.com.");
  if (v.typeMismatch && el.type === "url") return tx("Enter a full address, starting with https://.");
  // explainPattern's words (its title), else a general reason.
  if (v.patternMismatch || v.typeMismatch) return el.title || tx("This value is not in the expected form.");
  if (v.tooShort) return tx("At least {0} characters.", fmtNumber(el.minLength));
  if (v.tooLong) return tx("At most {0} characters.", fmtNumber(el.maxLength));
  if (v.rangeUnderflow) return tx("At least {0}.", el.min);
  if (v.rangeOverflow) return tx("At most {0}.", el.max);
  if (v.stepMismatch) return Number.isInteger(Number(el.step || 1)) && Number(el.step || 1) === 1 ? tx("Enter a whole number.") : tx("Enter a value in steps of {0}.", el.step);
  if (v.badInput && el.type === "number") return tx("Enter a number.");
  return tx("Enter a complete value.");
}

// A form the browser refuses (Save with a required field empty, a value of the wrong form): each refused control is
// marked as the server's refusals are, its reason next to it in the console's language, instead of the browser's
// bubble; the first in the page's order gets the focus, with the folds and tabs around it opened (a field under
// «Advanced settings» seemed to make Save do nothing). The browser sends one "invalid" per control, in that order, in
// one go; the hidden-tab handlers (languages.js, sections.js) show the first one's tab during it, so the focus moves
// once they are done. Screen readers hear the first control's reason with the focus, and how many more there are.
// A part of a form whose page says and focuses its own refusals carries data-own-validity and is left to that page.
// Should the first control be in a part of the form hidden now (a page that hides a field without turning it off), the
// same words stay in sight by the form's Save, since a mark beside a hidden control is not seen.
let refused = null;
document.addEventListener(
  "invalid",
  (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    if (!refused) {
      clearValidMarks(el.form ?? el.closest("form"));
      refused = [];
      // The page's own refusal first: the page gives the focus and says it, the others are only marked.
      refused.ownFirst = !!el.closest("[data-own-validity]");
      setTimeout(sayRefused);
    }
    if (el.closest("[data-own-validity]")) return;
    e.preventDefault();
    // One mark for a group of radio buttons, under the group's first.
    if (el.type === "radio" && refused.some((x) => x.type === "radio" && x.name === el.name && x.form === el.form)) return;
    markField(el, validityText(el), el.type === "checkbox" || el.type === "radio" ? (el.closest("label") ?? el) : el);
    browserMarks.add(el);
    refused.push(el);
  },
  true,
);
/** Once the browser has sent all its "invalid" events: the first refused control focused and the refusal said. */
function sayRefused() {
  const list = refused;
  refused = null;
  const [first] = list;
  if (list.ownFirst || !first?.isConnected) return;
  reveal(first);
  const form = first.form ?? first.closest("form");
  // Focused, its reason is read with it: only how many more there are is said.
  if (document.activeElement === first) {
    dropRefusedNote(form);
    if (list.length > 1) announce(moreToCorrect(list.length - 1));
    return;
  }
  // Hidden itself but with its words in sight (a field shown in its place): those words are brought into view and said.
  const mark = document.getElementById(first.dataset.errorId ?? "");
  if (mark?.getClientRects().length) {
    dropRefusedNote(form);
    mark.scrollIntoView({ block: "nearest" });
    announce(refusedText(list));
    return;
  }
  showRefusedNote(form, first, refusedText(list));
}

// A value the page sets (a name from a template, a model picked from the list, a field another choice turns off)
// fires no input event on that control: after each input or change in a form, once the page has done its part, the
// marks of the browser's refusals go from controls now valid. A submit that goes ahead takes them, and the line of the
// last refused one, with it.
const marksToCheck = new Set();
const recheckSoon = (e) => {
  const form = e.target instanceof Element ? (e.target.form ?? e.target.closest("form")) : null;
  if (!form || marksToCheck.has(form)) return;
  marksToCheck.add(form);
  setTimeout(() => {
    marksToCheck.delete(form);
    clearValidMarks(form);
  });
};
document.addEventListener("input", recheckSoon, true);
document.addEventListener("change", recheckSoon, true);
document.addEventListener(
  "submit",
  (e) => {
    dropRefusedNote(e.target);
    clearValidMarks(e.target);
  },
  true,
);

/** The marks of the browser's refusals on controls now valid, or no longer checked (turned off). */
function clearValidMarks(form) {
  for (const c of form?.querySelectorAll?.("[data-error-id]") ?? []) if (browserMarks.has(c) && (!c.willValidate || c.validity?.valid)) unmarkField(c);
}

/** What a person calls a control, for words away from it: its label as shown, else the name read to screen readers. */
function controlName(el) {
  const named = (el.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id && document.getElementById(id)?.textContent) || "")
    .join(" ");
  const text = el.dataset.label || el.getAttribute("aria-label") || named.trim() || el.labels?.[0]?.textContent || "";
  return bareLabel(text.replace(/\s+/g, " ")).slice(0, 120);
}

/** A refused submit in one sentence: the first control by its name with its reason, and how many more there are. */
function refusedText(list) {
  const [first] = list;
  const name = controlName(first);
  const why = validityText(first);
  // No «Not saved»: the form may sign in or search.
  const said = name ? tx("«{0}»: {1}", name, why) : why;
  return list.length > 1 ? `${said} ${moreToCorrect(list.length - 1)}` : said;
}
const moreToCorrect = (more) => plural(more, tx("{0} more field to correct.", more), tx("{0} more fields to correct.", more));

const refusedNotes = new WeakMap();
/** The refused submit's words beside the form's Save (in its sticky footer, when it has one), until it is valid. */
function showRefusedNote(form, first, said) {
  const host = form ?? first.parentElement;
  dropRefusedNote(host);
  const note = h("div", { class: "notice error", role: "alert", "data-refused-note": "" }, said, " ", tx("It is in a part of the form that is not shown now."));
  const foot = form?.querySelector(".sf-foot");
  const actions = form?.querySelector(".form-actions") ?? form?.querySelector("button[type=submit], button:not([type])")?.parentElement;
  if (foot) foot.prepend(note);
  else if (actions && actions !== form && form.contains(actions)) actions.before(note);
  else host.append(note);
  // Gone as soon as that control is valid, however it got there (corrected, or its part of the form changed).
  const check = () => first.validity.valid && dropRefusedNote(host);
  host.addEventListener("input", check, true);
  host.addEventListener("change", check, true);
  refusedNotes.set(host, { note, off: () => (host.removeEventListener("input", check, true), host.removeEventListener("change", check, true)) });
  note.scrollIntoView({ block: "nearest" });
}
function dropRefusedNote(form) {
  const was = form && refusedNotes.get(form);
  if (!was) return;
  refusedNotes.delete(form);
  was.off();
  was.note.remove();
}

/** JSON.parse with a plain message that says where the mistake is; `input`, when given, is marked with it. */
export function parseJson(text, input) {
  try {
    return JSON.parse(text);
  } catch (err) {
    let at = /line (\d+) column (\d+)/.exec(err.message)?.slice(1);
    if (!at) {
      const pos = /position (\d+)/.exec(err.message)?.[1] ?? (/end of (JSON )?(data|input)|unterminated/i.test(err.message) ? text.length : null);
      if (pos !== null) {
        const before = text.slice(0, Number(pos)).split("\n");
        at = [before.length, before.at(-1).length + 1];
      }
    }
    const message = at ? tx("This is not valid JSON (line {0}, column {1}).", at[0], at[1]) : tx("This is not valid JSON.");
    if (input) {
      markField(input, message);
      input.focus();
    }
    // The control goes with the error, so errorNotice keeps it marked.
    throw Object.assign(new Error(message, { cause: err }), { field: input ?? null });
  }
}

/** The browser's own message for a value that does not match `pattern`, in the console's words. */
export function explainPattern(input, text) {
  input.title = text;
  input.addEventListener("invalid", () => input.setCustomValidity(input.validity.patternMismatch ? text : ""));
  input.addEventListener("input", () => input.setCustomValidity(""));
  return input;
}

export function notice(text, error = false) {
  return h("div", { class: `notice${error ? " error" : ""}`, role: error ? "alert" : "status", text });
}

/** Why a control is missing for this role (an owner-only action): one line under the list. */
export const ownerNote = (text) => h("p", { class: "owner-note muted small", text });

// ------------------------------------------------------------------ secrets of services
/**
 * On a field of a form that holds a service's secret (its client id, a name, an address): password managers (the
 * browser's own, 1Password, LastPass, Bitwarden, Dashlane) fill in no sign-in of the person's there.
 */
/**
 * A phone number to show as an example, in the console's language (each catalog's own, of a country that speaks it):
 * never one country's number for everyone. `prefix`: only its country code, as «+39…».
 */
export const phoneExample = (prefix = false) => {
  const n = tx("+1 202 555 0100");
  return prefix ? `${n.split(" ")[0]}…` : n;
};
export const NOT_SIGN_IN = { autocomplete: "off", "data-1p-ignore": "", "data-lpignore": "true", "data-bwignore": "", "data-form-type": "other" };
/**
 * A service's secret (a client secret, an API key, a channel's token, an admin key asked again), never the person's own
 * password: browsers ignore autocomplete="off" on a password field and fill the saved sign-in, but not a "new-password".
 */
export const secretInput = (props) => h("input", { spellcheck: "false", autocapitalize: "off", ...props, ...NOT_SIGN_IN, type: "password", autocomplete: "new-password" });

// ------------------------------------------------------------------ unsaved changes
const guarded = new Set();
const FIELDS = "input, select, textarea";
/** Each field's value as drawn or last saved. */
const drawn = new WeakMap();
/** Per guarded form, the fields that sent an input or change since it was drawn or saved. */
const touched = new WeakMap();
/** Forms changed in a way no field's value shows (rows or languages added or removed, markUnsaved): changed until saved. */
const reshaped = new WeakSet();
/**
 * The person's edits, counted per guarded form: the count at each field's last input or change, and at the form's last
 * change of shape. A save sends the form as it is at its submit (`sent`: that count and each field's value); its done()
 * takes as saved only what was not edited since, so what is typed while it runs stays unsaved.
 */
const edits = new WeakMap();
const editedAt = new WeakMap();
const reshapedAt = new WeakMap();
const sent = new WeakMap();
/** Per form, the save running now (busySubmit), until it ends: leaving waits for it, and a second submit adds nothing. */
const running = new WeakMap();

/** A field's value as the unsaved check compares it: on or off, the options chosen, else its text. */
export function fieldValue(el) {
  if (el.type === "checkbox" || el.type === "radio") return el.checked ? "on" : "";
  if (el.tagName === "SELECT" && el.multiple) return [...el.selectedOptions].map((o) => o.value).join("\n");
  return el.value;
}
const fieldsIn = (node) => (node.matches?.(FIELDS) ? [node] : [...(node.querySelectorAll?.(FIELDS) ?? [])]);
/**
 * Takes what the fields under `node` show as how they are drawn: "all" of them (drawn or saved), those the person has
 * not changed ("untouched"), or only those not taken yet ("new": fields that just appeared).
 */
function remember(form, node, which) {
  const sent = touched.get(form);
  for (const el of fieldsIn(node)) if (which === "all" || (!sent.has(el) && (which === "untouched" || !drawn.has(el)))) drawn.set(el, fieldValue(el));
}
/** Whether a field that sent an event differs from what was drawn or saved, or the form changed its shape. */
function differs(form) {
  if (reshaped.has(form)) return true;
  for (const el of touched.get(form)) if (form.contains(el) && (!drawn.has(el) || fieldValue(el) !== drawn.get(el))) return true;
  return false;
}
/**
 * Whether a field differs from what was drawn or saved, also when it sent no event: a browser's autofill or restore,
 * or a script. Fields the person cannot change (read-only, off, hidden) and those of a one-off action are left out.
 * The form is marked changed when one does.
 */
function recheck(form) {
  if (differs(form)) return true;
  for (const el of fieldsIn(form)) {
    if (el.type === "file" || el.type === "hidden" || el.readOnly || el.disabled || !drawn.has(el) || el.closest('[data-unsaved="ignore"]')) continue;
    if (fieldValue(el) === drawn.get(el)) continue;
    touched.get(form).add(el);
    form.dataset.dirty = "1";
    return true;
  }
  return false;
}
function settle(form) {
  touched.get(form)?.clear();
  reshaped.delete(form);
  sent.delete(form);
  delete form.dataset.dirty;
}
/** Whether the person changed `el` (or, without it, anything in the form) since the form was sent, to a value not sent. */
function changedSince(form, at, el = null) {
  for (const f of el ? [el] : fieldsIn(form)) if ((editedAt.get(f) ?? 0) > at.count && (!at.values.has(f) || fieldValue(f) !== at.values.get(f))) return true;
  return !el && (reshapedAt.get(form) ?? 0) > at.count;
}
/**
 * Whether the person changed `el`, or anything in `form`, while its save was running: a view that redraws the form or
 * empties a field after the save does not then, and keeps what was typed (with its «Unsaved changes»).
 */
export function changedWhileSaving(form, el = null) {
  const at = sent.get(form);
  return !!at && changedSince(form, at, el);
}
/**
 * Whether `form` submitted with `button` (else its first submit button) saves it: the button says «Save», or the save
 * pattern draws it (lib/saving.js trackSave). A form that sends something (a reply, an invitation) is emptied after,
 * as before: nothing of it stays unsaved.
 */
const savesWith = (form, button) => {
  const b = button ?? form.querySelector?.('button[type="submit"], button:not([type])');
  return !!b && (b.dataset?.saves !== undefined || b.textContent.trim() === tx("Save"));
};
/**
 * Whether `form` submitted with `button` sends a message it empties at once (a reply): leaving does not wait for it, as
 * nothing of it is left to lose. Every other submit (a save, a Create, an Add, an Invite) is waited for.
 */
const sendsWith = (form, button) => {
  const b = button ?? form.querySelector?.('button[type="submit"], button:not([type])');
  return !!b && b.textContent.trim() === tx("Send");
};
// A guarded form's save (its button, Enter, requestSubmit) sends it as it is now: noted before the view's handler
// runs. One sent again while its save still runs sends nothing more (busySubmit).
document.addEventListener(
  "submit",
  (e) => {
    const form = e.target;
    if (!touched.has(form) || running.has(form) || !savesWith(form, e.submitter)) return;
    sent.set(form, { count: edits.get(form) ?? 0, values: new Map(fieldsIn(form).map((el) => [el, fieldValue(el)])) });
  },
  true,
);

/** Asks the question of a form that has one of its own (guardUnsaved `losing`): resolves true to lose what it holds. */
const losings = new WeakMap();
/**
 * Asks before unsaved changes in `form` are lost: Escape or Close on its dialog, Back, the menu, the
 * language, signing out, closing the tab. Returns a function to call once the form is saved.
 * A form is changed when a field's value differs from what was drawn or last saved: typed and put back is no change, and
 * neither is an event that changes no value (a browser's autofill of nothing new, a redraw). An input or change event
 * sent by a part of the form that is no field (a row or a language added or removed), or by a file field (a file chosen,
 * which the page may read and empty the field), counts as a change until saved.
 * A field that only drives a one-off action (a test's recipient) carries `data-unsaved="ignore"`: typing in it is no change.
 * A form whose text waits where it was written (a reply in its request) names it in `data-kept`: while lib/drafts.js has
 * it, only what ends the tab's memory asks about it.
 * `losing`: what the question says where nothing is being edited but a text would be lost: { ask, act, stay }.
 */
export function guardUnsaved(form, losing = null) {
  if (losing) losings.set(form, () => confirmAction(losing.ask, losing.act, { cancelLabel: losing.stay }));
  if (!touched.has(form)) {
    touched.set(form, new Set());
    remember(form, form, "all");
    // Values set right after the form is guarded, in the same turn, are still how it is drawn.
    queueMicrotask(() => remember(form, form, "untouched"));
    // Fields drawn later (a row, a language's texts) start from what they show when they appear (every browser has
    // MutationObserver; the unit tests' small DOM does not).
    if (typeof MutationObserver === "function")
      new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) remember(form, n, "new");
      }).observe(form, { childList: true, subtree: true });
    const update = (e) => {
      const t = e.target;
      if (t?.closest?.('[data-unsaved="ignore"]')) return;
      const count = (edits.get(form) ?? 0) + 1;
      edits.set(form, count);
      if (t?.matches?.(FIELDS) && t.type !== "file") {
        touched.get(form).add(t);
        editedAt.set(t, count);
      } else {
        reshaped.add(form);
        reshapedAt.set(form, count);
      }
      if (differs(form)) form.dataset.dirty = "1";
      else delete form.dataset.dirty;
    };
    form.addEventListener("input", update);
    form.addEventListener("change", update);
  }
  guarded.add(form);
  return () => {
    const at = sent.get(form);
    if (!at) {
      remember(form, form, "all");
      settle(form);
      return true;
    }
    // Saved as it was sent: a field the person changed since keeps what was sent as its saved value, so it stays
    // unsaved; any other takes what it shows now (also a value the view set after the save, such as a secret emptied).
    sent.delete(form);
    const sentTouched = touched.get(form);
    for (const el of fieldsIn(form)) {
      if ((editedAt.get(el) ?? 0) > at.count) {
        if (at.values.has(el)) drawn.set(el, at.values.get(el));
        continue;
      }
      drawn.set(el, fieldValue(el));
      sentTouched.delete(el);
    }
    if ((reshapedAt.get(form) ?? 0) <= at.count) reshaped.delete(form);
    if (differs(form)) form.dataset.dirty = "1";
    else delete form.dataset.dirty;
    return !form.dataset.dirty;
  };
}
/**
 * Whether `el` is in a dialog of modal() that closed: saved, or let go after the question. modal() removes its dialogs
 * at their close event, a moment later; until then what is in them would still be asked about. Any other dialog closed
 * and kept may be shown again with what was typed, so it still counts.
 */
const inClosedDialog = (el) => !!el.closest("dialog[data-modal]:not([open])");
function dirtyForms(within = document) {
  for (const f of guarded) if (!f.isConnected) guarded.delete(f);
  // Fields compared one by one only in a form that saves (an autofill on Settings): a reply box or a search that a page
  // fills itself is a change only once the person types.
  return [...guarded].filter((f) => within.contains(f) && !inClosedDialog(f) && (f.dataset.dirty || (savesWith(f) && recheck(f))));
}
/** Whether `form` is watched for unsaved changes (guardUnsaved): only then can its save tell «no changes» (lib/saving.js). */
export const isGuarded = (form) => touched.has(form);
/**
 * Whether guarded `form` has changes not saved, its fields compared one by one with what was drawn or saved (also a
 * change that sent no event): what its button checks before it says «No changes» (lib/saving.js).
 */
export const hasChanges = (form) => !!form.dataset.dirty || recheck(form);
/** Whether a guarded form in `within` (default: anywhere) has changes not saved yet. */
export const hasUnsaved = (within) => dirtyForms(within).length > 0;
/** Whether `el` is in a guarded form with nothing unsaved: its fields show what was drawn or saved, not a draft. */
export const inSavedForm = (el) => [...guarded].some((f) => f.contains(el) && !f.dataset.dirty);
/** Marks the guarded forms holding `el` as changed: a draft put back into a page drawn again is still unsaved. */
export function markUnsaved(el) {
  for (const f of guarded) {
    if (!f.contains(el)) continue;
    const count = (edits.get(f) ?? 0) + 1;
    edits.set(f, count);
    reshaped.add(f);
    reshapedAt.set(f, count);
    f.dataset.dirty = "1";
  }
}
/**
 * A secret shown once and not copied yet (widgets.js secretBox; the recovery codes, lib/signin.js): it carries the
 * question that names what is lost, in `data-uncopied`, until its Copy works (the codes: until they are said to be saved). Leaving it is asked like leaving unsaved changes.
 */
export const uncopiedSecret = (within = document) => [...within.querySelectorAll("[data-uncopied]")].find((el) => !inClosedDialog(el));
/**
 * The button that saves `form`: its first submit button that can be pressed, when it saves (it says «Save», or the save
 * pattern draws it, lib/saving.js trackSave). None when the form cannot be saved from here, or when its button does
 * something else (sends a reply or an invitation, imports, erases): leaving then offers no «Save», which would do that.
 */
const saveButtonOf = (form) => {
  const button = [...form.querySelectorAll('button[type="submit"], button:not([type])')].find((b) => !b.disabled && b.form === form && b.getClientRects().length > 0);
  return button && savesWith(form, button) ? button : null;
};
/**
 * Saves `form` with its own button (its submit handler, as a press would) and resolves whether that worked: the form
 * has no unsaved changes left, or it went away with its dialog or a page drawn again. A field the browser finds
 * invalid, or a save that fails, keeps the form as it is, with the message in it. A save that takes long says so and
 * can be left (savesEnd): true then too.
 */
async function saveBeforeLeaving(form, button) {
  const settled = () => !form.isConnected || inClosedDialog(form) || !hasChanges(form);
  // A save already running ends first (a failure shows in the form): what it saved is not sent again.
  const wait = async (run) => {
    const end = await savesEnd([run]);
    return end === "ended" ? null : end === "leave";
  };
  if (running.has(form)) {
    const left = await wait(running.get(form));
    if (left !== null) return left;
  }
  if (settled()) return true;
  form.requestSubmit(button);
  // A save that does not go through busySubmit runs while its button is busy: its end is when the button is given back.
  const run =
    running.get(form) ??
    (working.has(button)
      ? new Promise((resolve) => {
          const watch = new MutationObserver(() => {
            if (working.has(button)) return;
            watch.disconnect();
            resolve();
          });
          watch.observe(button, { attributes: true, attributeFilter: ["aria-busy"] });
        })
      : null);
  if (run) {
    const left = await wait(run);
    if (left !== null) return left;
  }
  return settled();
}
/** How long leaving waits for a save without a word: most end sooner, and a question that flashes helps nobody. */
const LEAVE_QUIET_MS = 500;
/** The saves running in `within`: leaving waits for them, so one that fails stays on the page with its reason. */
const savesIn = (within) => [...guarded].filter((f) => running.has(f) && within.contains(f)).map((f) => running.get(f));
/**
 * Waits for `runs` to end: "ended" once they have. One still running after a moment says so («Still saving…») and goes
 * on by itself when it ends; the person may also leave now ("leave", without waiting) or stay (null).
 */
async function savesEnd(runs) {
  const ended = Promise.allSettled(runs).then(() => "ended");
  let timer;
  const quick = await Promise.race([ended, new Promise((resolve) => (timer = setTimeout(() => resolve(null), LEAVE_QUIET_MS)))]);
  clearTimeout(timer);
  if (quick) return quick;
  return new Promise((resolve) => {
    let choice = null;
    const id = `dlg-msg-${++dialogMessages}`;
    const leave = h("button", { class: "btn danger", type: "button", text: tx("Leave without saving"), onclick: () => ((choice = "leave"), dlg.close()) });
    const stay = h("button", { class: "btn", type: "button", text: tx("Keep editing"), onclick: () => dlg.close() });
    const dlg = modal(tx("Still saving…"), h("div", { class: "confirm" }, h("p", { id, text: tx("The page changes once it is saved. If you leave now, what is not saved yet may be lost.") }), h("div", { class: "row end" }, leave, stay)));
    dlg.setAttribute("aria-describedby", id);
    dlg.classList.add("narrow");
    dlg.addEventListener("close", () => resolve(choice));
    ended.then(() => {
      if (!dlg.open) return;
      choice = "ended";
      dlg.close();
    });
    stay.focus();
  });
}
/**
 * Asks what to do with unsaved changes before leaving: «Save» (when one form has them and can be saved from here),
 * «Leave without saving» or «Keep editing». Resolves "save", "leave" or null (stay).
 */
function leaveChoice(canSave) {
  // «Keep editing», not «Cancel», which could be read as dropping the changes.
  if (!canSave) return confirmAction(tx("Leave without saving your changes?"), tx("Leave without saving"), { cancelLabel: tx("Keep editing") }).then((ok) => (ok ? "leave" : null));
  return new Promise((resolve) => {
    let choice = null;
    const pick = (value) => () => {
      choice = value;
      dlg.close();
    };
    const id = `dlg-msg-${++dialogMessages}`;
    const save = h("button", { class: "btn primary", type: "button", text: tx("Save"), onclick: pick("save") });
    const leave = h("button", { class: "btn danger", type: "button", text: tx("Leave without saving"), onclick: pick("leave") });
    const cancel = h("button", { class: "btn", type: "button", text: tx("Keep editing"), onclick: () => dlg.close() });
    const { title, rest } = splitQuestion(tx("Save your changes before leaving? If you leave without saving, they are lost."));
    const dlg = modal(title, h("div", { class: "confirm" }, rest ? h("p", { id, text: rest }) : null, h("div", { class: "row end leave-choice" }, leave, h("span", { class: "leave-gap" }), cancel, save)));
    if (rest) dlg.setAttribute("aria-describedby", id);
    // Three buttons on one row: a little wider than a yes-or-no question.
    dlg.classList.add("narrow", "leave-dialog");
    dlg.addEventListener("close", () => resolve(choice));
    // Saving loses nothing: it has the focus, so Enter saves and Escape stays.
    save.focus();
  });
}
/** Whether what is written in `form` waits where it is (lib/drafts.js). */
const isKept = (form) => !!form.dataset.kept && !!draftOf(form.dataset.kept);
/** Asks before the replies that wait in their requests (lib/drafts.js) are lost, naming where they are. */
function draftsMayGo(titles) {
  const name = (title) => (title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title);
  const names = [...titles.slice(0, 3).map((t) => `«${name(t)}»`), ...(titles.length > 3 ? ["…"] : [])].join(", ");
  const question = plural(titles.length, tx("Leave without sending your reply? It is in the request {1} and will be lost."), tx("Leave without sending your {0} replies? They are in the requests {1} and will be lost."));
  return confirmAction(ask(question, fmtNumber(titles.length), names), tx("Leave without sending"), { cancelLabel: tx("Stay here") });
}
/**
 * Resolves true when nothing unsaved and no secret shown once would be lost, or the person saves or agrees to lose them.
 * What waits in its place (data-kept) is still there on another page of the console; `end`: what ends the tab's memory
 * (signing out, a reload, another language), where it would be lost too.
 */
export async function mayLeave(within = document, { end = false } = {}) {
  // Saved and left at once: the save ends first, and only what it did not save is asked about. One that takes long
  // says so, and «Leave without saving» there leaves without waiting for it.
  const runs = savesIn(within);
  const during = runs.length ? await savesEnd(runs) : "ended";
  if (!during) return false;
  const dirty = dirtyForms(within).filter((f) => !isKept(f));
  if (dirty.length && during !== "leave") {
    const lose = dirty.length === 1 ? losings.get(dirty[0]) : null;
    const button = dirty.length === 1 && !lose ? saveButtonOf(dirty[0]) : null;
    const choice = lose ? (await lose()) && "leave" : await leaveChoice(!!button);
    if (!choice) return false;
    if (choice === "save" && !(await saveBeforeLeaving(dirty[0], button))) return false;
  }
  const secret = uncopiedSecret(within);
  if (secret && !(await confirmAction(secret.dataset.uncopied, tx("Close anyway"), { danger: false }))) return false;
  if (end) {
    const waiting = draftTitles();
    if (waiting.length && !(await draftsMayGo(waiting))) return false;
    for (const f of dirtyForms().filter(isKept)) settle(f);
    dropDrafts();
  }
  for (const f of dirty) settle(f);
  return true;
}
window.addEventListener("beforeunload", (e) => {
  if (!hasUnsaved() && !uncopiedSecret() && !draftTitles().length) return;
  e.preventDefault();
  e.returnValue = "";
});

/**
 * Shows a form that may not be changed: texts stay readable and copyable, other controls are off. What changes nothing
 * still works: tabs switch, the preview opens and closes (its button and its ×, lib/sections.js), a «?» opens its
 * details (helpToggle), and a button marked data-reads (Copy) does its part.
 */
export function readOnly(form) {
  for (const el of form.querySelectorAll("input, textarea, select, button:not([role=tab]):not(.sf-peek):not(.sf-aside-close):not(.hint-more):not([data-reads])")) {
    if (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|url|email|number|search|tel|)$/.test(el.type))) el.readOnly = true;
    else el.disabled = true;
  }
  return form;
}

// ------------------------------------------------------------------ dialogs
/**
 * A dialog with `title` and `content`. `subtitle`: what it is about (a source's or a site's name) on a line under the
 * title, so the title stays the action; a long title or subtitle shows two lines, the rest on hover.
 */
export function modal(title, content, { wide = false, full = false, subtitle = null } = {}) {
  // Where the focus goes back when the dialog closes: the control that opened it, also when it was busy (disabled) meanwhile.
  const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : lastFocus;
  // Asks first when a form in it has unsaved changes (see guardUnsaved), or a secret shown once was not copied.
  const close = async () => {
    if (await mayLeave(dlg)) dlg.close();
  };
  // Only the body scrolls: the title and Close stay in view in long dialogs. data-modal: it leaves the page at its close,
  // so what is in it stops counting as unsaved once it closed (inClosedDialog).
  const heading = h("h2", { text: title });
  const sub = subtitle ? h("p", { class: "dlg-sub", dir: "auto", text: subtitle }) : null;
  const dlg = h(
    "dialog",
    { "aria-label": subtitle ? `${title}: ${subtitle}` : title, "data-modal": true },
    h("div", { class: "top" }, sub ? h("div", { class: "dlg-title" }, heading, sub) : heading, h("button", { class: "btn icon-btn dlg-close", type: "button", onclick: close, "aria-label": tx("Close"), title: tx("Close") }, icon("close"))),
    h("div", { class: "dlg-body" }, content),
  );
  if (wide) dlg.style.width = "min(900px, calc(100vw - 32px))";
  // A settings editor in categories (lib/sections.js): nearly the whole window, its parts scroll on their own.
  if (full) dlg.classList.add("sf-dialog");
  dlg.addEventListener("cancel", (e) => {
    if (!hasUnsaved(dlg) && !uncopiedSecret(dlg)) return;
    e.preventDefault();
    close();
  });
  // A dialog belongs to its page: leaving it (Back, a link) closes it. With unsaved changes or a secret not copied
  // the shell asks first (admin.js, mayLeave) and closes it if the person leaves.
  const leave = () => hasUnsaved(dlg) || uncopiedSecret(dlg) || dlg.close();
  window.addEventListener("hashchange", leave);
  dlg.addEventListener("close", () => {
    window.removeEventListener("hashchange", leave);
    dlg.remove();
    // Unless something took the focus meanwhile (a row after its action, a new page), it goes back to the opener.
    setTimeout(() => {
      if ((!document.activeElement || document.activeElement === document.body) && opener?.isConnected && !opener.disabled) opener.focus();
    });
  });
  document.body.append(dlg);
  dlg.showModal();
  // A title or subtitle cut at two lines (a long name, a visitor's question) shows whole on hover.
  for (const el of [heading, sub]) if (el && el.scrollHeight > el.clientHeight + 1) el.title = el.textContent;
  focusStart(dlg);
  // A dialog asked meanwhile would open over this one (see opener).
  for (const attempt of opening) attempt.abort("dialog");
  return dlg;
}

/** Fields a person can type in or change, as opposed to buttons and read-only text. */
const EDITABLE = "input:not([type=hidden],[type=button],[type=submit],[type=reset],[type=image],[readonly],:disabled), textarea:not([readonly],:disabled), select:not(:disabled)";
/**
 * Where a dialog starts (WAI-ARIA dialog pattern), as in the new console (packages/ui open-focus.ts): its first field
 * shown that can be changed, so a form is ready to type in; its title when it has none, when that field is further down
 * than the dialog shows (what stands before it is read first: a tool's text before its approval), and, for a field to
 * type in, on a touch screen, whose keyboard would cover the dialog before it is read. The caller may move it on
 * (confirmAction: Cancel).
 */
function focusStart(dlg) {
  const body = dlg.querySelector(".dlg-body");
  const first = [...body.querySelectorAll(EDITABLE)].find((el) => el.getClientRects().length > 0);
  if (first && !(first.matches(TYPED) && matchMedia("(pointer: coarse)").matches)) {
    first.focus();
    // The cursor waits after the text there is, for whoever goes on typing; a long one still shows from its start.
    first.scrollLeft = 0;
    if (!body.scrollTop) return;
    body.scrollTop = 0;
  }
  const title = dlg.querySelector(".top h2");
  title.tabIndex = -1;
  title.focus();
}

/**
 * Turns a dialog of `modal` that asked a question into a message once there is nothing left to do in it: its own
 * title (heading and accessible name), and the focus on its Close (the caller removes its other buttons).
 */
export function asMessage(dlg, title) {
  const heading = dlg.querySelector(".top h2");
  heading.textContent = title;
  heading.removeAttribute("title");
  dlg.setAttribute("aria-label", title);
  dlg.querySelector(".top button").focus();
}

/** The element that had the focus last (see modal). */
let lastFocus = null;
document.addEventListener("focusin", (e) => (lastFocus = e.target));

/** Ids that tie a dialog to its message (aria-describedby). */
let dialogMessages = 0;

let rowMenus = 0;

/**
 * How wide the page is: the window without the room of its scrollbar, which admin.css keeps on every page. innerWidth
 * counts that room, and so does clientWidth where a page is too short to scroll.
 */
export const pageWidth = () => document.documentElement.getBoundingClientRect().width;

/**
 * Where a menu goes by its button, always whole on the screen and 8 px from its edges, as Floating UI's flip and shift
 * do: under the button (above it when only there it fits), its end on the button's end, or its start on the button's
 * start when that leaves it whole (a button near the start of a phone's screen), else moved just inside the edge.
 * `r`: the button's box; the menu is open (fixed, in the top layer) so it has its size. `start`: the button's start comes
 * first, for one as wide as a field, whose panel begins where it begins.
 */
export function placeMenu(menu, r, { gap = 4, edge = 8, start = false } = {}) {
  const w = pageWidth();
  const hgt = innerHeight;
  const m = menu.getBoundingClientRect();
  const rtl = getComputedStyle(menu).direction === "rtl";
  const atEnd = rtl ? r.left : r.right - m.width;
  const atStart = rtl ? r.right - m.width : r.left;
  const fits = (x) => x >= edge && x + m.width <= w - edge;
  // Neither end fits (a phone): from the start-aligned place, kept on screen, so the menu stays by its button.
  const x = [start ? atStart : atEnd, start ? atEnd : atStart].find(fits) ?? Math.min(Math.max(edge, atStart), Math.max(edge, w - edge - m.width));
  const below = r.bottom + gap;
  const above = r.top - gap - m.height;
  const y = below + m.height <= hgt - edge || above < edge ? Math.max(edge, Math.min(below, hgt - edge - m.height)) : above;
  Object.assign(menu.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, right: "auto", bottom: "auto" });
}

/**
 * A row's rarer or riskier actions (Delete, Rotate secret) behind «⋯», as mature consoles keep them, each still asking
 * first as before. The menu is a popover in the top layer, by its button, so a card that scrolls sideways never cuts it.
 * The arrow keys, Home and End move between its items; Escape, Tab or a click elsewhere closes it, and the focus goes back
 * to «⋯». An item closes the menu before it runs, so the confirmation it opens gives the focus back to «⋯» too.
 * `items`: { label, glyph, run, danger }, null ones left out (`glyph`: the icon the same action has in a row); `run` gets the «⋯» button. Null when no item is left.
 */
export function rowMenu(label, items) {
  return menuButton(label, items);
}

/**
 * One action of a list's row (1.0.56): its icon (ICONS) on every screen, as Gmail's and Linear's lists have them, named by
 * its word; the word shows over it under the pointer and on keyboard focus (lib/tip.js). The same action has the same icon
 * on every page (consoleIconNames.test.ts); one that no icon says by itself goes behind «⋯» with its word (rowMenu). `danger`:
 * it deletes or revokes: red once pointed at, and it asks first. `props` as h()'s: onclick, disabled, data-…
 */
export function rowAction(glyph, text, { class: cls = "", danger = false, ...props } = {}) {
  return h("button", { type: "button", ...props, class: `btn row-act${danger ? " danger" : ""} ${cls}`.trim() }, icon(glyph), h("span", { class: "row-act-name", text }));
}

/**
 * `panel`, a popover, has just closed (its `toggle`): the focus goes back to `to`, unless something else has taken it; the
 * page itself (a press on its text, on a dialog's or on that of a form's category) does not count. A precaution: should the
 * press that closed it still be on, it is looked at again at its end; the next press, or a key, is another matter.
 */
export function focusBack(panel, to) {
  const give = () => (panel.contains(document.activeElement) || document.activeElement?.matches("body,main,dialog,[role=tabpanel]")) && to?.focus({ preventScroll: true });
  const over = new AbortController();
  const once = { capture: true, signal: over.signal };
  addEventListener("mouseup", () => (over.abort(), give()), once);
  for (const next of ["pointerdown", "keydown"]) addEventListener(next, () => over.abort(), once);
  give();
}

/**
 * The same menu behind a button with a text (`text`, e.g. «Export»; with `glyph` an icon named so), else behind «⋯» named
 * `label`. `head`: a line at the menu's top that says what its items share (read with the menu's name, `label`).
 */
export function menuButton(label, items, { text = null, glyph = null, head = null } = {}) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  const id = `row-menu-${++rowMenus}`;
  const trigger = glyph
    ? rowAction(glyph, text, { class: "ghost", popovertarget: id, "aria-haspopup": "menu", "aria-expanded": "false" })
    : text
    ? h("button", { class: "btn menu-btn", type: "button", popovertarget: id, "aria-haspopup": "menu", "aria-expanded": "false", text })
    : h("button", { class: "btn icon-btn row-more", type: "button", popovertarget: id, "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": label, "data-tip": tx("More actions") }, icon("more"));
  const entries = list.map((it) => h("button", { class: `row-menu-item${it.danger ? " danger" : ""}`, type: "button", role: "menuitem", tabindex: "-1", onclick: () => {
    trigger.focus();
    menu.hidePopover();
    it.run(trigger);
  } }, it.glyph ? icon(it.glyph) : null, h("span", { text: it.label })));
  // A line before the first risky item, when safer ones come before it.
  const firstDanger = list.findIndex((it) => it.danger);
  const kids = entries.flatMap((el, i) => (i > 0 && i === firstDanger ? [h("div", { class: "row-menu-sep", role: "separator" }), el] : [el]));
  const menu = h("div", { class: "row-menu", id, role: "menu", popover: "auto", "aria-label": label }, head ? h("div", { class: "row-menu-head", "aria-hidden": "true", text: head }) : null, kids);
  // The page does not scroll (that would close the menu, below); a menu taller than the screen scrolls itself so the
  // entry focused shows.
  const move = (to) => {
    const el = entries[(to + entries.length) % entries.length];
    el.focus({ preventScroll: true });
    const box = menu.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < box.top) menu.scrollTop -= box.top - r.top + 4;
    else if (r.bottom > box.bottom) menu.scrollTop += r.bottom - box.bottom + 4;
  };
  const at = () => entries.indexOf(document.activeElement);
  let firstFocus = 0;
  const close = () => menu.hidePopover();
  // The page scrolling moves the menu's button away: closed. The menu's own scroll keeps it open, and so does a page that
  // scrolls under a button that stays (a row that sticks).
  let from = null;
  const pageScrolled = (e) => {
    if (e.target instanceof Node && menu.contains(e.target)) return;
    const now = trigger.getBoundingClientRect();
    if (from && Math.abs(now.top - from.top) < 1 && Math.abs(now.left - from.left) < 1) return;
    close();
  };
  // Placed once it has its size (hidden until then, so it never shows in the wrong place): see place().
  menu.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    Object.assign(menu.style, { top: "0px", left: "0px", right: "auto", bottom: "auto", visibility: "hidden" });
  });
  menu.addEventListener("toggle", (e) => {
    const open = e.newState === "open";
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      from = trigger.getBoundingClientRect();
      placeMenu(menu, from);
      menu.style.visibility = "";
      move(firstFocus);
      firstFocus = 0;
      // A page that scrolls or resizes would leave the menu away from its button.
      addEventListener("scroll", pageScrolled, { capture: true, passive: true });
      addEventListener("resize", close, { once: true });
    } else {
      removeEventListener("scroll", pageScrolled, { capture: true });
      removeEventListener("resize", close);
      focusBack(menu, trigger);
    }
  });
  trigger.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    firstFocus = e.key === "ArrowUp" ? -1 : 0;
    menu.showPopover();
  });
  menu.addEventListener("keydown", (e) => {
    const keys = { ArrowDown: () => move(at() + 1), ArrowUp: () => move(at() - 1), Home: () => move(0), End: () => move(-1) };
    if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    } else if (e.key === "Tab") {
      // From «⋯», Tab goes on as the page goes.
      trigger.focus();
      close();
    }
  });
  return h("span", { class: "menu-box" }, trigger, menu);
}

/**
 * Asks before an action that cannot be undone, in the console's own dialog (the browser's confirm()
 * blocks the page and cannot be styled or translated). Resolves true only when the action button
 * is pressed; Cancel, Escape, Close and leaving the page resolve false. Cancel has the focus, so Enter does not act.
 * `details` (elements) go under the message. `message`: a text, or ask(template, …values) when values fill it.
 * `advised: false`: what is asked is possible, not what one usually wants (taking a colleague's request): Cancel is the main button.
 */
export function confirmAction(message, actionLabel, { danger = true, details = null, cancelLabel = tx("Cancel"), advised = true } = {}) {
  return new Promise((resolve) => {
    let ok = false;
    const cancel = h("button", { class: advised ? "btn" : "btn primary", type: "button", text: cancelLabel, onclick: () => dlg.close() });
    const act = h("button", { class: !advised ? "btn" : `btn ${danger ? "danger-solid" : "primary"}`, type: "button", text: actionLabel, onclick: () => { ok = true; dlg.close(); } });
    const id = `dlg-msg-${++dialogMessages}`;
    // The question is the title, what follows from it the line under it (docs/console-texts.md, rule 9). A message
    // with values comes from ask(), split before they were filled in.
    const { title, rest } = typeof message === "string" ? splitQuestion(message) : message;
    const dlg = modal(title ?? tx("Please confirm"), h("div", { class: "confirm" }, rest ? h("p", { id, text: rest }) : null, details, h("div", { class: "row end" }, cancel, act)));
    // Screen readers read the message (and its details) with the dialog's name when focus lands on Cancel.
    if (details) details.id ||= `${id}-details`;
    const described = [rest ? id : null, details?.id].filter(Boolean).join(" ");
    if (described) dlg.setAttribute("aria-describedby", described);
    dlg.classList.add("narrow");
    // Leaving the page closes the dialog (see modal), which cancels.
    dlg.addEventListener("close", () => resolve(ok));
    cancel.focus();
  });
}

/**
 * A confirmation's message from its translated template (tx without values) and the values that fill it: the
 * question is found in the template, so a value's own «?» or «. » (a page title, a name such as «Uff. Tributi»)
 * stays inside the title.
 */
export const ask = (template, ...values) => askParts(template, values);

/**
 * Saves a form's edit of an item read at `base.revision` (1.0.52): the revision goes with it, and the server refuses the
 * save (409 `changed`, under the lock the save takes, nothing saved) when someone else saved the item since. Then the
 * person is asked first (texts.ask, naming the item, and texts.act or **Save anyway**), with what they typed still in the
 * form: saving anyway sends it again with the revision the refusal names; not saving resolves null, and `msg` says how to
 * see the other changes (texts.notSaved), as a notice, not an error. Without a base (a new item) nothing is checked.
 * texts.ask is a text with its question, or ask(tx(template), …values) when values fill it (see confirmAction).
 * Resolves what the server answered; its revision becomes the form's base, as does the one taken in by saving anyway,
 * so the form asks once for the same save.
 */
export async function savedMeanwhile(method, path, body, base, texts, msg) {
  for (;;) {
    const sent = base?.revision === undefined ? body : { ...body, revision: base.revision };
    try {
      const saved = await api(method, path, sent);
      if (base && Number.isInteger(saved?.revision)) base.revision = saved.revision;
      return saved;
    } catch (err) {
      const now = err instanceof ApiError && err.status === 409 && err.details?.reason === "changed" ? err.details.revision : undefined;
      if (!base || !Number.isInteger(now)) throw err;
      if (!(await confirmAction(texts.ask, texts.act ?? tx("Save anyway")))) {
        const said = h("div", { class: "notice warn", role: "status", text: texts.notSaved });
        msg.replaceChildren(said);
        // Seen whole, with the form's Save below it, where a dialog scrolls (a phone).
        msg.closest("form")?.querySelector('[type="submit"]')?.scrollIntoView({ block: "nearest" });
        said.scrollIntoView({ block: "nearest" });
        return null;
      }
      base.revision = now;
    }
  }
}

/**
 * Shows an error that has no form to appear in (a failed row action, a failed download): a text, or the error itself.
 * Returns its dialog.
 */
export function showError(what) {
  const id = `dlg-msg-${++dialogMessages}`;
  const deleted = what instanceof DeletedMeanwhile;
  const body = deleted
    ? h("p", { class: "notice pre", text: what.message })
    : what instanceof Error
      ? errorNotice(what)
      : h("p", { class: "notice error pre", "data-session-ended": what === ERROR_TEXTS().session_ended, text: what });
  body.id = id;
  // A refusal by a rule (the last owner, an owner-only action, a clash) is not a failure: its title and a plain notice
  // say so, and the Close in the title bar is the only button. Nor is an item someone else deleted meanwhile.
  const refused = what instanceof ApiError && (what.status === 403 || what.status === 409);
  if (refused) body.classList.remove("error");
  const dlg = modal(
    deleted ? tx("No longer available") : refused ? tx("This cannot be done") : tx("Something went wrong"),
    h("div", {}, body, refused || deleted ? null : h("div", { class: "row end" }, h("button", { class: "btn", type: "button", text: tx("Close"), onclick: () => dlg.close() }))),
  );
  dlg.setAttribute("aria-describedby", id);
  dlg.classList.add("narrow", "shown-error");
  // Only that the sign-in ended, for a request that was still on its way when «Sign in again» opened (lib/auth.js): said
  // there already, so nothing opens over it. Whoever waits for this window to close goes on.
  if (body.textContent === ERROR_TEXTS().session_ended && document.querySelector("dialog.sign-in-again[open]")) dlg.close();
  // The page is drawn again without the item once the notice is read, unless the person went to another page meanwhile.
  const page = location.hash;
  if (deleted) dlg.addEventListener("close", () => location.hash === page && route());
  return dlg;
}

/**
 * An item someone else deleted after the page listed it: the read a button makes before its dialog (Edit, Tools; see
 * opener) answers 404. Not a failure: showError says it in a plain notice, its message naming the item and its kind,
 * and draws the page again when the notice closes, so the item's row goes.
 */
export class DeletedMeanwhile extends Error {}

/**
 * Reads one item for its dialog: a 404 (deleted meanwhile) throws DeletedMeanwhile with `gone`, the sentence naming it.
 * A site (a widget, a channel) also answers 404 to a person limited to some sites once it is no longer one of theirs
 * (server: http/siteScope.ts). Its reads give `hidden`, which says both, for a person limited to some sites now: asked
 * again, as their sites may have changed since the page loaded.
 */
export async function readItem(path, gone, hidden) {
  try {
    return await api("GET", path);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404 && err.code === "not_found")) throw err;
    throw new DeletedMeanwhile(hidden && (await someSitesOnly()) ? hidden : gone);
  }
}
/** Whether the person signed in is limited to some sites; not known (no answer), the words that say both. */
const someSitesOnly = () => api("GET", "/me").then((me) => !!me?.widgetScope, () => true);

/**
 * Deletes one item of a list. One already gone (404 not_found: most likely deleted meanwhile) is done as well: the page
 * is drawn again without it, as after any delete. Any other failure is thrown, so the page says so.
 */
export async function deleteItem(path) {
  try {
    return await api("DELETE", path);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.code === "not_found") return null;
    throw err;
  }
}

const working = new WeakSet();
/**
 * Runs an async action started by a button. Until it ends the button ignores clicks, so a double click runs it once,
 * and says so (aria-disabled, aria-busy), but stays focusable: a disabled button would drop the keyboard focus to the
 * page, and a dialog opened meanwhile would give it back there. Returns the action's result, or undefined when already running.
 */
export async function busy(button, action) {
  if (!button) return action();
  if (button.disabled || working.has(button)) return undefined;
  working.add(button);
  button.setAttribute("aria-disabled", "true");
  button.setAttribute("aria-busy", "true");
  // A Save button says it is saving (Stripe, GitHub): a press seen to do nothing is pressed again.
  const label = button.childElementCount === 0 && button.textContent === tx("Save") ? button.textContent : null;
  if (label) button.textContent = tx("Saving…");
  try {
    return await action();
  } finally {
    working.delete(button);
    button.removeAttribute("aria-disabled");
    button.removeAttribute("aria-busy");
    // Unless the save drew the button anew meanwhile (lib/saving.js: «No changes»).
    if (label && button.textContent === tx("Saving…")) button.textContent = label;
  }
}
// Also the clicks its own handler does not pass through busy, such as Import CSV opening the file picker again.
document.addEventListener(
  "click",
  (e) => {
    if (!working.has(e.target.closest?.("button"))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true,
);

/** Fields to type in: a dialog's form makes them read-only while it saves (its other controls ignore clicks and keys then), and on a touch screen they raise the keyboard (focusStart). */
const TYPED = 'textarea, input:is([type=text],[type=url],[type=email],[type=number],[type=search],[type=tel],[type=password],:not([type]))';
/** What can change a form, besides typing: what readOnly() turns off, as it lets tabs, help and Copy work. */
const CHANGES = 'input:not([type=hidden]), select, [contenteditable="true"], [contenteditable=""], button:not([type=submit]):not([role=tab]):not(.sf-peek):not(.sf-aside-close):not(.hint-more):not([data-reads])';
/**
 * Holds off changes to a dialog's `form` while its save `run` runs: its text fields are read-only (the focus and the
 * cursor stay, and text can be selected and copied) and its other controls ignore clicks and keys. A dialog closes once
 * saved, so what would be changed meanwhile would be lost without a word. A page form, and a dialog's form that stays
 * open after its save (saveBar's `staysOpen`, data-stays-open), stay open to changes: what is typed while it saves stays
 * unsaved (guardUnsaved).
 */
const holding = new WeakSet();
function holdWhileSaving(form, run) {
  if (holding.has(form)) return;
  holding.add(form);
  const held = fieldsIn(form).filter((el) => el.matches(TYPED) && !el.readOnly && !el.disabled);
  for (const el of held) el.readOnly = true;
  const stop = (e) => {
    const t = e.target instanceof Element ? e.target.closest(CHANGES) : null;
    if (!t || !form.contains(t) || t.readOnly) return;
    if (e.type === "keydown" && (e.key === "Tab" || e.key === "Escape")) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const kinds = ["click", "keydown", "mousedown", "beforeinput", "paste", "drop"];
  for (const k of kinds) form.addEventListener(k, stop, true);
  form.setAttribute("aria-busy", "true");
  const end = () => {
    holding.delete(form);
    for (const el of held) el.readOnly = false;
    for (const k of kinds) form.removeEventListener(k, stop, true);
    form.removeAttribute("aria-busy");
  };
  run.then(end, end);
}

/** The same for a form's submit event: the button that submitted it (or the first submit button) is busy. */
export function busySubmit(event, action) {
  event.preventDefault();
  const form = event.currentTarget ?? event.target;
  const isForm = typeof HTMLFormElement === "function" && form instanceof HTMLFormElement;
  // Leaving waits for every submit but a Send, a reply emptied at once (busy() relabels only «Save», never «Send»).
  const waits = isForm && !sendsWith(form, event.submitter);
  const run = busy(event.submitter ?? form?.querySelector?.('[type="submit"]'), action);
  if (!isForm) return run;
  // A dialog closes once its form is saved: what would be typed meanwhile is held off instead of lost.
  if (form.closest("dialog[data-modal]") && !form.hasAttribute("data-stays-open")) holdWhileSaving(form, run);
  // The form's save, Create or Add while it runs (leaving waits for it); what it sent is forgotten once it ends unsaved.
  if (waits && !running.has(form)) {
    const at = sent.get(form);
    running.set(form, run);
    const end = () => {
      if (running.get(form) === run) running.delete(form);
      if (sent.get(form) === at) sent.delete(form);
    };
    run.then(end, end);
  }
  return run;
}

/**
 * Wraps an async click handler: the clicked button is busy while it runs (see busy), and a failure
 * is shown to the person instead of being lost. The handler does not call busy() on that button itself: it would find
 * it busy, and do nothing.
 */
export const safely = (handler) => async (event) => {
  const button = event?.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
  try {
    await busy(button, () => handler(event));
  } catch (err) {
    showError(err);
  }
};

/** How long a button that opens a dialog after a request waits for it (see opener) before it gives up and says so. */
const OPEN_WAIT_MS = 30_000;
const LATE = Symbol("late");
/** Dialogs being opened by openers: one that opens meanwhile gives them up (see modal). */
const opening = new Set();
// Signed out or in as someone else: dialogs still being opened are given up, without a word.
onIdentityChange(() => {
  for (const attempt of opening) attempt.abort("left");
});

/**
 * The same for a button that opens a dialog after a request: one at a time and a failure shown, but the button stays
 * enabled, so it keeps the focus and the dialog gives it back when it closes. Openers given the same `gate` (one per
 * page shown: Edit, New and the other buttons that read before their dialog) open one dialog at a time: while one is
 * being opened the others do nothing, so quick clicks during a slow read open the dialog asked first. Once it is open,
 * the modal dialog keeps the page from being clicked. The handler gets an AbortSignal and opens nothing once it is
 * aborted: when another dialog opened meanwhile (one that needs no request, such as a confirmation), when the person
 * left the page, or after OPEN_WAIT_MS. A dialog given up frees the page's buttons at once and says nothing, except
 * after OPEN_WAIT_MS, when the person is told.
 */
export const opener = (handler, gate = { opening: false }) => {
  return async (event) => {
    if (gate.opening) return;
    const attempt = new AbortController();
    gate.opening = attempt;
    const button = event?.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
    button?.setAttribute("aria-busy", "true");
    // Only while the gate is this attempt's: another one may hold it once this one is given up.
    const release = () => {
      if (gate.opening !== attempt) return;
      gate.opening = false;
      button?.removeAttribute("aria-busy");
    };
    const left = () => attempt.abort("left");
    attempt.signal.addEventListener("abort", release);
    opening.add(attempt);
    window.addEventListener("hashchange", left);
    let timer;
    try {
      const late = new Promise((resolve) => (timer = setTimeout(resolve, OPEN_WAIT_MS, LATE)));
      if ((await Promise.race([handler(event, attempt.signal), late])) === LATE && !attempt.signal.aborted) {
        attempt.abort("late");
        throw new ApiError(0, { error: { code: "timeout", message: "no answer in time" } });
      }
    } catch (err) {
      if (!attempt.signal.aborted || attempt.signal.reason === "late") showError(err);
    } finally {
      clearTimeout(timer);
      opening.delete(attempt);
      window.removeEventListener("hashchange", left);
      release();
    }
  };
};

// ------------------------------------------------------------------ form fields
let fieldNames = 0;
/**
 * A labelled control with an optional hint (a text, or an element such as a warning) and `more`, the details behind
 * «?» (docs/console-texts.md); the control remembers its label for error messages, without «(optional)» (bareLabel).
 */
export function field(label, input, hint, more) {
  if (input instanceof HTMLElement && typeof label === "string" && !input.dataset.label) input.dataset.label = bareLabel(label);
  const shown = hint ? h("span", { class: "hint" }, hint) : null;
  if (!more) return h("label", {}, label, input, shown);
  const { button, text } = helpToggle(more);
  // The «?» sits inside the label: the field is named by its label alone and reads its hint as a description, so
  // "Read more" is not part of its name.
  const name = h("span", { id: `field-name-${++fieldNames}` }, label);
  const control = input instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA"].includes(input.tagName) ? input : null;
  if (control) {
    control.setAttribute("aria-labelledby", name.id);
    if (shown) {
      shown.id = `${name.id}-hint`;
      control.setAttribute("aria-describedby", [control.getAttribute("aria-describedby"), shown.id].filter(Boolean).join(" "));
    }
    // The label points at the control: a click on its name goes to the field, not to the «?» in it.
    control.id ||= `${name.id}-control`;
  }
  const props = control ? { for: control.id } : {};
  // Without a hint the «?» sits beside the label, not alone on a line under the field.
  if (!shown) return h("label", props, h("span", { class: "label-line" }, name, button), input, text);
  return h("label", props, name, input, h("span", { class: "hint-line" }, shown, button), text);
}

/**
 * Shows or hides the hint of a `field` and its «?»: hidden, its longer text closes and the field no longer reads the
 * hint as its description (a description is read even when hidden).
 */
export function showHint(label, show) {
  const line = label.querySelector(":scope > .hint-line, :scope > .hint");
  if (!line) return;
  line.hidden = !show;
  const button = line.querySelector(".hint-more");
  if (button && !show) {
    button.setAttribute("aria-expanded", "false");
    label.querySelector(":scope > .help-text")?.setAttribute("hidden", "");
  }
  const hint = line.matches(".hint") ? line : line.querySelector(".hint");
  const input = label.querySelector("input, select, textarea");
  if (!hint?.id || !input) return;
  const ids = (input.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== hint.id);
  if (show) ids.push(hint.id);
  if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
  else input.removeAttribute("aria-describedby");
}

let helps = 0;
/**
 * «?» and the text it opens (a disclosure): the details a person reads only when they want them. `tag` and `cls` make
 * the text match the line it belongs to.
 */
export function helpToggle(more, { tag = "span", cls = "hint help-text" } = {}) {
  const id = `help-${++helps}`;
  const text = h(tag, { class: cls, id, hidden: true }, more);
  const button = h("button", { type: "button", class: "hint-more", "aria-expanded": "false", "aria-controls": id, title: tx("Read more"), "aria-label": tx("Read more"), text: "?" });
  button.addEventListener("click", (e) => {
    // Inside a label: the click opens the text, it does not go to the field.
    e.preventDefault();
    const open = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(open));
    text.hidden = !open;
  });
  return { button, text };
}

let choosers = 0;
/**
 * Who may read some knowledge, as people say it: everyone, anyone signed in, or some groups by name. Kept as the
 * API's access tags (public, users, the groups' names), as before; a mix the first two cannot say shows as groups
 * with every tag, so saving it unchanged keeps it. `words` names the three choices where they read otherwise; `key`:
 * a new API key, which always reads everyone's knowledge and "also" the rest (lib/words.js keyAccessTags).
 * `tags()` throws, marked on the group names, when the groups chosen are none or name everyone or anyone signed in:
 * call it only while the chooser is shown (a hidden one asks nothing).
 */
export function accessChooser(tags, legend, words = {}, { key = false } = {}) {
  const { everyone = tx("Everyone"), signedIn = tx("Anyone signed in"), groups: groupsLabel = tx("Only these groups") } = words;
  const now = accessChoice(tags);
  const name = `access-choice-${++choosers}`;
  const radios = Object.fromEntries(["everyone", "signedIn", "groups"].map((v) => [v, h("input", { type: "radio", name, value: v, checked: now.choice === v })]));
  // The groups' names, typed; the server's refusal of a tag lands here (its field is access).
  const groups = h("input", { name: "access", value: now.groups.join(", "), placeholder: tx("Group names, comma-separated"), "aria-label": groupsLabel, maxlength: 1000 });
  const sync = () => (groups.hidden = !radios.groups.checked);
  for (const r of Object.values(radios)) r.addEventListener("change", sync);
  sync();
  const el = h(
    "fieldset",
    { class: "field access-choice" },
    h("legend", { text: legend }),
    h("label", { class: "check" }, radios.everyone, everyone),
    h("label", { class: "check" }, radios.signedIn, signedIn),
    h("label", { class: "check" }, radios.groups, groupsLabel),
    groups,
  );
  const chosen = () => Object.keys(radios).find((v) => radios[v].checked) ?? "everyone";
  const read = () => {
    const choice = chosen();
    const typed = csv(groups.value);
    if (choice === "groups") {
      const problem = groupsProblem(typed, now.choice === "groups" ? now.groups : []);
      if (problem) {
        const err = new Error(problem.reason === "empty" ? tx("Enter at least one group name.") : tx("\"{0}\" is not a group name: choose one of the options above.", problem.name));
        err.field = groups;
        throw err;
      }
    }
    return key ? keyAccessTags(choice, typed) : accessTags(choice, typed);
  };
  return { el, tags: read };
}

/** The name people see for a model type (the stored alias): Standard, Fast, Private; any other is shown as stored. */
export function typeName(alias) {
  return { standard: tx("Standard"), fast: tx("Fast"), private: tx("Private") }[alias] ?? alias;
}

/** A short line on a page or in a dialog, with its details behind «?» when there are any; `id` names the line (aria-describedby). */
export function helpLine(line, more, cls = "muted small", id = undefined) {
  if (!more) return h("p", { class: cls, id }, line);
  const { button, text } = helpToggle(more, { tag: "p", cls: `${cls} help-text` });
  // The id names the text alone: a control described by it does not read the «?» as part of it.
  return h("div", { class: "help-block" }, h("p", { class: `${cls} hint-line` }, h("span", { id }, line), button), text);
}

/**
 * The buttons at the foot of a dialog's form: «Cancel» (it closes the dialog, asking first about unsaved changes)
 * and the primary button, bottom-right. `msg`: the element where the form writes what Save answers; it stands above them,
 * in sight wherever the form is scrolled, and takes no room while it is empty (form.css .form-answer). `saves`: false for
 * a form that sends something and saves no change: no «Unsaved changes» beside its buttons.
 */
export function formActions(primary, { msg = null, saves = true } = {}) {
  const cancel = h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: (e) => e.currentTarget.closest("dialog")?.querySelector(".top .dlg-close")?.click() });
  // Shown while the form has changes not saved (guardUnsaved's data-dirty, form.css); the row stays in view (form.css).
  const unsaved = saves ? h("span", { class: "save-status", "data-state": "unsaved", text: tx("Unsaved changes") }) : null;
  if (msg) formAnswer(msg, ".form-actions");
  return keepClear(h("div", { class: "row end form-actions" }, msg, unsaved, cancel, primary));
}
/**
 * `msg`, where a form writes what Save answers, in the bar that stays in view (`bar`, its selector): at most a third of
 * the window, then it scrolls (form.css .form-answer), from its first line at every new answer.
 */
export function formAnswer(msg, bar) {
  msg.classList.add("form-answer");
  if (typeof MutationObserver === "function") new MutationObserver(() => (msg.scrollTop = 0)).observe(msg, { childList: true });
  if (typeof ResizeObserver !== "function") return;
  let tall = 0;
  new ResizeObserver(() => {
    // An answer longer than its room scrolls: with the arrow keys too, in every browser.
    if (msg.scrollHeight > msg.clientHeight + 1) msg.tabIndex = 0;
    else msg.removeAttribute("tabindex");
    // Longer than it was (its technical details opened): a refused field it would cover moves up with it.
    const grown = tall && msg.offsetHeight - tall;
    tall = msg.offsetHeight;
    const refused = grown > 0 && msg.closest("form")?.querySelector('[aria-invalid="true"]');
    if (refused && refused.getBoundingClientRect().bottom <= msg.parentElement.getBoundingClientRect().top + grown) clearOfFooter(refused, bar);
  }).observe(msg);
}
/**
 * A bar that stays at the bottom of what scrolls (a dialog's body, else the page): its height, kept there in
 * --sticky-foot-h, is the room that area keeps free when a field is scrolled into view (form.css scroll-padding-bottom),
 * so a field reached with Tab is never left under it. An area with more than one bar (Team, Settings: one per card)
 * keeps the tallest one's height free, whichever changed last. Returns `bar`.
 */
export function keepClear(bar) {
  if (typeof ResizeObserver !== "function") return bar;
  bar.dataset.keepClear = "";
  const areaOf = (el) => el.closest(".dlg-body") ?? document.documentElement;
  new ResizeObserver(() => {
    if (!bar.isConnected) return;
    const area = areaOf(bar);
    const bars = [...area.querySelectorAll("[data-keep-clear]")].filter((b) => areaOf(b) === area);
    const tallest = Math.max(...bars.map((b) => b.getBoundingClientRect().height));
    area.style.setProperty("--sticky-foot-h", `${Math.ceil(tallest)}px`);
  }).observe(bar);
  return bar;
}
export const lines = (v) => v.split("\n").map((s) => s.trim()).filter(Boolean);
export const csv = (v) => v.split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Copies a text. Where the browser refuses (an http:// address, a permission), the text is selected
 * instead, with a line saying to press Ctrl+C.
 */
export function copyButton(text) {
  // It changes nothing: a read-only form keeps it (readOnly).
  const b = h("button", { class: "btn", type: "button", text: tx("Copy"), "data-reads": "" });
  // A "copied" event says the text really went to the clipboard (not when the person is left to press Ctrl+C).
  const done = () => {
    b.dispatchEvent(new CustomEvent("copied"));
    b.textContent = tx("Copied");
    announce(tx("Copied"));
    setTimeout(() => (b.textContent = tx("Copy")), 1200);
  };
  b.onclick = async () => {
    b.parentElement?.querySelector("[data-copy-help]")?.remove();
    try {
      await navigator.clipboard.writeText(text);
      return done();
    } catch {
      // Below: select the text where it is shown (or in a box made for it), then try the old way.
    }
    let shown = [...(b.parentElement?.querySelectorAll("pre, code, textarea, input") ?? [])].find((el) => (el.value ?? el.textContent).trim() === text.trim());
    if (!shown) {
      shown = h("textarea", { readonly: true, rows: 3, class: "mono", "aria-label": tx("Text to copy"), value: text });
      b.after(shown);
    }
    if (shown.select) shown.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(shown);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {}
    if (copied) return done();
    const help = h("p", { class: "small notice warn", "data-copy-help": "", role: "status", text: tx("This browser does not let the page copy: the text is selected, press Ctrl+C (⌘C on a Mac) to copy it.") });
    b.after(help);
  };
  return b;
}


// Line icons (24×24, drawn with the current text color): the menu's pages, «Help» and the phone's menu button, drawn once for
// both consoles (packages/tokens/src/icons.ts), then this console's own.
const ICONS = {
  ...MENU_ICONS,
  // Under this name the assistants' work (a draft with AI); their page has the robot.
  robot: MENU_ICONS.assistants,
  assistants: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  close: "M6 6l12 12M18 6L6 18",
  // What a thing was before: a clock turned back. The menu's «audit» is the activity log's page.
  history: "M3 12a9 9 0 1 0 2.6-6.4L3 8M3 3v5h5M12 7.5V12l3 2",
  // Alerts on this computer (1.0.55): on and off.
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0",
  belloff: "M8.7 3A6 6 0 0 1 18 8c0 2.2.3 3.8.6 5M17 17H3s3-2 3-9c0-.6.1-1.2.3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  signout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 21a7.5 7.5 0 0 1 15 0",
  chevron: "M7 14l5-5 5 5",
  key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0 4.1-4.1m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9M12 3C9.5 5.6 8.2 8.6 8.2 12s1.3 6.4 3.8 9",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  // What a row's actions do (rowAction).
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  view: "M2.5 12S6 5.5 12 5.5s9.5 6.5 9.5 6.5S18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  download: "M12 4v12M7 11l5 5 5-5M4 16v4h16v-4",
  refresh: "M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5",
  // Over its time.
  late: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5.5M12 16.5h.01",
  document: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  code: "M8.5 7l-5 5 5 5M15.5 7l5 5-5 5",
  play: "M7 4.5v15l12-7.5z",
  trash: "M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5",
  pause: "M8.5 5v14M15.5 5v14",
  send: "M21 3L10 14M21 3l-7 18-4-7-7-4z",
  // A bubble with lines (what it answers), and with a plus (a question to suggest).
  answers: "M4 5h16v11H9.5L5 20v-4H4zM8 9h8M8 12h5",
  suggest: "M4 5h16v11H9.5L5 20v-4H4zM12 7.5v6M9 10.5h6",
  open: "M5 12h14M13 6l6 6-6 6",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  // A list with a plus: a question added to a test set.
  listplus: "M4 6h13M4 12h8M4 18h7M17 12.5v7M13.5 16h7",
  // A tick box: choosing several of a list.
  pick: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8.5 12.2l2.4 2.4 4.6-5",
  plus: "M12 5v14M5 12h14",
  copy: "M9 9h11v11H9zM5.5 15H4V4h11v1.5",
  power: "M12 3v9M6.6 6.6a7.6 7.6 0 1 0 10.8 0",
  tools: "M14.7 6.3a4 4 0 0 0-5.4 5.2L3.5 17.3a1.9 1.9 0 0 0 2.7 2.7l5.8-5.8a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.3-.2-.2-2.3z",
  // The sign-in steps: back, and the picture of each step.
  back: "M15 18l-6-6 6-6",
  phone: "M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18h2",
  lock: "M7 10.5h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.5V8a4 4 0 0 1 8 0v2.5",
  unlock: "M7 10.5h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.5V8a4 4 0 0 1 7.8-1.3",
  mail: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3.5 7l8.5 6 8.5-6",
  shield: "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM9 12l2 2 4-4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  unlink: "M10 7.5l1.5-1.5a4 4 0 0 1 5.7 5.7L15.5 13.5M8.5 10.5L6.8 12.3a4 4 0 0 0 5.7 5.7L14 16.5M4 4l2.5 2.5M17.5 17.5L20 20M4 9h2.5M9 4v2.5M20 15h-2.5M15 20v-2.5",
};
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name] ?? "");
  svg.append(path);
  return svg;
}
/** An icon that says something no word beside it does: `label` is what a screen reader reads in its place. */
export function sign(name, label) {
  const svg = icon(name);
  svg.removeAttribute("aria-hidden");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  return svg;
}
/**
 * The organization's name and logo (Settings), else the installation's mark, else the product's (brandName,
 * brandLogos); a picture that does not load gives way to the next, then to the product's mark, as the tab's icon does.
 * `subtitle` is the default line under the name (none in the mobile bar); `b` draws another brand, for a preview.
 */
export function brand(subtitle, b = currentBrand()) {
  const builtIn = () => h("span", { class: "mark product" }, h("img", { src: PRODUCT_MARK, alt: "" }));
  const markOf = ([first, ...rest]) => {
    if (!first) return builtIn();
    const el = h("span", { class: "mark logo" }, h("img", { src: first, alt: "", onerror: () => el.replaceWith(markOf(rest)) }));
    return el;
  };
  const mark = markOf(brandLogos(b));
  const sub = subtitle ? b.subtitle || subtitle : null;
  return h("div", { class: "brand", "data-subtitle": subtitle ?? "" }, mark, h("span", { class: "brand-text", title: [brandName(b), sub].filter(Boolean).join("\n") }, keeps("span", {}, brandName(b)), sub ? keeps("small", {}, sub) : null));
}
/** Words of the side menu, which stay on the lines they take in one of the usual width (look.css). */
export function keeps(tag, attrs, ...words) {
  const el = h(tag, attrs, h("span", {}, h("span", {}, ...words)));
  el.classList.add("keeps");
  el.dataset.text = el.textContent;
  return el;
}

/** "Need help? …" with the support contact set in Settings; empty and hidden without one. */
export function supportLine(b = currentBrand()) {
  const text = b.supportContact;
  const href = contactHref(text);
  const label = href?.startsWith("mailto:") ? href.slice(7) : text;
  return h(
    "p",
    { class: "support small muted", "data-support": "", hidden: !text },
    text ? [tx("Need help?"), " ", href ? h("a", { href, ...(href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {}), text: label }) : h("span", { text })] : null,
  );
}

/**
 * The installation's frame around the signed-in console (#app's .layout), or none while it is off (lib/frame.js). The
 * sign-in page never has it. Called after the console is drawn and when the brand changes.
 */
export function drawFrame(b = currentBrand()) {
  const box = document.getElementById("app")?.querySelector(":scope > .layout");
  if (!box) return;
  const f = b.frame;
  const who = { name: brandName(b), subtitle: b.subtitle || tx("Admin console"), mark: brandLogos(b)[0] ?? null };
  mountFrame(box, f ? { band: frameBand(f, who), foot: frameFooter(f, { poweredBy: b.page?.poweredByName ?? null }) } : null);
  // On a phone the bar at the top is the band: the frame's first logo at its end, before «Help».
  const bar = box.querySelector(".mobilebar");
  bar?.querySelector(".cf-bar-logo")?.remove();
  if (bar && f?.bandLogo) {
    const img = h("img", { class: "cf-bar-logo", src: f.bandLogo, alt: f.bandLogoName, decoding: "async" });
    img.addEventListener("error", () => img.remove(), { once: true });
    bar.insertBefore(img, bar.querySelector(".help-open"));
  }
}

/** Uses a brand (from the server or the cache) and draws it again wherever the console shows it. */
export function setBrand(b, slot) {
  useBrand(b, slot);
  for (const el of document.querySelectorAll(".side .brand, .mobilebar .brand")) el.replaceWith(brand(el.dataset.subtitle || undefined));
  for (const el of document.querySelectorAll(".account-menu [data-support], .login [data-support]")) el.replaceWith(supportLine());
  drawFrame();
  // The sign-in page draws its own parts again (lib/signin.js).
  document.dispatchEvent(new Event("m-ai-a-brand"));
}

// Light, dark, or the system's choice; theme.js applies the saved one before the page paints.
const THEME_KEY = "m-ai-a-admin-theme";
export const THEMES = () => ({ auto: tx("Follow the system"), light: tx("Light"), dark: tx("Dark") });
export function themeSelect() {
  let saved = "auto";
  try { saved = localStorage.getItem(THEME_KEY) || "auto"; } catch {}
  return h(
    "select",
    {
      "aria-label": tx("Theme"),
      onchange: (e) => {
        const v = e.target.value;
        try { v === "auto" ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, v); } catch {}
        if (v === "auto") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme = v;
      },
    },
    Object.entries(THEMES()).map(([v, name]) => h("option", { value: v, text: name, selected: v === saved })),
  );
}

/** The console language; changing it reloads the page, so unsaved changes are asked about first. */
export function langSelect() {
  return h("select", {
    "aria-label": tx("Language"),
    onchange: async (e) => {
      const next = e.target.value;
      if (await mayLeave(document, { end: true })) setLang(next);
      else e.target.value = LANG;
    },
  }, Object.entries(LANGS).map(([v, name]) => h("option", { value: v, text: name, selected: v === LANG })));
}

/**
 * A select of names people gave (assistants, sources): any length, so a long one is cut where the select is narrow
 * (its open list shows it whole). The chosen name is also the select's tip, kept in step with the choice.
 */
export function namesSelect(sel) {
  sel.dataset.names = "";
  const tip = () => (sel.title = sel.selectedOptions[0]?.text ?? "");
  for (const type of ["change", "focus", "pointerenter"]) sel.addEventListener(type, tip);
  // After the caller sets the saved value.
  queueMicrotask(tip);
  return sel;
}
