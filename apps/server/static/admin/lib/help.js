// The console's help (1.0.55): a panel that answers questions about using the console from the user guide of the
// version installed (a written answer when the organisation has a model connection of its own, else the guide's parts
// that fit), and the notice of what changed in the version installed, once per person and version.
import { LANG, tx } from "./i18n.js";
import { answerNode, loadMarkdown } from "./markdown.js";
import { onIdentityChange } from "./session.js";
import { announce, api, errorText, h, icon, modal, notice } from "./ui.js";

const svg = (d) => {
  const el = icon("");
  el.querySelector("path").setAttribute("d", d);
  return el;
};
const NEW_ICON = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6h.01";

/** The title of the page open, for the question's context. */
const pageTitle = () => document.querySelector("#page-title")?.textContent?.trim() || null;

/** Text of a part's place in the guide: «Guida per gli amministratori › Base di conoscenza › Caricare file». */
const placeOf = (part) => [part.guide, ...part.path].join(" › ");

// ------------------------------------------------------------------ the help panel

let panel = null;
let opener = null;
/** The question shown, so an answer that comes after a newer question (or after a sign-out) is dropped. */
let asked = 0;
/** Where the panel covers the whole page (help.css): a phone. */
let phone = null;
/** Whether the page is inert under the panel now (changed only when that changes). */
let covering = false;

const isOpen = () => !!panel?.isConnected && !panel.hidden;

/**
 * On a phone the open panel covers the page: the page is inert meanwhile, so neither the keyboard's focus nor a screen
 * reader reaches what is hidden under it. Beside the page on a wide screen, the page stays usable.
 */
function coverPage() {
  const on = isOpen() && !!phone?.matches;
  if (on === covering) return;
  covering = on;
  const page = document.getElementById("app");
  if (on) page?.setAttribute("inert", "");
  else page?.removeAttribute("inert");
}

/** The Help buttons say whether the panel is open, and which panel they open once it exists. */
function syncButtons() {
  for (const b of document.querySelectorAll(".help-open")) {
    b.setAttribute("aria-expanded", String(isOpen()));
    if (panel?.isConnected) b.setAttribute("aria-controls", panel.id);
    else b.removeAttribute("aria-controls");
  }
}

function closePanel() {
  if (!isOpen()) return;
  panel.hidden = true;
  coverPage();
  syncButtons();
  if (opener?.isConnected) opener.focus();
}

/**
 * Removes the panel with the question, the answer and what was asked before: whoever signs in next (after signing out,
 * switching organization or another person's session) starts from an empty one, and an answer still on its way is dropped.
 */
export function resetHelp() {
  panel?.remove();
  panel = null;
  opener = null;
  asked++;
  coverPage();
  syncButtons();
}
onIdentityChange(resetHelp);

/** One part of the guide, closed: its place as the summary, its text inside. `n`: its number in the answer. */
function partNode(part, md, n = null) {
  return h(
    "details",
    { class: "help-part" },
    h("summary", {}, n ? h("span", { class: "help-num", text: `[${n}]` }) : null, h("span", { class: "help-place" }, h("strong", { text: part.path.at(-1) ?? part.guide }), h("small", { class: "muted", text: placeOf(part) }))),
    answerNode(part.content, md),
  );
}

