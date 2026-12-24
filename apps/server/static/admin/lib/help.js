// The console's help (1.0.55; a conversation since 1.0.59): a panel beside the page that answers questions about using the
// console from the user guide of the version installed (a written answer when the organisation has a model connection of its
// own, else the lines of the guide that fit), and the notice of what changed in the version installed, once per person and
// version. The conversation is only in this tab: kept while the panel is closed and from page to page, gone at sign-out.
import { PHONE as ROWS_FOLDED } from "./foldRows.js";
import { LANG, tx } from "./i18n.js";
import { answerNode, loadMarkdown } from "./markdown.js";
import { onIdentityChange } from "./session.js";
import { announce, api, currentPage, errorText, h, icon, modal, notice, roleName, stepsFrom, supportLine } from "./ui.js";

const svg = (d) => {
  const el = icon("");
  el.querySelector("path").setAttribute("d", d);
  return el;
};
const NEW_ICON = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6h.01";

/** The page open, for the question's context: its title and its id, and whether its lists show a row by its name alone. */
const pageOpen = () => ({ page: document.querySelector("#page-title")?.textContent?.trim().slice(0, 120) || null, pageId: currentPage().slice(0, 40) || null, folded: media(ROWS_FOLDED) });

/** Where a part is, under its name. */
const placeOf = (part) => [part.guide, ...part.path].slice(0, -1).join(" › ");
const nameOf = (part) => part.path.at(-1) ?? part.guide;
/** A text of the guide or of the model, laid out, with the names the menu has now. */
const guideNode = (text, md) => answerNode(namesNow().reduce((said, [from, to]) => said.replace(from, () => to), text), md);

// ------------------------------------------------------------------ the help panel

/** The panel stands between the menu and the page (help.css); narrower, where the menu is a drawer, at the page's end; on a phone it covers it. */
const BESIDE = "(min-width: 901px)";
const COVERS = "(max-width: 600px)";
/** In a window this narrow (1650 px, more with large text) the side menu folds to its icons while the panel is open: the page keeps 900 px and more from 1366 on. */
const TIGHT = "(max-width: 103rem)";
/** The guide's parts show under the question when the written answer takes longer than this: ms. */
const SLOW = 4000;
/** The turns sent along with a question. */
const TURNS = 3;

let panel = null;
let opener = null;
/** The conversation: what was asked and answered, oldest first. */
let turns = [];
/** The steps of the last answer: its name, its text, the pages it is about, and whether the person opened or closed them in a window. */
let steps = null;
/** All that this person's role can do, by the guide's headings (help/topics.ts on the server). */
let topics = [];
/** The conversation open: ended by «New question» and by a sign-out, which drop the answers still on their way. */
let talk = new AbortController();
/** The console's pages, the names that change (lib/pages.js) and what folds the side menu (lib/side.js), given by admin.js: this file is read also where neither is. */
let views = {};
let namesNow = () => [];
let lendRoom = () => {};
/** The notice of what changed, until it is read or closed, and the page it is on: the one the console opens on. */
let news = null;
let home = null;
/** The panel follows the window and the page. */
let follows = false;
/** The page under the panel is out of reach now. */
let covering = false;
/** The page lent the menu's room. */
let lent = false;
const media = (query) => typeof matchMedia === "function" && matchMedia(query).matches;

const isOpen = () => !!panel?.isConnected && !panel.hidden;

/**
 * What the open panel asks of the page: beside it, the room of the menu's words when there is little (lib/side.js); over
 * all of it on a phone, that nothing under it is reached by the keyboard or a screen reader.
 */
function placePanel() {
  const open = isOpen();
  // Only when it changes: a menu the person opens again meanwhile stays open at every size of the window.
  const little = open && media(BESIDE) && media(TIGHT);
  if (little !== lent) lendRoom((lent = little));
  const covers = open && media(COVERS);
  if (covers === covering) return;
  covering = covers;
  for (const el of panel.parentElement?.children ?? []) if (el !== panel) covers ? el.setAttribute("inert", "") : el.removeAttribute("inert");
}

/** The Help buttons say whether the panel is open, and which panel they open once it exists. */
function syncButtons() {
  for (const b of document.querySelectorAll(".help-open")) {
    b.setAttribute("aria-expanded", String(isOpen()));
    if (panel?.isConnected) b.setAttribute("aria-controls", panel.id);
    else b.removeAttribute("aria-controls");
  }
}

function closePanel({ focus = true } = {}) {
  if (!isOpen()) return;
  panel.hidden = true;
  placePanel();
  syncButtons();
  if (focus && opener?.isConnected) opener.focus({ preventScroll: true });
}

