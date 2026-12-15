import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { getStore, type Slot } from "./store.js";
import type { LoaderConfig, MAiAOptions } from "./types.js";

export interface MAiAProps extends MAiAOptions {
  /** The assistant server's address, e.g. `https://assistant.example.com`: the loader is `<server>/widget/loader.js`. */
  server: string;
  /** The widget's id (`wgt_…`), from the console's **Deploy → Widgets**. */
  widget: string;
  /**
   * true: the chat is drawn inside this component's box, always open, without the floating button (a side panel, a
   * help page). The box takes `className` and `style`; give it a height (or let a flex column size it).
   */
  inline?: boolean;
  /** The inline box's id, for the page's own use. */
  id?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * The m-ai-a assistant on this page: inline in a box, or as the floating button (with `inline` left out). One per
 * page; the loader script is added once, and the widget goes when the last <MAiA> is unmounted.
 */
export function MAiA(props: MAiAProps): ReactElement | null {
  const { server, widget, inline, id, className, style, ...options } = props;
  const box = useRef<HTMLDivElement>(null);
  const [slot] = useState(() => ({}) as Slot);
  const settings = JSON.stringify([server, widget, !!inline, options]);

  // What the loader reads, written before the slot is added (effects run in this order) and again when a prop changes.
  useEffect(() => {
    const [srv, wgt, inl, opts] = JSON.parse(settings) as [string, string, boolean, MAiAOptions];
    // Only an http(s) address: anything else (a typo, javascript:) starts nothing, as an empty widget id.
    const url = httpAddress(srv);
    if (!url) console.warn(`[m-ai-a] <MAiA server> is not an http(s) address: ${JSON.stringify(srv)}`);
    slot.server = url ?? "";
    slot.nonce = opts.nonce;
    slot.container = inl ? box.current : null;
    const config: LoaderConfig = { ...opts, widgetId: url ? wgt : "" };
    // The loader finds the box by a mark of its own (set here, in the browser): unique on the page, also with several
    // React roots, and nothing for server rendering to match.
    const el = inl ? box.current : null;
    if (el) {
      if (!el.hasAttribute("data-m-ai-a-box")) el.setAttribute("data-m-ai-a-box", `${copy}-${++boxes}`);
      config.target = `[data-m-ai-a-box="${el.getAttribute("data-m-ai-a-box")}"]`;
    }
    slot.config = config;
    getStore()?.changed();
  }, [slot, settings]);

  useEffect(() => {
    const store = getStore();
    store?.add(slot);
    return () => store?.remove(slot);
  }, [slot]);

  return inline ? createElement("div", { id, ref: box, className, style }) : null;
}

/** The server's address without its last slashes, or null for one that is not http(s). */
function httpAddress(s: string): string | null {
  try {
    if (!["http:", "https:"].includes(new URL(s).protocol)) return null;
  } catch {
    return null;
  }
  return withoutEndSlashes(s);
}

/** The address without its last slashes (a loop: a regular expression would take quadratic time on many slashes). */
function withoutEndSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === "/") end--;
  return s.slice(0, end);
}

let boxes = 0;
// Told apart from the marks of another copy of this package on the page.
const copy = Math.random().toString(36).slice(2, 8);