/** What the panel shows for a question: the answer, or why there is none, then the guide's parts. */
async function show(out, question, run) {
  const md = await loadMarkdown();
  const head = h("p", { class: "help-question", dir: "auto" }, h("span", { class: "muted small", text: tx("Your question") }), h("span", { text: question }));
  const waiting = h("div", { class: "loading help-waiting", role: "status" }, h("span", { class: "spinner" }), tx("Looking in the guide…"));
  out.replaceChildren(head, waiting);
  const page = pageTitle();
  // The guide's parts come at once; the written answer, when a model writes one, after them. Both in the body, never in
  // the address: proxies keep addresses in their logs.
  const search = api("POST", "/help/search", { q: question, lang: LANG, page }).catch(() => null);
  const ask = api("POST", "/help/ask", { question, lang: LANG, page });
  const early = await search;
  if (run !== asked) return;
  if (early?.parts?.length) {
    waiting.lastChild.textContent = tx("Writing the answer…");
    out.append(h("h3", { class: "help-sub", text: tx("In the guide") }), h("div", { class: "help-parts" }, early.parts.map((p) => partNode(p, md))));
  }
  let r;
  try {
    r = await ask;
  } catch (err) {
    if (run !== asked) return;
    waiting.replaceWith(notice(errorText(err), true));
    return;
  }
  if (run !== asked) return;
  const parts = [];
  if (r.answer) {
    parts.push(h("div", { class: "help-answer" }, answerNode(r.answer, md)));
    if (r.sources.length) parts.push(h("h3", { class: "help-sub", text: tx("Sources in the guide") }), h("div", { class: "help-parts" }, r.sources.map((p, i) => partNode(p, md, i + 1))));
    if (r.more.length) parts.push(h("h3", { class: "help-sub", text: tx("Also in the guide") }), h("div", { class: "help-parts" }, r.more.map((p) => partNode(p, md))));
    announce(tx("Answer ready"));
  } else {
    const why = {
      no_match: tx("The guide has nothing on this. Try other words, or the name of the page."),
      no_model: tx("No AI model of your organization answers here, so there is no written answer: these are the parts of the guide that fit."),
      timeout: tx("The AI model did not answer in time: these are the parts of the guide that fit."),
      not_in_guide: tx("Not found in the guide. These are the parts closest to your question."),
      limit: tx("Your organization's written answers for today are used up: these are the parts of the guide that fit."),
    }[r.reason] ?? tx("The AI model did not answer: these are the parts of the guide that fit.");
    parts.push(h("p", { class: "help-why muted", text: why }));
    if (r.more.length) parts.push(h("h3", { class: "help-sub", text: tx("In the guide") }), h("div", { class: "help-parts" }, r.more.map((p) => partNode(p, md))));
    announce(r.more.length ? tx("{0} parts of the guide found", r.more.length) : tx("Nothing found in the guide"));
  }
  out.replaceChildren(head, ...parts);
}

function buildPanel() {
  const input = h("textarea", { id: "help-q", rows: "2", maxlength: "1000", dir: "auto", placeholder: tx("For example: how do I add a website to the knowledge?") });
  const out = h("div", { class: "help-out" }, h("p", { class: "muted", text: tx("Ask how to do something in the console. The answer comes from the user guide of this version.") }));
  const submit = (e) => {
    e?.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    void show(out, q, ++asked);
  };
  // Enter asks, Shift+Enter starts a new line (as in a chat).
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) submit(e);
  });
  // A panel, not a <dialog>: the console treats an open dialog as part of the page (it closes it on leaving the page,
  // and waits for it before refreshing a page), and this panel stays open beside every page.
  const box = h(
    "aside",
    { class: "help-panel", id: "help-panel", "aria-labelledby": "help-title", hidden: true },
    h(
      "div",
      { class: "help-top" },
      h("h2", { id: "help-title" }, icon("help"), tx("Help")),
      h("button", { class: "btn icon-btn", type: "button", onclick: closePanel, "aria-label": tx("Close"), title: tx("Close") }, icon("close")),
    ),
    h("form", { class: "help-ask", onsubmit: submit }, h("label", { for: "help-q", class: "help-label", text: tx("Your question") }), input, h("button", { class: "btn primary", type: "submit", text: tx("Ask") })),
    out,
  );
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closePanel();
  });
  // Leaving the page keeps the panel open: the next question is asked on the new one.
  return box;
}

/** Opens the help panel (beside the page, which stays usable; over it on a phone) or closes it when it is open. */
export function toggleHelp(event) {
  if (isOpen()) return closePanel();
  opener = event?.currentTarget ?? document.activeElement;
  if (!panel?.isConnected) {
    panel = buildPanel();
    document.body.append(panel);
  }
  if (!phone && typeof matchMedia === "function") {
    phone = matchMedia("(max-width: 600px)");
    // Turning the phone or resizing the window while the panel is open.
    phone.addEventListener?.("change", coverPage);
  }
  panel.hidden = false;
  coverPage();
  syncButtons();
  panel.querySelector("#help-q").focus();
}

// ------------------------------------------------------------------ what changed