function endTalk() {
  talk.abort();
  talk = new AbortController();
  turns = [];
  steps = null;
}

/** Where the panel was closed to go on (a phone), a window offers them this long: ms. */
const FOLLOWED = 15 * 60_000;
function stepsOf(r, md, question) {
  const text = r.answer ?? (r.found === "answer" ? r.more[0].lead : "");
  if (!/^\s*1\.\s/m.test(text)) return null;
  return { name: r.answer ? question : nameOf(r.more[0]), text: guideNode(text, md), pages: r.pages.filter((p) => p.open).map((p) => p.page), at: Date.now() };
}

/** In a window opened from the page the last answer is about: its steps, which the window hides. Open where the panel stands beside the page, one line where it had to be closed. */
stepsFrom(() => {
  const open = isOpen();
  if (!steps?.pages.includes(currentPage()) || (!open && (media(BESIDE) || Date.now() - steps.at > FOLLOWED))) return null;
  const these = steps;
  const box = h(
    "details",
    { class: "small help-steps", open: these.open ?? open },
    h("summary", { dir: "auto", text: tx("Help: {0}", these.name), onclick: () => (these.open = !box.open) }),
    h("div", { class: "help-text" }, these.text.cloneNode(true)),
  );
  keepTop(box);
  return box;
});
/** The window's top where it is with the steps open, folded too: a window in the middle of the screen would move under the pointer. */
function keepTop(box) {
  if (typeof ResizeObserver !== "function") return;
  let dlg = null;
  // Told of a new size before it is painted, at the start and when what is in the window changes.
  const sizes = new ResizeObserver(() => {
    if (!dlg && (dlg = box.closest("dialog"))) sizes.observe(dlg);
    if (!dlg) return;
    if (box.open) return void (dlg.style.bottom = "");
    box.open = true;
    const tall = dlg.offsetHeight;
    box.open = false;
    dlg.style.bottom = `${tall - dlg.offsetHeight}px`;
  });
  sizes.observe(box);
}

/**
 * Removes the panel and the conversation: whoever signs in next (after signing out, switching organization or another
 * person's session) starts from an empty one, and an answer still on its way is dropped.
 */
export function resetHelp() {
  news = null;
  endTalk();
  topics = [];
  opener = null;
  if (!panel) return;
  panel.hidden = true;
  placePanel();
  panel.remove();
  panel = null;
  syncButtons();
}
onIdentityChange(resetHelp);

/** A part of the guide: its name and place, then the lines that fit, with the rest one click away. */
function partText(part, md) {
  const box = h("div", { class: "help-text" }, guideNode(part.excerpt || part.content, md));
  if (part.excerpt && part.excerpt !== part.content)
    box.append(h("button", { class: "btn ghost help-whole", type: "button", onclick: () => box.replaceChildren(guideNode(part.content, md)) }, tx("Show the whole part")));
  return box;
}
const partNode = (part, md) =>
  h("details", { class: "help-part" }, h("summary", {}, h("span", { class: "help-place" }, h("span", { text: nameOf(part) }), h("small", { class: "muted", text: placeOf(part) }))), partText(part, md));

/** Where an answer comes from, in one line; opened, the parts of the guide. */
function sources(parts, md) {
  if (!parts.length) return null;
  return h("details", { class: "small help-from" }, h("summary", { text: tx("From the guide: {0}", parts.map(nameOf).join(", ")) }), h("div", { class: "help-parts" }, parts.map((p) => partNode(p, md))));
}

/** The pages an answer is about: a button to each this person can open, and who can do what they cannot. */
function pageLinks(pages = []) {
  const here = currentPage();
  const known = pages.filter((p) => Object.hasOwn(views, p.page));
  const open = known.filter((p) => p.open && p.page !== here);
  const others = known.find((p) => p.open && p.roles.length);
  if (!open.length && !others) return null;
  return h(
    "div",
    { class: "help-pages" },
    open.map((p) => h("a", { class: "btn", href: `#/${p.page}`, onclick: () => media(COVERS) && closePanel({ focus: false }) }, tx("Open {0}", views[p.page].title))),
    others ? h("p", { class: "muted small", text: tx("Changes there are made by: {0}.", others.roles.map(roleName).join(", ")) }) : null,
  );
}

