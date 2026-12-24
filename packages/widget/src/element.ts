/**
 * The two smallest DOM helpers, apart from dom.ts (which builds every icon when loaded), so a file of its own such as
 * access.ts uses them without carrying the chat UI's icons.
 */

/** The tick of a chosen item (a menu's language or text size) and of other checks. */
export const CHECK = '<path d="M20 6L9 17l-5-5"/>';

/** An icon as a static SVG string (safe for innerHTML): a 24×24 drawing in the text colour. */
export const svg = (body: string, size = 18, cls = "") =>
  `<svg${cls ? ` class="${cls}"` : ""} viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | boolean | number | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "class") e.className = String(v);
    else if (k === "html") e.innerHTML = String(v); // only ever used with static icon strings
    else if (k === "text") e.textContent = String(v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) e.append(c);
  return e;
}
