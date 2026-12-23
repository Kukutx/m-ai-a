// The console session in the browser's cookie (CONSOLE_PREVIEW, ADR 0008). The cookie is HttpOnly: this page never sees
// its token, only the session's public id, which every request names. With the preview off nothing here is used: the
// console signs in, stores and sends its own credential as before.
import { fetchRead } from "./busy.js";

/** "new": this browser opens the new console after signing in here (the new console's way back clears it). */
export const CHOICE_KEY = "m-ai-a-console";
/** This tab runs on the cookie (no credential in it: a hint for theme.js before the page paints). */
const ON_COOKIE = "m-ai-a-admin-cookie";
const CONSOLE_HEADER = "x-m-ai-a-console";
const SESSION_HEADER = "x-m-ai-a-session";

let current = null;
let preview = null;
let timer = null;
let listening = false;
let checking = null;
let gone = () => {};

// ------------------------------------------------------------------ whose page this is
// Every request of the console belongs to whoever was signed in when it was sent. When that changes (signed out, signed
// in, someone else or another organization), the requests still on their way are cancelled and their answers never
// reach the page, and each module forgets what it kept for the one before: all of it before anything is drawn for the
// next one.
let identity = new AbortController();
const forgetters = new Set();
/** The answer of a cancelled request: it never comes, so nothing after it runs. */
export const NEVER = new Promise(() => {});

/** Registers what a module forgets when whoever is signed in changes. */
export const onIdentityChange = (forget) => void forgetters.add(forget);

/** Aborted once whoever is signed in changes. */
export const identitySignal = () => identity.signal;

/** Whoever is signed in changes: their requests on their way are cancelled, then every module forgets what it kept. */
export function changeIdentity() {
  identity.abort();
  identity = new AbortController();
  forgetKept();
}

/**
 * Every module forgets what it kept, and the requests on their way go on: for the same person whose role or sites
 * changed, what was kept may be outside them now, while their own save on its way still answers. So it is while the page
 * is loaded again for someone else (reloadFor): the person may stay.
 */
export function forgetKept() {
  for (const forget of forgetters) forget();
}

/**
 * A request of whoever is signed in now, its answer read with `read`: resolves to { res, data } (res null: no answer at
 * all; data null: nothing read). When they change before the answer is read, it is cancelled and never resolves.
 */
export async function requestAs(url, init, read) {
  const signal = identity.signal;
  let res = null;
  let data = null;
  try {
    res = await ((init?.method ?? "GET") === "GET" ? fetchRead : fetch)(url, { ...init, signal });
    data = await read(res);
  } catch {
    // No answer, an answer that could not be read, or cancelled.
  }
  if (signal.aborted) return NEVER;
  return { res, data };
}
// A keep-alive cancelled with the one before never answers: the next one does not wait for it.
onIdentityChange(() => (checking = null));

/** The session this tab runs on (ConsoleSessionInfo), or null when it runs on its own credential or is signed out. */
export const cookieSession = () => current;

/** How long a request about who is signed in may take: with no answer by then the server counts as busy. */
const ANSWER_MS = 15_000;
export class NoAnswer extends Error {}
/** `answer`, or NoAnswer once it has taken too long. */
export function inTime(answer) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new NoAnswer("no answer in time")), ANSWER_MS)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

let methodsAtLoad = null;
let methodsTaken = false;
let probing = null;
const fetchMethods = () => fetchRead("/auth/methods").then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
/** GET /auth/methods as the page asked for it first: it says whether the preview is on, and the ways to sign in. */
const firstMethods = () => (methodsAtLoad ??= fetchMethods());

/** Whether the server offers the new console (CONSOLE_PREVIEW): asked until it says, then known for as long as the page is open. */
const askPreview = () =>
  (preview ??= inTime(firstMethods()).then(
    (m) => m?.consolePreview === true,
    (err) => {
      preview = methodsAtLoad = null;
      throw err;
    },
  ));
