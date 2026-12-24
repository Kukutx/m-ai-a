/** The Help tab of the help center: collections, the articles of one, search results; and the article reader. */
import type { HelpArticleSummary, HelpCollection } from "@m-ai-a/protocol";
import { privacyAckVersion, type ApiError } from "../client.js";
import { I, h, link, loading, markdownOptions } from "../dom.js";
import { errorText, formatDate } from "../format.js";
import type { Strings } from "../i18n/types.js";
import { webUrl } from "../links.js";
import { renderMarkdown } from "../markdown.js";
import type { Screen } from "../state.js";

/** A search box for the help articles. */
export function searchForm(t: Strings, value: string, onSearch: (q: string) => void): HTMLFormElement {
  const input = h("input", { class: "ga-search-input", type: "search", value, placeholder: t.searchHelp, "aria-label": t.searchHelp, maxlength: "500", enterkeyhint: "search" });
  const form = h("form", { class: "ga-search", role: "search" }, input);
  form.insertAdjacentHTML("afterbegin", I.search);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    onSearch(input.value.trim());
  });
  // Clearing the box goes back to browsing.
  input.addEventListener("input", () => {
    if (!input.value && value) onSearch("");
  });
  return form;
}

/** What the Help tab shows. `seq` counts loads, so a late answer is dropped (checked on the current state, which may be replaced). */
interface HelpState {
  /** Loaded once per visitor. */
  collections: HelpCollection[] | null;
  collection: HelpCollection | null;
  q: string;
  seq: number;
}

export class HelpView {
  st: HelpState = { collections: null, collection: null, q: "", seq: 0 };
  /** Where Back leaves an article: the Help tab, or the answer that cited it. */
  from: "help" | "chat" = "help";
  /** The article shown last (see article). */
  shown = "";
  /** A search on screen waits for the acknowledgement of the privacy notice (see show). */
  private waiting = false;

  constructor(private readonly s: Screen) {}

  /**
   * The acknowledgement a search waits for was given elsewhere (another tab) (1.0.55): the search goes on here, where it
   * waits. The focus stays where it is.
   */
  resume() {
    if (this.waiting && this.s.nav.view === "help" && this.s.searchAck.el.hidden) void this.show();
  }

  /** Opens the Help tab on a search (empty: its start). */
  open(q: string) {
    this.st = { ...this.st, collection: null, q };
    void this.show();
  }

  /** Another visitor (signed in or out): what was loaded is dropped. */
  reset() {
    this.st = { collections: null, collection: null, q: "", seq: this.st.seq + 1 };
  }

  /** One collection is open, among several, and no search. */
  inCollection(): boolean {
    const st = this.st;
    return !st.q && !!st.collection && (st.collections?.length ?? 0) > 1;
  }

  /** Back inside the Help tab: out of a search, else out of a collection. */
  back() {
    if (this.st.q) this.st.q = "";
    else this.st.collection = null;
    void this.show();
  }

  /** The Help tab: collections, the articles of one, or search results. */
  async show() {
    const { s } = this;
    s.nav.view = "help";
    s.nav.tab = "help";
    const st = this.st;
    const seq = ++st.seq;
    this.waiting = false;
    const list = h("div", { class: "ga-help-list" }, loading());
    const form = searchForm(s.env.t, st.q, (q) => {
      st.q = q;
      void this.show();
    });
    // A search from the box keeps the focus there (1.0.55), drawn again; on a touch screen the view takes it, so the
    // keyboard goes down over the results.
    const root = s.body.getRootNode() as Document | ShadowRoot;
    const at = root.activeElement as HTMLElement | null;
    const typing = at?.classList.contains("ga-search-input") ?? false;
    const within = !!at && (s.body.contains(at) || at.dataset.role === "back");
    s.body.replaceChildren(h("div", { class: "ga-help" }, form, list));
    s.body.scrollTop = 0;
    s.chrome();
    if (typing) {
      if (window.matchMedia?.("(pointer: coarse)")?.matches) s.body.focus({ preventScroll: true });
      else form.querySelector("input")!.focus({ preventScroll: true });
    } else if (within && (!at.isConnected || at.hidden)) {
      // The row pressed is gone, or Back has nothing to go back to: the focus stays in the chat.
      s.body.focus({ preventScroll: true });
    }
    const t = s.env.t;
    const empty = () => h("div", { class: "ga-empty", text: t.noArticles });
    /** The acknowledgement sent with the search. */
    let ack: string | null = null;
    try {
      if (st.q) {
        ack = s.ackVersion();
        const r = await s.client.helpArticles({ q: st.q, ack });
        if (seq !== this.st.seq) return;
        const n = r.items.length;
        list.replaceChildren(...(n ? r.items.map((a) => this.articleRow(a)) : [empty()]));
        // Read out politely, in place of what was said before (1.0.55).
        s.announce(n > 1 ? t.searchCount.replace("{n}", new Intl.NumberFormat(s.env.lang).format(n)) : n ? t.searchOne : t.noArticles);
        return;
      }
      st.collections ??= (await s.client.helpCollections()).items;
      if (seq !== this.st.seq) return;
      s.chrome();
      if (!st.collection && st.collections.length > 1) {
        const t = s.env.t;
        list.replaceChildren(
          ...st.collections.map((c) => {
            const count = c.articleCount === 1 ? t.oneArticle : t.articleCount.replace("{n}", String(c.articleCount));
            const b = h("button", { class: "ga-help-row", type: "button" }, h("span", { class: "ga-help-row-text" }, h("b", { text: c.name }), h("span", { text: count })));
            b.insertAdjacentHTML("beforeend", I.chevron);
            b.addEventListener("click", () => {
              st.collection = c;
              void this.show();
            });
            return b;
          }),
        );
        return;
      }
      const col = st.collection ?? st.collections[0] ?? null;
      if (!col) list.replaceChildren(empty());
      else await this.loadArticles(list, col.id, null, seq, empty);
    } catch (err) {
      if (seq !== this.st.seq) return;
      list.replaceChildren();
      if (st.q && privacyAckVersion(err) !== null) {
        // The widget asks for the acknowledgement of its privacy notice before a search too: the notice here, with its
        // button, under a line that says why (also read out); once given, the search goes on (see App.searchAck).
        list.appendChild(s.searchAck.el);
        s.searchAck.require((err as ApiError).details);
        if (!s.searchAck.el.hidden) {
          const why = s.env.t.privacyAckSearch;
          list.before(h("div", { class: "ga-status", text: why }));
          this.waiting = true;
          return s.announce(why);
        }
        // Given already (in another tab, or a newer notice read meanwhile): searched again, once, with it.
        if (s.ackVersion() !== ack) return void this.show();
      }
      s.banner(errorText(s.env.t, err));
    }
  }

