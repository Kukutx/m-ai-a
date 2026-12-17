/**
 * All widget CSS lives in the Shadow DOM, so host page styles cannot leak in or out.
 *
 * Theming: every visual decision is a design token (a CSS custom property) with its default on :host.
 * Presets (presets.ts) and saved theme settings replace tokens through a separate :host rule; host pages can
 * override any token with `[data-m-ai-a]{--ga-…:…}`, which wins because outer rules beat :host.
 * Structural variants are host attributes: data-ga-header (plain|solid), data-ga-suggestions (cards|list),
 * data-ga-messages (bubble|boxed), data-ga-feedback (icons|text), data-ga-meta (none|name-time),
 * data-ga-meta-show (hover|always), data-ga-sections, data-ga-scheme (light|dark). Docs: docs/theming.md.
 */
import { DEFAULT_Z_INDEX_OPEN, SYSTEM_FONT } from "./presets.js";

export const STYLES = /* css */ `
:host{all:initial;
  /* colour */
  --ga-accent:#2563eb;--ga-accent-text:#fff;--ga-accent-link:#1d4ed8;--ga-accent-ui:var(--ga-accent);--ga-focus:var(--ga-accent-link);
  --ga-bg:#ffffff;--ga-fg:#16181d;--ga-muted:#5f6672;--ga-faint:#6b7280;--ga-border:#e4e6ea;--ga-surface:#f3f4f6;
  --ga-surface-2:#f8f9fa;--ga-code-bg:#f3f4f6;--ga-danger:#b42318;--ga-scroll:rgba(16,24,40,.22);--ga-scroll-hover:rgba(16,24,40,.38);
  --ga-shadow:0 24px 56px -12px rgba(16,24,40,.28),0 8px 20px -8px rgba(16,24,40,.14),0 1px 3px rgba(16,24,40,.06);
  /* type */
  --ga-font:${SYSTEM_FONT};
  --ga-font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--ga-font-size:14.5px;--ga-line-height:1.55;
  --ga-font-size-sm:calc(var(--ga-font-size) * .875);--ga-font-size-xs:calc(var(--ga-font-size) * .8);
  --ga-title-size:15px;--ga-title-weight:600;--ga-heading-size:22px;--ga-heading-weight:650;--ga-heading-color:inherit;
  /* every text size times --ga-text-scale (the saved text size and the visitor's browser setting, theme-base.ts) */
  --ga-text-scale:1;--ga-fs:calc(var(--ga-font-size) * var(--ga-text-scale));--ga-fs-sm:calc(var(--ga-font-size-sm) * var(--ga-text-scale));
  --ga-fs-xs:calc(var(--ga-font-size-xs) * var(--ga-text-scale));--ga-fs-title:calc(var(--ga-title-size) * var(--ga-text-scale));
  --ga-fs-heading:calc(var(--ga-heading-size) * var(--ga-text-scale));
  /* shape: every radius derives from --ga-radius, so radius 0 squares the whole widget */
  --ga-radius:16px;--ga-radius-sm:min(8px,var(--ga-radius));--ga-radius-md:min(12px,var(--ga-radius));
  --ga-radius-bubble:min(18px,calc(var(--ga-radius) * 1.125));--ga-radius-tail:min(6px,var(--ga-radius));--ga-radius-panel:min(20px,calc(var(--ga-radius) * 1.125));
  /* the field, the quick replies: pills, square only with radius 0 */
  --ga-radius-input:calc(var(--ga-radius) * 99);
  --ga-radius-control:50%;--ga-radius-pill:999px;--ga-avatar-radius:50%;--ga-composer-focus:var(--ga-accent-ui);
  /* the frame of an inline chat: 0 and none for one docked to the edges of a side panel */
  --ga-inline-radius:var(--ga-radius);--ga-inline-border:1px solid var(--ga-border);
  /* layout */
  --ga-width:400px;--ga-max-height:680px;--ga-offset-x:20px;--ga-offset-y:20px;--ga-launcher-size:56px;--ga-gap:12px;--ga-z-index:2147483000;--ga-z-index-open:${DEFAULT_Z_INDEX_OPEN};
  --ga-panel-bottom:calc(var(--ga-offset-y) + var(--ga-launcher-size) + var(--ga-gap));
  /* Above the panel: the button's distance from the bottom, at most 20px (a raised button does not lower the panel's top). */
  --ga-panel-top:min(var(--ga-offset-y),20px);
  /* components */
  --ga-header-bg:transparent;--ga-header-fg:inherit;--ga-header-border:var(--ga-border);--ga-header-button:var(--ga-muted);
  --ga-header-button-hover:var(--ga-surface);--ga-label-color:var(--ga-muted);--ga-label-weight:600;--ga-label-case:none;--ga-label-spacing:normal;--ga-label-size:var(--ga-fs-sm);--ga-disclaimer-align:center;--ga-user-bg:var(--ga-accent);--ga-user-fg:var(--ga-accent-text);
  --ga-card-bg:var(--ga-bg);--ga-tint:color-mix(in srgb,var(--ga-accent) 9%,var(--ga-bg));--ga-header-shadow:0 1px 0 rgba(16,24,40,.06),0 6px 14px -8px rgba(16,24,40,.28);
  --ga-launcher-bg:var(--ga-accent);--ga-launcher-fg:var(--ga-accent-text);--ga-launcher-radius:50%;--ga-launcher-pill-radius:26px;--ga-launcher-border:none;
  --ga-launcher-shadow:0 6px 24px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12)}
:host([data-ga-scheme=dark]){--ga-bg:#17181b;--ga-fg:#ececee;--ga-muted:#a4a8b1;--ga-faint:#8e939c;--ga-border:#2c2e33;--ga-surface:#25272c;
  --ga-surface-2:#1e2024;--ga-code-bg:#222429;--ga-shadow:0 24px 56px -12px rgba(0,0,0,.6),0 8px 20px -8px rgba(0,0,0,.4);--ga-danger:#f97066;--ga-card-bg:var(--ga-surface);
  --ga-tint:color-mix(in srgb,var(--ga-accent) 14%,var(--ga-bg));--ga-header-shadow:0 1px 0 rgba(0,0,0,.4),0 6px 14px -8px rgba(0,0,0,.6);
  --ga-scroll:rgba(255,255,255,.2);--ga-scroll-hover:rgba(255,255,255,.34)}
*,*::before,*::after{box-sizing:border-box}
/* The open panel stacks above the button: over accessibility and cookie widgets, which may cover the button. Where
   the window leaves less than 480px above it (a raised button, a laptop), the panel comes down over the button, which
   it can close itself. */
.ga-panel{color-scheme:light;z-index:var(--ga-z-index-open);
  position:fixed;right:var(--ga-offset-x);width:var(--ga-width);
  bottom:var(--ga-panel-bottom);
  bottom:max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100vh - var(--ga-panel-top) - 480px)));
  bottom:max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100dvh - var(--ga-panel-top) - 480px)));
  height:min(var(--ga-max-height),calc(100vh - var(--ga-panel-bottom) - var(--ga-offset-y)));
  height:min(var(--ga-max-height),calc(100vh - max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100vh - var(--ga-panel-top) - 480px))) - var(--ga-panel-top)));
  height:min(var(--ga-max-height),calc(100dvh - max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100dvh - var(--ga-panel-top) - 480px))) - var(--ga-panel-top)));
  display:flex;flex-direction:column;background:var(--ga-bg);color:var(--ga-fg);border:1px solid var(--ga-border);
  border-radius:var(--ga-radius-panel);box-shadow:var(--ga-shadow);overflow:hidden;
  font:var(--ga-fs)/var(--ga-line-height) var(--ga-font);
  -webkit-font-smoothing:antialiased;text-align:start;opacity:0;transform:translateY(12px);
  transform-origin:bottom right;transition:opacity .18s cubic-bezier(.2,.8,.2,1),transform .18s cubic-bezier(.2,.8,.2,1),width .2s ease,height .2s ease;pointer-events:none;visibility:hidden}
.ga-panel.ga-left{right:auto;left:var(--ga-offset-x);transform-origin:bottom left}
.ga-panel.ga-open{opacity:1;transform:none;pointer-events:auto;visibility:visible}
.ga-panel.ga-expanded{width:min(760px,calc(100vw - 2 * var(--ga-offset-x)));
  height:calc(100vh - var(--ga-panel-bottom) - var(--ga-offset-y));
  height:calc(100vh - max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100vh - var(--ga-panel-top) - 480px))) - var(--ga-panel-top));
  height:calc(100dvh - max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(100dvh - var(--ga-panel-top) - 480px))) - var(--ga-panel-top))}
.ga-panel.ga-dark{color-scheme:dark}
/* Scrollbars: thin, theme-coloured, no arrow buttons (the system default is a light bar with arrows, also in dark mode),
   only where there is more to scroll: then always, as the sign that more follows (8px since 1.0.54). */
.ga-panel ::-webkit-scrollbar{width:8px;height:8px}
.ga-panel ::-webkit-scrollbar-track,.ga-panel ::-webkit-scrollbar-corner{background:transparent}
.ga-panel ::-webkit-scrollbar-button{display:none;width:0;height:0}
.ga-panel ::-webkit-scrollbar-thumb{background:var(--ga-scroll);border-radius:4px;border:2px solid transparent;background-clip:padding-box}
.ga-panel ::-webkit-scrollbar-thumb:hover{background:var(--ga-scroll-hover);background-clip:padding-box}
@supports not selector(::-webkit-scrollbar){.ga-panel *{scrollbar-width:thin;scrollbar-color:var(--ga-scroll) transparent}}
/* Full screen on phones and on short viewports (landscape phones, 200% zoom). Keep in sync with FULLSCREEN in app.ts. */
@media (max-width:640px),(max-height:500px){
  .ga-panel,.ga-panel.ga-expanded{inset:0;width:100%;height:100%;border-radius:0;border:0;transform:translateY(16px)}
  .ga-panel.ga-open{transform:none}
  .ga-expand{display:none!important}
}
/* inline mode: fills the host element, sits in the page flow */
.ga-panel.ga-inline,.ga-panel.ga-inline.ga-open{position:relative;inset:auto;z-index:var(--ga-z-index);width:100%;height:100%;min-height:360px;
  border-radius:var(--ga-inline-radius);border:var(--ga-inline-border);box-shadow:none;transform:none;transition:none}
@media (prefers-reduced-motion:reduce){.ga-panel{transition:none}}
/* The loader hides the whole widget when printing (:host); this keeps the panel out of a printed page with it. */
@media print{.ga-panel{display:none!important}}
.ga-panel [hidden]{display:none!important}
.ga-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}

/* header */
.ga-header{position:relative;z-index:2;display:flex;align-items:center;gap:0;padding-block:12px;padding-inline:14px 8px;border-bottom:1px solid var(--ga-header-border);min-height:64px;flex:none;
  background:var(--ga-header-bg);color:var(--ga-header-fg);box-shadow:var(--ga-header-shadow)}
.ga-title{flex:1;min-width:0;display:flex;align-items:center;gap:10px;margin-inline-end:6px}
.ga-title-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ga-title h2{margin:0;font:inherit;font-weight:var(--ga-title-weight);font-size:var(--ga-fs-title);line-height:1.25;letter-spacing:normal;
  overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
/* Under the name, in one quiet style: the subtitle (cut if long). */
.ga-title-sub{display:flex;gap:6px;font-size:var(--ga-fs-xs);line-height:1.3;font-weight:400;color:var(--ga-muted)}
/* "Name · IA · 11:39" under answers: plain text, no box. The name and its dots are one item (the dot stays between the
   name and the tag in a right-to-left panel too), whole or not at all: where it does not fit beside the tag and the
   time (a narrow phone with large text, a long name) it goes, with its dots, and "IA · 11:39" stays rather than a stub
   such as "Assistente d…" (the line is laid out from its end and wraps onto a second line it hides). Decided by the
   room alone, at any width, language and text size; the name is read out before the answer anyway. */
.ga-who{display:flex;gap:6px;flex:none}
.ga-ai>[title]{cursor:help}
/* A long subtitle is cut, never wrapped. */
.ga-subtitle{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ga-avatar{width:32px;height:32px;border-radius:var(--ga-avatar-radius);background:var(--ga-accent);color:var(--ga-accent-text);display:grid;place-items:center;flex:none;overflow:hidden}
/* A picture (the button's or the header's own, headerIconUrl) on a round disc in the panel's colour (1.0.54): whole,
   and visible whatever its colours and the header's. */
.ga-avatar.ga-avatar-img{background:var(--ga-bg);border-radius:var(--ga-avatar-radius);padding:4px;box-shadow:0 0 0 1px var(--ga-border)}
.ga-avatar.ga-avatar-own{width:32px;height:32px}
.ga-avatar-own .ga-look-img{width:100%;height:100%}
.ga-look-icon{display:grid;place-items:center}
.ga-look-img{display:block;object-fit:contain}
.ga-icon-btn{width:36px;height:36px;border:0;background:transparent;color:var(--ga-muted);border-radius:var(--ga-radius-control);display:grid;place-items:center;cursor:pointer;padding:0;flex:none}
.ga-icon-btn:hover{background:var(--ga-surface);color:var(--ga-fg)}
.ga-icon-btn[aria-disabled=true]{opacity:.6;cursor:default}
.ga-icon-btn[aria-disabled=true]:hover{background:transparent}
.ga-header .ga-icon-btn{width:34px;height:34px;color:var(--ga-header-button)}
.ga-header .ga-icon-btn:hover,.ga-header .ga-icon-btn[aria-expanded=true]{background:var(--ga-header-button-hover);color:var(--ga-header-fg)}
.ga-icon-btn[hidden]{display:none}
/* On touch screens every round button answers a 44px touch around it, whatever its drawn size (1.0.54). */
@media (pointer:coarse){.ga-icon-btn,.ga-send{position:relative}.ga-icon-btn::before,.ga-send::before{content:"";position:absolute;inset:calc((100% - 44px) / 2)}}
button:focus-visible,a:focus-visible,textarea:focus-visible,[tabindex="0"]:focus-visible{outline:2px solid var(--ga-focus);outline-offset:2px}
/* "More" menu in the header (new conversation, history) */
.ga-menu-wrap{position:relative;flex:none;display:flex}
.ga-menu{position:absolute;top:calc(100% + 6px);inset-inline-end:0;z-index:3;min-width:210px;max-width:min(300px,calc(100vw - 24px));padding:4px;
  background:var(--ga-bg);color:var(--ga-fg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);box-shadow:0 8px 28px rgba(16,24,40,.18)}
.ga-menu-item{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;border:0;background:none;color:inherit;font:inherit;text-align:start;
  border-radius:max(0px,calc(var(--ga-radius-sm) - 2px));cursor:pointer}
.ga-menu-item:hover,.ga-menu-item:focus{background:var(--ga-surface)}
.ga-menu-item:focus-visible{outline-offset:-2px}
.ga-menu-item svg{flex:none;color:var(--ga-muted)}
/* The language choices: a heading like the other small labels, a check on the one in use */
.ga-menu-item:not([hidden])~.ga-menu-group{margin-top:4px;padding-top:4px;border-top:1px solid var(--ga-border)}
.ga-menu-label{padding:6px 10px 2px;font-size:var(--ga-fs-xs);line-height:1.4;font-weight:var(--ga-label-weight);color:var(--ga-label-color);text-transform:var(--ga-label-case);letter-spacing:var(--ga-label-spacing)}
.ga-menu-item[role=menuitemradio] svg{visibility:hidden}
.ga-menu-item[aria-checked=true] svg{visibility:visible;color:inherit}
/* An item with a line under it (keep on this device) */
.ga-menu-text{display:flex;flex-direction:column;min-width:0}
.ga-menu-hint{font-size:var(--ga-fs-xs);line-height:1.4;color:var(--ga-muted)}

/* body */
/* position: what is placed absolutely inside it (the labels read out, .ga-sr) stays inside the scrolled body; else it
   hangs off the panel, which then holds hidden scroll height, and a screen reader or find-in-page moving there shifts the
   whole panel up out of reach. */
.ga-body{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scroll-behavior:smooth;padding:16px 16px 8px}
@media (prefers-reduced-motion:reduce){.ga-body{scroll-behavior:auto}}
/* The start screen on one spacing scale (1.0.54): 16px between its parts, 8px from a heading to its list. */
.ga-welcome{position:relative;display:flex;flex-direction:column;gap:16px;padding:4px 4px 8px}
/* The header's colour flows into the top of an empty chat (1.0.54): a soft fade from a tint of it to the panel. */
.ga-body{isolation:isolate}
.ga-body>.ga-welcome:first-child::before{content:"";position:absolute;z-index:-1;top:-16px;inset-inline:-16px;height:240px;pointer-events:none;
  background:linear-gradient(var(--ga-tint),var(--ga-bg))}
.ga-welcome h2{margin:0;font-size:var(--ga-fs-heading);line-height:1.3;font-weight:var(--ga-heading-weight);letter-spacing:-.015em;color:var(--ga-heading-color);text-wrap:balance}
/* A long greeting reads as a paragraph, in the text's size, colour and weight (1.0.54; a little larger in 1.0.50). */
.ga-welcome h2.ga-long{font-size:var(--ga-fs);line-height:var(--ga-line-height);font-weight:400;letter-spacing:normal;color:var(--ga-fg);text-wrap:pretty}
.ga-intro{margin:4px 0 0;color:var(--ga-muted)}
/* The picture beside the greeting (welcomeImageUrl, 1.0.54; above it until 1.0.53), as the assistant's picture is beside
   its answers: 56px high, its room kept while it loads; a short greeting in the middle of its height. None at 480px or
   less (below). */
.ga-hello{display:flex;align-items:flex-start;gap:12px}
.ga-hello-text{flex:1;min-width:0;align-self:center}
.ga-welcome-img{display:block;flex:none;width:auto;height:56px;max-width:112px;object-fit:contain}
/* Back to the conversation the open left for a new one (1.0.54): a quiet row in the muted text's colour, as wide as its words. */
.ga-previous{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;min-height:32px;padding:4px 0;font:inherit;font-size:var(--ga-fs-sm);
  color:var(--ga-muted);background:none;border:0;cursor:pointer;text-align:start;text-decoration:underline;text-underline-offset:3px}
.ga-previous:hover{color:var(--ga-fg)}
.ga-previous svg{flex:none;width:16px;height:16px}
@media (pointer:coarse){.ga-previous{min-height:44px}}
.ga-section{display:flex;flex-direction:column;gap:8px;min-width:0}
.ga-section-title{margin:0;font-size:var(--ga-label-size);line-height:1.4;font-weight:var(--ga-label-weight);color:var(--ga-label-color);text-transform:var(--ga-label-case);letter-spacing:var(--ga-label-spacing)}
.ga-section .ga-suggestions{margin-top:0}
.ga-notice{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);
  background:var(--ga-surface-2);color:var(--ga-fg);text-decoration:none;font-size:var(--ga-fs-sm);line-height:1.45}
.ga-notice>svg:first-child{flex:none;color:var(--ga-accent-link);margin-top:1px}
.ga-notice>svg:last-child:not(:first-child){flex:none;color:var(--ga-faint);margin-inline-start:auto;margin-top:2px}
a.ga-notice:hover{border-color:var(--ga-faint)}
.ga-notice-text{flex:1;min-width:0;overflow-wrap:anywhere}
.ga-icon-btn[data-open]{position:relative}
.ga-icon-btn[data-open]::after{content:"";position:absolute;top:6px;inset-inline-end:6px;width:8px;height:8px;border-radius:50%;background:var(--ga-faint);box-shadow:0 0 0 2px var(--ga-bg)}
.ga-icon-btn[data-open=true]::after{background:#16a34a}
.ga-contact-form{display:flex;flex-direction:column;gap:8px;margin:6px 0;padding:12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);background:var(--ga-bg);font-size:var(--ga-fs-sm)}
.ga-contact-form p{margin:0}
.ga-contact-field{display:flex;flex-direction:column;gap:4px;color:var(--ga-muted)}
.ga-contact-field input,.ga-contact-field textarea{font:inherit;color:var(--ga-fg);background:var(--ga-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);padding:8px 10px;resize:vertical}
.ga-contact-field [aria-invalid=true]{border-color:var(--ga-danger)}
.ga-contact-error{color:var(--ga-danger)}
.ga-contact-privacy{color:var(--ga-muted);font-size:var(--ga-fs-xs)}
.ga-contact-privacy a{color:var(--ga-accent-link)}
.ga-contact-form .ga-btn{align-self:flex-start}
.ga-contact-sent{margin:6px 0;font-size:var(--ga-fs-sm)}
.ga-links{display:flex;flex-direction:column;gap:8px}
.ga-link-card{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);color:var(--ga-fg);text-decoration:none;
  background:var(--ga-card-bg);box-shadow:0 1px 2px rgba(16,24,40,.05)}
.ga-link-card:hover{background:var(--ga-surface-2);border-color:var(--ga-faint)}
.ga-link-card svg{flex:none;color:var(--ga-accent-link)}
/* The link's own icon on a round tint of the theme colour (1.0.54). */
.ga-link-card>svg:first-child{box-sizing:content-box;padding:8px;border-radius:50%;background:var(--ga-tint)}
.ga-link-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}
.ga-link-text b{font-weight:600}
.ga-link-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);line-height:1.4}
.ga-link-text b{line-height:1.35}
.ga-suggestions{display:flex;flex-direction:column;gap:8px;margin-top:4px}
.ga-suggestion{text-align:start;font:inherit;color:var(--ga-fg);background:var(--ga-card-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding:10px 14px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;
  box-shadow:0 1px 2px rgba(16,24,40,.05)}
@media (hover:hover){.ga-suggestion:hover{background:var(--ga-surface-2);border-color:var(--ga-faint)}}
.ga-suggestion svg{flex:none;color:var(--ga-faint)}
.ga-panel[dir=rtl] :is(.ga-suggestion,.ga-link-card,.ga-notice,.ga-source,.ga-help-row,.ga-menu-item,.ga-content a) svg.ga-dir{transform:scaleX(-1)}

.ga-msg{margin:0 0 18px;display:flex;flex-direction:column}
.ga-body:focus,.ga-msg:focus{outline:none}
.ga-msg-user{align-items:flex-end}
/* The assistant's picture beside its answers (messageIconUrl): everything in the answer starts after it. */
.ga-msg.ga-with-icon,.ga-greet.ga-with-icon{position:relative;padding-inline-start:38px}
.ga-msg-icon{position:absolute;top:0;inset-inline-start:0;width:28px;height:28px;object-fit:contain;border-radius:50%;background:var(--ga-bg);box-shadow:0 0 0 1px var(--ga-border)}
/* The picture on the first answer of a group only (1.0.54). */
.ga-msg-assistant.ga-with-icon+.ga-msg-assistant.ga-with-icon>.ga-msg-icon{visibility:hidden}
.ga-meta{display:flex;flex-flow:row-reverse wrap;justify-content:flex-end;align-items:baseline;gap:6px;height:1.3em;overflow:hidden;overflow:clip;margin-top:4px;font-size:var(--ga-fs-xs);line-height:1.3;color:var(--ga-muted);white-space:nowrap}
.ga-meta>.ga-ai{order:-1}
.ga-meta>:nth-last-child(2){order:-2}
.ga-meta>:last-child{order:-3}
.ga-meta b{font-weight:400}
/* The line under an answer sits in the row with its copy button (message-view.ts): after the copy and rating icons, or,
   with rating as text, at the start of the copy button's part, the button at its end. Under the whole answer, in one
   place for every answer. That part goes under the rating when it does not fit beside it, in both modes, so the line is
   read whole and nothing moves when it shows. Shown always, the line goes under the icons too when it does not fit
   beside them (on hover their row keeps one line, below). With rating as text the line and the copy button keep one
   line, so the button never stands alone. Where the name does not fit, it goes whole (.ga-who). Without a copy button
   (a failed or stopped answer, a person's reply) the line is the message's last part, as under a question. A button's
   focus ring keeps a clear gap from the line's words: 8px at least (the ring is 4px out of the button). */
.ga-actions>.ga-meta{margin:0;margin-inline-start:6px;min-width:0}
.ga-actions>button:last-of-type{margin-inline-end:4px}
.ga-copy-row{display:flex;align-items:center;gap:12px;flex:1 1 auto;min-width:0}
.ga-copy-row>.ga-meta{margin:0;min-width:0}
/* messageMetaShow "hover" (1.0.50, the default): the line shows when the pointer, the keyboard focus or a tap reaches the
   message, so nothing moves when it comes; still read by screen readers. A reply by a person on the team and a question
   not sent keep theirs in view. Beside the icons it takes no room of its own: their row keeps one line, the line cut in
   the room beside them; last, it lies over the space kept under every message. The pointer only where it can hover,
   and not after a touch (.ga-touch, message-view.ts): the hover a tap leaves behind would keep the line once a second
   tap hid it, so the tap alone shows and hides it there. */
:host([data-ga-meta-show=hover]) .ga-msg{margin-bottom:calc(var(--ga-fs-xs) * 1.3 + 8px)}
:host([data-ga-meta-show=hover]) .ga-actions-meta:not(.ga-actions-text){flex-wrap:nowrap}
:host([data-ga-meta-show=hover]) .ga-meta:not(.ga-meta-keep){opacity:0;pointer-events:none;transition:opacity .15s ease}
:host([data-ga-meta-show=hover]) .ga-msg>.ga-meta:not(.ga-meta-keep){margin-top:2px;margin-bottom:calc(-2px - var(--ga-fs-xs) * 1.3)}
:host([data-ga-meta-show=hover]) :is(.ga-msg:focus-within,.ga-msg.ga-meta-on) .ga-meta{opacity:1;pointer-events:auto}
@media (hover:hover){:host([data-ga-meta-show=hover]) .ga-body:not(.ga-touch) .ga-msg:hover .ga-meta{opacity:1;pointer-events:auto}}
/* The same for the copy and rating buttons of earlier answers (as in ChatGPT and Claude): in place, so nothing moves;
   the latest answer keeps them in view. A button reached with the keyboard shows them. */
:host([data-ga-meta-show=hover]) .ga-msg:not(:last-child)>.ga-actions{opacity:0;pointer-events:none;transition:opacity .15s ease}
:host([data-ga-meta-show=hover]) :is(.ga-msg:focus-within,.ga-msg.ga-meta-on)>.ga-actions{opacity:1;pointer-events:auto}
@media (hover:hover){:host([data-ga-meta-show=hover]) .ga-body:not(.ga-touch) .ga-msg:hover>.ga-actions{opacity:1;pointer-events:auto}}
/* Before a notice (a person took over, a request was sent) the answer keeps its actions in view, and the notice comes
   about 30px under them (1.0.54). Only where the has selector is known: elsewhere (Chrome before 105, Firefox before 121, Safari
   before 15.4) a rule with it would be dropped whole, so the rule above, which hides earlier answers' buttons, has none. */
@supports selector(:has(a)){
:host([data-ga-meta-show=hover]) .ga-msg:has(+.ga-msg-notice)>.ga-actions{opacity:1;pointer-events:auto}
:host([data-ga-meta-show=hover]) .ga-msg:has(+.ga-msg-notice){margin-bottom:18px}
}
/* Notices (the visitor's choice, the office's card) have no name or time under them: close to what follows (1.0.54). */
.ga-msg.ga-msg-notice,:host([data-ga-meta-show=hover]) .ga-msg.ga-msg-notice{margin-bottom:10px}
/* Under the question whether to continue (1.0.50): the greeting only, the quick replies once the visitor chose. */
.ga-resume~.ga-welcome .ga-suggestions{display:none}
@media (prefers-reduced-motion:reduce){.ga-meta,.ga-actions{transition:none!important}}
.ga-bubble{max-width:85%;background:var(--ga-user-bg);color:var(--ga-user-fg);padding:10px 14px;border-radius:var(--ga-radius-bubble);border-end-end-radius:var(--ga-radius-tail);
  white-space:pre-wrap;overflow-wrap:anywhere}
.ga-msg-assistant .ga-content,.ga-greet .ga-content{overflow-wrap:anywhere;min-height:1.5em}
/* Answers and the greeting in a bubble on the light surface (1.0.54), the corner by the picture smaller; a person's
   replies in a tint of the theme colour. data-ga-messages=boxed keeps them full width (below). */
:is(.ga-msg-assistant,.ga-greet) .ga-content{width:fit-content;max-width:100%;padding:10px 14px;background:var(--ga-surface);border-radius:var(--ga-radius-bubble);
  border-start-start-radius:var(--ga-radius-tail)}
.ga-msg-person .ga-content{background:var(--ga-tint)}
.ga-greet .ga-content+.ga-content{border-start-start-radius:var(--ga-radius-bubble)}
.ga-content>:first-child{margin-top:0}.ga-content>:last-child{margin-bottom:0}
.ga-content p{margin:0 0 10px}
.ga-content :is(h3,h4,h5,h6){margin:14px 0 6px;font-size:1.05em;line-height:1.35}
.ga-content :is(h5,h6){font-size:1em}
.ga-content ul,.ga-content ol{margin:0 0 10px;padding-inline-start:22px}
.ga-content li{margin:3px 0}
.ga-content a{color:var(--ga-accent-link);text-decoration:underline;text-underline-offset:2px}
.ga-content a:not(.ga-link-action,.ga-cite):hover{text-decoration-thickness:2px}
.ga-content a svg{display:inline-block;width:.85em;height:.85em;margin-inline-start:2px;vertical-align:-.05em}
/* A link alone in its paragraph is the answer's action (book, apply, pay): a button in the site's link colour. */
.ga-content a.ga-link-action{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:7px 14px;border:1px solid var(--ga-accent-link);border-radius:var(--ga-radius-sm);
  background:var(--ga-bg);color:var(--ga-accent-link);font-weight:600;text-decoration:none}
.ga-content a.ga-link-action:hover{background:var(--ga-accent-link);color:var(--ga-bg)}
/* Its source numbers beside it: the button gets narrower rather than leaving them alone on the next line. */
.ga-content p.ga-action{display:flex;align-items:center;gap:4px}
.ga-content code{font:.875em/1.5 var(--ga-font-mono);background:var(--ga-code-bg);padding:1px 5px;border-radius:var(--ga-radius-sm)}
.ga-content pre{background:var(--ga-code-bg);padding:10px 12px;border-radius:var(--ga-radius-md);overflow-x:auto;margin:0 0 10px}
.ga-content pre code{background:none;padding:0;white-space:pre}
.ga-content blockquote{margin:0 0 10px;padding-inline-start:12px;border-inline-start:3px solid var(--ga-border);color:var(--ga-muted)}
.ga-content hr{border:0;border-top:1px solid var(--ga-border);margin:12px 0}
.ga-table{overflow-x:auto;max-width:100%;margin:0 0 10px}
.ga-content table{border-collapse:collapse;font-size:var(--ga-fs-sm)}
.ga-content th,.ga-content td{border:1px solid var(--ga-border);padding:5px 8px;text-align:start;vertical-align:top}
/* Table cells wrap between words only: "Giorni" must not break as "Gior/ni"; a wide table scrolls instead. */
.ga-content :is(th,td){overflow-wrap:normal;word-break:normal;min-width:4.5em}
.ga-content th{background:var(--ga-surface-2)}
/* A source's number: small, raised, muted, tight to the word before it (1.0.50). The muted text on the panel's colour
   with a hairline (1.0.54): at least 4.5:1 in every preset, light and dark, also inside a bubble (test: contrast.test.ts). */
.ga-cite{display:inline-grid;place-items:center;min-width:1.1em;height:1.3em;padding:0 .25em;margin:0 0 0 .1em;border-radius:var(--ga-radius-sm);font-size:.7em;font-weight:600;
  line-height:1;vertical-align:.5em;background:var(--ga-bg);box-shadow:inset 0 0 0 1px var(--ga-border);color:var(--ga-muted);text-decoration:none!important;border:0;cursor:pointer;font-family:inherit}
.ga-content .ga-cite{color:var(--ga-muted)}
a.ga-cite:hover,button.ga-cite:hover,.ga-content a.ga-cite:hover{background:var(--ga-accent);color:var(--ga-accent-text)}
/* Streaming caret: at the end of the last line of text, not on a line of its own. */
.ga-caret>:last-child:not(ul,ol,.ga-table)::after,.ga-caret>:is(ul,ol):last-child>li:last-child::after{content:"";display:inline-block;width:7px;height:1em;
  margin-inline-start:2px;vertical-align:-.15em;background:var(--ga-fg);opacity:.55;animation:ga-blink 1s steps(2) infinite}
@keyframes ga-blink{50%{opacity:0}}
.ga-status{display:flex;align-items:center;gap:8px;color:var(--ga-muted);font-size:var(--ga-fs-sm)}
.ga-dots{display:inline-flex;align-items:center;gap:4px;height:1.5em}
.ga-dots i{width:7px;height:7px;border-radius:50%;background:currentColor;opacity:.35;animation:ga-bounce 1.4s infinite ease-in-out}
.ga-dots i:nth-child(2){animation-delay:.18s}.ga-dots i:nth-child(3){animation-delay:.36s}
@keyframes ga-bounce{0%,70%,100%{opacity:.35;transform:none}35%{opacity:.9;transform:translateY(-2px)}}
@media (prefers-reduced-motion:reduce){.ga-dots i,.ga-caret>*::after,.ga-caret li::after{animation:none}}

/* The sources: a compact list, rows without boxes (1.0.50). */
.ga-sources{margin-top:12px;display:flex;flex-direction:column;gap:0}
.ga-sources-label{margin-bottom:2px;font-size:var(--ga-label-size);font-weight:var(--ga-label-weight);color:var(--ga-label-color);text-transform:var(--ga-label-case);letter-spacing:var(--ga-label-spacing)}
.ga-source{display:flex;gap:8px;align-items:flex-start;padding:5px 6px;margin-inline:-6px;border:0;border-radius:var(--ga-radius-sm);color:inherit;text-decoration:none;font-size:var(--ga-fs-sm);line-height:1.4;background:none}
a.ga-source:hover,button.ga-source:hover{background:var(--ga-surface-2)}
a.ga-source:hover span,button.ga-source:hover span{text-decoration:underline;text-underline-offset:2px}
button.ga-source{font:inherit;font-size:var(--ga-fs-sm);width:100%;text-align:start;cursor:pointer}
.ga-source b{flex:none;min-width:18px;height:18px;margin-top:1px;display:grid;place-items:center;border-radius:var(--ga-radius-sm);background:var(--ga-surface);font-size:var(--ga-fs-xs);color:var(--ga-muted)}
.ga-source span{flex:1;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ga-source>svg{flex:none;margin-top:2px;color:var(--ga-faint);opacity:.7}
.ga-source-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ga-source-verified{font-size:var(--ga-fs-xs);color:var(--ga-accent-link)}
.ga-source-date{flex:none;margin-inline-start:auto;padding-inline-start:6px;font-size:var(--ga-fs-xs);color:var(--ga-faint);white-space:nowrap}
.ga-source.ga-flash{background:var(--ga-surface);box-shadow:inset 0 0 0 1px var(--ga-accent-ui,var(--ga-accent))}

.ga-actions{display:flex;align-items:center;flex-wrap:wrap;gap:2px;margin-top:6px;margin-inline-start:-6px;color:var(--ga-faint)}
.ga-actions .ga-icon-btn{width:30px;height:30px;color:var(--ga-faint)}
.ga-actions .ga-icon-btn:hover{color:var(--ga-fg);background:var(--ga-surface)}
/* Pressed: filled icon and a background, not only another colour. */
.ga-actions .ga-icon-btn[aria-pressed="true"]{color:var(--ga-accent-link);background:var(--ga-surface)}
.ga-actions .ga-icon-btn[aria-pressed="true"] svg{fill:currentColor}
.ga-actions.ga-actions-text{gap:6px 12px;margin-inline-start:0;margin-top:10px}
.ga-actions-text .ga-copy{margin-inline-start:auto}
.ga-rate{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;font-size:var(--ga-fs-sm);color:var(--ga-muted)}
.ga-rate-btn{display:inline-flex;align-items:center;gap:4px;min-width:48px;justify-content:center;font:inherit;font-weight:600;padding:3px 12px;
  border:1px solid var(--ga-accent-link);border-radius:var(--ga-radius-sm);background:var(--ga-bg);color:var(--ga-accent-link);cursor:pointer}
.ga-rate-btn:hover{background:var(--ga-surface)}
.ga-rate-btn[aria-pressed=true]{background:var(--ga-accent);border-color:var(--ga-accent);color:var(--ga-accent-text)}
.ga-rate-btn svg{display:none}
.ga-rate-btn[aria-pressed=true] svg{display:block}
.ga-note{font-size:var(--ga-fs-xs);color:var(--ga-muted);margin-top:4px}
.ga-error{display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:var(--ga-danger);font-size:var(--ga-fs-sm);margin-top:4px}
.ga-error-alt{margin-top:12px;display:flex;flex-direction:column;gap:6px}
.ga-link-btn{font:inherit;font-size:var(--ga-fs-sm);background:none;border:1px solid var(--ga-border);color:var(--ga-fg);border-radius:var(--ga-radius-sm);padding:3px 10px;cursor:pointer}
.ga-link-btn:hover{background:var(--ga-surface)}

/* history */
.ga-history{display:flex;flex-direction:column;gap:2px}
.ga-history-item{display:flex;align-items:center;gap:4px;border-radius:var(--ga-radius-md)}
.ga-history-item:hover{background:var(--ga-surface-2)}
.ga-history-open{flex:1;min-width:0;text-align:start;font:inherit;color:var(--ga-fg);background:none;border:0;padding:10px 12px;cursor:pointer;border-radius:var(--ga-radius-md)}
.ga-history-open span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ga-history-open small{display:block;color:var(--ga-faint);font-size:var(--ga-fs-xs)}
.ga-empty{color:var(--ga-muted);text-align:center;padding:32px 0}
/* sign-in screen (widgets for signed-in users only) */
.ga-signin{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;min-height:100%;padding:24px 12px;text-align:center}
.ga-signin-icon{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--ga-surface);color:var(--ga-accent-link)}
/* A text, not a control: focus moves here from code so it is read out, with no ring that looks like one. */
.ga-signin-text{margin:0;max-width:30em;overflow-wrap:anywhere}.ga-signin-text:focus{outline:none}
a.ga-signin-btn{padding:10px 22px;font-size:var(--ga-fs);font-weight:600;text-decoration:none}
.ga-paused-head{min-height:0;padding:12px 8px 4px}
.ga-paused-under{display:flex;flex-direction:column;gap:14px;margin-top:12px}

/* error and status banner, above the composer */
.ga-banner{display:flex;align-items:flex-start;gap:6px;flex:none;margin:6px 12px 0;padding-block:7px;padding-inline:12px 6px;background:var(--ga-surface);color:var(--ga-fg);
  font-size:var(--ga-fs-sm);line-height:1.45;border-inline-start:3px solid var(--ga-danger);
  border-start-start-radius:0;border-end-start-radius:0;border-start-end-radius:var(--ga-radius-md);border-end-end-radius:var(--ga-radius-md)}
.ga-banner-info{border-inline-start-color:var(--ga-accent-ui,var(--ga-accent))}
.ga-banner-text{flex:1;min-width:0;padding-top:2px;overflow-wrap:anywhere}
.ga-banner .ga-icon-btn{width:26px;height:26px}

/* while a request for a person waits (1.0.47): the minutes waited and the cancel button, above the composer */
.ga-wait{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;flex:none;margin:6px 12px 0;padding-block:6px;padding-inline:12px 8px;background:var(--ga-surface);color:var(--ga-fg);
  font-size:var(--ga-fs-sm);line-height:1.45;border-radius:var(--ga-radius-md)}
.ga-wait-dot{flex:none;align-self:flex-start;width:8px;height:8px;margin-top:calc(.725em - 4px);border-radius:50%;background:var(--ga-accent-ui,var(--ga-accent))}
.ga-wait-body{flex:1 1 calc(100% - 18px);min-width:0;display:flex;flex-direction:column}
.ga-wait-more{color:var(--ga-muted);font-size:var(--ga-fs-xs)}
.ga-wait .ga-link-btn{flex:none;margin-inline-start:auto;min-height:32px}

/* composer */
.ga-footer{padding:10px 14px calc(8px + env(safe-area-inset-bottom,0px));flex:none}
/* A pill 48px high (1.0.54), the round send button in the theme colour; focused, a ring in the theme colour. */
.ga-composer{display:flex;align-items:flex-end;gap:6px;min-height:48px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-input);padding-block:5px;padding-inline:18px 5px;
  background:var(--ga-bg);box-shadow:0 1px 3px rgba(16,24,40,.06);transition:border-color .12s,box-shadow .12s}
.ga-composer:focus-within{border-color:var(--ga-composer-focus);box-shadow:0 0 0 1px var(--ga-composer-focus),0 0 0 4px color-mix(in srgb,var(--ga-composer-focus) 18%,transparent)}
.ga-input{flex:1;min-width:0;border:0;outline:0;resize:none;background:transparent;color:var(--ga-fg);font:inherit;line-height:1.5;max-height:150px;padding:6px 0;margin:0}
.ga-input:focus-visible{outline:none}
/* dir=auto follows what is typed; empty, it would read left to right, so the placeholder follows the panel. */
.ga-panel[dir=rtl] .ga-input:placeholder-shown{direction:rtl}
.ga-input::placeholder{color:var(--ga-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ga-send{width:36px;height:36px;flex:none;border:0;border-radius:50%;cursor:pointer;display:grid;place-items:center;background:var(--ga-accent);color:var(--ga-accent-text);padding:0}
.ga-send:disabled,.ga-send[aria-disabled=true]{background:var(--ga-surface);color:var(--ga-faint);cursor:default}
.ga-send:not(:disabled,[aria-disabled=true]):hover{filter:brightness(.92)}
.ga-mic{width:36px;height:36px;flex:none;border-radius:var(--ga-radius-control)}
.ga-mic-on{color:var(--ga-accent-text);background:var(--ga-accent)}
.ga-mic-on:hover{color:var(--ga-accent-text);background:var(--ga-accent)}
@media (prefers-reduced-motion:no-preference){.ga-mic-on{animation:ga-pulse 1.4s ease-in-out infinite}}
.ga-attach{width:36px;height:36px;flex:none;border-radius:var(--ga-radius-control);margin-inline-start:-10px}
.ga-notes-btn{display:none;width:34px;height:34px;flex:none;border-radius:var(--ga-radius-control)}
.ga-tray{display:flex;flex-wrap:wrap;gap:14px;padding:10px 2px 8px}
.ga-attach-hint{margin:0 2px 6px;font-size:var(--ga-fs-xs);line-height:1.4;color:var(--ga-muted)}
.ga-tray-item{position:relative;width:56px;height:56px;border-radius:var(--ga-radius-md);border:1px solid var(--ga-border);background:var(--ga-surface)}
.ga-tray-item img{width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit}
.ga-tray-x{position:absolute;top:-9px;inset-inline-end:-9px;width:24px;height:24px;border-radius:50%;border:2px solid var(--ga-bg);padding:0;display:grid;place-items:center;cursor:pointer;background:var(--ga-fg);color:var(--ga-bg)}
.ga-tray-x::before{content:"";position:absolute;inset:-10px}
.ga-tray-x:focus-visible{outline:2px solid var(--ga-accent-ui,var(--ga-accent));outline-offset:1px}
.ga-tray-busy img,.ga-tray-busy .ga-file-label{opacity:.55}
.ga-tray-bar{position:absolute;inset-inline:6px;bottom:6px;height:4px;border-radius:2px;background:color-mix(in srgb,var(--ga-bg) 70%,transparent);overflow:hidden}
.ga-tray-bar>span{display:block;height:100%;background:var(--ga-accent-ui,var(--ga-accent));transition:width .2s linear}
.ga-tray-retry{border:0;background:none;padding:6px 4px;margin:-6px 0;color:var(--ga-accent-link,var(--ga-accent));font:inherit;font-weight:600;text-decoration:underline;cursor:pointer;min-height:32px}
.ga-tray-retry:focus-visible{outline:2px solid var(--ga-accent-ui,var(--ga-accent));outline-offset:1px;border-radius:4px}
.ga-tray-bad{border:2px solid var(--ga-danger)}
.ga-tray-error{flex-basis:100%;color:var(--ga-danger);font-size:var(--ga-fs-xs);line-height:1.4}
.ga-tray-error p{margin:0 0 2px}
.ga-dictation{display:flex;align-items:center;gap:8px;margin:0 2px 8px;padding-block:4px;padding-inline:12px 4px;border-radius:var(--ga-radius-input);background:var(--ga-surface);color:var(--ga-fg);font-size:var(--ga-fs-sm)}
.ga-dictation[hidden]{display:none}
.ga-dict-dot{width:10px;height:10px;border-radius:50%;background:#d92d20;flex:none}
@media (prefers-reduced-motion:no-preference){.ga-dict-dot{animation:ga-blink 1.2s ease-in-out infinite}}
@keyframes ga-blink{50%{opacity:.35}}
.ga-dict-status{flex:1;min-width:0}
.ga-dict-time{font-variant-numeric:tabular-nums;color:var(--ga-muted)}
.ga-dictation .ga-icon-btn{width:40px;height:40px;border-radius:var(--ga-radius-control)}
.ga-dict-ok{color:var(--ga-accent-text);background:var(--ga-accent)}
.ga-dict-ok:hover{color:var(--ga-accent-text);background:var(--ga-accent);filter:brightness(1.08)}
.ga-dictation .ga-icon-btn:focus-visible{outline:2px solid var(--ga-accent-ui,var(--ga-accent));outline-offset:2px}
@media (pointer:coarse),(max-width:640px){.ga-dictation .ga-icon-btn{width:44px;height:44px}.ga-tray-retry{min-height:44px;margin-block:0}}
.ga-count{margin:4px 4px 0;font-size:var(--ga-fs-xs);color:var(--ga-muted);text-align:end;font-variant-numeric:tabular-nums}
.ga-images{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;max-width:85%;margin-bottom:4px}
.ga-image{display:block;width:120px;height:90px;border-radius:var(--ga-radius-md);overflow:hidden;border:1px solid var(--ga-border);background:var(--ga-surface)}
.ga-image img{width:100%;height:100%;object-fit:cover;display:block}
button.ga-image{padding:0;cursor:zoom-in;font:inherit}
button.ga-image:disabled{cursor:default}
button.ga-image:focus-visible{outline:2px solid var(--ga-accent-ui,var(--ga-accent));outline-offset:2px}
.ga-viewer{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:56px 16px 16px;background:rgba(10,12,16,.97);border-radius:inherit}
.ga-viewer img{max-width:100%;max-height:100%;object-fit:contain;border-radius:var(--ga-radius-md);background:#fff}
.ga-viewer-x{position:absolute;top:8px;inset-inline-end:8px;width:44px;height:44px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:rgba(255,255,255,.14);color:#fff}
.ga-viewer-x:hover{background:rgba(255,255,255,.24)}
.ga-viewer-x:focus-visible{outline:2px solid #fff;outline-offset:2px}
.ga-image-missing{display:grid;place-items:center;font-size:var(--ga-fs-xs);color:var(--ga-muted);text-align:center;padding:4px}
.ga-panel.ga-drop .ga-composer{border-color:var(--ga-accent-ui,var(--ga-accent));box-shadow:0 0 0 3px color-mix(in srgb,var(--ga-accent-ui,var(--ga-accent)) 25%,transparent)}
@keyframes ga-pulse{50%{box-shadow:0 0 0 6px color-mix(in srgb,var(--ga-accent-ui,var(--ga-accent)) 25%,transparent)}}
.ga-memory{border-top:1px solid var(--ga-border);margin-top:16px;padding-top:12px}
.ga-memory h3{font-size:calc(14px * var(--ga-text-scale));margin:0 0 4px}
.ga-memory-hint{color:var(--ga-muted);font-size:var(--ga-fs-xs);margin:0 0 8px}
.ga-memory-list{list-style:none;margin:0 0 8px;padding:0}
.ga-memory-item{display:flex;align-items:center;gap:6px;justify-content:space-between;padding-block:4px;padding-inline:2px 0;font-size:var(--ga-fs-sm);border-radius:var(--ga-radius-sm)}
.ga-memory-item:hover{background:var(--ga-surface-2)}
.ga-memory .ga-empty{padding:4px 0 8px;text-align:start}
.ga-disclaimer{margin:6px -8px 0;font-size:min(calc(var(--ga-fs-xs) * .88),11.75px);line-height:1.4;color:var(--ga-faint);text-align:var(--ga-disclaimer-align)}
.ga-disclaimer a,.ga-ack-text a{color:var(--ga-accent-link);text-decoration:underline;text-underline-offset:2px}
.ga-disclaimer a{white-space:nowrap}
/* The AI notice in full, the privacy link on its last line: two lines under the field at 390px and 400px (1.0.54),
   at most 11.75px whatever the text size, in the faint colour (4.5:1 and more in every preset). */
/* The button to the newest content: round, over the bottom of the conversation, in the middle. */
.ga-latest-wrap{position:relative;z-index:2;height:0;flex:none}
.ga-to-latest{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);width:36px;height:36px;padding:0;display:grid;place-items:center;border-radius:50%;cursor:pointer;
  border:1px solid var(--ga-border);background:var(--ga-bg);color:var(--ga-fg);box-shadow:0 4px 14px rgba(16,24,40,.16),0 1px 3px rgba(16,24,40,.1)}
.ga-to-latest:hover{background:var(--ga-surface)}
@media (pointer:coarse){.ga-to-latest{width:44px;height:44px}}
.ga-disclaimer a svg,.ga-ack-text a svg{display:inline-block;width:.9em;height:.9em;margin-inline-start:2px;vertical-align:-.1em}
.ga-ack{display:flex;align-items:center;gap:10px 12px;flex-wrap:wrap;margin:0 0 8px;padding:10px 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);background:var(--ga-surface-2)}
/* A long text scrolls on its own, so the button stays in the panel on small screens; the padding keeps the focus ring of its links whole. */
.ga-ack-text{flex:1 1 12em;margin:-4px;padding:4px;font-size:var(--ga-fs-sm);line-height:1.45;overflow-wrap:anywhere;max-height:25vh;overflow:auto}
.ga-ack-btn{flex:none;min-height:36px;font-weight:600}
/* tools, approvals, handoff, follow-ups */
.ga-tools{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}
.ga-tool{display:inline-flex;align-items:center;gap:6px;font-size:var(--ga-fs-xs);color:var(--ga-muted);background:var(--ga-surface-2);border:1px solid var(--ga-border);border-radius:var(--ga-radius-pill);padding-block:3px;padding-inline:8px 10px}
.ga-tool svg{flex:none}
.ga-tool-error{color:var(--ga-danger)}
/* Once the answer is complete, steps that went well are a quiet line of small text, no chips (1.0.50). */
.ga-tools-done{margin-bottom:4px}
.ga-tools-done .ga-tool{padding:0;border:0;background:none;color:var(--ga-faint)}
.ga-tools-done .ga-tool svg{width:12px;height:12px}
.ga-spin{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:ga-rot .8s linear infinite;flex:none}
@keyframes ga-rot{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.ga-spin{animation:none}}
.ga-confirm{border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding:12px 14px;margin:4px 0 8px;background:var(--ga-surface-2)}
.ga-confirm p{margin:0 0 4px;font-size:var(--ga-fs-xs);color:var(--ga-muted)}
.ga-confirm b{display:block;margin-bottom:6px}
.ga-confirm dl{margin:0 0 10px;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:var(--ga-fs-sm)}
.ga-confirm dt{color:var(--ga-muted)}
.ga-confirm dd{margin:0;overflow-wrap:anywhere}
.ga-confirm-row{display:flex;gap:8px}
.ga-btn{font:inherit;font-size:var(--ga-fs-sm);border-radius:var(--ga-radius-sm);padding:6px 14px;cursor:pointer;border:1px solid var(--ga-border);background:var(--ga-bg);color:var(--ga-fg)}
.ga-btn:hover{background:var(--ga-surface)}
.ga-btn-primary{background:var(--ga-accent);color:var(--ga-accent-text);border-color:transparent}
.ga-btn-primary:hover{background:var(--ga-accent);filter:brightness(.95)}
.ga-btn:disabled,.ga-btn[aria-disabled=true]{opacity:.5;cursor:default}
.ga-handoff{display:flex;flex-direction:column;align-items:flex-start;gap:8px;border-inline-start:3px solid var(--ga-accent-ui,var(--ga-accent));background:var(--ga-surface-2);padding:10px 12px;border-start-start-radius:0;border-end-start-radius:0;border-start-end-radius:var(--ga-radius-md);border-end-end-radius:var(--ga-radius-md);margin:6px 0;font-size:var(--ga-fs-sm)}
/* The team's message keeps its own lines; a line in the visitor's language before it is small and grey, as notices are. */
.ga-handoff>span{white-space:pre-line}
.ga-handoff>.ga-handoff-lead{color:var(--ga-muted);font-size:var(--ga-fs-xs);margin-bottom:-4px}
.ga-handoff a{max-width:100%;color:var(--ga-accent-link);overflow-wrap:anywhere}
.ga-handoff a svg{display:inline-block;width:.9em;height:.9em;margin-inline-start:3px;vertical-align:-.1em}
.ga-system{text-align:center;color:var(--ga-muted);font-size:var(--ga-fs-xs);margin:4px 0}
.ga-msg-notice+.ga-welcome{padding-top:4px}
/* The visitor's answer to an offer under the assistant's words: a row of its own, spaced as a notice between messages. */
.ga-msg>.ga-system:not(:first-child){margin-top:22px}
/* an offer of a person (1.0.47): the question, what happens, Yes and No */
.ga-propose{display:flex;align-items:flex-start;gap:10px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding:12px 14px;margin:6px 0;background:var(--ga-surface-2)}
.ga-propose:focus-visible{outline:2px solid var(--ga-focus);outline-offset:2px}
.ga-propose.ga-quiet:focus,.ga-propose.ga-quiet:focus-visible{outline:none}
.ga-propose-icon{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--ga-bg);color:var(--ga-accent-link)}
.ga-propose-icon svg{width:16px;height:16px}
.ga-propose-body{flex:1;min-width:0}
.ga-propose p{margin:0;overflow-wrap:anywhere}
.ga-propose-q{font-weight:600}
.ga-propose .ga-propose-line{margin-top:2px;font-size:var(--ga-fs-sm);color:var(--ga-muted)}
/* the answers one under the other, as wide as the card: easy to tap, and long labels in any language fit */
.ga-propose .ga-confirm-row{flex-direction:column;margin-top:10px}
.ga-propose .ga-btn{min-height:40px}
/* "Continue your previous conversation?" at an open (1.0.50): a quiet card under the greeting (1.0.54: the start's
   one choice, no list over or under it), the two answers side by side. */
.ga-resume{display:flex;flex-direction:column;gap:12px;margin:8px 4px;padding:12px 16px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);background:var(--ga-surface-2)}
.ga-resume-q{margin:0;font-weight:600}
.ga-resume .ga-confirm-row{flex-wrap:wrap}
.ga-resume .ga-btn{min-height:36px}
.ga-busy .ga-links{align-self:stretch;margin-top:2px}
.ga-author-dot{flex:none;align-self:center;width:8px;height:8px;border-radius:50%;background:var(--ga-accent-ui,var(--ga-accent))}
/* Related questions as quick replies (1.0.50): small chips that wrap, at most 3, in every preset; on the visitor's side and
   at most as wide as the visitor's own message (the bubble's 85%), so a long one wraps there and every one ends at one edge;
   on a narrow panel with large text, up to the whole width (18em), so a reply keeps a few words per line. */
.ga-followups{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-top:12px}
.ga-followups-label{font-size:var(--ga-label-size);font-weight:var(--ga-label-weight);color:var(--ga-label-color);text-transform:var(--ga-label-case);letter-spacing:var(--ga-label-spacing)}

/* help center tabs (Home, Messages, Help) */
.ga-tabs{display:flex;flex:none;border-top:1px solid var(--ga-border);padding:4px 8px calc(4px + env(safe-area-inset-bottom,0px));background:var(--ga-bg)}
.ga-tab{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 4px 5px;border:0;background:none;border-radius:var(--ga-radius-md);cursor:pointer;
  color:var(--ga-muted);font:inherit;font-size:var(--ga-fs-xs);font-weight:500;line-height:1.2}
@media (hover:hover){.ga-tab:hover{background:var(--ga-surface-2);color:var(--ga-fg)}}
/* Current tab: a bar and bold text, not only the colour. */
.ga-tab[aria-current=page]{color:var(--ga-accent-link);font-weight:650}
.ga-tab[aria-current=page]::before{content:"";position:absolute;top:-4px;inset-inline:22%;height:3px;background:currentColor;border-radius:0 0 2px 2px}
.ga-ask{display:flex;align-items:center;gap:12px;width:100%;text-align:start;font:inherit;color:var(--ga-fg);background:var(--ga-bg);
  border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding-block:12px;padding-inline:16px 12px;cursor:pointer;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.ga-ask:hover{border-color:var(--ga-faint);background:var(--ga-surface-2)}
.ga-ask-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ga-ask-text b{font-weight:600}
.ga-ask-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ga-ask-go{flex:none;width:32px;height:32px;border-radius:var(--ga-radius-control);display:grid;place-items:center;background:var(--ga-accent);color:var(--ga-accent-text)}
.ga-search{display:flex;align-items:center;gap:8px;height:42px;padding:0 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);background:var(--ga-surface-2);color:var(--ga-faint)}
.ga-search:focus-within{border-color:var(--ga-faint);background:var(--ga-bg)}
.ga-search svg{flex:none}
.ga-search-input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--ga-fg);font:inherit;padding:0;margin:0;height:100%}
.ga-search-input::placeholder{color:var(--ga-faint)}
.ga-search-input:focus-visible{outline:none}
/* Phones zoom into fields under 16px: at least 16px on touch and small screens. After the rules above, which reset the font. */
@media (pointer:coarse),(max-width:640px){.ga-input,.ga-search-input{font-size:max(16px,1em)}}
/* the answers to "Continue your previous conversation?" on phones and touch screens: 44 px targets */
@media (pointer:coarse),(max-width:640px){.ga-resume .ga-btn{min-height:44px}}
.ga-help{display:flex;flex-direction:column;gap:10px}
.ga-help-list{display:flex;flex-direction:column}
.ga-help-row{display:flex;align-items:center;gap:10px;width:100%;text-align:start;font:inherit;color:var(--ga-fg);background:none;border:0;
  border-bottom:1px solid var(--ga-border);padding:12px 6px;cursor:pointer}
.ga-help-row:last-child{border-bottom:0}
.ga-help-row:hover{background:var(--ga-surface-2)}
.ga-help-row svg{flex:none;color:var(--ga-faint)}
.ga-panel[dir=rtl] .ga-help-row svg,.ga-panel[dir=rtl] [data-role=back] svg{transform:scaleX(-1)}
.ga-panel[dir=rtl] :is(p,h1,h2,h3,h4,li,b,span,small,input,textarea){unicode-bidi:plaintext}
.ga-help-row-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ga-help-row-text b{font-weight:600}
.ga-help-row-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);line-height:1.4}
.ga-help-snippet{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ga-more{align-self:center;margin-top:10px}
.ga-loading{justify-content:center;padding:28px 0}
.ga-article{padding:4px 4px 12px}
.ga-article h2{margin:0 0 4px;font-size:calc(20px * var(--ga-text-scale));line-height:1.3;font-weight:650;letter-spacing:-.01em}
.ga-article h2:focus{outline:none}
.ga-article-date{color:var(--ga-faint);font-size:var(--ga-fs-xs);margin-bottom:12px}
.ga-article .ga-content{margin-top:10px}
.ga-article .ga-link-card{margin-top:16px}
.ga-article-ask{margin-top:20px;padding-top:16px;border-top:1px solid var(--ga-border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;color:var(--ga-muted)}
.ga-history-new{width:100%;margin-bottom:10px;padding:9px 14px}
/* files in the tray and on messages */
.ga-tray-item.ga-tray-file{width:auto;max-width:240px;display:flex;align-items:center;padding-block:0;padding-inline:8px 16px;background:var(--ga-bg)}
.ga-file{display:flex;max-width:260px;text-align:start;font:inherit;color:var(--ga-fg);background:var(--ga-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding-block:8px;padding-inline:8px 12px;cursor:pointer}
.ga-file:hover{background:var(--ga-surface-2)}
.ga-file-label{display:flex;align-items:center;gap:10px;min-width:0}
.ga-file-icon{flex:none;width:34px;height:34px;border-radius:var(--ga-radius-sm);display:grid;place-items:center;background:var(--ga-accent);color:var(--ga-accent-text)}
.ga-file-icon svg{width:18px;height:18px}
.ga-file-text{min-width:0;display:flex;flex-direction:column;line-height:1.3}
.ga-file-text b{font-size:var(--ga-fs-sm);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ga-file-text small{font-size:var(--ga-fs-xs);color:var(--ga-faint)}
/* Structural variants: host attributes set by presets (presets.ts) or theme settings. */
:host([data-ga-header=solid]){--ga-header-bg:var(--ga-accent);--ga-header-fg:var(--ga-accent-text);--ga-header-border:transparent;
  --ga-header-button:var(--ga-accent-text);--ga-header-button-hover:color-mix(in srgb,var(--ga-accent-text) 16%,transparent)}
:host([data-ga-header=solid]) .ga-header{min-height:68px}
:host([data-ga-header=solid]) .ga-title-sub{color:inherit}
/* On the brand colour the focus ring takes the header's text colour, which contrasts with it by design. */
:host([data-ga-header=solid]) :is(.ga-header,.ga-menu-wrap)>button:focus-visible{outline-color:var(--ga-header-fg)}
/* On a header in the theme colour: the built-in icon on a light tint of the header's text colour; a picture on its disc. */
:host([data-ga-header=solid]) .ga-avatar{background:color-mix(in srgb,var(--ga-header-fg) 18%,transparent);color:inherit}
:host([data-ga-header=solid]) .ga-avatar.ga-avatar-img{background:var(--ga-bg);box-shadow:0 0 0 2px color-mix(in srgb,var(--ga-header-fg) 35%,transparent)}
:host([data-ga-suggestions=list]) :is(.ga-suggestions,.ga-links){gap:0}
:host([data-ga-suggestions=list]) .ga-suggestion{align-self:stretch;border:0;border-bottom:1px solid var(--ga-border);
  border-radius:0;background:transparent;padding:8px 4px;color:var(--ga-accent-link);font-weight:400}
@media (hover:hover){:host([data-ga-suggestions=list]) .ga-suggestion:hover{background:var(--ga-surface-2);text-decoration:underline;text-underline-offset:3px}}
:host([data-ga-suggestions=list]) .ga-suggestion svg{color:var(--ga-accent-link)}
/* Link cards become rows aligned with the suggestion rows. */
:host([data-ga-suggestions=list]) .ga-links .ga-link-card{gap:12px;border:0;border-bottom:1px solid var(--ga-border);border-radius:0;background:transparent;padding:8px 4px;color:var(--ga-accent-link)}
/* Rows 40px and more high with a mouse; 44px and more on touch screens and phones (1.0.54). */
@media (pointer:coarse),(max-width:640px){:host([data-ga-suggestions=list]) :is(.ga-suggestion,.ga-links .ga-link-card){padding-block:10px}}
:host([data-ga-suggestions=list]) .ga-links .ga-link-card:hover{background:transparent}
:host([data-ga-suggestions=list]) .ga-links .ga-link-card:hover b{text-decoration:underline}
/* An empty chat as a conversation (theme.welcomeStyle bubble, 1.0.50): the greeting drawn as an answer, the suggested
   questions as quick replies on the visitor's side, as the related questions under answers. */
.ga-start{display:flex;flex-direction:column;gap:14px;padding:4px 0 8px}
.ga-start.ga-started{padding:0;margin:0 0 18px}
.ga-greet{display:flex;flex-direction:column;gap:10px}
.ga-start .ga-greet h2{margin:0;font:inherit;letter-spacing:normal;color:inherit;text-wrap:pretty}
.ga-start .ga-intro{margin:0;color:inherit}
/* The suggested questions as pills in the theme colour (1.0.54): the assistant's offer, so a group flowing from the
   greeting bubble's edge (after the picture's column), not on the visitor's side. Like the quick replies under an answer,
   at most as wide as the visitor's own message (85%), up to the whole width on a narrow panel with large text (18em). */
:host .ga-start .ga-suggestions{flex-direction:row;flex-wrap:wrap;justify-content:flex-start;gap:8px;margin-top:0}
.ga-greet.ga-with-icon~:is(.ga-suggestions,.ga-previous){margin-inline-start:38px}
:host .ga-start .ga-suggestion,.ga-followup{display:block;max-width:max(85%,min(100%,18em));min-height:40px;font:inherit;font-size:var(--ga-fs-sm);font-weight:500;line-height:1.35;text-align:start;
  color:var(--ga-accent-link);background:var(--ga-card-bg);border:1px solid color-mix(in srgb,var(--ga-accent-ui) 45%,var(--ga-border));
  border-radius:min(22px,var(--ga-radius-input));padding:9px 16px;text-decoration:none;box-shadow:0 1px 2px rgba(16,24,40,.06);cursor:pointer}
@media (hover:hover){.ga-followup:hover,:host .ga-start .ga-suggestion:hover{background:var(--ga-tint);border-color:var(--ga-accent-ui);text-decoration:none}}
@media (pointer:coarse){:host .ga-start .ga-suggestion,.ga-followup{min-height:44px}}
/* Sections under the greeting (the links): compact cards, the heading quiet. */
.ga-start .ga-section{margin-top:4px}
/* A soft box, no coloured rule (1.0.50: the rule made every answer loud). */
:host([data-ga-messages=boxed]) :is(.ga-msg-assistant,.ga-greet) .ga-content{width:auto;border-radius:var(--ga-radius-md)}
/* Very short viewports (400% zoom, landscape phones): compact header, notes behind a button. */
@media (max-height:480px){
  .ga-header,:host([data-ga-header=solid]) .ga-header{min-height:44px;padding-block:3px}
  .ga-avatar,.ga-welcome-img{display:none}
  .ga-body{padding-top:10px}
  .ga-footer{padding-top:6px}
  .ga-notes-btn{display:grid}
  .ga-disclaimer:not(.ga-notes-open){display:none}
}
/* Windows high-contrast and other forced-colour modes: keep shapes and focus visible. */
@media (forced-colors: active){.ga-panel,.ga-composer,.ga-suggestion,.ga-followup,.ga-notice,.ga-link-card,.ga-ask,.ga-search,.ga-file,.ga-menu,.ga-msg-user .ga-bubble,.ga-signin-btn,.ga-ack,.ga-to-latest{border:1px solid CanvasText}
  .ga-tab[aria-current=page],.ga-actions [aria-pressed=true],.ga-rate-btn[aria-pressed=true]{outline:2px solid Highlight;outline-offset:1px}
  .ga-tab[aria-current=page]::before{background:Highlight}
  .ga-send{border:1px solid ButtonText;forced-color-adjust:none;background:ButtonText;color:ButtonFace}.ga-composer:focus-within{outline:2px solid Highlight}}
`;

/** The launcher badge for replies from a person, written before the panel (and its styles) exist. */
export const UNREAD_STYLES = /* css */ `
.ga-badge{position:absolute;top:-4px;inset-inline-end:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;
background:#b42318;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px var(--ga-bg,#fff);pointer-events:none}
.ga-unread-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media (forced-colors:active){.ga-badge{border:1px solid CanvasText}}
`;
