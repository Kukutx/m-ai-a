// The installation's frame (1.0.55): a band on top, the page in a box on a background picture, a footer, around the
// signed-in console while the frame is on (GET /v1/admin/me: `brand.frame`); never on the sign-in page. Its look is the
// shared stylesheet frame.css (from @m-ai-a/tokens, the new console's too); this file sets <html data-console-frame>
// and its variables, and draws the band and the footer around the console's box (.layout).
import { tx } from "./i18n.js";

const FRAME_ATTRIBUTE = "data-console-frame";
const HEX = /^#[0-9a-f]{6}$/;
const IMAGE = /^\/auth\/frame\/[a-z0-9-]+\?v=[\w-]+$/;
const TEXT_MAX = { bandLogoName: 60, bandLogo2Name: 60, footerText: 120, footerLogoName: 60, legalName: 200 };

/** Only the known fields, each of the right shape (a cached copy may be old or edited); null when off or unknown. */
export function cleanFrame(f) {
  if (!f || typeof f !== "object" || f.enabled !== true) return null;
  const text = (k) => (typeof f[k] === "string" && f[k].trim() && f[k].length <= TEXT_MAX[k] ? f[k].trim() : null);
  const image = (k) => (typeof f[k] === "string" && IMAGE.test(f[k]) ? f[k] : null);
  const color = typeof f.bandColor === "string" ? f.bandColor.trim().toLowerCase() : "";
  const width = Number.isInteger(f.backgroundWidth) && f.backgroundWidth >= 40 && f.backgroundWidth <= 4000 ? f.backgroundWidth : null;
  const out = {
    enabled: true,
    bandColor: HEX.test(color) ? color : null,
    background: image("background"),
    backgroundDark: image("backgroundDark"),
    backgroundWidth: width,
    bandLogo: image("bandLogo"),
    bandLogoName: text("bandLogoName"),
    bandLogo2: image("bandLogo2"),
    bandLogo2Name: text("bandLogo2Name"),
    footerText: text("footerText"),
    footerLogo: image("footerLogo"),
    footerLogoName: text("footerLogoName"),
    legalName: text("legalName"),
  };
  // A logo is shown only with its name, read out in its place.
  for (const k of ["bandLogo", "bandLogo2", "footerLogo"]) if (!out[`${k}Name`]) out[k] = null;
  return out;
}

/** Sets the frame's attribute and variables on <html> (`frame` from cleanFrame), or takes them away. */
export function applyFrame(frame) {
  const root = document.documentElement;
  const vars = ["--cf-band-color", "--cf-band-color-fg", "--cf-picture", "--cf-picture-dark", "--cf-picture-w"];
  for (const v of vars) root.style.removeProperty(v);
  if (!frame) {
    root.removeAttribute(FRAME_ATTRIBUTE);
    return;
  }
  root.setAttribute(FRAME_ATTRIBUTE, "classic");
  // The server accepts a band colour only when white text on it is readable (4.5:1).
  if (frame.bandColor) {
    root.style.setProperty("--cf-band-color", frame.bandColor);
    root.style.setProperty("--cf-band-color-fg", "var(--cf-on-band)");
  }
  if (frame.background) root.style.setProperty("--cf-picture", `url("${frame.background}")`);
  if (frame.backgroundDark) root.style.setProperty("--cf-picture-dark", `url("${frame.backgroundDark}")`);
  if (frame.backgroundWidth) root.style.setProperty("--cf-picture-w", `${frame.backgroundWidth}px`);
}

/** A logo of the frame, left out when it does not load. */
function logo(src, name, cls) {
  const img = document.createElement("img");
  img.src = src;
  img.alt = name;
  img.decoding = "async";
  if (cls) img.className = cls;
  img.addEventListener("error", () => img.remove(), { once: true });
  return img;
}

const el = (tag, cls, ...children) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
};

let version = null;
/** The server's version, for the footer; read once from the public readiness check. */
function serverVersion() {
  version ??= fetch("/readyz")
    .then((r) => r.json())
    .then((j) => (typeof j.version === "string" ? j.version : null))
    .catch(() => null);
  return version;
}

/**
 * The band: the organisation's mark and name (or the installation's, as the console names itself), the subtitle, and
 * the frame's logos. `mark`: the picture to try first, null for none.
 */
export function frameBand(frame, { name, subtitle, mark }) {
  const org = el("div", "cf-org");
  if (mark) org.append(logo(mark, "", "cf-org-mark"));
  org.append(el("span", "cf-org-text", el("span", "cf-org-name", name), subtitle ? el("span", "cf-org-sub", subtitle) : null));
  const logos = el("div", "cf-logos");
  if (frame.bandLogo) logos.append(logo(frame.bandLogo, frame.bandLogoName));
  if (frame.bandLogo2) logos.append(logo(frame.bandLogo2, frame.bandLogo2Name));
  const band = el("header", "cf-band", org, logos.childElementCount ? logos : null);
  band.dataset.frame = "band";
  return band;
}

/**
 * The footer: the frame's text and logo, then the server's version, the vendor's legal name and "Powered by" with the
 * maker's name (the sign-in page's settings).
 */
export function frameFooter(frame, { poweredBy = null } = {}) {
  const main = frame.footerText || frame.footerLogo ? el("p", "cf-foot-main", frame.footerText ? el("span", "", frame.footerText) : null, frame.footerLogo ? logo(frame.footerLogo, frame.footerLogoName) : null) : null;
  const meta = el("p", "cf-foot-meta");
  const v = el("span", "cf-version");
  v.hidden = true;
  meta.append(v);
  serverVersion().then((n) => {
    if (!n) return;
    v.textContent = tx("Version {0}", n);
    v.hidden = false;
  });
  if (frame.legalName) meta.append(el("span", "", `© ${frame.legalName}`));
  if (poweredBy) meta.append(el("span", "", tx("Powered by"), " ", poweredBy));
  const foot = el("footer", "cf-foot", main, meta.childElementCount ? meta : null);
  foot.dataset.frame = "foot";
  return foot;
}

/** Puts the band before the console's box (.layout) and the footer after it, or takes them away (`parts` null). */
export function mountFrame(box, parts) {
  if (!box?.parentNode) return;
  for (const old of box.parentNode.querySelectorAll(":scope > [data-frame]")) old.remove();
  box.classList.toggle("cf-box", !!parts);
  if (!parts) return;
  box.before(parts.band);
  box.after(parts.foot);
}
