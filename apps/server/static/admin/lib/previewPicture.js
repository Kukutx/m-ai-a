// Pictures on other sites in the widget editor's preview. The console's own rule loads only its images (img-src 'self'),
// so such a picture shows in a frame of its own, /admin/preview-picture (previewPicture.ts on the server), whose document
// runs no script and loads only the picture, straight from its site as on the customer's pages.

/** The longest address the frame takes (as the server). */
export const PICTURE_MAX = 2048;

/**
 * The address of a picture on another site the preview can frame: a whole https address without a username or password,
 * not on the console's own server, else null. Null too in a console that is not a secure context (plain http on a host
 * name): browsers send it no Fetch Metadata, so the server refuses every frame there.
 */
export function otherSiteImage(raw, origin = location.origin, secure = globalThis.isSecureContext === true) {
  const text = String(raw ?? "").trim();
  if (!secure || !text || text.length > PICTURE_MAX) return null;
  try {
    const u = new URL(text);
    if (u.protocol !== "https:" || u.username || u.password || u.origin === origin || u.href.length > PICTURE_MAX) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * The frame of a picture on another site, the size of its slot. `caption`: what the picture is (the frame's title, and
 * the text under the picture frame shown if the picture does not load); `bg`: the slot's colour, behind the picture;
 * `size` px square, or `width` and `height` as CSS lengths (a frame has no size of its own to fill a slot with);
 * `radius`: its corners.
 */
export function pictureFrame(src, caption, { size = 0, width = "", height = "", radius = "0", bg = "" } = {}) {
  const q = new URLSearchParams({ src, caption: String(caption).slice(0, 200) });
  if (/^#[0-9a-f]{3,8}$/i.test(bg)) q.set("bg", bg);
  const frame = document.createElement("iframe");
  frame.src = `preview-picture?${q}`;
  frame.setAttribute("sandbox", "");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("loading", "lazy");
  frame.title = caption;
  const w = width || `${size}px`;
  const h = height || w;
  // color-scheme as the document's: a dark console would otherwise paint an opaque page behind it.
  frame.style.cssText = `display:block;flex:none;border:0;padding:0;width:${w};height:${h};border-radius:${radius};overflow:hidden;color-scheme:normal;background:transparent`;
  return frame;
}