/** Marks the running version's notes as seen (once per person, on every device). */
const markSeen = (version) => api("POST", "/me/whats-new/seen", { version }).catch(() => {});

/** The notes of one or more versions, in a dialog. */
export async function showNotes(versions, running) {
  const md = await loadMarkdown();
  const body = h(
    "div",
    { class: "notes" },
    versions.map((v) =>
      h(
        "section",
        { class: "notes-version" },
        versions.length > 1 ? h("h3", { text: tx("Version {0}", v.version) }) : null,
        v.sections.map((s) => h("div", { class: "notes-part" }, h("h4", { text: s.heading }), h("ul", {}, s.items.map((item) => h("li", {}, answerNode(item, md)))))),
      ),
    ),
    LANG === "it" ? null : h("p", { class: "muted small", text: tx("The notes for customers are written in Italian.") }),
  );
  const dlg = modal(tx("What's new in version {0}", running), body, { wide: true });
  dlg.classList.add("notes-dialog");
  return dlg;
}

/** The notice under the page's top: shown until it is read or closed. */
function notesBanner(info) {
  // The focus was on one of its buttons: it goes to the page rather than to the start of the document.
  const remove = () => {
    const active = document.activeElement;
    const lost = !active || active === document.body || bar.contains(active);
    bar.remove();
    if (lost) document.getElementById("main")?.focus();
  };
  const close = async () => {
    remove();
    await markSeen(info.version);
  };
  const read = async () => {
    const dlg = await showNotes(info.unseen, info.version);
    void markSeen(info.version);
    // Read: the notice goes when the notes close (the dialog would give the focus back to its button).
    dlg.addEventListener("close", remove, { once: true });
    return dlg;
  };
  const bar = h(
    "div",
    { class: "whats-new", role: "region", "aria-label": tx("What's new") },
    svg(NEW_ICON),
    h("p", { dir: "auto" }, h("strong", { text: tx("Version {0} is installed.", info.version) }), " ", h("span", { text: tx("See what changed for you.") })),
    h("button", { class: "btn", type: "button", onclick: read, text: tx("What's new") }),
    h("button", { class: "btn icon-btn ghost", type: "button", onclick: close, "aria-label": tx("Close the notice"), title: tx("Close the notice") }, icon("close")),
  );
  return bar;
}

// ------------------------------------------------------------------ in the shell

/** Draws the help buttons and the notice in the console's shell (admin.js calls it after drawing the shell). */
export function mountHelp() {
  const account = document.querySelector(".side .account");
  if (account && !document.querySelector(".side .help-open")) {
    account.before(h("div", { class: "help-entry" }, h("button", { class: "nav-item help-open", type: "button", onclick: toggleHelp }, icon("help"), h("span", { text: tx("Help") }))));
  }
  const bar = document.querySelector(".mobilebar");
  if (bar && !bar.querySelector(".help-open")) {
    bar.append(h("button", { class: "btn ghost help-open", type: "button", "aria-label": tx("Help"), title: tx("Help"), onclick: toggleHelp }, icon("help")));
  }
  syncButtons();
  void api("GET", "/me/whats-new")
    .then((info) => {
      const main = document.querySelector("main:not(.login)");
      if (!main || !info) return;
      // In the account menu, beside the server's version: the notes stay one click away after the notice.
      const menu = document.querySelector(".account-menu");
      if (info.current && menu && !menu.querySelector(".notes-open")) {
        const open = h("button", { class: "btn ghost notes-open", type: "button", onclick: () => void showNotes([info.current], info.version) }, svg(NEW_ICON), tx("What's new in version {0}", info.version));
        menu.lastElementChild ? menu.lastElementChild.before(open) : menu.append(open);
      }
      if (!info.unseen.length || document.querySelector(".whats-new")) return;
      const bar = notesBanner(info);
      main.before(bar);
      // The room it takes above the page, for the Inbox, which fills the window under it (inbox.css).
      const room = () => Math.round(main.getBoundingClientRect().top - (main.parentElement?.getBoundingClientRect().top ?? 0));
      new ResizeObserver(() => document.documentElement.style.setProperty("--news-h", `${room()}px`)).observe(bar, { box: "border-box" });
    })
    .catch(() => {});
}

