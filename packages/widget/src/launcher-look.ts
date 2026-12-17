/**
 * The button styles and moving hints of 1.0.47 (theme launcherStyle, launcherSize, teaserMode, teaserOnHover,
 * iconUrlAnimated): a file of its own, which the loader fetches only for a widget the server marks (`launcherLook`), so
 * the default button weighs what it weighed before. It restyles the button the loader and the chat UI draw (classes and
 * rules only), and shows the hint itself, except a hint shown once without hover: the loader's, as before.
 *
 * The hint is one sequence of lines (hint-sequence.ts): the rounds that start by themselves, once in a browser tab, and
 * the pointer or the keyboard focus on the button (not when the chat gives the focus back) show the same lines, each
 * time going on from the last one shown. A question in the hint is a button that asks it; the round button opens the
 * chat. The hint comes and goes with a short motion of its own, one line fades out before the next fades in (two texts
 * never overlap) and its width eases between them; none of it under reduced motion. WCAG 2.2.2 (Pause, Stop, Hide):
 * the lines pause while the pointer is on the hint or the focus in it, Esc hides them (also without a close button,
 * which the console may turn off; a screen that can be touched keeps it), they stop by themselves after their rounds,
 * and a pointer or focus resting on the button sees them once through; under reduced motion they never change by
 * themselves. WCAG 1.4.13: what shows on hover stays while the pointer is on the button or on it, and goes with Esc.
 *
 * The moving image plays on the tab's first page, for 5 seconds at most after the button shows (a hint or the pointer
 * does not bring it back). A picture button (`avatar`, `avatar-capsule`) shows the hint on hover unless the console
 * turns it off (teaserOnHover false): a picture alone, or after its text's ×, says nothing by itself. No hint while
 * paused, when the page opens the chat at load, or when the page's own hint is empty (`data-teaser=""`); one for
 * signed-in people only shows the greeting alone.
 */
import type { PublicWidgetConfig } from "@m-ai-a/protocol";
import type { Locale } from "./i18n/index.js";
import { LAUNCHER_TEXTS, ships } from "./i18n/launcher.js";
import { ASK_TEXTS } from "./i18n/look.js";
import { localized } from "./i18n/versions.js";
import { hintSequence } from "./hint-sequence.js";
import { SYSTEM_FONT } from "./presets.js";
import { safeImageUrl, type LauncherLook } from "./shared.js";
import { setStyle } from "./theme-base.js";

/** Each line of a rotating hint, the pause after a round, the rounds a page, the moving image without a hint, the hover's linger (ms). */
export const LINE_MS = 4000;
export const PAUSE_MS = 8000;
export const ROUNDS = 3;
export const MOTION_MS = 5000;
export const LEAVE_MS = 1000;
/** The hint's way out (ms). */
export const OUT_MS = 180;
/**
 * A press with the pointer asks the line's question once the line has been legible this long, after its fade in (the
 * hint's entry or a line's change), whether the pointer moved or rested on it meanwhile (a pointer resting on a legible
 * line is reading it); a press before that was meant for what was there before (the button's text, the line before),
 * and the chat opens (ms).
 */
export const READ_MS = 500;
/** The fade that makes a line legible: the hint's entry; a line's change (the line before goes, then it comes) (ms). */
export const IN_MS = 240;
export const CHANGE_MS = 320;

const FONT = `var(--ga-font,${SYSTEM_FONT})`;
const SHADOW = "var(--ga-launcher-shadow,0 6px 24px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12))";
/** The hint's easing: an ease-out, quick to start and soft to land, as the button's own hover (.15s ease). */
const EASE = "cubic-bezier(.2,.8,.2,1)";
/** The pill of the button text and of a hint beside the button: one shape, tucked under the picture. */
const PILL_SHADOW = "0 4px 18px rgba(16,24,40,.12),0 1px 3px rgba(16,24,40,.08)";
const PILL_BORDER = "1px solid color-mix(in srgb,var(--ga-accent) 16%,transparent)";
const ACCENT_BG = "var(--ga-launcher-bg,var(--ga-accent))";
const ACCENT_FG = "var(--ga-launcher-fg,var(--ga-accent-text))";
/** The disc behind a picture on the button (its content box): a transparent mascot stands on the button colour. */
const DISC = `linear-gradient(${ACCENT_BG},${ACCENT_BG})`;
/** The shadow of a picture button under the pointer: a little higher, nothing moves up or down. */
const SHADOW_UP = "var(--ga-launcher-shadow-hover,0 10px 28px rgba(0,0,0,.2),0 3px 8px rgba(0,0,0,.14))";
const SIZE = "var(--ga-launcher-size,56px)";
// The ring of a picture button, inside its size (an image draws it as its own border and padding): the button keeps
// the page's offsets, and the focus ring outside it stays distinct from it. The halo is the loader's focus ring.
const RING = "inset 0 0 0 2px var(--ga-accent),inset 0 0 0 4px var(--ga-bg,#fff)";
const HALO = "0 0 0 2px var(--ga-focus-halo,#fff),0 0 0 7px var(--ga-focus-halo,#fff)";

/**
 * The rules of the styles (`size`: the rule of a size besides 56 px); the button keeps the loader's rules, these win by
 * specificity (`:host` first). The picture with text keeps its picture in the window's corner in either direction of
 * the page (`rtl`), its bubble on the page's side of it. A side hint replaces the label while visible. The
 * button text and each line of a hint run in the direction of their own text (a hint in Italian on a right-to-left page
 * ends with its question mark).
 */
