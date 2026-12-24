/** The start screen: notice, greeting, the way into the chat and the help search (Home tab), suggested questions, links. */
import { startNotice } from "../ai-notice.js";
import type { ChatController } from "../chat/controller.js";
import { I, LINK_ICONS, h, link, themeImage } from "../dom.js";
import { webUrl } from "../links.js";
import { begun, plainText } from "../markdown.js";
import { quotesNow, sectorTexts, tabsOn, type Env } from "../state.js";
import { teamRow } from "./availability.js";
import { searchForm } from "./help.js";

/** How long after the start screen is drawn a picture that fails is still unseen (the panel opens in .18 s), in ms. */
const UNSEEN_MS = 300;

export interface HomeDeps {
  env: Env;
  chat: ChatController;
  /** The widget's server, whose own images it may show (as the button's). */
  apiBase: string;
  /** Into the conversation. */
  showChat(): void;
  /** A search from the help box. */
  search(q: string): void;
  /** The conversation this open left for a new one (1.0.54), while History lists it and the chat is empty; or null. */
  previous(): string | null;
  /** Back to it, as History opens it. */
  openPrevious(id: string): void;
  /** Asks for a person, as the header's person button (1.0.55: the start screen's row with whether someone answers now). */
  askPerson(): void;
  /** A request for a person is open, or a person answers: the start screen has no row of the team's state then. */
  personAsked(): boolean;
}

/**
 * The start screen. With the help center tabs, Home (`home`) holds the notice, a way into
 * the conversation, the help search and the links; an empty chat then shows only the greeting.
 * An empty chat (theme.welcomeStyle `bubble`, the default since 1.0.50) starts as a conversation: the greeting as the
 * assistant's first message, theme.intro as a second one, the suggested questions as quick replies under them; `hero`
 * keeps the picture (beside the greeting since 1.0.54), the greeting as a heading and the lists with their headings.
 * With `theme.aiNotice` `start` the AI notice is told under the greeting (1.0.56, ai-notice.ts), not on Home: the chat has it.
 * `held`: under the question whether to continue (1.0.54), the greeting only: one start at a time, no list until the
 * visitor chose.
 */
export function welcome(d: HomeDeps, home = false, held = false): HTMLElement {
  const { env } = d;
  const cfg = env.cfg;
  const theme = cfg?.theme;
  const t = env.t;
  const chatStart = !home && theme?.welcomeStyle !== "hero";
  const box = h("div", { class: chatStart ? "ga-welcome ga-start" : "ga-welcome" });
  const full = home || !tabsOn(env);
  const sections = env.vars!.sections;
  const quotes = quotesNow(env);
  // Answers are only quotes now: said first, in the language of the texts shown (the server's text).
  const langs = cfg?.languages;
  const quotesNote = quotes ? (langs?.[env.lang] ?? langs?.[cfg?.mainLocale ?? ""])?.quotesNotice : undefined;
  if (quotesNote) box.appendChild(h("div", { class: "ga-notice", role: "note", html: I.info }, h("span", { class: "ga-notice-text", text: quotesNote })));
  // An announcement (service status, holiday hours…) comes first, so nobody asks about it in vain.
  const notice = full ? noticeCard(env) : null;
  if (notice) box.appendChild(notice);
  // Whether someone from the team answers now (operator hours): the header's person button has its dot, and the start
  // screen the way to a person with its state in words (1.0.55; views/availability.ts), under the greeting.
  const greeting = cfg?.assistant.greeting ?? "";
  const intro = theme?.intro?.trim();
  if (chatStart) box.appendChild(greetingMessage(d, greeting, intro));
  else {
    // A picture beside the greeting (1.0.49, above it until 1.0.53), decorative. One refused at once (a site's rules, a
    // missing file: while the panel opens, before anyone sees the screen) is left out; one that fails later keeps its
    // room on the screen shown, so the greeting and the questions do not move under the visitor's pointer (1.0.55), and
    // is left out when the start screen is drawn again. Long greetings read as a paragraph, so the suggestions stay in view.
    const drawn = performance.now();
    box.appendChild(
      h(
        "div",
        { class: "ga-hello" },
        themeImage(theme?.welcomeImageUrl, d.apiBase, "ga-welcome-img", 56, (img) => (performance.now() - drawn < UNSEEN_MS ? img.remove() : void (img.style.visibility = "hidden"))),
        h("div", { class: "ga-hello-text" }, h("h2", { text: greeting, class: greeting.length > 70 ? "ga-long" : undefined }), intro ? h("p", { class: "ga-intro", text: intro }) : null, home ? "" : startNotice(env)),
      ),
    );
  }
  if (held) return box;
  // Back to the conversation this open left (a closed chat starts afresh): one quiet row under the greeting, in view
  // before the lists, never a list or a button of the start's own.
  const prev = home ? null : d.previous();
  if (prev) {
    const back = h("button", { class: "ga-previous", type: "button", html: I.history }, h("span", { text: t.resumePrevious }));
    back.addEventListener("click", () => d.openPrevious(prev));
    box.appendChild(back);
  }
  // On Home (tabs) after the way into the chat, else under the greeting: read before the questions. With tabs, an empty
  // chat leaves it to Home, as the notice.
  const team = full ? teamRow(env, d.personAsked(), () => d.askPerson()) : null;
  if (team && !home) box.appendChild(team);
  if (home) {
    const last = [...d.chat.messages].reverse().find((m) => m.role !== "notice" && m.content);
    const ask = h(
      "button",
      { class: "ga-ask", type: "button" },
      h("span", { class: "ga-ask-text" }, h("b", { text: last ? t.continueChat : t.askQuestion }), last ? h("span", { text: plainText(last.status === "complete" ? last.content : begun(last.content, true)).slice(0, 120) }) : null),
      h("span", { class: "ga-ask-go", html: I.send }),
    );
    ask.addEventListener("click", () => d.showChat());
    box.appendChild(ask);
    if (team) box.appendChild(team);
    box.appendChild(
      searchForm(t, "", (q) => {
        if (q) d.search(q);
      }),
    );
  }
  // With sections, each list gets a heading ("Frequently asked questions", "Online services").
  const section = (title: string, list: HTMLElement) =>
    sections ? h("div", { class: "ga-section" }, h("h3", { class: "ga-section-title", text: title }), list) : list;
  // While answers are only quotes, only the questions the sources answer that way (none when the server does not say).
  const ready = cfg?.assistant.suggestionsQuotesReady;
  const sugg = (cfg?.assistant.suggestions ?? []).filter((_, i) => !quotes || ready?.[i] === true);
  if (sugg.length) {
    const title = theme?.suggestionsTitle?.trim() || t.faqTitle;
    // As a conversation: quick replies named as a group, without a heading on screen.
    const list = h("div", chatStart ? { class: "ga-suggestions", role: "group", "aria-label": title } : { class: "ga-suggestions" });
    for (const s of sugg) {
      const b = h("button", { class: "ga-suggestion", type: "button" }, h("span", { text: s }));
      if (!chatStart) b.insertAdjacentHTML("beforeend", I.arrow);
      b.addEventListener("click", () => d.chat.send(s));
      list.appendChild(b);
    }
    if (chatStart) scrollSides(list);
    box.appendChild(chatStart ? list : section(title, list));
  }
  const links = full ? linkList(env) : null;
  if (links) box.appendChild(section(theme?.linksTitle?.trim() || sectorTexts(env).linksTitle, links));
  return box;
}