  private async loadArticles(list: HTMLElement, collection: string, cursor: string | null, seq: number, empty: () => HTMLElement) {
    const { s } = this;
    const page = await s.client.helpArticles({ collection, cursor });
    if (seq !== this.st.seq) return;
    if (!cursor) list.replaceChildren();
    const old = list.querySelector<HTMLElement>(".ga-more");
    const had = !!old && (old.getRootNode() as Document | ShadowRoot).activeElement === old;
    old?.remove();
    if (!page.items.length && !cursor) list.appendChild(empty());
    const rows = page.items.map((a) => this.articleRow(a));
    list.append(...rows);
    // From «Show more», gone now, the focus goes to the first article it brought.
    if (had) (rows[0] ?? s.body).focus();
    if (page.nextCursor) {
      const next = page.nextCursor;
      const more = h("button", { class: "ga-link-btn ga-more", type: "button", text: s.env.t.showMore });
      more.addEventListener("click", () => {
        if (more.getAttribute("aria-busy")) return;
        more.setAttribute("aria-busy", "true");
        void this.loadArticles(list, collection, next, seq, empty).catch((err) => {
          if (seq !== this.st.seq) return; // superseded
          more.removeAttribute("aria-busy");
          s.banner(errorText(s.env.t, err));
        });
      });
      list.appendChild(more);
    }
  }

  private articleRow(a: HelpArticleSummary): HTMLElement {
    const b = h("button", { class: "ga-help-row", type: "button" }, h("span", { class: "ga-help-row-text" }, h("b", { text: a.title }), a.snippet ? h("span", { class: "ga-help-snippet", text: a.snippet }) : null));
    b.insertAdjacentHTML("beforeend", I.chevron);
    b.addEventListener("click", () => void this.article(a.id, "help"));
    return b;
  }

  /** One article, from the Help tab or from a source of an answer (`from`: where Back goes); `focus`: its title takes it. */
  async article(id: string, from: "help" | "chat", focus = true) {
    const { s } = this;
    s.nav.view = "article";
    this.from = from;
    this.shown = id;
    const seq = ++this.st.seq;
    s.body.replaceChildren(loading());
    s.body.scrollTop = 0;
    s.chrome();
    const t = s.env.t;
    try {
      const a = await s.client.helpArticle(id);
      if (seq !== this.st.seq || s.nav.view !== "article") return;
      const date = a.date ? formatDate(s.env.lang, a.date) : null;
      const art = h(
        "article",
        { class: "ga-article" },
        h("h2", { text: a.title }),
        date ? h("div", { class: "ga-article-date", text: date }) : null,
        h("div", { class: "ga-content" }, renderMarkdown(a.content, markdownOptions(t))),
      );
      const url = webUrl(a.url);
      if (url) art.appendChild(link(t, url, "card", { class: "ga-link-card" }, h("span", { class: "ga-link-text" }, h("b", { text: t.openOriginal }))));
      const ask = h("button", { class: "ga-btn ga-btn-primary", type: "button", text: t.askQuestion });
      ask.addEventListener("click", () => s.newChat());
      art.appendChild(h("div", { class: "ga-article-ask" }, h("span", { text: t.stillNeedHelp }), ask));
      s.body.replaceChildren(art);
      art.querySelector("h2")?.setAttribute("tabindex", "-1");
      if (focus) art.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    } catch (err) {
      if (seq !== this.st.seq) return;
      const again = h("button", { class: "ga-btn ga-end-btn", type: "button", text: s.env.t.retry });
      again.addEventListener("click", () => void this.article(id, from));
      s.body.replaceChildren(h("div", { class: "ga-end" }, again));
      s.banner(errorText(s.env.t, err));
      if (focus) again.focus();
    }
  }
}
