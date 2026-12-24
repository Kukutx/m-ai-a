/**
 * A picture sent in the chat, shown large inside the chat (1.0.50) instead of in a new tab: the visitor stays where they
 * are. A dialog over the panel: Esc, the close button or a click beside the picture closes it, and the focus goes back
 * to the thumbnail that opened it.
 */
import { I, h } from "./dom.js";
import type { Strings } from "./i18n/types.js";

/** Takes away the picture shown large, if any: its conversation is no longer on screen. */
export const closeImage = (panel: ParentNode): void => panel.querySelector(".ga-viewer")?.remove();

export function openImage(from: HTMLElement, url: string, name: string, t: Strings): void {
  const host = (from.closest(".ga-panel") as HTMLElement | null) ?? (from.getRootNode() as ShadowRoot | Document).querySelector<HTMLElement>(".ga-panel");
  if (!host) return;
  closeImage(host);
  const close = h("button", { class: "ga-viewer-x", type: "button", html: I.x, "aria-label": t.closeImage, title: t.closeImage });
  const img = h("img", { src: url, alt: name });
  const box = h("div", { class: "ga-viewer", role: "dialog", "aria-modal": "true", "aria-label": name || t.imageViewer }, img, close);
  const done = () => {
    box.remove();
    // The thumbnail may be gone (drawn again meanwhile): the focus stays in the chat then.
    (from.isConnected ? from : host.querySelector<HTMLElement>(".ga-body"))?.focus({ preventScroll: true });
  };
  close.addEventListener("click", done);
  box.addEventListener("click", (e) => {
    if (e.target === box) done();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      // The chat stays open: only the picture closes.
      e.preventDefault();
      e.stopPropagation();
      done();
    } else if (e.key === "Tab") {
      // The close button is the dialog's only control: the focus stays on it (not moved by the panel's focus trap).
      e.preventDefault();
      e.stopPropagation();
      close.focus();
    }
  });
  host.appendChild(box);
  close.focus({ preventScroll: true });
}