/** What kept a written answer from coming, when the organisation has a model for it; nothing else to say. */
function whyNot(reason) {
  if (reason === "timeout") return tx("The written answer did not arrive in time.");
  if (reason === "limit") return tx("Today's written answers are used up.");
  return reason === "failed" || reason === "empty" ? tx("The written answer did not arrive.") : "";
}
const said = (text) => (text ? h("p", { class: "help-why", text }) : null);
/** The guide's topics, closed: for whoever would rather look for one than ask. */
const topicList = (heading) =>
  topics.length
    ? h(
        "details",
        { class: "small help-topics" },
        h("summary", { text: tx("All topics") }),
        topics.flatMap((g) => [h(heading, { text: g.name }), h("ul", {}, g.topics.map((name) => h("li", {}, h("button", { class: "btn ghost help-topic", type: "button", onclick: (e) => void ask(name, e.currentTarget) }, name))))]),
      )
    : null;
const starterButtons = (questions) => questions.map((q) => h("button", { class: "btn help-starter", type: "button", onclick: (e) => void ask(q, e.currentTarget) }, q));

/** Something another role does: who does it, and where this person can see it when they open its page, which comes first when only that was asked. */
function otherRole({ other, pages }) {
  const roles = new Intl.ListFormat(LANG, { type: "disjunction" }).format(other.roles.map(roleName));
  const its = pages.find((p) => p.open && Object.hasOwn(views, p.page));
  if (!its) return { its, who: tx("Your role cannot do this. Ask someone with the role {0}.", roles) };
  const see = its.page === currentPage() ? tx("You can see how it is now on this page.") : tx("You can see how it is now in {0}.", views[its.page].title);
  return { its, see, who: other.how ? tx("Your role cannot do this. Ask someone with the role {0}.", roles) : tx("To change something, ask someone with the role {0}.", roles) };
}
/** What is said when the guide has nothing, and when it is not sure. */
const nothing = (r) =>
  r.reason === "no_question" ? tx("What would you like to do? Write it below, or start here:")
    : r.reason === "not_about" ? tx("Here you find only how to use the console: there is nothing about this. You can start from here, or look through all topics:")
    : tx("Not found in the guide. You can start from here, or look through all topics:");
const near = () => tx("The guide has no clear answer to this. You may be looking for:");

/** What a screen reader hears when it is there: its sentence, or the name of the answer, which waits to be read. */
function heard(r) {
  if (r.other) {
    const { see, who } = otherRole(r);
    return (r.other.how ? [who, see] : [see, who]).filter(Boolean).join(" ");
  }
  if (r.found === "nothing") return nothing(r);
  if (r.found === "near") return near();
  if (!r.answer) return tx("{0}: answer ready", nameOf(r.more[0]));
  return r.sources.length ? tx("Answer ready") : r.answer;
}

/** What is under a question: the written answer with its pages and its source, or what the guide says, as sure as it is. `pressed`: a question or a topic of the help's own, which is its heading. */
function answered(r, md, pressed) {
  if (r.answer) return [h("div", { class: "help-text" }, guideNode(r.answer, md)), pageLinks(r.pages), sources(r.sources, md)];
  if (r.other) {
    const { its, see, who } = otherRole(r);
    const there = its ? [h("p", { text: see }), pageLinks([{ ...its, roles: [] }])] : [];
    if (its && !r.other.how) return [...there, said(who)];
    return [h("div", { class: "help-first" }, pressed ? null : h("h4", { text: r.other.name }), h("p", { text: who })), ...there];
  }
  const why = said(whyNot(r.reason));
  // The support contact of Settings, where the guide has nothing to say.
  if (r.found === "nothing")
    return [why, said(nothing(r)), h("div", { class: "help-starters" }, starterButtons(r.starters)), topicList("h4"), supportLine()];
  if (r.found === "near") return [why, said(near()), h("div", { class: "help-parts" }, r.more.map((p) => partNode(p, md))), topicList("h4"), supportLine()];
  const [first, ...rest] = r.more;
  const whole = first.lead === first.content;
  const read = (whole ? rest : r.more).slice(0, 3);
  return [
    why,
    h("div", { class: "help-first" }, pressed ? null : h("h4", { text: nameOf(first) }), first.lead ? h("div", { class: "help-text" }, guideNode(first.lead, md)) : null),
    pageLinks(r.pages),
    read.length ? h("details", { class: "small help-from", open: !first.lead }, h("summary", { text: tx("Read in the guide") }), h("div", { class: "help-parts" }, read.map((p) => partNode(p, md)))) : null,
  ];
}

