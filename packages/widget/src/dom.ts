/** DOM helpers, links that open like the site's own, and the chat UI's icons (static strings, safe for innerHTML). */
import { fileKind, fileSize } from "./format.js";
import type { Strings } from "./i18n/types.js";
import { opensNewTab } from "./links.js";
import type { RenderOptions } from "./markdown.js";
import { safeImageUrl } from "./shared.js";
import { CHECK, h, svg } from "./element.js";

export { h } from "./element.js";
// Shapes drawn at more than one size.
const P = {
  check: CHECK,
  cross: '<path d="M18 6L6 18M6 6l12 12"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  page: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5',
};
/** Icons. */
export const I = {
  send: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  toLatest: svg('<path d="M12 5v14M5 12l7 7 7-7"/>'),
  stop: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>',
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  compose: svg('<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.4 3.6a2 2 0 0 1 2.9 2.9L12 15.8 8 17l1.2-4z"/>'),
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9v11.5h13V9"/>', 20),
  chat: svg('<path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L3.5 21l1.4-4.8A8.5 8.5 0 1 1 21 12z"/>', 20),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.8-.9 1.4v.5M12 16.8h.01"/>', 20),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>', 16),
  file: svg(`${P.page}"/>`),
  chevron: svg('<path d="M9 6l6 6-6 6"/>', 16, "ga-dir"),
  more: svg('<circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/>', 20),
  history: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'),
  keep: svg('<path d="M6 3h12v18l-6-4-6 4z"/>'),
  back: svg('<path d="M15 18l-6-6 6-6"/>'),
  close: svg(P.cross),
  expand: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
  collapse: svg('<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>'),
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 16),
  check: svg(P.check, 16),
  /** The chosen item of a group in the menu (the language). */
  selected: svg(P.check),
  up: svg('<path d="M7 10v12M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.4 22H7V10l4-8a3 3 0 0 1 4 3.9z"/>', 16),
  down: svg('<path d="M17 14V2M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 5.6 2H17v12l-4 8a3 3 0 0 1-4-3.9z"/>', 16),
  trash: svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>', 16),
  /** Download the conversation (1.0.55). */
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 16),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>', 16, "ga-dir"),
  external: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 16),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', 18),
  pause: svg('<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>', 20),
  person: svg(P.person),
  /** A headset: a person on the team (the header's button to ask for one); a lone figure reads as a personal area. */
  headset: svg('<path d="M4 13a8 8 0 0 1 16 0"/><path d="M4 13h2.5A1.5 1.5 0 0 1 8 14.5v3A1.5 1.5 0 0 1 6.5 19h-1A1.5 1.5 0 0 1 4 17.5zM20 13h-2.5a1.5 1.5 0 0 0-1.5 1.5v3a1.5 1.5 0 0 0 1.5 1.5h1a1.5 1.5 0 0 0 1.5-1.5z"/><path d="M20 17.5v.5a3 3 0 0 1-3 3h-4"/>'),
  tool: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>', 13),
  ok: svg(P.check, 13),
  x: svg(P.cross, 13),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
};

/** Icons a start-screen link can show (theme.links[].icon). */
export const LINK_ICONS: Record<string, string> = {
  link: svg('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>', 20),
  doc: svg(`${P.page}M9 13h6M9 17h6"/>`, 20),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', 20),
  user: svg(P.person, 20),
  alert: svg('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>', 20),
  phone: svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>', 20),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>', 20),
  pin: svg('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>', 20),
};

/** Theme images that could not be loaded on this page (its CSP blocks them, removed from their site): unset from then on. */
const broken = new Set<string>();

/**
 * A decorative image of the theme (1.0.49: the header's, beside answers, on the start screen) at an address the widget
 * may show, as the button's icon; null when unset, not such an address, or one that already failed here. It keeps the
 * size it is given while it loads. One that cannot be loaded calls `onFail`, and counts as unset afterwards.
 * An SVG made to take the site's colour is shown in the widget's accent (see `inAccent`); `data-src` keeps its address.
 * Only files on the assistant's server or on the page's own site are read for that: elsewhere a plain logo on a host
 * that refuses cross-origin reads would cost every page view a refused request and a console error.
 */
export function themeImage(url: string | null | undefined, apiBase: string, cls: string, size: number, onFail: (img: HTMLImageElement) => void): HTMLImageElement | null {
  const src = safeImageUrl(url, apiBase);
  if (!src || broken.has(src)) return null;
  const img = h("img", { class: cls, alt: "" });
  img.width = img.height = size;
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.dataset.src = src;
  const failed = () => {
    // A picture already replaced (a redrawn header) is out of sight: its failure leaves the one shown in place.
    if (!img.isConnected) return;
    broken.add(src);
    onFail(img);
  };
  img.onerror = failed;
  if (dataRefused || !tintable(src, apiBase)) img.src = src;
  else
    void inAccent(img, src)
      .catch(() => null)
      .then((coloured) => {
        if (broken.has(src)) return;
        if (!coloured) img.src = src;
        else {
          // A page whose rules refuse data: images shows the file as it is, and the next ones are not tried.
          img.onerror = () => {
            dataRefused = true;
            img.onerror = failed;
            img.classList.remove("ga-in-accent");
            img.src = src;
          };
          // Marked, so it can be drawn again when the colour changes (retint).
          img.classList.add("ga-in-accent");
          img.src = coloured;
        }
      });
  return img;
}