/**
 * The greeting as the assistant's first message (1.0.50), drawn as its answers are, with the picture beside them
 * (theme.messageIconUrl, unless theme.messageAvatar hides it); theme.intro as a second message. It stays above the
 * conversation once a question is asked (ChatView.add). The greeting stays a heading, for screen readers.
 */
function greetingMessage(d: HomeDeps, greeting: string, intro: string | undefined): HTMLElement {
  const theme = d.env.cfg?.theme;
  const msg = h("div", { class: "ga-greet" });
  if (greeting) msg.appendChild(h("div", { class: "ga-content" }, h("h2", { text: greeting })));
  if (intro) msg.appendChild(h("div", { class: "ga-content" }, h("p", { class: "ga-intro", text: intro })));
  const pic =
    theme?.messageAvatar === "hide"
      ? null
      : themeImage(theme?.messageIconUrl, d.apiBase, "ga-msg-icon", 28, (img) => {
          img.closest(".ga-greet")?.classList.remove("ga-with-icon");
          img.remove();
        });
  if (pic && msg.firstChild) {
    msg.classList.add("ga-with-icon");
    msg.appendChild(pic);
  }
  // Under the greeting, and with it above the conversation once a question is asked (1.0.56, theme.aiNotice).
  msg.append(startNotice(d.env));
  return msg;
}

/**
 * A row that scrolls sideways (the suggested questions on a touch screen, 1.0.55): which of its sides hide more, for the
 * fade there (`ga-more-start`, `ga-more-end`). Wrapped (with a mouse) it scrolls nowhere and has neither.
 */
export function scrollSides(row: HTMLElement): void {
  const sync = () => {
    // Right to left, scrollLeft runs from 0 to negative values.
    const x = Math.abs(row.scrollLeft);
    row.classList.toggle("ga-more-start", x > 1);
    row.classList.toggle("ga-more-end", x < row.scrollWidth - row.clientWidth - 1);
  };
  row.addEventListener("scroll", sync, { passive: true });
  // Drawn, and whenever the panel's width changes (a phone turned, the panel widened).
  if (typeof ResizeObserver === "function") new ResizeObserver(sync).observe(row);
}

/** The widget's notice (theme.notice), a link when it has an address; null without one. */
export function noticeCard(env: Env): HTMLElement | null {
  const theme = env.cfg?.theme;
  if (!theme?.notice) return null;
  const url = webUrl(theme.noticeUrl);
  const body = h("span", { class: "ga-notice-text", text: theme.notice });
  const notice = url ? link(env.t, url, "card", { class: "ga-notice" }, body) : h("div", { class: "ga-notice", role: "note" }, body);
  notice.insertAdjacentHTML("afterbegin", I.info);
  // A link keeps its link role (screen readers list it with the other links); the note role goes on a wrapper.
  return url ? h("div", { role: "note" }, notice) : notice;
}

/** The start-screen links (theme.links), or null when there are none. */
export function linkList(env: Env): HTMLElement | null {
  const links = (env.cfg?.theme?.links ?? []).map((l) => ({ ...l, href: webUrl(l.url) })).filter((l) => l.href);
  if (!links.length) return null;
  const list = h("div", { class: "ga-links" });
  for (const l of links) {
    // Absent or unknown: the generic link icon.
    const icon = LINK_ICONS[l.icon ?? "link"] ?? LINK_ICONS.link!;
    const a = link(
      env.t,
      l.href!,
      "card",
      { class: "ga-link-card" },
      h("span", { class: "ga-link-text" }, h("b", { text: l.label }), l.description ? h("span", { text: l.description }) : null),
    );
    a.insertAdjacentHTML("afterbegin", icon);
    list.appendChild(a);
  }
  return list;
}