/** Brings a question to the top of the conversation, so its answer grows under it and nothing moves while it is read; or something to `at` of its height. */
function toTop(el, at = 0) {
  const out = panel?.querySelector(".help-out");
  if (out) out.scrollTop += el.getBoundingClientRect().top - out.getBoundingClientRect().top - Math.max(16, out.clientHeight * at);
}

/** The way back from a topic to where it was chosen in the list: at the start, or in the answer above. */
const backTo = (topic) =>
  h(
    "button",
    {
      class: "btn ghost help-back",
      type: "button",
      onclick: () => {
        if (panel.querySelector(".help-start").contains(topic)) startAgain();
        toTop(topic, 1 / 3);
        topic.focus({ preventScroll: true });
      },
    },
    icon("back"),
    tx("Back to the topics"),
  );

/** Asks. `pressed`: the button of the question or of the topic, when it is one of the help's own. */
async function ask(question, pressed = null) {
  const { signal } = talk;
  const out = panel.querySelector(".help-thread");
  const status = h("p", { class: "loading help-waiting" }, h("span", { class: "spinner" }), h("span", { text: tx("Looking in the guide…") }));
  const body = h("div", { class: "help-answer" }, status);
  const title = h("h3", { class: "help-question", tabindex: "-1", dir: "auto", text: question });
  const turn = h("section", { class: "help-turn" }, pressed?.closest(".help-topics") ? backTo(pressed) : null, title, body);
  const start = panel.querySelector(".help-start");
  // The button pressed goes away with the others: the keyboard goes on from the question.
  const leaves = start.contains(document.activeElement);
  start.hidden = true;
  panel.querySelector(".help-new").hidden = false;
  out.append(turn);
  if (leaves) title.focus({ preventScroll: true });
  toTop(turn);
  announce(tx("Looking in the guide…"));
  const where = { lang: LANG, ...pageOpen() };
  const history = turns.slice(-TURNS);
  // All in the body, never in the address: proxies keep addresses in their logs.
  const slow = setTimeout(async () => {
    const early = await api("POST", "/help/search", { q: question, before: history.at(-1)?.question ?? null, ...where }).catch(() => null);
    const md = await loadMarkdown();
    if (signal.aborted || !status.isConnected || !early?.parts?.length) return;
    status.lastChild.textContent = tx("Still writing the answer. Meanwhile, in the guide:");
    body.append(h("div", { class: "help-parts help-early" }, early.parts.slice(0, 3).map((p) => partNode(p, md))));
  }, SLOW);
  signal.addEventListener("abort", () => clearTimeout(slow));
  let nodes;
  let r = null;
  try {
    const [answer, md] = await Promise.all([api("POST", "/help/ask", { question, history, ...where }), loadMarkdown()]);
    r = answer;
    nodes = answered(r, md, Boolean(pressed));
    if (!signal.aborted) steps = stepsOf(r, md, question);
  } catch (err) {
    nodes = [notice(errorText(err), true)];
  } finally {
    clearTimeout(slow);
  }
  if (signal.aborted) return;
  // A part being read stays open under the answer.
  const reading = body.querySelector(".help-early details[open]");
  body.replaceChildren(...nodes.filter(Boolean), ...(reading ? [reading] : []));
  if (r) turns.push({ question, answer: (r.answer ?? (r.found === "answer" ? r.more[0]?.lead : null) ?? "").slice(0, 4000) });
  announce(r ? heard(r) : body.textContent);
}

/** The questions to start from on the page open (help/starters.ts on the server). */
async function offer() {
  const box = panel?.querySelector(".help-starters");
  if (!box || turns.length) return;
  const { pageId } = pageOpen();
  if (box.dataset.page === pageId) return;
  box.dataset.page = pageId ?? "";
  // The page looks them up by itself: sent once the click is over, so with a sign-in that ended Help opens and the question asks for it (ui.js personAsks).
  await new Promise((done) => setTimeout(done));
  if (!box.isConnected || box.dataset.page !== (pageId ?? "")) return;
  const list = await api("GET", `/help/starters?${new URLSearchParams({ lang: LANG, page: pageId ?? "" })}`).catch(() => null);
  if (box.dataset.page !== (pageId ?? "")) return;
  if (list) topics = list.topics;
  box.replaceChildren(...starterButtons(list?.questions ?? []));
  const all = panel?.querySelector(".help-start>.help-topics");
  // The same on every page: not closed again under whoever is reading it.
  if (!all) box.after(topicList("h3") ?? "");
}

function startAgain() {
  endTalk();
  panel.querySelector(".help-thread").replaceChildren();
  panel.querySelector(".help-start").hidden = false;
  panel.querySelector(".help-new").hidden = true;
}

