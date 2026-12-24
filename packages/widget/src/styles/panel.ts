/**
 * The panel and its views: the frame (position, size, phones, inline), the header and its menu, the body, the buttons
 * every area uses (.ga-icon-btn, .ga-btn), banners and the wait above the message box, History, sign-in, pause, Help
 * and its articles, the tabs, the question whether to continue, the picture viewer, the button to the newest content
 * (app.ts, views/ except home.ts, image-viewer.ts).
 */
export const PANEL = /* css */ `
/* The open panel stacks above the button: over accessibility and cookie widgets, which may cover the button. Where
   the window leaves less than 480px above it (a raised button, a laptop), the panel comes down over the button, which
   it can close itself. The window's size is taken in the panel's own pixels (--ga-zoom, viewport-fit.ts): on a host page
   with CSS zoom, the panel stays inside the window (1.0.58). */
.ga-panel{color-scheme:light;z-index:var(--ga-z-index-open);
  --ga-vh:calc(100vh / var(--ga-zoom,1));--ga-vw:calc(100vw / var(--ga-zoom,1));
  --ga-room:calc(var(--ga-vh) - var(--ga-panel-top));
  --ga-bottom:max(var(--ga-panel-top),min(var(--ga-panel-bottom),calc(var(--ga-room) - 480px)));
  position:fixed;right:var(--ga-offset-x);width:min(var(--ga-width),calc(var(--ga-vw) - var(--ga-offset-x) - 8px));
  bottom:var(--ga-bottom);height:min(var(--ga-max-height),calc(var(--ga-room) - var(--ga-bottom)));
  display:flex;flex-direction:column;background:var(--ga-bg);color:var(--ga-fg);border:1px solid var(--ga-border);
  border-radius:var(--ga-radius-panel);box-shadow:var(--ga-shadow);overflow:hidden;
  font:var(--ga-fs)/var(--ga-line-height) var(--ga-font);
  -webkit-font-smoothing:antialiased;text-align:start;opacity:0;transform:translateY(12px);
  transform-origin:bottom right;transition:opacity .18s cubic-bezier(.2,.8,.2,1),transform .18s cubic-bezier(.2,.8,.2,1),width .2s ease,height .2s ease;pointer-events:none;visibility:hidden}
.ga-panel.ga-left{right:auto;left:var(--ga-offset-x);transform-origin:bottom left}
.ga-panel.ga-open{opacity:1;transform:none;pointer-events:auto;visibility:visible}
.ga-panel.ga-expanded{width:min(760px,calc(var(--ga-vw) - 2 * var(--ga-offset-x)));height:calc(var(--ga-room) - var(--ga-bottom))}
@supports (height:1dvh){.ga-panel{--ga-vh:calc(100dvh / var(--ga-zoom,1))}}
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
.ga-header{--ga-hb:34px;position:relative;z-index:3;display:flex;align-items:center;gap:0;padding-block:12px;padding-inline:14px 8px;border-bottom:1px solid var(--ga-header-border);min-height:64px;flex:none;
  background:var(--ga-header-bg);color:var(--ga-header-fg);box-shadow:var(--ga-header-shadow)}
.ga-title{flex:1;min-width:0;display:flex;align-items:center;gap:10px;margin-inline-end:6px}
/* Two lines of the name high at least, or its first line and the one under it: the header has one height in every view, and
   when a person joins or leaves (1.0.59). */
.ga-title-box{position:relative;flex:1;min-width:0;display:grid;align-content:center;
  min-height:max(calc(var(--ga-fs-title) * 2.5),calc(var(--ga-fs-title) * 1.25 + var(--ga-fs-xs) * 1.3 + 1px))}
.ga-title-text{min-width:0;display:flex;flex-direction:column;gap:1px}
.ga-title h2{margin:0;font:inherit;font-weight:var(--ga-title-weight);font-size:var(--ga-fs-title);line-height:1.25;letter-spacing:normal;
  overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
/* A name in Latin letters too stands beside the icon. */
.ga-panel[dir=rtl] .ga-title h2{text-align:right}
/* With the AI notice off (theme.aiNotice, 1.0.56): the AI tag, in the header's own colour; a label, not a button. In the
   name's text and before it, so a long name, cut at its end, never cuts the tag. The name may then take a third line, but
   not in a panel short of room (.ga-short, viewport-fit.ts), where the conversation needs it more, and a long one is a step
   smaller: what is whole without the tag stays whole with it. The box is as high as the capitals, with
   the same room above and below, in any font (without text-box: as high as the line). Not read with the name: the panel's
   description says it in full. */
.ga-panel:not(.ga-short) h2[data-ai]{-webkit-line-clamp:3}
h2[data-ai].ga-long{font-size:calc(var(--ga-fs-title)*.875)!important}
h2[data-ai]::before{content:attr(data-ai);content:attr(data-ai)/"";display:inline-block;margin-inline-end:.5em;border:1px solid;border-radius:4px;padding:.25em 4px;font-size:var(--ga-fs-xs);line-height:.8;text-box:trim-both cap alphabetic;vertical-align:.1em}
/* Under the name, in one quiet style: the subtitle (cut if long). */
.ga-title-sub{display:flex;gap:6px;font-size:var(--ga-fs-xs);line-height:1.3;font-weight:400;color:var(--ga-muted)}
/* That a request is with the team (app.ts syncSubtitle), in the room the header has without it (.ga-idle): the status whole, on two lines where one is too short; over it one line of the assistant's name, where there is room left
   (laid out from the end, what does not fit goes to a second column, out of view). */
.ga-idle{visibility:hidden}
.ga-asked{position:absolute;inset:0;flex-flow:column-reverse wrap;justify-content:center;align-content:flex-start;overflow:hidden}
.ga-asked>:not(.ga-sr){width:100%}
.ga-asked .ga-title-sub{order:-1}
.ga-asked .ga-subtitle{white-space:normal;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.ga-panel .ga-asked:not(.ga-by) h2{-webkit-line-clamp:1!important}
/* While a person answers (1.0.59) the title is their name, in the title's own size, on two even lines at most, and the line
   under it shows where there is room for it. The assistant's name holds the room it has beside the button that went. */
.ga-by{flex-flow:column wrap}
.ga-by .ga-title-sub{order:0}
.ga-by h2{text-wrap:balance}
.ga-by .ga-subtitle{white-space:nowrap}
.ga-beside{margin-inline-end:calc(var(--ga-hb) + var(--ga-hg,0px))}
/* "Name · IA · 11:39" under answers: plain text, no box. The name and its dots are one item (the dot stays between the
   name and the tag in a right-to-left panel too), whole or not at all: where it does not fit beside the tag and the
   time (a narrow phone with large text, a long name) it goes, with its dots, and "IA · 11:39" stays rather than a stub
   such as "Assistente d…" (the line is laid out from its end and wraps onto a second line it hides). Decided by the
   room alone, at any width, language and text size; the name is read out before the answer anyway. */
.ga-who{display:flex;align-items:baseline;gap:6px;flex:none;align-self:flex-start;margin-bottom:-1.3em}
.ga-ai>[title]{cursor:help}
/* A long subtitle is cut, never wrapped. */
.ga-subtitle{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ga-avatar{width:32px;height:32px;border-radius:var(--ga-avatar-radius);background:var(--ga-accent);color:var(--ga-accent-text);display:grid;place-items:center;flex:none;overflow:hidden}
/* A picture (the button's or the header's own, headerIconUrl) on a round disc in the panel's colour (1.0.54): whole,
   and visible whatever its colours and the header's. */
.ga-avatar.ga-avatar-img{background:var(--ga-bg);border-radius:var(--ga-avatar-radius);padding:4px;box-shadow:0 0 0 1px var(--ga-border)}
.ga-avatar.ga-avatar-own{width:32px;height:32px}
.ga-avatar-own .ga-look-img{width:100%;height:100%}
/* A mark made to take the site's colour, drawn on the panel's colour (the header's disc, beside the answers, the start
   screen): in the accent made to reach 3:1 on it, in either scheme (a dark brand colour stays visible on the dark theme). */
.ga-avatar-img .ga-look-img,.ga-msg-icon,.ga-welcome-img{--ga-mark-colour:var(--ga-accent-ui)}
.ga-look-icon{display:grid;place-items:center}
.ga-look-img{display:block;object-fit:contain}
.ga-icon-btn{width:36px;height:36px;border:0;background:transparent;color:var(--ga-muted);border-radius:var(--ga-radius-control);display:grid;place-items:center;cursor:pointer;padding:0;flex:none}
.ga-icon-btn:hover{background:var(--ga-surface);color:var(--ga-fg)}
.ga-icon-btn[aria-disabled=true]{opacity:.6;cursor:default}
.ga-icon-btn[aria-disabled=true]:hover{background:transparent}
.ga-header .ga-icon-btn{width:var(--ga-hb);height:34px;color:var(--ga-header-button)}
.ga-header .ga-icon-btn:hover,.ga-header .ga-icon-btn[aria-expanded=true]{background:var(--ga-header-button-hover);color:var(--ga-header-fg)}
.ga-icon-btn[hidden]{display:none}
/* On touch screens every round button answers a 44px touch around it, whatever its drawn size (1.0.54). */
@media (pointer:coarse){.ga-icon-btn,.ga-send{position:relative}.ga-icon-btn::before,.ga-send::before{content:"";position:absolute;inset:calc((100% - 44px) / 2)}}
/* The header's buttons stand side by side: on any touch screen (a laptop's too, beside its mouse) each is its own 44px
   box, none reaching over its neighbour (a touch at the edge of one never opens the next); 36px wide on a narrow screen
   (390px with text at 125%), so the name keeps its room for two lines. */
@media (any-pointer:coarse){.ga-header{--ga-hb:44px;gap:0}.ga-header .ga-icon-btn{height:44px}.ga-header .ga-icon-btn::before{content:none}}
@media (any-pointer:coarse) and (max-width:340px){.ga-header{--ga-hb:36px}}
button:focus-visible,a:focus-visible,textarea:focus-visible,[tabindex="0"]:focus-visible{outline:2px solid var(--ga-focus);outline-offset:2px}
/* "More" menu in the header (new conversation, history): as wide as its longest item, so items keep one line ("Nuova
   conversazione"), at least 260px and at most 300px or the room left of the button on a phone (the close button and the
   padding after it); a line under an item wraps there. Above the button to the newest content (the header's z-index).
   Under the header's text, however many lines it has (1.0.59: the wrap is as high as the header's content). Taller than the room under the header (many languages, larger text), it scrolls: app.ts openMenu sets its max-height. */
.ga-menu-wrap{position:relative;flex:none;display:flex;align-self:stretch;align-items:center}
.ga-menu{position:absolute;top:calc(100% + 6px);inset-inline-end:0;z-index:3;width:max-content;min-width:min(260px,calc(var(--ga-vw) - 64px));max-width:min(300px,calc(var(--ga-vw) - 64px));padding:4px;
  overflow-y:auto;overscroll-behavior:contain;
  background:var(--ga-bg);color:var(--ga-fg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);box-shadow:0 8px 28px rgba(16,24,40,.18)}
.ga-menu-item{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;border:0;background:none;color:inherit;font:inherit;text-align:start;text-decoration:none;
  border-radius:max(0px,calc(var(--ga-radius-sm) - 2px));cursor:pointer}
.ga-menu-item:hover,.ga-menu-item:focus{background:var(--ga-surface)}
.ga-menu-item:focus-visible{outline-offset:-2px}
/* The icons are of two sizes: the words start in one line. */
.ga-menu-item svg{flex:none;min-width:18px;color:var(--ga-muted)}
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

.ga-icon-btn[data-open]{position:relative}
.ga-icon-btn[data-open]::after{content:"";position:absolute;top:calc(50% - 11px);inset-inline-end:calc(50% - 11px);width:8px;height:8px;border-radius:50%;background:var(--ga-faint);box-shadow:0 0 0 2px var(--ga-bg)}
.ga-icon-btn[data-open=true]::after{background:#16a34a}

.ga-link-btn{font:inherit;font-size:var(--ga-fs-sm);background:none;border:1px solid var(--ga-border);color:var(--ga-fg);border-radius:var(--ga-radius-sm);padding:3px 10px;cursor:pointer}
.ga-link-btn:hover{background:var(--ga-surface)}

/* history */
.ga-history{display:flex;flex-direction:column;gap:2px}
.ga-history-item{display:flex;align-items:center;gap:4px;border-radius:var(--ga-radius-md)}
.ga-history-item:hover{background:var(--ga-surface-2)}
.ga-history-del{margin-inline-start:12px}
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

.ga-viewer{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:56px 16px 16px;background:rgba(10,12,16,.97);border-radius:inherit}
.ga-viewer img{max-width:100%;max-height:100%;object-fit:contain;border-radius:var(--ga-radius-md);background:#fff}
.ga-viewer-x{position:absolute;top:8px;inset-inline-end:8px;width:44px;height:44px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:rgba(255,255,255,.14);color:#fff}
.ga-viewer-x:hover{background:rgba(255,255,255,.24)}
.ga-viewer-x:focus-visible{outline:2px solid #fff;outline-offset:2px}

.ga-memory{border-top:1px solid var(--ga-border);margin-top:16px;padding-top:12px}
.ga-memory h3{font-size:calc(14px * var(--ga-text-scale) * var(--ga-reader,1));margin:0 0 4px}
.ga-memory-hint{color:var(--ga-muted);font-size:var(--ga-fs-xs);margin:0 0 8px}
.ga-memory-list{list-style:none;margin:0 0 8px;padding:0}
.ga-memory-item{display:flex;align-items:center;gap:6px;justify-content:space-between;padding-block:4px;padding-inline:2px 0;font-size:var(--ga-fs-sm);border-radius:var(--ga-radius-sm)}
.ga-memory-item:hover{background:var(--ga-surface-2)}
.ga-memory .ga-empty{padding:4px 0 8px;text-align:start}

/* The button to the newest content: round, over the bottom of the conversation, at its end corner, where lines of text
   end short (1.0.55; in the middle before, over the words). Hidden while the menu is open (app.ts). */
.ga-latest-wrap{position:relative;z-index:2;height:0;flex:none}
.ga-to-latest{position:absolute;bottom:10px;inset-inline-end:16px;width:36px;height:36px;padding:0;display:grid;place-items:center;border-radius:50%;cursor:pointer;
  border:1px solid var(--ga-border);background:var(--ga-bg);color:var(--ga-fg);box-shadow:0 4px 14px rgba(16,24,40,.16),0 1px 3px rgba(16,24,40,.1)}
.ga-to-latest:hover{background:var(--ga-surface)}
@media (pointer:coarse){.ga-to-latest{width:44px;height:44px}}
/* New messages below while the visitor reads further up (1.0.58): how many, before the arrow. */
.ga-to-latest.ga-new{display:flex;align-items:center;gap:6px;width:auto;padding-inline:14px 10px;border-radius:22px;font:inherit;font-size:var(--ga-fs-sm);font-weight:600}
/* While more is below the fold, in every view (the start screen's lists and links, a conversation, History, Help): a
   soft shadow over the bottom of the body (.ga-below, app.ts), as a scroll cue; none at the end. */
.ga-latest-wrap::before{content:"";position:absolute;bottom:0;inset-inline:0;height:18px;pointer-events:none;opacity:0;transition:opacity .15s ease;
  background:linear-gradient(to top,rgba(16,24,40,.12),rgba(16,24,40,0))}
.ga-panel.ga-dark .ga-latest-wrap::before{background:linear-gradient(to top,rgba(0,0,0,.5),rgba(0,0,0,0))}
.ga-panel.ga-below .ga-latest-wrap::before{opacity:1}
@media (prefers-reduced-motion:reduce){.ga-latest-wrap::before{transition:none}}

.ga-btn{font:inherit;font-size:var(--ga-fs-sm);border-radius:var(--ga-radius-sm);padding:6px 14px;cursor:pointer;border:1px solid var(--ga-border);background:var(--ga-bg);color:var(--ga-fg)}
.ga-btn:hover{background:var(--ga-surface)}
.ga-btn-primary{background:var(--ga-accent);color:var(--ga-accent-text);border-color:transparent}
.ga-btn-primary:hover{background:var(--ga-accent);filter:brightness(.95)}
.ga-btn:disabled,.ga-btn[aria-disabled=true]{opacity:.5;cursor:default}

/* "Continue your previous conversation?" at an open (1.0.50): a quiet card under the greeting (1.0.54: the start's
   one choice, no list over or under it), the two answers side by side. */
.ga-resume{display:flex;flex-direction:column;gap:12px;margin:8px 4px;padding:12px 16px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);background:var(--ga-surface-2)}
.ga-resume-q{margin:0;font-weight:600}
.ga-resume .ga-confirm-row{flex-wrap:wrap}
.ga-resume .ga-btn{min-height:36px}
/* The same card above the input at the first close (1.0.55): whether to keep the conversation on this device. */
.ga-keep-ask{flex:none;gap:8px;margin:6px 12px 0;max-height:60vh;overflow:hidden}
.ga-keep-text{display:flex;flex-direction:column;gap:8px;min-height:0;overflow-y:auto}
.ga-keep-ask .ga-confirm-row{flex:none}
.ga-keep-d{margin:0;color:var(--ga-muted);font-size:var(--ga-fs-sm);line-height:1.4}

/* help center tabs (Home, Messages, Help) */
.ga-tabs{display:flex;flex:none;border-top:1px solid var(--ga-border);padding:4px 8px calc(4px + env(safe-area-inset-bottom,0px));background:var(--ga-bg)}
.ga-tab{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 4px 5px;border:0;background:none;border-radius:var(--ga-radius-md);cursor:pointer;
  color:var(--ga-muted);font:inherit;font-size:var(--ga-fs-xs);font-weight:500;line-height:1.2}
@media (hover:hover){.ga-tab:hover{background:var(--ga-surface-2);color:var(--ga-fg)}}
/* Current tab: a bar and bold text, not only the colour. */
.ga-tab[aria-current=page]{color:var(--ga-accent-link);font-weight:650}
.ga-tab[aria-current=page]::before{content:"";position:absolute;top:-4px;inset-inline:22%;height:3px;background:currentColor;border-radius:0 0 2px 2px}

.ga-search{display:flex;align-items:center;gap:8px;height:42px;padding:0 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);background:var(--ga-surface-2);color:var(--ga-faint)}
.ga-search:focus-within{border-color:var(--ga-faint);background:var(--ga-bg)}
.ga-search svg{flex:none}
.ga-search-input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--ga-fg);font:inherit;padding:0;margin:0;height:100%}
.ga-search-input::placeholder{color:var(--ga-faint)}
.ga-search-input:focus-visible{outline:none}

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

.ga-help-row-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ga-help-row-text b{font-weight:600}
.ga-help-row-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);line-height:1.4}
.ga-help-snippet{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ga-more{align-self:center;margin-top:10px}
.ga-loading{justify-content:center;padding:28px 0}
.ga-article{padding:4px 4px 12px}
.ga-article h2{margin:0 0 4px;font-size:calc(20px * var(--ga-text-scale) * var(--ga-reader,1));line-height:1.3;font-weight:650;letter-spacing:-.01em}
.ga-article h2:focus{outline:none}
.ga-article-date{color:var(--ga-faint);font-size:var(--ga-fs-xs);margin-bottom:12px}
.ga-article .ga-content{margin-top:10px}
.ga-article .ga-link-card{margin-top:16px}
.ga-article-ask{margin-top:20px;padding-top:16px;border-top:1px solid var(--ga-border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;color:var(--ga-muted)}
.ga-history-new{width:100%;margin-bottom:10px;padding:9px 14px}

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
`;
