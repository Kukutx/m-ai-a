import type { Context } from "hono";
import type { AppEnv } from "./env.js";

/** Where the classic console's widget preview frames a picture on another site. */
export const PREVIEW_PICTURE_PATH = "/admin/preview-picture";

/**
 * The frame's rule: no script, no request but the picture over https, framed only by this server's own pages. The
 * console's own rule stays `img-src 'self' data: blob:` on every page (app.ts CONSOLE_CSP).
 */
export const PREVIEW_PICTURE_CSP =
  "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export const PREVIEW_PICTURE_MAX_SRC = 2048;
export const PREVIEW_PICTURE_MAX_CAPTION = 200;

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The picture's address when it is a whole https address without a username or password, else null. */
export function previewPictureSrc(raw: string | undefined): string | null {
  if (!raw || raw.length > PREVIEW_PICTURE_MAX_SRC) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.href.length > PREVIEW_PICTURE_MAX_SRC) return null;
  return u.href;
}

/** The picture frame of the console's preview (views/widgets.js IMAGE_GLYPH). */
const GLYPH =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 3 3 3-3 5 5"/></svg>';

/**
 * The document: the picture whole in the frame, on the slot's own colour (so a transparent picture shows nothing
 * behind it), over the picture frame and its caption. A picture that does not load is an empty inline box (alt=""),
 * which leaves them visible; the caption shows where the frame is wide enough for it.
 */
function frameDocument(src: string | null, caption: string, bg: string | null): string {
  const style =
    "html,body{margin:0;height:100%;overflow:hidden;line-height:0}" +
    ".f{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:#8a8f98;font:12px/1.2 system-ui,sans-serif;text-align:center}" +
    ".f svg{width:min(22px,80vmin);height:min(22px,80vmin);flex:none}.c{display:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    "@media (min-width:120px){.c{display:block}}" +
    `img{position:relative;width:100%;height:100%;object-fit:contain;vertical-align:top${bg ? `;background:${bg}` : ""}}`;
  const label = escapeHtml(caption);
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${label}</title><style>${style}</style></head><body>` +
    `<div class="f" aria-hidden="true">${GLYPH}${label ? `<span class="c">${label}</span>` : ""}</div>` +
    (src ? `<img src="${escapeHtml(src)}" alt="">` : "") +
    "</body></html>"
  );
}

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": PREVIEW_PICTURE_CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

/**
 * GET /admin/preview-picture?src=&caption=&bg=: a picture on another site in the widget editor's preview, as the widget
 * shows it on the customer's site. The server never fetches it: the operator's browser loads it, as visitors' browsers
 * do. No cookie is read (a key sign-in has none), and the document runs nothing and loads nothing else.
 */
export function previewPicture(c: Context<AppEnv>): Response {
  const src = previewPictureSrc(c.req.query("src"));
  const caption = c.req.query("caption") ?? "";
  const bg = c.req.query("bg") || null;
  if (!src || caption.length > PREVIEW_PICTURE_MAX_CAPTION || (bg !== null && !/^#[0-9a-f]{3,8}$/i.test(bg))) {
    return c.body("invalid picture address, caption or colour", 400, { ...HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  }
  // Only as a frame in this server's own pages: a visit to the address itself, or a frame on another site, would show
  // any picture under the product's address. A browser that sends no Fetch Metadata gets the frame without the picture,
  // as the preview showed a picture on another site until 1.0.54.
  if (c.req.header("sec-fetch-dest") !== "iframe" || c.req.header("sec-fetch-site") !== "same-origin") {
    return c.body(frameDocument(null, "", null), 400, { ...HEADERS, "cache-control": "no-store" });
  }
  // Vary: a cached answer never serves a visit that the headers would refuse.
  return c.body(frameDocument(src, caption, bg), 200, { ...HEADERS, "cache-control": "private, max-age=300", vary: "Sec-Fetch-Dest, Sec-Fetch-Site" });
}