function lookCss(side: string, rtl: boolean, size: string): string {
  const dir = (side == "left") != rtl ? "row" : "row-reverse";
  const far = side == "left" ? "right" : "left";
  const TS = "var(--ga-text-scale,1)";
  // The hint comes from under the picture and goes back there; the widest it gets beside the button.
  const dx = side == "right" ? 12 : -12;
  const SIDE_MAX = `min(380px,100vw - var(--ga-offset-x,20px) - ${SIZE}/2 - 16px)`;
  // The pill's height: three quarters of the picture, more when the visitor's text is larger (a line of the hint with
  // its paddings).
  const PILL_H = `max(calc(${SIZE}*.72),calc(23.2px*${TS} + 14px))`;
  // A thin line in the site's colour under the text, growing towards the picture, clear of the text's descenders at
  // every text size (the paddings under the text grow with it). The colour on its own: a browser without color-mix()
  // drops only the line, never the pill's background.
  const LINE = `background-color:var(--ga-bg,#fff);background-image:linear-gradient(to ${side},color-mix(in srgb,var(--ga-accent) 18%,transparent),var(--ga-accent));background-position:${far} 20px bottom calc(4px*${TS});background-size:calc(100% - 20px) 2px;background-repeat:no-repeat`;
  return /* css */ `${size}
:host .ga-launcher.ga-pill{height:calc(${SIZE} - 4px)}
:host .ga-l-icon .ga-look-icon svg,:host .ga-l-icon .ga-look-img,:host .ga-l-avatar .ga-look-icon svg,:host .ga-l-capsule .ga-look-icon svg{width:calc(${SIZE}*15/28);height:calc(${SIZE}*15/28)}
:host .ga-l-icon.ga-launcher,:host .ga-l-avatar.ga-launcher{width:${SIZE};height:${SIZE};padding:0;display:grid;border-radius:var(--ga-launcher-radius,50%)}
:host .ga-l-icon .ga-launcher-label,:host .ga-l-avatar .ga-launcher-label{display:none}
:host .ga-l-pill.ga-launcher:not([aria-expanded=true]){width:auto;border-radius:var(--ga-launcher-pill-radius,26px);padding-block:0;padding-inline:16px 20px;display:flex;align-items:center;gap:8px;
font:600 15px/1 ${FONT};font-size:calc(15px*${TS});letter-spacing:.01em;white-space:nowrap;max-width:calc(100vw - var(--ga-offset-x,20px) - 20px);height:calc(${SIZE} - 4px)}
:host .ga-l-pill .ga-look-icon svg,:host .ga-l-pill .ga-look-img{width:22px;height:22px}
:host .ga-l-pill:not(.ga-pill)[aria-expanded=false]::after,:host .ga-l-capsule:not(.ga-pill)[aria-expanded=false]::after{content:attr(data-ga-name)}
:host .ga-l-pill::after{overflow:hidden;text-overflow:ellipsis}
:host .ga-l-avatar.ga-launcher{border-radius:50%;background:none;box-shadow:${SHADOW}}
:host .ga-l-avatar .ga-look-img,:host .ga-l-capsule .ga-look-img{box-sizing:border-box;width:100%;height:auto;aspect-ratio:1;padding:2px;border:2px solid var(--ga-accent);border-radius:50%;
object-fit:cover;background:${DISC} content-box,var(--ga-bg,#fff)}
:host([data-ga-scheme=dark]) .ga-l-avatar .ga-look-img:not(.ga-fit),:host([data-ga-scheme=dark]) .ga-l-capsule .ga-look-img:not(.ga-fit){background:${DISC} content-box,var(--ga-surface,#25272c)}
:host .ga-l-avatar .ga-look-img.ga-fit,:host .ga-l-capsule .ga-look-img.ga-fit{position:relative;object-fit:contain;border:0;border-radius:0;background:none;box-shadow:none;pointer-events:none;
padding:calc((${SIZE} - var(--ga-fit)*(${SIZE} - 8px))/2)}
:host .ga-l-avatar.ga-l-fit:not([aria-expanded=true]){background:#fff;box-shadow:${RING},${SHADOW}}
:host .ga-l-capsule.ga-l-fit:not([aria-expanded=true])::before{content:"";position:absolute;top:0;${side}:0;z-index:1;width:${SIZE};height:${SIZE};border-radius:50%;background:#fff;box-shadow:${RING},${SHADOW}}
:host([data-ga-scheme=dark]) .ga-l-avatar.ga-l-fit,:host([data-ga-scheme=dark]) .ga-l-capsule.ga-l-fit::before{background:var(--ga-surface,#25272c)}
:host .ga-l-capsule.ga-launcher{width:auto;height:${SIZE};max-width:calc(100vw - var(--ga-offset-x,20px) - 20px);padding:0;display:flex;flex-direction:${dir};align-items:center;gap:12px;
background:none;border:0;box-shadow:none;border-radius:calc(${SIZE}/2);color:var(--ga-fg,#16181d);white-space:normal}
:host .ga-l-capsule.ga-launcher:not([aria-expanded=true]){gap:0}
:host .ga-l-capsule>.ga-look-img,:host .ga-l-capsule>.ga-look-icon{position:relative;z-index:2;flex:none;box-sizing:border-box;width:${SIZE};height:${SIZE};border-radius:50%;box-shadow:${SHADOW}}
:host .ga-l-capsule>.ga-look-icon{border:var(--ga-launcher-border,none);background:${ACCENT_BG};color:${ACCENT_FG};box-shadow:${SHADOW}}
:host .ga-l-capsule .ga-launcher-label,:host .ga-l-capsule:not(.ga-pill)::after{position:relative;z-index:0;display:block;box-sizing:border-box;min-width:0;
height:${PILL_H};margin-${side}:calc(${SIZE}/-2);padding-block:0 calc(4px*${TS});padding-${far}:20px;padding-${side}:calc(${SIZE}/2 + 16px);
border:${PILL_BORDER};border-radius:999px;${LINE};color:var(--ga-fg,#16181d);box-shadow:${PILL_SHADOW};
font:600 14.5px/1 ${FONT};font-size:calc(14.5px*${TS});line-height:calc(${PILL_H} - 2px - 4px*${TS});white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:host([data-ga-scheme=dark]) .ga-l-capsule .ga-launcher-label,:host([data-ga-scheme=dark]) .ga-l-capsule::after{background-color:var(--ga-surface,#25272c);color:var(--ga-fg,#ececee)}
:host .ga-l-capsule:focus-visible{box-shadow:${HALO}}
:host .ga-l-avatar:focus-visible{box-shadow:${RING},${HALO}}
:host :is(.ga-l-avatar,.ga-l-capsule).ga-launcher:hover{filter:none;transform:none}
:host .ga-l-avatar.ga-launcher,:host .ga-l-capsule>:is(.ga-look-img,.ga-look-icon){transition:transform .16s ease-out,box-shadow .16s ease-out}
:host .ga-l-avatar.ga-launcher:not([aria-expanded=true]):hover,:host .ga-l-capsule:not([aria-expanded=true]):hover>:is(.ga-look-img,.ga-look-icon){transform:scale(1.05);box-shadow:${SHADOW_UP}}
:host .ga-l-capsule:not([aria-expanded=true]):hover .ga-launcher-label,:host .ga-l-capsule:not(.ga-pill):not([aria-expanded=true]):hover::after{color:var(--ga-accent-link,var(--ga-accent))}
:host .ga-l-capsule[aria-expanded=true]{width:${SIZE};display:grid;place-items:center;border-radius:50%;background:${ACCENT_BG};color:${ACCENT_FG};box-shadow:${SHADOW}}
:host :is(.ga-l-side-hint,.ga-l-label-off,.ga-l-hover-label:not(:hover):not(:focus-visible)){gap:0}
:host :is(.ga-l-side-hint,.ga-l-label-off,.ga-l-hover-label:not(:hover):not(:focus-visible)) .ga-launcher-label,
:host :is(.ga-l-side-hint,.ga-l-label-off,.ga-l-hover-label:not(:hover):not(:focus-visible)):not(.ga-pill)::after{display:none}
:host .ga-l-capsule.ga-l-x .ga-launcher-label,:host .ga-l-capsule.ga-l-x:not(.ga-pill)::after{padding-${side}:calc(${SIZE}/2 + 42px)}
.ga-l-label-close{position:fixed;bottom:calc(var(--ga-offset-y,20px) + (${SIZE} - 28px)/2);${side}:calc(var(--ga-offset-x,20px) + ${SIZE} + 8px);
z-index:var(--ga-z-index,2147483000);box-sizing:border-box;width:28px;height:28px;padding:0;display:grid;place-items:center;border:0;border-radius:50%;
background:transparent;color:var(--ga-muted,#5b6270);font:400 20px/1 ${FONT};cursor:pointer;transition:background-color .15s,color .15s}
.ga-l-label-close:hover{background:var(--ga-surface-2,rgba(16,24,40,.07));color:var(--ga-fg,#16181d)}
.ga-l-label-close:focus-visible{outline:2px solid var(--ga-focus,var(--ga-accent));outline-offset:1px}
.ga-launcher:is([aria-expanded=true],[hidden],.ga-l-side-hint,.ga-l-label-off)~.ga-l-label-close{display:none}
.ga-l-veto~.ga-l-label-close{opacity:0}
@media (max-width:575px){:host .ga-l-capsule:not([aria-expanded=true]){gap:0}
:host .ga-l-capsule .ga-launcher-label,:host .ga-l-capsule:not(.ga-pill)::after,.ga-l-label-close{display:none}}
:host .ga-l-pill:is(.ga-l-side-hint,.ga-l-hover-label:not(:hover):not(:focus-visible)):not([aria-expanded=true]){width:${SIZE};height:${SIZE};border-radius:var(--ga-launcher-radius,50%);padding:0;justify-content:center}
.ga-teaser.ga-teaser-side{bottom:calc(var(--ga-offset-y,20px) + ${SIZE}/2);translate:0 min(50%,calc(var(--ga-offset-y,20px) + ${SIZE}/2 - 8px));${side}:calc(var(--ga-offset-x,20px) + ${SIZE}/2);
z-index:calc(var(--ga-z-index,2147483000) - 1);max-width:${SIDE_MAX};min-height:${PILL_H};
box-sizing:border-box;gap:6px;padding-block:8px calc(6px + 5px*${TS});padding-${far}:20px;padding-${side}:calc(${SIZE}/2 + 8px);border:${PILL_BORDER};
border-radius:calc(${PILL_H}/2);${LINE};box-shadow:${PILL_SHADOW};align-items:center;font-weight:600;line-height:1.3;
transform-origin:${side} center;animation:ga-side-in .24s ${EASE};--ga-line-max:calc(${SIDE_MAX} - ${SIZE}/2 - 30px)}
.ga-teaser-side.ga-x{--ga-line-max:calc(${SIDE_MAX} - ${SIZE}/2 - 60px)}
.ga-teaser:not(.ga-teaser-side){--ga-line-max:calc(min(300px,100vw - var(--ga-offset-x,20px) - 20px) - 23px)}
@media (any-pointer:coarse){.ga-teaser .ga-teaser-close{position:relative;margin-inline-start:4px}
.ga-teaser .ga-teaser-close::before{content:"";position:absolute;inset:-10px}}
@supports selector(:has(a)){.ga-teaser-side:has(.ga-teaser-text:focus-visible){outline:2px solid var(--ga-focus,var(--ga-accent));outline-offset:3px}
.ga-teaser-side .ga-teaser-text:focus-visible{outline:none}}
.ga-teaser.ga-x:not(.ga-teaser-side){--ga-line-max:calc(min(300px,100vw - var(--ga-offset-x,20px) - 20px) - 51px)}
:host([data-ga-scheme=dark]) .ga-teaser.ga-teaser-side{${LINE};background-color:var(--ga-surface,#25272c)}
.ga-teaser.ga-out{pointer-events:none;animation:ga-up-out .18s ease-in forwards}
.ga-teaser.ga-teaser-side.ga-out{animation:ga-side-out .18s ease-in forwards}
.ga-teaser.ga-teaser-side.ga-swap{animation:none}
.ga-swap .ga-lines{animation:ga-fade .24s ease-out}
.ga-swap.ga-out .ga-lines{animation:ga-fade-out .18s ease-in forwards}
@keyframes ga-side-in{from{opacity:0;transform:translateX(${dx}px) scale(.96)}}
@keyframes ga-side-out{to{opacity:0;transform:translateX(${dx / 2}px) scale(.98)}}
@keyframes ga-up-out{to{opacity:0;transform:translateY(4px)}}
@keyframes ga-fade{from{opacity:0}}
@keyframes ga-fade-out{to{opacity:0}}
:host .ga-l-back .ga-launcher-label,:host .ga-l-capsule.ga-l-back:not(.ga-pill)::after{animation:ga-text-in .22s ease-out}
@keyframes ga-text-in{from{color:transparent}}
:host .ga-launcher-label,:host .ga-l-pill::after,:host .ga-l-capsule::after,.ga-teaser-text,.ga-line{unicode-bidi:plaintext;text-align:start}
.ga-lines{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);align-items:center;justify-items:start;overflow:hidden;transition:width .28s ${EASE},height .28s ${EASE}}
.ga-line{grid-area:1/1;width:max-content;max-width:var(--ga-line-max,none);opacity:0;visibility:hidden;transition:opacity .12s ease-in,visibility 0s .12s}
.ga-line.ga-now{opacity:1;visibility:visible;transition:opacity .2s ease-out .12s}
@media (prefers-reduced-motion:reduce){.ga-teaser,.ga-teaser *,:host .ga-l-back .ga-launcher-label,:host .ga-l-back::after{animation:none!important;transition:none!important}
:host .ga-l-avatar.ga-launcher:hover,:host .ga-l-capsule:hover>:is(.ga-look-img,.ga-look-icon){transform:none!important}}
@media (forced-colors:active){:host .ga-l-capsule .ga-launcher-label,:host .ga-l-capsule::after,:host .ga-l-capsule::before,.ga-teaser-side{border:1px solid CanvasText}
.ga-l-label-close{color:ButtonText}}`;
}

