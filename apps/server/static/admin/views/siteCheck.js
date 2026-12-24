// ------------------------------------------------------------------ a site looked at before it is added
import { plural, tx } from "../lib/i18n.js";
import { address, api, busy, errorNotice, fmtNumber, h, present } from "../lib/ui.js";
import { check } from "../lib/form.js";
import { sentences } from "../lib/readiness.js";
import { problemLines } from "./syncProblem.js";

const LABELS = () => ({ website: tx("Check the site"), sitemap: tx("Check the list"), url: tx("Check the page") });
/** The most pages a source reads (the server's SOURCE_MAX_PAGES). */
const MOST = 5000;
/** An address that lists a site's pages, not one of them. */
const isList = (url) => {
  try {
    return /\.xml(\.gz)?$|\/llms(-full)?\.txt$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

/**
 * Under the address of a site to add: what a sync of it would meet, asked for with a button, and its folders to leave
 * out from the start. `type`, `url` and `maxPages` are the form's own controls. What it found goes when the address or
 * the type changes: it was about another one.
 */
export function siteCheck({ type, url, maxPages }) {
  const button = h("button", { class: "btn small", type: "button" });
  const hint = h("span", { class: "muted small", text: tx("Says how many pages can be read, before you add it. It takes up to a minute.") });
  const out = h("div", { class: "sc-out", "aria-live": "polite" });
  const el = h("div", { class: "sc" }, h("div", { class: "sc-ask" }, button, hint), out);
  /** Counts the checks: one whose address changed meanwhile says nothing any more. */
  let turn = 0;
  let boxes = [];
  /** Compares what was found with Max pages. */
  let limit = () => {};
  const clear = () => {
    turn++;
    boxes = [];
    limit = () => {};
    out.replaceChildren();
  };
  const ticked = () => boxes.filter(({ box }) => box.checked).map(({ section }) => section);

  button.addEventListener("click", () =>
    busy(button, async () => {
      if (!url.reportValidity()) return;
      clear();
      const mine = turn;
      const asked = type.value;
      if (asked !== "sitemap" && isList(url.value.trim())) return void out.append(otherType());
      out.append(h("p", { class: "muted small", text: tx("Looking at the site: it can take up to a minute…") }));
      try {
        const found = await api("POST", "/sources/check-address", { type: asked, url: url.value.trim() });
        if (mine === turn) show(found, asked);
      } catch (err) {
        if (mine === turn) out.replaceChildren(errorNotice(err));
      }
    }),
  );
  url.addEventListener("input", clear);
  maxPages.addEventListener("input", () => limit());

  /** A sitemap's address under another type: that type reads it. */
  const otherType = () =>
    h(
      "div",
      { class: "notice warn" },
      h("div", { text: tx("This address lists the pages of a site, it is not one of them: its type is “Sitemap or llms.txt”.") }),
      h("button", {
        class: "btn small",
        type: "button",
        text: tx("Choose that type"),
        onclick: () => {
          type.value = "sitemap";
          type.dispatchEvent(new Event("change", { bubbles: true }));
          button.focus();
          button.click();
        },
      }),
    );

  function show(r, asked) {
    // The form takes the address the site leads to: that is the one to read, and what follows is about it.
    if (r.landed) url.value = r.landed;
    const moved = r.landed ? h("p", { class: "small" }, tx("This address leads to another one, now in the field:"), " ", address(r.landed)) : null;
    const stops = r.problems.map((p) => h("div", { class: "notice warn" }, problemLines(p, asked, { checking: true }) ?? tx("The site cannot be read.")));
    if (stops.length) return void out.replaceChildren(...present(moved, ...stops));
    if (asked === "url") return void out.replaceChildren(...present(moved, h("div", { class: "notice", text: tx("The page can be read.") })));

    const n = fmtNumber(r.pages);
    const pages = r.more
      ? plural(r.pages, tx("At least 1 page found."), tx("At least {0} pages found.", n))
      : plural(r.pages, tx("1 page found."), tx("{0} pages found.", n));
    const single = asked === "website" && r.pages <= 1;
    // What stays out whatever is chosen, of the pages looked at or found.
    const { looked } = r;
    const some = (count, one, many) => (count ? h("li", { text: plural(count, one, many) }) : null);
    const without = present(
      some(r.closed, tx("1 page is closed by the site to automatic programs (robots.txt): it stays out."), tx("{0} pages are closed by the site to automatic programs (robots.txt): they stay out.", fmtNumber(r.closed))),
      some(
        looked.javascript,
        tx("Of the {0} pages looked at, 1 shows its content only with JavaScript: such pages stay out.", fmtNumber(looked.pages)),
        tx("Of the {0} pages looked at, {1} show their content only with JavaScript: such pages stay out.", fmtNumber(looked.pages), fmtNumber(looked.javascript)),
      ),
      some(
        looked.noindex,
        tx("Of the {0} pages looked at, 1 asks not to be used (noindex): such pages stay out.", fmtNumber(looked.pages)),
        tx("Of the {0} pages looked at, {1} ask not to be used (noindex): such pages stay out.", fmtNumber(looked.pages), fmtNumber(looked.noindex)),
      ),
    );
    boxes = r.sections.map((section) => ({ section, box: h("input", { type: "checkbox", value: section.folder }) }));
    /**
     * How many pages would be read once the folders ticked are taken off: within the limit, or more, with the way out.
     * Both stand in one place, as tall as the taller one, and one of them is shown: a tick moves nothing under it.
     */
    const within = h("div", { class: "notice sc-within", tabindex: "-1" });
    const over = h("div", { class: "notice warn" });
    const reads = h("div", { class: "sc-limit", hidden: true }, within);
    limit = () => {
      const left = Math.max(0, r.pages - ticked().reduce((sum, s) => sum + s.pages, 0));
      const max = Number(maxPages.value) || 0;
      const tooMany = left > max;
      const figures = [fmtNumber(left), fmtNumber(max)];
      // Never less tall than it was.
      if (reads.offsetHeight) reads.style.minHeight = `${reads.offsetHeight}px`;
      within.textContent = tooMany
        ? ""
        : r.more
          ? tx("At least {0} pages will be read: the limit is {1} (Max pages).", ...figures)
          : plural(left, tx("About 1 page will be read, within the limit of {0} (Max pages).", figures[1]), tx("About {0} pages will be read, within the limit of {1} (Max pages).", ...figures));
      if (tooMany) {
        const wanted = Math.min(MOST, Math.ceil(left / 100) * 100);
        over.replaceChildren(
          ...present(
            h("div", {
              text: boxes.length
                ? tx("{0} pages are more than the {1} this source may read (Max pages): the others would be missing from the answers. Tick the folders the answers do not need, or raise the limit.", ...figures)
                : tx("{0} pages are more than the {1} this source may read (Max pages): the others would be missing from the answers.", ...figures),
            }),
            wanted > max
              ? h("button", {
                  class: "btn small",
                  type: "button",
                  text: tx("Read up to {0} pages", fmtNumber(wanted)),
                  onclick: () => {
                    maxPages.value = String(wanted);
                    limit();
                    within.focus({ preventScroll: true });
                  },
                })
              : null,
          ),
        );
        if (!over.isConnected) reads.append(over);
        reads.hidden = false;
      }
      // Few pages and nothing to choose: the number found says it all.
      if (boxes.length) reads.hidden = false;
      within.classList.toggle("sc-off", tooMany);
      over.classList.toggle("sc-off", !tooMany);
    };
    for (const { box } of boxes) box.addEventListener("change", limit);
    limit();
    out.replaceChildren(
      ...present(
        moved,
        h(
          "div",
          { class: `notice${single ? " warn" : ""}` },
          h("strong", { text: pages }),
          single ? h("div", { class: "small", text: tx("The start page leads to no other page. If the site has a sitemap, choose “Sitemap or llms.txt” as the type and enter its address.") }) : null,
          without.length ? h("ul", { class: "small" }, without) : null,
        ),
        reads,
        boxes.length
          ? h(
              "fieldset",
              { class: "box sc-folders" },
              h("legend", { text: tx("Folders to leave out") }),
              h("p", {
                class: "muted small",
                text: sentences(
                  plural(boxes.length, tx("1 folder found."), tx("{0} folders found.", fmtNumber(boxes.length))),
                  tx("Tick what the answers do not need. One that is not here, such as one year of the news ({0}), can be typed later under Documents.", tx("/news/2019/")),
                ),
              }),
              h("div", { class: "sc-list" }, boxes.map(({ section, box }) => check(box, h("span", {}, h("span", { class: "sp-folder", text: section.folder }), " ", h("span", { class: "muted small", text: plural(section.pages, tx("1 page"), tx("{0} pages", fmtNumber(section.pages))) }))))),
            )
          : null,
      ),
    );
  }

  return {
    el,
    /** For the type chosen: hidden for what is no site. */
    showType() {
      const label = LABELS()[type.value];
      el.hidden = !label;
      if (label) button.textContent = label;
      clear();
    },
    /** The folders ticked, for the new source. */
    folders: () => ticked().map((s) => s.folder),
  };
}
