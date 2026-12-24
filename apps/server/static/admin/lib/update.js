// ------------------------------------------------------------------ a newer console on the server
// A tab keeps the console's code it was opened with; its page names that version (the server writes it on <html>). After
// the server is upgraded, the tab notices (the public readiness check names the server's version) and offers a reload in
// the console's frame, where it covers nothing and nothing moves for it: a row over «Help» in the side menu; without room for
// a row, and in a phone's bar, an icon that opens a small panel; in the menu folded to its icons, a badge on the account's
// picture and the first entry of the account's menu. It never reloads by itself, and its Reload asks first about unsaved
// changes, like leaving a page.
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
/**
 * What is drawn in the shell now: the menu's row, the two icons and their panel; for the menu folded, the badge on the
 * account's picture, its words and the entry in the account's menu.
 */
let drawn = [];
/** Sees the menu's own changes that ask for another form of the offer. */
let watching = null;

const offered = () => !!latest && latest !== skipped;
const SENTENCE = () => tx("An updated version of the console is available.");
/** Between the panel and what opened it, and the window's edges: px. */
const GAP = 8;

/** Shows the offer in the shell on the page, or takes it away. */
function paint() {
  if (offered()) {
    // There already (also for an earlier newer version): it stays, with the focus that may be in it.
    const there = drawn.some((el) => el.isConnected);
    if (!there) draw();
    away(false);
    return there && drawn[0].parentElement?.dataset.update && !waits ? undefined : settle();
  }
  // Put off, or the upgrade was taken back. The focus that was in it goes to the page, not to the top of the document.
  if (drawn.some((el) => el.contains(document.activeElement))) document.getElementById("main")?.focus({ preventScroll: true });
  away(true);
  settle();
}

/** Out of sight at once, its room in the menu still kept (settle). */
function away(yes) {
  const [row, , phone, panel] = drawn;
  row?.parentElement?.classList.toggle("update-gone", yes);
  phone?.style.setProperty("display", yes ? "none" : "");
  if (yes && panel?.matches(":popover-open")) panel.hidePopover();
}

// ------------------------------------------------------------------ its place in the menu
// The pointer in the open menu may be about to press an item: nothing may move or change size under it. What the offer
// would move, coming or going, waits until the pointer has left the menu and no key or button is down, or nobody looks at
// the tab.

/** A change that could not be made yet. */
let waits = false;
/** The keys and the pointer's button held down now. */
const down = new Set();
const busy = (menu) => document.visibilityState === "visible" && (down.size > 0 || (matchMedia("(hover:hover)").matches && menu.matches(":hover")));
/** Where the menu's items are, and how large: the offer's own left out. */
const places = (menu) =>
  [menu, ...menu.querySelectorAll(".brand,.nav-item,.account>.who")]
    .filter((el) => !el.closest(".update-row,.update-open"))
    .map((el) => el.getBoundingClientRect())
    .map((r) => [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10)).join())
    .join(" ");

/** Brings the offer in the menu to what it should be now, or leaves it as it is until it can. */
function settle() {
  const foot = drawn[0]?.parentElement;
  const menu = foot?.closest(".side");
  if (!menu?.isConnected) return;
  const was = foot.dataset.update;
  const show = (form) => (form ? (foot.dataset.update = form) : delete foot.dataset.update);
  const form = offered() ? fits(foot, menu, show) : null;
  const before = busy(menu) ? places(menu) : null;
  show(form);
  waits = Boolean(before) && places(menu) !== before;
  if (waits) return show(was);
  if (form) {
    const comes = form !== was && (!was || was === "badge") && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (comes) for (const el of drawn) if (el !== drawn[3]) el.animate?.([{ opacity: 0 }, { opacity: 1 }], 200);
    return tell();
  }
  foot.classList.remove("update-gone");
  for (const el of drawn) el.remove();
  drawn = [];
}

/** Says it to a screen reader, once for each version, where someone is there to hear it. */
function tell() {
  if (said === latest || document.visibilityState !== "visible" || !drawn[0]?.parentElement?.dataset.update) return;
  said = latest;
  announce(SENTENCE());
}

/** A row over «Help» where the menu has blank for it, else an icon on that line: a row would push the menu's foot down. */
function fits(foot, menu, show) {
  const now = foot.dataset.update;
  // Folded, the badge on the account's picture, which takes no room; opened, that is still so until the menu is at rest.
  if (document.documentElement.dataset.side === "rail") return "badge";
  if (menu.closest(".layout")?.dataset.resize) return now ?? "badge";
  const tall = (form) => (show(form), menu.getBoundingClientRect().height);
  const form = tall("icon") + 0.5 < tall("row") ? "icon" : "row";
  show(now);
  return form;
}