type Theme = PublicWidgetConfig["theme"] & { launcherLabel?: string | null; teaser?: string | null };

/** The sizes besides the default 56 px. */
const SIZES = [64, 72];

const look: LauncherLook = (launcher, options, cfg, api, teaser) => {
  const root = launcher.getRootNode() as ShadowRoot;
  // The language the loader chose (the host's lang), and the theme with its texts, as the loader shows them.
  const lang = (root.host as HTMLElement).lang;
  const t: Theme = { ...cfg.theme, ...((cfg.texts || {}) as Record<string, object>)[lang] };
  const saved = (t.launcherLabel ?? "").trim();
  const label = (options.launcherLabel ?? saved).trim();
  // Absent: as before 1.0.47, a pill when there is a label. A pill with a saved text in this language, or round without
  // one, is what the button is anyway: counted as absent, so a page's own text decides as before, whatever other
  // languages hold (the server leaves them out when every language agrees).
  const style = (t.launcherStyle != (saved ? "pill" : "icon") && t.launcherStyle) || (label ? "pill" : "icon");
  const capsule = style == "avatar-capsule";
  const side = (options.position ?? t.position) == "bottom-left" ? "left" : "right";
  const size = SIZES.includes(t.launcherSize ?? 0) ? `:host([data-m-ai-a]){--ga-launcher-size:${t.launcherSize}px}` : "";
  launcher.classList.add(`ga-l-${capsule ? "capsule" : style}`);
  if (t.launcherLabelMode == "hover" && (capsule || style == "pill")) launcher.classList.add("ga-l-hover-label");
  setStyle(root, "launcher-look", lookCss(side, getComputedStyle(launcher).direction == "rtl", size));
  const known = (ships(lang) ? lang : "en") as Locale;
  labelClose();

  const query = (q: string) => (typeof matchMedia == "function" ? matchMedia(q) : null);
  const motion = query("(prefers-reduced-motion: reduce)");
  const reduce = !!motion?.matches;
  // A screen that can be touched (also a laptop with a touch screen): the hint keeps a way to stop its lines (below).
  const touch = query("(any-pointer: coarse)");
  // The hint's mark for this tab, the loader's: "1" once a hint has shown, was closed, or the chat was opened.
  const key = `m-ai-a:teaser:${options.widgetId}`;
  // The last line the hint showed in this tab (its number only): a later page goes on from the next one.
  const lastKey = `m-ai-a:hint-line:${options.widgetId}`;
  let last = -1;
  try {
    last = Number(sessionStorage.getItem(lastKey) ?? -1);
  } catch {
    /* storage blocked */
  }
  const done = () => {
    try {
      return sessionStorage.getItem(key) == "1";
    } catch {
      return false;
    }
  };
  const remember = () => {
    try {
      sessionStorage.setItem(key, "1");
    } catch {
      /* storage blocked */
    }
  };
  // A hint already shown, closed or followed in this tab: nothing moves any more, nothing comes back by itself.
  let still = done();

  // ------------------------------------------------------------ the label's ×
  /**
   * The text beside a picture (`avatar-capsule`, always shown) gets a × at its end, next to the picture: a separate
   * button, as a button cannot hold another. Pressed, the text goes for this tab, the button stays round, and the hint
   * ends too, shown or still to come, this file's or the loader's (the visitor asked for quiet). From the keyboard the
   * focus goes to the button.
   */
  function labelClose() {
    // None where the console turns the close buttons off (teaserClosable false): the text stays, as part of the button.
    if (!capsule || !label || t.launcherLabelMode == "hover" || t.teaserClosable === false) return;
    const labelKey = `m-ai-a:label:${options.widgetId}`;
    let off = false;
    try {
      off = sessionStorage.getItem(labelKey) == "1";
    } catch {
      /* storage blocked */
    }
    if (off) return void launcher.classList.add("ga-l-label-off");
    const x = document.createElement("button");
    x.type = "button";
    x.className = "ga-l-label-close";
    x.textContent = "×";
    // Named with the text it closes: the hint's own × is "Dismiss" alone.
    x.setAttribute("aria-label", `${LAUNCHER_TEXTS[known][1]}: ${label}`);
    x.addEventListener("click", (e) => {
      // Just after the hint's own × at this spot closed it, with the pointer still here: a second press closes nothing
      // more (the × shows again once the pointer has left).
      if (veto) return;
      launcher.classList.remove("ga-l-x");
      launcher.classList.add("ga-l-label-off");
      try {
        sessionStorage.setItem(labelKey, "1");
      } catch {
        /* storage blocked: for this page only */
      }
      x.remove();
      remember();
      seq.dismiss();
      // The loader's hint, shown or still to come.
      root.querySelector<HTMLButtonElement>(".ga-teaser-close")?.click();
      if (!e.detail) launcher.focus();
    });
    launcher.classList.add("ga-l-x");
    launcher.after(x);
  }

  // ------------------------------------------------------------ texts
  // No hint at all while paused (the chat says so once opened: it would invite a question nothing answers), when the
  // page opens the chat at load (data-open: the chat is coming), or when the page's own hint is empty (data-teaser="",
  // that page's opt-out, the rotation included).
  const quiet = !!cfg.paused || options.open || !!options.inline || options.teaser?.trim() === "";
  const greeting = quiet ? "" : (options.teaser ?? t.teaser ?? "").trim().slice(0, 140);
  // The suggested questions in the visitor's language, those the start screen shows (only quotes: those quotes answer).
  // None for a widget for signed-in people only: a signed-out visitor's question stops at the sign-in message.
  const a = cfg.assistant && !quiet && cfg.access != "signed-in" ? localized(cfg, lang).assistant : null;
  const questions = (a?.suggestions || [])
    .map((q, i) => (cfg.answerMode != "quotes" || a!.suggestionsQuotesReady?.[i] === true ? q.trim() : ""))
    .filter(Boolean)
    .slice(0, 6);
  const lines = [greeting, ...questions].filter(Boolean);
  // The hint's lines: with the suggested questions (rotate), the greeting and those questions; else the greeting alone.
  const hintLines = t.teaserMode == "rotate" ? lines : lines.slice(0, greeting ? 1 : 0);
  // Lines change by themselves only when there are two or more, and never under reduced motion: then one line shows for
  // its time and goes (the button's text comes back), and each hover brings the next one, at once.
  const rotate = t.teaserMode == "rotate" && hintLines.length > 1;
  const moves = rotate && !reduce;
  // On hover (and keyboard focus), as the console says (teaserOnHover); absent, on a picture button only (a picture says
  // nothing by itself, also once its text's × has closed the text). The same lines as the rotation, going on from the
  // last one shown, also after the tab's own rotation has ended or was closed.
  const hover = (t.teaserOnHover ?? (style == "avatar" || capsule)) && hintLines.length > 0;
  const delay = Math.max(0, Math.min(120, options.teaserDelay ?? t.teaserDelay ?? 8)) * 1000;

  // ------------------------------------------------------------ pictures
  /**
   * A picture that is not square shows whole inside the round button, on white; a square one fills it. A round picture
   * would cut the corners of the one fitted in it: that one stays square, and the button (beside the text, a disc
   * under it) draws the white circle and the ring. It takes no pointer: the click and hover area stays the circle.
   */
  const fitted = new WeakSet<HTMLImageElement>();
  /** The circle and the ring follow the picture on the button (the still one or the moving one). */
  const frame = () => launcher.classList.toggle("ga-l-fit", !!launcher.querySelector(".ga-look-img.ga-fit"));
  function fit(img: HTMLImageElement) {
    if (fitted.has(img)) return;
    fitted.add(img);
    const go = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const m = Math.min(w, h) / Math.max(w, h);
      // Its diagonal on the circle inside the ring.
      if (m < 0.95) img.classList.add("ga-fit"), img.style.setProperty("--ga-fit", (1 / Math.hypot(1, m)).toFixed(3));
      frame();
    };
    if (img.complete) go();
    else img.addEventListener("load", go, { once: true });
  }
  const round = style == "avatar" || capsule;
  const fitAll = () => round && launcher.querySelectorAll<HTMLImageElement>("img.ga-look-img").forEach(fit);
  fitAll();

  // ------------------------------------------------------------ moving image
  const movingUrl = reduce ? null : safeImageUrl(t.iconUrlAnimated, options.apiBase);
  let moving: HTMLImageElement | null = null;
  /** The tab's mark that the moving image has played: later pages show the still button. */
  const movedKey = `m-ai-a:moved:${options.widgetId}`;
  let moved = false;
  try {
    moved = sessionStorage.getItem(movedKey) == "1";
  } catch {
    /* storage blocked: it plays on each page */
  }
  /** The image at rest the moving one stands in for (the chat UI may draw the button again meanwhile). */
  let rest: Element | null = null;
  const until = Date.now() + MOTION_MS;
  // Open: the chat UI marks the button so (the loader's own state is not shared).
  const canShow = () => launcher.isConnected && !launcher.hidden && launcher.getAttribute("aria-expanded") != "true";

  /**
   * The moving image in place of the still one (iconUrl; none with a built-in icon) for the first 5 seconds only: a
   * hint, a rotating one too, or the pointer does not bring it back (a mascot jumping again reads as a button that
   * floats). If the chat UI draws the button again meanwhile, it plays from its start: an animation that plays once
   * (as it should, WCAG 2.2.2) would otherwise stay on its last frame.
   */
  function paint() {
    if (!moving) return;
    const on = !still && !motion?.matches && canShow() && Date.now() < until;
    if (on && !moving.isConnected) {
      rest = launcher.querySelector(".ga-look-img");
      if (rest) {
        try {
          sessionStorage.setItem(movedKey, "1");
        } catch {
          /* storage blocked: it plays on each page */
        }
        moving.width = moving.height = (rest as HTMLImageElement).width || 30;
        rest.replaceWith(moving);
        // From the start again (Chromium restarts it only on a new src; it comes from the cache).
        moving.src = "";
        moving.src = movingUrl!;
      }
    } else if (!on && moving.isConnected) moving.replaceWith(rest!);
    frame();
  }
  if (movingUrl && !still && !moved && launcher.querySelector(".ga-look-img")) {
    const img = document.createElement("img");
    img.alt = "";
    img.className = "ga-look-img";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    // Shown only once it has loaded (an empty button meanwhile would flicker); a failure keeps the image at rest.
    img.onload = () => {
      // Loaded once: later loads are its restarts.
      img.onload = img.onerror = null;
      moving = img;
      if (round) fit(img);
      paint();
    };
    img.onerror = () => (img.onload = img.onerror = null);
    img.src = movingUrl;
    setTimeout(paint, MOTION_MS + 50);
  }
  // The chat UI draws the button again (opened, closed, a badge): the picture is fitted again, and the moving image goes
  // back in while it may move.
  const redrawn = new MutationObserver(() => {
    fitAll();
    paint();
  });
  if (round || movingUrl) redrawn.observe(launcher, { childList: true });

  // ------------------------------------------------------------ the hint
  /**
   * Its own hint: with the suggested questions, on hover, beside the button, or without a close button; else the
   * loader's. Beside the button whenever the button shows text: one prompt at a time, the hint in the text's own place.
   */
  const texted = capsule || style == "pill";
  const beside = t.teaserPlacement == "beside" || texted;
  // A close button unless the console turns it off. A screen that can be touched keeps it (also a laptop with a touch
  // screen, and one that becomes one): a finger cannot hover to pause the lines, nor send Esc, so it is the way to stop
  // them or a hint that stays (WCAG 2.2.2), as Intercom keeps its × always visible on touch screens.
  const closable = () => t.teaserClosable !== false || !!touch?.matches;
  const own = hintLines.length > 0 && (t.teaserMode == "rotate" || hover || beside || t.teaserClosable === false);
  let hint: HTMLDivElement | null = null;
  let box: HTMLSpanElement | null = null;
  /** The hint on its way out: removed at the end of its exit. */
  let out: ReturnType<typeof setTimeout> | undefined;
  /** When the line on screen became legible (READ_MS). */
  let legible = 0;
  const now = () => performance.now();
  /** Where the visitor is: the pointer on the button, the keyboard focus on it, the pointer on the hint, the focus in it. */
  let onButton = false;
  let focused = false;
  let onHint = false;
  let focusIn = false;
  /** The pointer's last place on the button or the hint: a hint that comes under it holds its line. */
  let px = 0;
  let py = 0;
  /** In the place of the button's text: the pill's width as that text, and what the hint adds around its lines. */
  let from = 0;
  let pad = 0;
  /** Closed by the visitor with the pointer on it: the text's × that comes back under the pointer does nothing yet. */
  let veto = false;
  const asks = (i: number) => i > 0 || !greeting;
  const seq = hintSequence(
    { lines: hintLines.length, auto: still || !own ? "none" : moves ? "rotate" : "once", hover, moves, delay, line: LINE_MS, pause: PAUSE_MS, rounds: ROUNDS, leave: LEAVE_MS, last, stays: !rotate },
    { show, hide, started: remember },
    { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as number), now },
  );
  // Closed under the pointer (veto): the pointer still counts as there until it moves off the button, so the hint the
  // visitor just closed does not come back under it once the hint's own place is gone.
  const sync = () => seq.point(onButton || focused || onHint || focusIn || veto, onHint || focusIn);

  /** Line `at` in the hint, made when there is none or brought back while it was going; false when it cannot show. */
  function show(at: number, auto: boolean): boolean {
    if (!canShow()) return false;
    // It has shown by itself: later pages of the tab do not start it again.
    if (auto) remember();
    try {
      sessionStorage.setItem(lastKey, String(at));
    } catch {
      /* storage blocked */
    }
    clearTimeout(out);
    const fresh = !hint || hint.classList.contains("ga-out");
    if (!hint) make(auto);
    hint!.classList.remove("ga-out");
    hint!.inert = false;
    const spans = box!.children;
    for (let i = 0; i < spans.length; i++) spans[i]!.classList.toggle("ga-now", i == at);
    // The pill eases to the new line's size (read, then write: one layout).
    const s = spans[at] as HTMLElement;
    const w = s.offsetWidth;
    const h = s.offsetHeight;
    box!.style.width = `${w}px`;
    box!.style.height = `${h}px`;
    const text = hint!.firstElementChild!;
    if (asks(at)) text.setAttribute("aria-describedby", "ga-ask");
    else text.removeAttribute("aria-describedby");
    legible = now() + (motion?.matches ? 0 : fresh ? IN_MS : CHANGE_MS);
    paint();
    return true;
  }
  function make(auto: boolean) {
    const h = (hint = document.createElement("div"));
    h.className = `ga-teaser${beside ? " ga-teaser-side" : ""}`;
    // A single line started by itself is a status message; lines that change are never read out one by one.
    if (auto && !(rotate && !motion?.matches)) h.setAttribute("role", "status");
    const body = document.createElement("button");
    body.type = "button";
    body.className = "ga-teaser-text";
    box = document.createElement("span");
    box.className = "ga-lines";
    for (const line of hintLines) {
      const span = document.createElement("span");
      span.className = "ga-line";
      span.textContent = line;
      box.append(span);
    }
    body.append(box);
    // The greeting opens the chat; a question is asked, through the API a site's own button uses. The hint goes at once
    // (the chat's code may still be on its way) and nothing starts by itself any more in this tab. A press with the
    // pointer asks only a line legible long enough to be read (READ_MS); one from the keyboard was chosen there.
    body.addEventListener("click", (e) => {
      const at = seq.at;
      const read = !e.detail || now() - legible >= READ_MS;
      const question = asks(at) && read ? hintLines[at]! : "";
      remember();
      seq.end();
      if (question) api.ask(question);
      else api.open();
    });
    // What a press on a question does, read as its description (the greeting only opens the chat).
    const ask = document.createElement("span");
    ask.id = "ga-ask";
    ask.hidden = true;
    ask.textContent = ASK_TEXTS[known];
    h.append(body, ask);
    closer(h);
    h.addEventListener("pointerenter", (e) => {
      if (e.pointerType == "touch") return;
      onHint = true;
      px = e.clientX;
      py = e.clientY;
      sync();
    });
    h.addEventListener("pointermove", (e) => ((px = e.clientX), (py = e.clientY)), { passive: true });
    h.addEventListener("pointerleave", (e) => {
      if (e.pointerType == "touch") return;
      onHint = false;
      sync();
    });
    h.addEventListener("focusin", () => {
      focusIn = true;
      sync();
    });
    h.addEventListener("focusout", (e) => {
      if (h.contains(e.relatedTarget as Node | null)) return;
      focusIn = false;
      sync();
    });
    from = 0;
    if (beside) {
      // In the place of the text it replaces: at least as wide (the pill never shrinks under a pointer resting on its far
      // end), and growing from that width.
      const r = launcher.getBoundingClientRect();
      const disc = launcher.querySelector(".ga-look-img,.ga-look-icon")?.getBoundingClientRect().width || r.height;
      if (r.width > disc + 1) from = r.width - disc / 2;
      launcher.classList.remove("ga-l-back");
      launcher.classList.add("ga-l-side-hint");
    }
    launcher.after(h);
    if (from) {
      h.classList.add("ga-swap");
      box.style.width = "0px";
      pad = h.offsetWidth;
      h.style.minWidth = `${from}px`;
      box.style.width = `${Math.max(0, from - pad)}px`;
      // The start of the width's transition.
      void box.offsetWidth;
    }
  }
  /** The close button where the hint has one (closable), placed or taken away when the screen changes. */
  function closer(h: HTMLDivElement) {
    const x = h.querySelector(".ga-teaser-close");
    h.classList.toggle("ga-x", closable());
    if (!closable()) return void x?.remove();
    if (x) return;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "ga-teaser-close";
    close.textContent = "×";
    close.setAttribute("aria-label", LAUNCHER_TEXTS[known][1]);
    close.addEventListener("click", () => {
      hush();
      remember();
      seq.dismiss();
    });
    h.querySelector(".ga-teaser-text")!.after(close);
  }
  /** The hint goes: it leaves the way it came (back into the button's text), then is removed. */
  function hide() {
    const h = hint;
    if (!h) return;
    h.classList.add("ga-out");
    // The focus does not stay on a hint that is going (as when it was removed at once), and Tab does not reach it; the
    // keyboard's way out gives the focus to the button.
    if (h.contains(root.activeElement)) (root.activeElement as HTMLElement).blur();
    h.inert = true;
    if (from) box!.style.width = `${Math.max(0, from - pad)}px`;
    clearTimeout(out);
    if (motion?.matches) gone(h);
    else out = setTimeout(() => gone(h), OUT_MS);
  }
  function gone(h: HTMLDivElement) {
    h.remove();
    if (hint != h) return;
    hint = box = null;
    if (launcher.classList.contains("ga-l-side-hint")) {
      launcher.classList.remove("ga-l-side-hint");
      // The button's text comes back softly where the hint's text went.
      if (from) launcher.classList.add("ga-l-back");
    }
    paint();
    // Closed with the pointer on the hint where it was not over the button (above it, past the text's end): the pointer
    // is now on the page, and its next way onto the button is a new arrival.
    let left = false;
    if (veto && !onButton) {
      const el = root.elementFromPoint?.(px, py);
      if (el && !launcher.contains(el) && el.className != "ga-l-label-close") (left = true), lift();
    }
    if (onHint || focusIn || left) (onHint = focusIn = false), sync();
  }
  /** Closed with the pointer on the hint or the button: the veto, until the pointer leaves. */
  function hush() {
    if (!onHint && !onButton) return;
    veto = true;
    launcher.classList.add("ga-l-veto");
    document.addEventListener("pointermove", unveto, { passive: true });
  }
  /** The veto ends once the pointer has left the button (or moves elsewhere): the text's × works again. */
  function lift() {
    veto = false;
    launcher.classList.remove("ga-l-veto");
    document.removeEventListener("pointermove", unveto);
  }
  function unveto(e: PointerEvent) {
    if (!e.composedPath().some((n) => n == launcher || (n as Element).className == "ga-l-label-close")) lift(), sync();
  }
  /** A hint that came under a resting pointer (in the place of the button's text) holds its line there. */
  function under() {
    if (!hint || onHint || !onButton) return;
    const el = root.elementFromPoint?.(px, py);
    if (el && hint.contains(el)) (onHint = true), sync();
  }

  if (!own) quiet || teaser();
  else seq.start();

  // The focus given back to the button: by the chat closed from the keyboard (app.ts close(), right after its event),
  // and by a hint closed from the keyboard with the focus in it (its ×, Esc), which would drop it to the page. The
  // visitor is leaving, not asking for the hint.
  let back = false;
  const give = () => {
    back = true;
    launcher.focus();
    back = false;
  };
  // A hint's × (the loader's too) pressed without a pointer (Enter, Space, a screen reader) with the focus in the hint:
  // seen before the × removes the hint, the focus given after. A click leaves the focus as it was.
  let x = false;
  root.addEventListener(
    "click",
    (e) =>
      (x =
        !(e as MouseEvent).detail &&
        !!(e.target as Element).closest?.(".ga-teaser-close") &&
        !!(root.activeElement as Element | null)?.closest(".ga-teaser")),
    true,
  );
  root.addEventListener("click", () => x && give());

  // The pointer on the button brings the hint where the console asks for it (teaserOnHover), as the keyboard focus
  // does. A touch is a tap, not a hover: it opens the chat. The moving image does not play on hover: the button only
  // lifts its shadow (CSS).
  launcher.addEventListener("pointerenter", (e) => {
    if (e.pointerType == "touch") return;
    onButton = true;
    px = e.clientX;
    py = e.clientY;
    sync();
    under();
    paint();
  });
  launcher.addEventListener("pointermove", (e) => ((px = e.clientX), (py = e.clientY)), { passive: true });
  launcher.addEventListener("pointerleave", (e) => {
    if (e.pointerType == "touch") return;
    onButton = false;
    lift();
    sync();
    paint();
  });
  api.on("close", () => {
    back = true;
    queueMicrotask(() => (back = false));
  });
  launcher.addEventListener("focus", () => {
    let keyboard = true;
    try {
      keyboard = launcher.matches(":focus-visible");
    } catch {
      /* a browser without :focus-visible */
    }
    focused = keyboard && !back;
    sync();
  });
  launcher.addEventListener("blur", () => {
    focused = false;
    sync();
  });
  // Esc hides the hint: in the widget, for the rest of the tab, as its × (the focus in the hint goes to the button);
  // elsewhere on the page, one the pointer brought (WCAG 1.4.13). The loader's single hint: as its × from the keyboard.
  const onKey = (e: KeyboardEvent) => {
    if (e.key != "Escape") return;
    const inside = e.composedPath().includes(root.host);
    if (!own) {
      if (inside) root.querySelector<HTMLElement>(".ga-teaser-close")?.click();
      return;
    }
    if (!seq.visible || !(inside || onButton || onHint)) return;
    const from = focusIn;
    if (inside) remember();
    hush();
    seq.dismiss();
    if (from) give();
  };
  document.addEventListener("keydown", onKey, true);
  // No timer runs while the tab is hidden, also a page opened in a background tab: the hint goes on where it was when
  // the visitor comes back.
  const onVisible = () => seq.freeze(document.visibilityState == "hidden");
  document.addEventListener("visibilitychange", onVisible);
  onVisible();
  // Motion reduced meanwhile: the moving image stops, and no line changes by itself any more. A screen that becomes
  // touchable: the ×.
  const onMotion = () => (paint(), motion?.matches && seq.calm());
  const onTouch = () => hint && closer(hint);
  motion?.addEventListener?.("change", onMotion);
  touch?.addEventListener?.("change", onTouch);
  // Removed with the widget (the React package destroys it and starts it again on the same page).
  const destroy = api.destroy;
  api.destroy = () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("visibilitychange", onVisible);
    motion?.removeEventListener?.("change", onMotion);
    touch?.removeEventListener?.("change", onTouch);
    redrawn.disconnect();
    lift();
    seq.end();
    destroy();
  };
  api.on("open", () => {
    // A hint of its own does not start again in this tab (the loader marks its own hint).
    if (own) remember();
    still = true;
    seq.end();
    paint();
  });
};
window.__mAiALook = look;
