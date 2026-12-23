// ------------------------------------------------------------------ a newer console on the server
// A tab keeps the console's code it was opened with; its page names that version (the server writes it on <html>). After
// the server is upgraded, the tab notices (the public readiness check names the server's version) and offers a reload in
// the console's frame, where it covers nothing and nothing moves for it: a row over «Help» in the side menu; an icon in the
// menu folded to its icons, or without room for a row, and in a phone's bar, which opens a small panel. It never reloads by
// itself, and its Reload asks first about unsaved changes, like leaving a page.
import { tx } from "./i18n.js";
import { announce, h, icon, mayLeave } from "./ui.js";
import { consoleVersion, knownVersion, learnVersion, serverVersion } from "./version.js";

/** When the tab comes back (shown again, or focused), it asks at most once in this time. */
const RETURN_EVERY = 60_000;
/** While the tab is in view, it asks this often. */
const EVERY = 5 * 60_000;

/** A version seen on the server other than the console's own, the one put off, and the one said to screen readers. */
let latest = null;
let skipped = null;
let said = null;
/** What is drawn in the shell now: the menu's row, the two icons and their panel. */
let drawn = [];

const offered = () => !!latest && latest !== skipped;
const SENTENCE = () => tx("An updated version of the console is available.");
/** Between the panel and what opened it, and the window's edges: px. */
const GAP = 8;

/** Shows the offer in the shell on the page, or takes it away. */
function paint() {
  const there = drawn.some((el) => el.isConnected);
  if (!offered()) {
    // Put off, or the upgrade was taken back. The focus that was in it goes to the page, not to the top of the document.
    const hadFocus = drawn.some((el) => el.contains(document.activeElement));
    for (const el of drawn) el.remove();
    drawn = [];
    if (hadFocus) document.getElementById("main")?.focus({ preventScroll: true });
    return;
  }
  // There already (also for an earlier newer version): it stays, with the focus that may be in it.
  if (!there) draw();
  if (said === latest || !drawn.length) return;
  said = latest;
  announce(SENTENCE());
}

function draw() {
  const [foot, bar] = [document.querySelector(".side .help-entry"), document.querySelector(".mobilebar")];
  if (!foot && !bar) return;
  const name = `${tx("New version")}. ${SENTENCE()}`;
  const panel = h(
    "div",
    { class: "update-panel", id: "update-panel", role: "dialog", popover: "auto", "aria-labelledby": "update-said" },
    h("p", { id: "update-said", text: SENTENCE() }),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "button", onclick: reload, text: tx("Reload") }), h("button", { class: "btn", type: "button", onclick: putOff, text: tx("Later") })),
  );
  const opens = { type: "button", popovertarget: panel.id, "aria-haspopup": "dialog", "aria-expanded": "false" };
  const mark = () => h("span", { class: "update-mark" }, icon("refresh"));
  const row = h(
    "div",
    { class: "update-row" },
    h("button", { class: "nav-item update-now", type: "button", title: SENTENCE(), "aria-label": `${name} ${tx("Reload")}.`, onclick: reload }, mark(), h("span", { text: tx("New version") })),
    h("button", { class: "btn ghost icon-btn update-later", type: "button", onclick: putOff, "aria-label": tx("Later"), title: tx("Later") }, icon("close")),
  );
  const folded = h("button", { ...opens, class: "nav-item update-open", title: SENTENCE(), "aria-label": name }, mark());
  const phone = h("button", { ...opens, class: "btn ghost update-open", title: SENTENCE(), "aria-label": name }, mark());
  foot?.prepend(row, folded);
  // Beside «Help», which stays where it is, as every button of the bar: its name gives way.
  const help = bar?.querySelector(".help-open");
  if (help) help.before(phone);
  else bar?.append(phone);
  (document.querySelector(".layout") ?? document.body).append(panel);
  drawn = [row, folded, phone, panel];
  const opener = () => [folded, phone].find((el) => el.getClientRects().length > 0);
  panel.addEventListener("beforetoggle", (e) => e.newState === "open" && (panel.style.visibility = "hidden"));
  panel.addEventListener("toggle", (e) => {
    const [open, from] = [e.newState === "open", opener()];
    for (const el of [folded, phone]) el.setAttribute("aria-expanded", String(open && el === from));
    if (!open) {
      if (panel.contains(document.activeElement) || document.activeElement === document.body) from?.focus();
      return;
    }
    place(panel, from);
    panel.style.visibility = "";
    panel.querySelector("button").focus({ preventScroll: true });
  });
  fit();
  // The menu folded or opened: once it has come to rest.
  const layout = row.closest(".layout");
  if (layout && typeof MutationObserver === "function") new MutationObserver(fit).observe(layout, { attributeFilter: ["data-resize"] });
}

/** Beside the menu, with its foot by the icon's; under a phone's bar, at its end. */
function place(panel, from) {
  if (!from) return;
  const [at, menu, { width, height }] = [from.getBoundingClientRect(), from.closest(".side")?.getBoundingClientRect(), panel.getBoundingClientRect()];
  const left = menu ? menu.right + GAP : at.right - width;
  const top = menu ? at.bottom - height : at.bottom + GAP;
  panel.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`;
  panel.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`;
}

/** In a menu with no blank over «Help» a row would push the menu's foot down: there the offer is an icon on that line. */
function fit() {
  const menu = drawn[0]?.closest(".side");
  // Folded, or on its way: as it was, until it is open.
  if (!menu || document.documentElement.dataset.side === "rail" || menu.closest(".layout")?.dataset.resize) return;
  const foot = drawn[0].parentElement;
  const tall = (tight) => (foot.classList.toggle("update-tight", tight), menu.getBoundingClientRect().height);
  foot.classList.toggle("update-tight", tall(true) + 0.5 < tall(false));
}
addEventListener("resize", () => {
  const panel = drawn.at(-1);
  if (panel?.matches(":popover-open")) panel.hidePopover();
  fit();
});

/** Reloads the page once nothing unsaved would be lost, or the person agrees to lose it (lib/ui.js mayLeave). */
async function reload() {
  drawn.at(-1)?.hidePopover?.();
  if (await mayLeave()) location.reload();
}

/** Puts it off for this version; a later one offers it again. */
function putOff() {
  skipped = latest;
  paint();
}

/** The shell was drawn (signed in again, another organization): the offer comes back in it, until put off or reloaded. */
export function mountUpdate() {
  for (const el of drawn) el.remove();
  drawn = [];
  paint();
}

let lastAsked = 0;
let running = null;
/** One request at a time: focus and visibility often arrive together. */
function check() {
  running ??= (async () => {
    lastAsked = Date.now();
    await consoleVersion();
    const now = await serverVersion();
    if (!now) return;
    // Not known when the page loaded (the check failed then): the first answer is the console's own version.
    const own = learnVersion(now);
    // The console's own again (the upgrade was taken back): nothing newer to load.
    latest = now === own ? null : now;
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
  void (knownVersion() ? check() : consoleVersion());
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
