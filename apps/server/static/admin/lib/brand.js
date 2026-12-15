// Console brand: the organization's name, subtitle, logo, accent colour and support contact, set
// under Settings. Applies the accent colours, the tab icon and the tab title; ui.js draws the rest.
// The last brand is cached so theme.js can apply it before the page paints (no flash of the default).
import { tx } from "./i18n.js";
import { accentVars } from "./themeVars.js";
import { ACCENT_COLORS, contrast, mix, THEME_ATTRIBUTE, themeColors, themeOf } from "./tokens.js";

export const PRODUCT_NAME = "m-ai-a";
export const LOGO_MAX_BYTES = 200 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const CACHE_KEY = "m-ai-a-admin-brand";
const DEFAULT_ICON = "./icon.svg";
const EMPTY = { name: null, subtitle: null, logo: null, accentColor: null, supportContact: null, page: null };
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** A logo address on this server, such as the sign-in page's `logoUrl`. */
const LOGO_PATH = /^\/(?!\/)[\w\-./?=&%~]*$/;
const HEX = /^#[0-9a-f]{6}$/;
/** An image of the sign-in page: an address on this server (the server checks it the same way). */
const PAGE_IMAGE = /^\/(?![/\\])[\w\-./%~@+]*(?:\?[\w\-./%~@+=&]*)?$/;
const PAGE_TEXTS = { title: 80, text: 200, logoName: 60, serviceText: 120, poweredByName: 60 };
const PAGE_IMAGES = ["logo", "mascot", "background", "serviceLogo", "poweredByLogo"];

/** The installation's sign-in page (GET /auth/brand `page`): only known fields of the right shape; null when nothing is set. */
function cleanPage(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const [k, max] of Object.entries(PAGE_TEXTS)) if (typeof p[k] === "string" && p[k].trim() && p[k].length <= max) out[k] = p[k].trim();
  for (const k of PAGE_IMAGES) if (typeof p[k] === "string" && PAGE_IMAGE.test(p[k]) && !/(^|\/)\.\.(\/|$|\?)/.test(p[k]) && !/%(?:2e|2f|5c)/i.test(p[k])) out[k] = p[k];
  return Object.keys(out).length ? out : null;
}

/** Only the known fields, each of the right shape (a cached copy may be old or edited). */
export function cleanBrand(b) {
  const text = (v, max) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
  const color = typeof b?.accentColor === "string" ? b.accentColor.trim().toLowerCase() : "";
  return {
    name: text(b?.name, 60),
    subtitle: text(b?.subtitle, 60),
    // The sign-in page gets the logo's address (`logoUrl`); signed in, the image itself.
    logo: typeof b?.logoUrl === "string" && LOGO_PATH.test(b.logoUrl) ? b.logoUrl : typeof b?.logo === "string" && LOGO.test(b.logo) ? b.logo : null,
    accentColor: HEX.test(color) ? color : null,
    supportContact: text(b?.supportContact, 120),
    page: cleanPage(b?.page),
  };
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
    return c && typeof c === "object" ? c : {};
  } catch {
    return {};
  }
}

let current = { ...EMPTY };
let page = null;

export const currentBrand = () => current;
export const brandName = () => current.name || PRODUCT_NAME;
/** The brand name as a short identifier (lower case, dashes), e.g. for keys in example configurations. */
export const brandSlug = () =>
  brandName().normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "assistant";

let count = "";

/** Sets the browser tab title: "page · brand name", after the count of waiting visitors if any ("(2) …"). */
export function pageTitle(title) {
  page = title;
  document.title = `${count}${tx("{0} · {1}", title, brandName())}`;
}

/** A number shown before the tab title, such as the visitors waiting; empty or 0 removes it. */
export function titleCount(n) {
  count = n ? `(${n}) ` : "";
  if (page) pageTitle(page);
}

/**
 * Uses a brand and remembers it for the next visit. `slot` is "signin" (the sign-in page) or
 * "console" (signed in); they differ when several organizations share one installation.
 */
