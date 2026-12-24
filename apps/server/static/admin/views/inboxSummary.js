// ------------------------------------------------------------------ the summary of a request
// What the model wrote for the team when the person asked for one of them (1.0.60): what is asked, what was already said
// and what is open, over the conversation. Without one, nothing is shown.
import { me } from "../lib/auth.js";
import { aiMark } from "../lib/aiMark.js";
import { tx } from "../lib/i18n.js";
import { api, fmtShortWhen, h, maskedText } from "../lib/ui.js";

// Folded or open: the last choice, per person, in this browser.
const foldedKey = () => `m-ai-a-admin-inbox-summary:${me?.id ?? ""}`;
const folded = () => {
  try {
    return localStorage.getItem(foldedKey()) === "folded";
  } catch {
    return false;
  }
};
const keepFolded = (yes) => {
  try {
    yes ? localStorage.setItem(foldedKey(), "folded") : localStorage.removeItem(foldedKey());
  } catch {}
};

/** It is written while the request is already in the Inbox: looked for this often, until the request is this old. */
const LOOK_EVERY = 3000;
const WRITTEN_WITHIN = 30_000;

function summaryBox(summary) {
  const box = h(
    "details",
    { class: "fold ib-summary", open: !folded() },
    h("summary", {}, h("span", { class: "ib-summary-name", text: tx("Summary of the request") }), " ", aiMark(), " ", h("time", { datetime: summary.at, title: tx("What was written later is not in it."), text: fmtShortWhen(summary.at) })),
    h("ul", { lang: summary.lang, dir: "auto" }, ...summary.points.map((p) => h("li", { text: maskedText(p) }))),
  );
  // Longer than its room, it scrolls with the keys too.
  const list = box.querySelector("ul");
  if (typeof ResizeObserver === "function") new ResizeObserver(() => (list.scrollHeight > list.clientHeight + 1 ? (list.tabIndex = 0) : list.removeAttribute("tabindex"))).observe(list);
  // Only what the person presses is kept: opening the box as it is drawn tells of it too.
  box.addEventListener("toggle", () => box.open === folded() && keepFolded(!box.open));
  return box;
}

/** The place of the summary of the request `conv` (the conversation as read): empty while it has none. */
export function requestSummary(conv) {
  const place = h("div", { class: "ib-summary-at" });
  const show = (c) => place.replaceChildren(...(c?.handoffSummary?.points?.length ? [summaryBox(c.handoffSummary)] : []));
  show(conv);
  const asked = conv?.handoffRequestedAt;
  const look = async () => {
    if (!place.isConnected || Date.now() - Date.parse(asked) > WRITTEN_WITHIN) return;
    const now = await api("GET", `/conversations/${encodeURIComponent(conv.id)}`).catch(() => null);
    // Another request meanwhile: the page is drawn again with it.
    if (now && now.handoffRequestedAt === asked) show(now);
    if (!place.firstChild) setTimeout(look, LOOK_EVERY);
  };
  if (asked && !conv.handoffResolvedAt && !place.firstChild && Date.now() - Date.parse(asked) < WRITTEN_WITHIN) setTimeout(look, LOOK_EVERY);
  return place;
}