/** The same, false without an answer. */
export const previewOn = () => askPreview().catch(() => false);

/**
 * The ways to sign in, for the sign-in page. The first time, the answer the page already asked for, once the browser's
 * session was looked for where the preview is on (a console found there shows without the form first); then a new one.
 */
export function signInMethods() {
  if (methodsTaken) return fetchMethods();
  methodsTaken = true;
  return firstMethods().then((m) => (m?.consolePreview && probing ? probing.then(() => m, () => m) : m));
}

/** Runs this tab on the session, or (null) no longer. */
export function useSession(session) {
  current = session ?? null;
  if (current) watchLooks();
  try {
    if (current) sessionStorage.setItem(ON_COOKIE, "1");
    else sessionStorage.removeItem(ON_COOKIE);
  } catch {}
  // While a console page is open on the cookie it says so every few minutes, so the session ends CONSOLE_IDLE_MINUTES
  // after the last console page closed, not while someone reads or types.
  clearInterval(timer);
  timer = current ? setInterval(checkSession, 4 * 60_000) : null;
}

/** Whether this tab ran on the browser's session before the page was loaded. */
export function wasOnCookie() {
  try {
    return sessionStorage.getItem(ON_COOKIE) === "1";
  } catch {
    return false;
  }
}

/**
 * A tab looked at again asks at once: one left open while its session ended or changed in another tab clears before it is
 * read. A tab that never ran on the cookie has nothing to ask, unless the server did not say whether there is a session.
 */
export function watchLooks() {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && lookedAt());
  window.addEventListener("focus", lookedAt);
}

let away = () => {};
/** What happens when a tab that lost its session is looked at again; auth.js sets it (someone may have signed in again in another tab). */
export const onLookedAtWithoutSession = (handler) => (away = handler);
const lookedAt = () => (current ? checkSession() : away());

/** What happens when the keep-alive finds this tab's session ended; auth.js sets it (as for a refused request). */
export const onSessionGone = (handler) => (gone = handler);

/** The keep-alive, one at a time: the session ended (401, or someone else's and the person stayed) goes to `gone`; another person's session reloads the page (reloadFor). */
function checkSession() {
  checking ??= requestAs("/v1/admin/session/keep-alive", { method: "POST", headers: sessionHeaders() }, (r) => (r.status === 204 ? null : r.json()))
    .then(({ res, data }) => {
      const details = data?.error?.details;
      if (!current) return;
      if (res?.status === 401) return gone();
      if (res?.status !== 409 || details?.reason !== "session_changed" || sameOwner(details.session)) return;
      const stayed = reloadFor(details.session);
      if (!stayed) gone();
      // The next keep-alive does not wait for what the person chooses.
      else void stayed.then(() => current && gone());
    })
    .finally(() => {
      checking = null;
      // Lost here, or by a refused request while this was on its way: someone may have signed in again since it was asked.
      if (!current) away();
    });
}

/**
 * The browser's session as the server knows it now (ConsoleSessionInfo), or null: this tab does not run on it yet. Where
 * the new console is not served to everyone this console has nothing to do with that session, and nothing is asked. It
 * rejects when the server does not say (busy, or out of reach).
 */
export async function askSession() {
  if (!(await askPreview())) return null;
  const ask = async () => {
    const res = await fetchRead("/auth/console-session", { headers: { [CONSOLE_HEADER]: "1" } });
    if (res.ok) return (await res.json()).session ?? null;
    if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
    return null;
  };
  return inTime(ask());
}
/** The same, null without an answer. */
export const browserSession = () => askSession().catch(() => null);

/** The first question of a page who the browser's session is: the ways to sign in wait for it (signInMethods). */
export const firstSession = () => (probing = askSession());

/** Asks the server who the browser's session is, and runs on it if there is one. */
export async function probe() {
  useSession(await browserSession());
  return current;
}

/** The headers of a request on the cookie: from the console's page, naming its session. */
export const sessionHeaders = () => ({ [CONSOLE_HEADER]: "1", [SESSION_HEADER]: current?.id ?? "" });