export function useBrand(b, slot) {
  current = cleanBrand(b);
  const css = rememberBrand(current, slot);
  let style = document.getElementById("brand-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "brand-style";
    document.head.append(style);
  }
  style.textContent = css;
  const link = document.querySelector("link[rel=icon]");
  if (link) {
    link.href = current.logo ?? DEFAULT_ICON;
    // An address has no type in it: the browser reads it from the image.
    const type = !current.logo ? "image/svg+xml" : current.logo.startsWith("data:") ? current.logo.slice(5, current.logo.indexOf(";")) : null;
    if (type) link.type = type;
    else link.removeAttribute("type");
  }
  if (page) pageTitle(page);
}

/** Keeps a brand for the next visit without using it now; returns its CSS. */
export function rememberBrand(b, slot) {
  const brand = cleanBrand(b);
  const css = brandCss(brand.accentColor);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), [slot]: { brand, css } }));
  } catch {}
  return css;
}

/** The brand last used in `slot`, for drawing a page before the server answers; null if none. */
export function cachedBrand(slot) {
  const entry = readCache()[slot];
  return entry?.brand ? cleanBrand(entry.brand) : null;
}

/** An https page, an e-mail address or a mailto: link in the support contact, as a link target; null for plain text. */
export function contactHref(text) {
  if (!text) return null;
  if (/^https:\/\/\S+$/i.test(text)) return text;
  if (/^mailto:[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+$/i.test(text)) return text;
  if (/^[^\s@/:?#]+@[^\s@/?#]+\.[^\s@/?#]+$/.test(text)) return `mailto:${text}`;
  return null;
}

// ------------------------------------------------------------------ colours
// An organisation's colour replaces the theme's accent by the theme's own rules (gradient or flat, tints, contrast),
// worked out with the tokens' functions (lib/tokens.js, generated) in admin.css's variable names (lib/themeVars.js).

/** The installation's theme, as the server wrote it on <html> (absent: the default). */
export const currentTheme = () => themeOf(document.documentElement.getAttribute(THEME_ATTRIBUTE));

/** The variables an organisation's colour sets in one theme, light and dark. */
export function accentTokens(hex, theme = currentTheme()) {
  const vars = (scheme) => accentVars(themeColors(themeOf(theme), scheme, hex), ACCENT_COLORS);
  return { light: vars("light"), dark: vars("dark") };
}

/**
 * The nearest darker shade of the colour (same hue) that white text reaches `min`:1 on (WCAG AA), the colour itself
 * when it already does: for a brand colour that should carry white text, where the widget would write dark text.
 */
export function shadeForWhite(color, min = 4.5) {
  for (let w = 1; w > 0; w -= 0.02) {
    const c = mix(color, "#000000", w);
    if (contrast(c, "#ffffff") >= min) return c;
  }
  return "#000000";
}

/**
 * CSS that sets an organisation's colour over the theme (themes.css), light and dark; empty for no colour. It comes
 * after themes.css with the same weight, so it wins.
 */
export function brandCss(hex, theme = currentTheme()) {
  if (!hex || !HEX.test(hex)) return "";
  const t = accentTokens(hex, theme);
  const block = (o) => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(";");
  return `:root{${block(t.light)}}\n:root[data-theme="dark"]{${block(t.dark)}}\n@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${block(t.dark)}}}`;
}

/**
 * How readable the colour is as chosen, in the light theme: on the page and card, and under the text of buttons.
 * The console still draws a readable shade of it (accentTokens); these say when that shade differs much.
 */
export function accentContrast(hex, theme = currentTheme()) {
  const c = themeColors(themeOf(theme), "light", hex);
  return {
    page: Math.min(contrast(hex, c.background), contrast(hex, c.card)),
    text: contrast(hex, c["primary-foreground"]),
  };
}

/** Whether the console is showing its dark theme now. */
export const darkTheme = () =>
  document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
