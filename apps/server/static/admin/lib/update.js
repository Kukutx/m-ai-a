// ------------------------------------------------------------------ a newer console on the server
// A tab keeps the console's code it was opened with; its page names that version (the server writes it on <html>). After
// the server is upgraded, the tab notices (the public readiness check names the server's version) and offers a reload in
// a calm line at the top of the page. It never reloads by itself, and its Reload asks first about unsaved changes, like
// leaving a page.
import { tx } from "./i18n.js";
import { h, icon, mayLeave } from "./ui.js";

/** When the tab comes back (shown again, or focused), it asks at most once in this time. */
const RETURN_EVERY = 60_000;
/** While the tab is in view, it asks this often. */
const EVERY = 5 * 60_000;

/** A request that hangs is given up after this, so the next checks still run. */
const WAIT = 10_000;

/** The server's version now, also while it is not ready (its 503 names it too); null when it cannot tell. */
async function readVersion() {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT);
  try {
    // Never an answer kept by the browser or a proxy: it would hide the upgrade.
    const r = await fetch("/readyz", { cache: "no-store", signal: stop.signal });
    const v = (await r.json())?.version;
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let loaded = document.documentElement.dataset.consoleVersion || null;
let loading = null;
/**
 * The console's own version: the one its page names, which stays true in a tab the browser brought back from its cache
 * after an upgrade. A page that names none: the server's when it loaded, or null while unknown.
 */
export const consoleVersion = () => (loaded ? Promise.resolve(loaded) : (loading ??= readVersion().then((v) => void (loaded ??= v))).then(() => loaded));

/** A version seen on the server other than the console's own, and the one whose line was closed. */
let latest = null;
let dismissed = null;
/** Where the line goes: the slot of the shell drawn last. */
let slot = null;

const offered = () => !!latest && latest !== dismissed;

/** Shows or removes the line in the current slot. */
function paint() {
  if (!slot) return;
  if (!offered()) {
    // Closed, or the upgrade was taken back. The focus that was in the line goes to the page, not to the top of the document.
    const hadFocus = slot.contains(document.activeElement);
    delete slot.dataset.version;
    slot.replaceChildren();
    if (hadFocus) document.getElementById("main")?.focus({ preventScroll: true });
    return;
  }
  // Shown already (also for an earlier newer version): the same line stays, with the focus that may be in it.
  const shown = !!slot.dataset.version;
  slot.dataset.version = latest;
  if (shown) return;
  slot.replaceChildren(
    h(
      "div",
      { class: "update" },
      h("span", { class: "update-text", text: tx("An updated version of the console is available.") }),
      h(
        "span",
        { class: "update-actions" },
        h("button", { class: "btn", type: "button", onclick: reload, text: tx("Reload") }),
        h("button", { class: "btn ghost icon-btn", type: "button", onclick: dismiss, "aria-label": tx("Close"), title: tx("Close") }, icon("close")),
      ),
    ),
  );
}

/** Reloads the page once nothing unsaved would be lost, or the person agrees to lose it (lib/ui.js mayLeave). */
async function reload() {
  if (await mayLeave()) location.reload();
}

/** Closes the line for this version; a later one shows it again. */
function dismiss() {
  dismissed = latest;
  paint();
}

/**
 * The place for the line at the top of the page's content: an empty live region until a newer version is seen, so the
 * line is read out when it appears. The shell draws a new one each time it is drawn again (signed in again, another
 * organization); the line comes back in it until it is closed or the page reloads.
 */
export function updateSlot() {
  const own = h("div", { class: "update-slot", role: "status" });
  slot = own;
  // Its height, for the Inbox, which fills the window under it (inbox.css).
  if (typeof ResizeObserver === "function")
    new ResizeObserver(() => own === slot && document.documentElement.style.setProperty("--update-h", `${own.offsetHeight}px`)).observe(own, { box: "border-box" });
  // Put on the page with the line already in it, the region may not be read out: the line comes just after.
  setTimeout(paint, 100);
  return own;
}

let lastAsked = 0;
let running = null;
/** One request at a time: focus and visibility often arrive together. */
function check() {
  running ??= (async () => {
    lastAsked = Date.now();
    await consoleVersion();
    const now = await readVersion();
    // Not known when the page loaded (the check failed then): the first answer is the console's own version.
    loaded ??= now;
    if (!now) return;
    // The console's own again (the upgrade was taken back): nothing newer to load.
    latest = now === loaded ? null : now;
    paint();
  })().finally(() => (running = null));
  return running;
}

/**
 * Starts the checks: when the tab is shown again or focused, at most once a minute, and every 5 minutes while it is in
 * view. Quiet: an error waits for the next check. Returns a function that stops them.
 */
export function watchVersion() {
  const hidden = () => document.visibilityState === "hidden";
  let timer = null;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(tick, EVERY);
  };
  // Every 5 minutes from the last request: each request starts the wait again.
  const tick = () => {
    if (hidden()) return later();
    check().finally(later);
  };
  const back = () => {
    if (hidden() || Date.now() - lastAsked < RETURN_EVERY) return;
    check().finally(later);
  };
  // A tab brought back by the browser may be older than the server from its first moment.
  void (loaded ? check() : consoleVersion());
  lastAsked = Date.now();
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  later();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("focus", back);
  };
}