function newQuestion() {
  startAgain();
  delete panel.querySelector(".help-starters").dataset.page;
  void offer();
  panel.querySelector("#help-q").focus({ preventScroll: true });
}

function buildPanel() {
  const input = h("textarea", { id: "help-q", rows: "1", maxlength: "1000", dir: "auto", "aria-label": tx("Your question"), placeholder: tx("Your question") });
  const submit = (e) => {
    e?.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    input.value = "";
    void ask(q);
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
      h("h2", { id: "help-title", tabindex: "-1" }, icon("help"), tx("Help")),
      h("button", { class: "btn ghost help-new", type: "button", hidden: true, onclick: newQuestion }, tx("New question")),
      h("button", { class: "btn icon-btn ghost help-close", type: "button", onclick: () => closePanel(), "aria-label": tx("Close help"), title: tx("Close help") }, icon("close")),
    ),
    h(
      "div",
      { class: "help-out" },
      h("div", { class: "help-start" }, h("p", { text: tx("What would you like to do? Write it below, or start here:") }), h("div", { class: "help-starters" })),
      h("div", { class: "help-thread", role: "log", "aria-live": "off", "aria-label": tx("Questions and answers") }),
    ),
    h("form", { class: "help-ask", onsubmit: submit }, input, h("button", { class: "btn primary", type: "submit", text: tx("Ask") })),
  );
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closePanel();
  });
  return box;
}

/** Puts the panel after the menu in the shell just drawn. */
const settlePanel = () => document.querySelector(".layout>.side-col")?.after(panel);

/** Opens the help panel (beside the page, which stays usable; over it on a phone) or closes it when it is open. */
export function toggleHelp(event) {
  if (isOpen()) return closePanel();
  opener = event?.currentTarget ?? document.activeElement;
  panel ??= buildPanel();
  if (!panel.isConnected) settlePanel();
  if (!follows) {
    follows = true;
    // Turning the phone, or resizing the window, while the panel is open; another page open beside it.
    window.addEventListener("resize", () => isOpen() && placePanel());
    window.addEventListener("hashchange", () => isOpen() && void offer());
  }
  panel.hidden = false;
  placePanel();
  syncButtons();
  void offer();
  // A finger's keyboard would cover the questions to start from: there it opens when the field is touched.
  panel.querySelector(media("(pointer: coarse)") ? "#help-title" : "#help-q").focus({ preventScroll: true });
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
  const dlg = modal(tx("What's new in version {0}", running), body, { wide: true, steps: false });
  dlg.classList.add("notes-dialog");
  return dlg;
}

/** The notice under the top of the page: there until it is read or closed. */
function notesBanner(info) {
  // The focus was on one of its buttons: it goes to the page rather than to the start of the document.
  const remove = () => {
    const active = document.activeElement;
    const lost = !active || active === document.body || bar.contains(active);
    bar.remove();
    if (news === bar) news = null;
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

/** The notice only where the console opens, so no other page starts lower for it; from any page the notes are in the account menu. */
function placeNews() {
  const main = document.querySelector("main:not(.login)");
  if (!news || !main) return;
  if (currentPage() !== home) news.remove();
  else if (!news.isConnected) main.before(news);
}
window.addEventListener("hashchange", placeNews);

/** Draws the help buttons and the notice in the console's shell (admin.js calls it after drawing the shell, with its pages, the one this person's console opens on, what folds the side menu while `true`, and the names that change). */
export function mountHelp(pages, first, lend = () => {}, names = () => []) {
  views = pages;
  namesNow = names;
  lendRoom = lend;
  home = first;
  const account = document.querySelector(".side .account");
  if (account && !document.querySelector(".side .help-open")) {
    account.before(h("div", { class: "help-entry" }, h("button", { class: "nav-item help-open", type: "button", onclick: toggleHelp }, icon("help"), h("span", { text: tx("Help") }))));
  }
  const bar = document.querySelector(".mobilebar");
  if (bar && !bar.querySelector(".help-open")) {
    bar.append(h("button", { class: "btn ghost help-open", type: "button", "aria-label": tx("Help"), title: tx("Help"), onclick: toggleHelp }, icon("help")));
  }
  // The shell drawn again (another language, the brand): the open panel goes on beside the new one.
  if (panel && !panel.isConnected) {
    const open = !panel.hidden;
    settlePanel();
    covering = false;
    if (open) placePanel();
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
      news?.remove();
      news = info.unseen.length ? notesBanner(info) : null;
      placeNews();
    })
    .catch(() => {});
}