/** An SVG on the assistant's server or on the page's own site, the hosts the widget may read it from. */
function tintable(src: string, apiBase: string): boolean {
  const url = new URL(src);
  if (!/\.svg$/i.test(url.pathname)) return false;
  try {
    return url.origin === new URL(apiBase, location.href).origin || url.origin === location.origin;
  } catch {
    return false;
  }
}

/** Set once the page refuses a data: image: every picture is then shown as its file. */
let dataRefused = false;

/** The text of each SVG read once on this page (null: not readable, not an SVG, or not made to take a colour). */
const svgs = new Map<string, Promise<string | null>>();

/** What an SVG reads to take the site's colour: the M-AI-A mark's files ("colori-comune") and the widget's own name. */
const COLOUR_VARS = ["--maia-colore", "--ga-accent"];
const READS_COLOUR = /var\(\s*--(?:maia-colore|ga-accent)\s*[,)]/;
const MAX_SVG = 300_000;

function readSvg(src: string): Promise<string | null> {
  let text = svgs.get(src);
  if (!text) {
    text = fetch(src, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" })
      .then(async (r) => {
        if (!r.ok || !/svg/i.test(r.headers.get("content-type") ?? "") || Number(r.headers.get("content-length")) > MAX_SVG) return null;
        const body = await r.text();
        return body.length <= MAX_SVG && READS_COLOUR.test(body) ? body : null;
      })
      .catch(() => null);
    svgs.set(src, text);
  }
  return text;
}

/**
 * The SVG at `src` in the widget's accent, as a data: address, when it is made to take a colour (its styles read
 * `--maia-colore` or `--ga-accent`); null otherwise, and when its host does not allow cross-origin reads. An `<img>`
 * keeps the page's CSS variables out, so the colour is written on the file's own root element; as an image it still
 * runs no script and loads nothing else. A file that does not read them keeps its own colours.
 */
async function inAccent(img: HTMLImageElement, src: string): Promise<string | null> {
  const text = await readSvg(src);
  if (!text || !img.isConnected) return null;
  const accent = markColour(img);
  // A colour and nothing else: it goes into the file's style attribute.
  if (!/^[#\w\s(),.%/+-]{3,80}$/.test(accent)) return null;
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.getElementsByTagName("parsererror").length) return null;
  const own = root.getAttribute("style")?.trim();
  root.setAttribute("style", `${own ? `${own.replace(/;$/, "")};` : ""}${COLOUR_VARS.map((v) => `${v}:${accent}`).join(";")}`);
  img.dataset.accent = accent;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(doc))}`;
}

/** `--ga-mark-colour` where the styles set it (a header in the accent), else the accent. */
function markColour(img: HTMLImageElement): string {
  const style = getComputedStyle(img);
  return style.getPropertyValue("--ga-mark-colour").trim() || style.getPropertyValue("--ga-accent").trim();
}

/**
 * Draws again, in the widget's accent of now, the pictures drawn in an earlier one: an accent read from the site
 * ("auto") or set by the host page can change after they are drawn (opening, the system's dark mode).
 */
export function retint(root: ParentNode) {
  root.querySelectorAll<HTMLImageElement>("img.ga-in-accent").forEach((img) => {
    const src = img.dataset.src;
    if (!src || markColour(img) === img.dataset.accent) return;
    void inAccent(img, src)
      .catch(() => null)
      .then((coloured) => {
        if (coloured && img.classList.contains("ga-in-accent")) img.src = coloured;
      });
  });
}

/** The three animated dots of a status line. */
export const DOTS = "<i></i><i></i><i></i>";

/** A view's loading indicator. */
export const loading = (): HTMLElement => h("div", { class: "ga-status ga-loading" }, h("span", { class: "ga-dots", html: DOTS }));

/**
 * How much the host page enlarges the chat with CSS `zoom` (1 also where the browser does not say). Boxes measured on
 * screen (getBoundingClientRect, the window) are in the page's pixels: divided by it they are in the chat's own.
 */
export const zoomOf = (el: Element): number => (el as { currentCSSZoom?: number }).currentCSSZoom || 1;

/** How far `el` starts below the top of the box `b`, as a scroll position of `b`. */
export const topIn = (b: Element, el: Element): number => (el.getBoundingClientRect().top - b.getBoundingClientRect().top) / zoomOf(b) + b.scrollTop;

/** Puts a box at `top` at once, not with the conversation's smooth scrolling. */
export function scrollAt(b: HTMLElement, top: number) {
  // scrollTop with the style, not scrollTo({ behavior: "instant" }): browsers before 2023 refuse that value with a TypeError.
  const smooth = b.style.scrollBehavior;
  b.style.scrollBehavior = "auto";
  b.scrollTop = top;
  b.style.scrollBehavior = smooth;
}

/**
 * Makes `old` read as `now`, leaving in place every part that did not change, also the start of a text that grew (1.0.58): a
 * selection in an answer still being written stays. Takes `now`'s parts.
 */
export function patch(old: Element, now: Element) {
  const had = [...old.childNodes];
  const next = [...now.childNodes];
  next.forEach((n, i) => {
    const o = had[i];
    if (!o) old.append(n);
    else if (o.isEqualNode(n)) return;
    else if (o instanceof Text && n instanceof Text) {
      let same = 0;
      while (same < o.length && o.data[same] === n.data[same]) same++;
      o.replaceData(same, o.length - same, n.data.slice(same));
    }
    else if (o instanceof Element && n instanceof Element && o.cloneNode().isEqualNode(n.cloneNode())) patch(o, n);
    else o.replaceWith(n);
  });
  for (const o of had.slice(next.length)) o.remove();
}

/** A button's name, also shown as its tooltip. */
export function label(b: HTMLElement, text: string) {
  b.setAttribute("aria-label", text);
  b.title = text;
}

type LinkKind = "inline" | "card" | "plain";

/**
 * A link that opens like the site's own links: same site in this tab (a chevron on cards),
 * another site in a new tab, with an icon and a hidden "opens in a new tab".
 */
export function link(t: Strings, href: string, kind: LinkKind, props: Record<string, string | undefined>, ...children: (Node | string | null)[]): HTMLAnchorElement {
  const a = h("a", { ...props, href }, ...children);
  finishLink(t, a, kind);
  return a;
}

function finishLink(t: Strings, a: HTMLAnchorElement, kind: LinkKind) {
  const external = opensNewTab(a.href);
  if (external) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  } else {
    a.removeAttribute("target");
    a.removeAttribute("rel");
  }
  if (kind === "card") a.insertAdjacentHTML("beforeend", external ? I.external : I.chevron);
  if (external) {
    const label = a.getAttribute("aria-label");
    if (label) a.setAttribute("aria-label", `${label} ${t.newTab}`);
    else a.append(h("span", { class: "ga-sr", text: ` ${t.newTab}` }));
    // In text the icon comes last: Firefox may wrap after it, and hidden words after it would put a piece of the link on the next line.
    if (kind === "inline") {
      a.insertAdjacentHTML("beforeend", I.external);
      keepIconWithWord(a);
    }
  }
}

/** The longest last word held with a link's icon (keepIconWithWord); of a longer one only its last letter is. */
const HELD_MAX = 16;

/**
 * The icon after a link in text never goes onto a line of its own (XC-16): the link's last word, the hidden words and the
 * icon are held together in one span that does not wrap. In an address shown as the link's text the last word is its
 * last part (after «/», «.» and the like), and of a word longer than HELD_MAX only the last letter is held, so what
 * cannot fit a narrow line still wraps. A last part that is not plain text (a bold word) is held whole.
 */
function keepIconWithWord(a: HTMLAnchorElement) {
  const icon = a.lastElementChild;
  const hidden = icon?.previousSibling instanceof HTMLElement && icon.previousSibling.classList.contains("ga-sr") ? icon.previousSibling : null;
  let last = (hidden ?? icon)?.previousSibling ?? null;
  if (!icon || !last) return;
  const end = h("span", { class: "ga-link-end" });
  if (last.nodeType === Node.TEXT_NODE) {
    const text = last.textContent ?? "";
    let cut = text.search(/[^\s/.?&=#_-]*[/.?&=#_-]*\s*$/);
    if (text.length - cut > HELD_MAX) cut = text.search(/\S\p{M}*\s*$/u);
    if (cut < 0 || !text.slice(cut).trim()) return;
    if (cut > 0) last = (last as Text).splitText(cut);
  }
  a.insertBefore(end, last);
  end.append(last, ...(hidden ? [hidden] : []), icon);
}

/** Options for answers rendered as Markdown. */
export function markdownOptions(t: Strings, extra: RenderOptions = {}): RenderOptions {
  return { ...extra, link: (a) => finishLink(t, a, "inline"), labels: { table: t.tableLabel, code: t.codeLabel }, cellLabels: true };
}

/** Icon, name and "PDF · 240 KB" of a file. */
export function fileLabel(name: string | null, size: number | undefined): HTMLElement {
  const meta = [fileKind(name), size ? fileSize(size) : ""].filter(Boolean).join(" · ");
  return h("span", { class: "ga-file-label" }, h("span", { class: "ga-file-icon", html: I.file }), h("span", { class: "ga-file-text" }, h("b", { text: name || "file" }), meta ? h("small", { text: meta }) : null));
}