let switched = null;
/** What happens when this tab goes on with another session of the same person; auth.js sets it (it asks who they are now). */
export const onSessionSwitch = (handler) => (switched = handler);

/**
 * Another session is in the cookie now (signed in again in another tab). The same person of the same organization, in
 * the same role, goes on with it (true), and the page then asks who they are now (their sites may have changed); anyone
 * else, or the same person in another role, is not this page's (false).
 */
export function sameOwner(next) {
  const same =
    !!next && !!current && next.tenantId === current.tenantId && next.actor.type === current.actor.type && next.actor.id === current.actor.id && next.actor.role === current.actor.role;
  if (!same) return false;
  const moved = next.id !== current.id;
  useSession(next);
  if (moved) switched?.();
  return true;
}

/** The session this tab was last loaded again for. */
const LOADED_FOR = "m-ai-a-admin-loaded-for";
/** The page while it is loaded again: for which session, and the promise that whoever stays on it settles. */
let loading = null;
/**
 * Someone else's session is in the cookie, and this page is not theirs: every module forgets what it kept, and the page
 * is loaded again for them (the browser asks first when something is typed, lib/ui.js). Once for each session: false
 * when it was already, because the person chose to stay or the page still does not get on with that session. This tab has
 * no session then, and asks to sign in; it never loads again and again.
 *
 * Until then a promise, which resolves only when the person stays: what found that session goes on as refused, so a
 * form's button is free again. The requests on their way are not cancelled, since after Stay the page waits for them;
 * they name the session of the one before, so the server refuses them.
 */
export function reloadFor(session) {
  const id = String(session?.id ?? "");
  try {
    if (sessionStorage.getItem(LOADED_FOR) === id) return loading?.id === id ? loading.stayed : false;
    sessionStorage.setItem(LOADED_FOR, id);
  } catch {}
  forgetKept();
  let stay = () => {};
  const now = { id, stayed: new Promise((r) => (stay = r)) };
  loading = now;
  // No event says what the person chose. The first timer runs once the browser's question is closed; a page they leave
  // is gone before the second, or shows the refusal for a moment while the next one loads.
  const asked = (e) => {
    if (!e.defaultPrevented) return;
    setTimeout(() => setTimeout(() => {
      if (loading === now) loading = null;
      stay();
    }, STAYED_MS));
  };
  window.addEventListener("beforeunload", asked, { once: true });
  location.reload();
  return now.stayed;
}
/** How long after the browser's question the page is still here because the person stayed. */
const STAYED_MS = 1000;

/** Moves this tab's sign-in into the cookie: the credential stops working at once. Resolves to { ok, status, data } (status 0: no answer). */
export async function handOver(credential) {
  const signal = identitySignal();
  const res = await fetch("/auth/console-session/handover", {
    method: "POST",
    headers: { authorization: `Bearer ${credential}`, "content-type": "application/json", [CONSOLE_HEADER]: "1" },
    body: "{}",
    signal,
  }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (signal.aborted) return NEVER;
  const ok = res?.ok === true && !!data?.session;
  if (ok) {
    useSession(data.session);
    tellNewConsole();
  }
  return { ok, status: res?.status ?? 0, data };
}

/** Someone signed in, or `out`: the new console's tabs of this browser change at once (CHANNEL in apps/console/src/session/session.tsx). */
export function tellNewConsole(word = "in") {
  if (typeof BroadcastChannel === "undefined") return;
  const tabs = new BroadcastChannel("m-ai-a-console-session");
  tabs.postMessage(word);
  tabs.close();
}

/** The new console is the one this browser opens. */
export function prefersNew() {
  try {
    return localStorage.getItem(CHOICE_KEY) === "new";
  } catch {
    return false;
  }
}

export function preferNew() {
  try {
    localStorage.setItem(CHOICE_KEY, "new");
  } catch {}
}