// Tried again when a hand may have gone: after the press it ends, so that finds what it was on.
const free = () => waits && setTimeout(() => settle());
const lost = () => (down.clear(), free());
const quietly = { capture: true, passive: true };
addEventListener("pointerdown", () => down.add("pointer"), quietly);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => (down.delete("pointer"), free()), quietly);
addEventListener("keydown", (e) => down.add(e.code), quietly);
// (With a Mac's command key the browser does not tell of the other keys let go.)
addEventListener("keyup", (e) => (e.key === "Meta" ? down.clear() : down.delete(e.code), free()), quietly);
addEventListener("blur", (e) => e.target === window && lost());
document.addEventListener("visibilitychange", () => (lost(), tell()));
addEventListener("resize", () => {
  if (drawn[3]?.matches(":popover-open")) drawn[3].hidePopover();
  settle();
});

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
  const small = h("button", { ...opens, class: "nav-item update-open", title: SENTENCE(), "aria-label": name }, mark());
  const phone = h("button", { ...opens, class: "btn ghost update-open", title: SENTENCE(), "aria-label": name }, mark());
  foot?.prepend(row);
  foot?.querySelector(".help-open")?.after(small);
  // Beside «Help», which stays where it is, as every button of the bar: its name gives way.
  const help = bar?.querySelector(".help-open");
  if (help) help.before(phone);
  else bar?.append(phone);
  (document.querySelector(".layout") ?? document.body).append(panel);
  drawn = [row, small, phone, panel, ...onAccount()];
  const opener = () => [small, phone].find((el) => el.getClientRects().length > 0);
  panel.addEventListener("beforetoggle", (e) => e.newState === "open" && (panel.style.visibility = "hidden"));
  panel.addEventListener("toggle", (e) => {
    const [open, from] = [e.newState === "open", opener()];
    for (const el of [small, phone]) el.setAttribute("aria-expanded", String(open && el === from));
    if (!open) {
      // (Pressed on the page itself, the browser has given the page the focus.)
      if (panel.contains(document.activeElement) || document.activeElement?.matches("body,main")) from?.focus();
      return;
    }
    place(panel, from);
    panel.style.visibility = "";
    panel.querySelector("button").focus({ preventScroll: true });
  });
  foot?.closest(".side").addEventListener("mouseleave", free);
  // The menu folded or opened: once it has come to rest. Or another line has come under «Help» («New console»).
  const layout = foot?.closest(".layout");
  if (!layout || typeof MutationObserver !== "function") return;
  watching?.disconnect();
  watching = new MutationObserver(() => settle());
  watching.observe(layout, { attributeFilter: ["data-resize"] });
  watching.observe(foot, { childList: true });
}

/**
 * For the menu folded to its icons (look.css shows them only there): a badge on the account's picture, the words the
 * account's button and its tip (lib/tip.js) go on with, and the first entry of its menu.
 */
function onAccount() {
  const account = document.querySelector(".side .account");
  const who = account?.querySelector(".who");
  if (!who) return [];
  const badge = h("span", { class: "update-badge" }, icon("refresh"));
  const words = h("span", { class: "update-words visually-hidden" }, " · ", h("span", { text: tx("New version") }));
  const load = () => {
    // Back on the account's button, should the person stay.
    account.open = false;
    who.focus();
    void reload();
  };
  // Its name begins with the words in sight, in their order: who speaks them presses it.
  const name = `${tx("New version")}. ${tx("Reload")}. ${SENTENCE()}`;
  const entry = h(
    "div",
    { class: "update-entry" },
    h("button", { class: "btn ghost", type: "button", title: SENTENCE(), "aria-label": name, onclick: load }, icon("refresh"), h("span", { text: tx("New version") }), " ", h("span", { class: "muted", text: tx("Reload") })),
  );
  who.querySelector(".avatar")?.append(badge);
  who.append(words);
  account.querySelector(".account-who")?.after(entry);
  return [badge, words, entry];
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

/** Reloads the page once nothing unsaved would be lost, or the person agrees to lose it (lib/ui.js mayLeave). */
async function reload() {
  drawn[3]?.hidePopover?.();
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
