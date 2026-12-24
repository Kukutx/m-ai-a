/**
 * The conversation: messages, answers and their Markdown, source numbers and sources, the line under a message, copy
 * and rating, steps and confirmations, a person's replies, offers of a person, related questions, pictures and files
 * in messages (chat/ except contact-form.ts, and markdown.ts).
 */
export const MESSAGES = /* css */ `
.ga-msg{margin:0 0 18px;display:flex;flex-direction:column}
.ga-body:focus,.ga-msg:focus,.ga-full:focus{outline:none}
.ga-msg-user{align-items:flex-end}
/* The assistant's picture beside its answers (messageIconUrl): everything in the answer starts after it. */
.ga-msg.ga-with-icon,.ga-greet.ga-with-icon{position:relative;padding-inline-start:38px}
.ga-msg-icon{position:absolute;top:0;inset-inline-start:0;width:28px;height:28px;object-fit:contain;border-radius:50%;background:var(--ga-bg);box-shadow:0 0 0 1px var(--ga-border)}
/* The picture on the first answer of a group only (1.0.54). */
.ga-msg-assistant.ga-with-icon+.ga-msg-assistant.ga-with-icon>.ga-msg-icon{visibility:hidden}
.ga-meta{display:flex;flex-flow:row-reverse wrap;justify-content:flex-end;align-items:baseline;gap:0 6px;min-height:1.3em;max-width:100%;overflow:hidden;overflow:clip;margin-top:4px;font-size:var(--ga-fs-xs);line-height:1.3;color:var(--ga-muted);white-space:nowrap}
/* Laid out from its end: the AI tag and the time (.ga-stamp) first, then the name where it fits beside them, else on a
   line of its own under them, out of view: the name's box adds no height (its margin, panel.ts), so that line has none. The AI
   tag and the time keep one line wherever the line has the room for it; only where the whole line is narrower (text at
   200 % in a narrow column) they wrap inside it, the time onto the next line, never cut or wider than the answer. */
.ga-stamp{order:-1;display:flex;flex-wrap:wrap;gap:0 6px;flex:none;width:max-content;max-width:100%}
.ga-stamp>time{white-space:normal}
.ga-meta b{font-weight:400}
/* A person on the team: the dot and the name stay, the name cut with "…" where it is long (whole on hover, app.ts),
   about six letters wide at least: where the time does not fit beside that (very large text, a date in the time), it
   goes onto the next line. Laid out from the start, the name's box with its height. */
.ga-meta-person{flex-direction:row;justify-content:flex-start}
.ga-meta-person>.ga-stamp{order:0}
.ga-meta-person>.ga-who{flex:1 1 6em;max-width:max-content;min-width:0;margin-bottom:0}
.ga-meta-person b{min-width:0;overflow:hidden;text-overflow:ellipsis}
/* The line under an answer sits in the row with its copy button (message-view.ts): after the copy and rating icons, or,
   with rating as text, at the start of the copy button's part, the button at its end. Under the whole answer, in one
   place for every answer. That part goes under the rating when it does not fit beside it, in both modes, so the line is
   read whole and nothing moves when it shows. Shown always, the line goes under the icons too when it does not fit
   beside them (on hover only when its AI tag and time do not, below). With rating as text the line and the copy button keep one
   line, so the button never stands alone. Where the name does not fit, it goes whole (.ga-who). Without a copy button
   (a failed or stopped answer, a person's reply) the line is the message's last part, as under a question. A button's
   focus ring keeps a clear gap from the line's words: 8px at least (the ring is 4px out of the button). */
/* At most the row's width; never narrower than the AI tag and the time on one line (or the longest word of the name)
   where the row has that room (its least width as a flex item, the line clipping without being a scroll box): where
   they do not fit beside the icons, the line goes under them (200% text, a date in the time). */
.ga-actions>.ga-meta{margin:0;margin-inline-start:6px;max-width:calc(100% - 6px)}
.ga-actions>.ga-meta>.ga-who{white-space:normal}
.ga-actions>button:last-of-type{margin-inline-end:4px}
.ga-copy-row{display:flex;align-items:center;gap:12px;flex:1 1 auto;min-width:0}
.ga-copy-row>.ga-meta{margin:0;min-width:0}
/* messageMetaShow "hover" (1.0.50, the default): the line shows when the pointer, the keyboard focus or a tap reaches the
   message, so nothing moves when it comes; still read by screen readers. A reply by a person on the team and a question
   not sent keep theirs in view. Beside the icons it takes no room of its own: it takes the room beside them, its name
   left out where it does not fit; last, it lies over the space kept under every message. The pointer only where it can hover,
   and not after a touch (.ga-touch, message-view.ts): the hover a tap leaves behind would keep the line once a second
   tap hid it, so the tap alone shows and hides it there. */
:host([data-ga-meta-show=hover]) .ga-msg{margin-bottom:calc(var(--ga-fs-xs) * 1.3 + 8px)}
:host([data-ga-meta-show=hover]) .ga-actions>.ga-meta{flex:1 1 0}
/* Without overflow:clip (Safari 15) the line is a scroll box, with no least width of its own: it goes under the icons
   where it does not fit beside them whole, name and all, and there it never runs past the answer. */
@supports not (overflow:clip){:host([data-ga-meta-show=hover]) .ga-actions>.ga-meta{flex-basis:auto}}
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
   about 30px under them (1.0.54). */
/* Where :has() is understood only (older browsers would drop the whole rule and show every answer's buttons). */
@supports selector(:has(a)){:host([data-ga-meta-show=hover]) .ga-msg:has(+.ga-msg-notice)>.ga-actions{opacity:1;pointer-events:auto}
  :host([data-ga-meta-show=hover]) .ga-msg:has(+.ga-msg-notice){margin-bottom:18px}}
/* Notices (the visitor's choice, the office's card) have no name or time under them: close to what follows (1.0.54). */
.ga-msg.ga-msg-notice,:host([data-ga-meta-show=hover]) .ga-msg.ga-msg-notice{margin-bottom:10px}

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
/* A table wider than the answer scrolls sideways in its own box, with a shadow on each side where more follows: covers
   in the colour behind the table slide over the shadows at either end (1.0.55). */
.ga-table{overflow-x:auto;max-width:100%;margin:0 0 10px;
  background:linear-gradient(to right,var(--ga-table-cover,var(--ga-surface)) 30%,transparent) left/28px 100% no-repeat local,
    linear-gradient(to left,var(--ga-table-cover,var(--ga-surface)) 30%,transparent) right/28px 100% no-repeat local,
    radial-gradient(farthest-side at 0 50%,color-mix(in srgb,var(--ga-fg) 24%,transparent),transparent) left/12px 100% no-repeat scroll,
    radial-gradient(farthest-side at 100% 50%,color-mix(in srgb,var(--ga-fg) 24%,transparent),transparent) right/12px 100% no-repeat scroll}
.ga-msg-person .ga-table{--ga-table-cover:var(--ga-tint)}
.ga-article .ga-table{--ga-table-cover:var(--ga-bg)}
.ga-content table{border-collapse:collapse;font-size:var(--ga-fs-sm)}
.ga-content th,.ga-content td{border:1px solid var(--ga-border);padding:5px 8px;text-align:start;vertical-align:top}
/* Table cells wrap between words only: "Giorni" must not break as "Gior/ni"; a wide table scrolls instead. A short
   cell (a time, a day, a number: markdown.ts) stays on one line. */
.ga-content :is(th,td){overflow-wrap:normal;word-break:normal;min-width:4.5em}
.ga-content :is(th,td).ga-short{white-space:nowrap}
.ga-content th{background:var(--ga-surface-2)}
/* In a narrow panel (the 400px panel, a phone) each row is a card instead: "heading: value" lines, the first value in
   bold, nothing to scroll sideways or hidden past the edge (1.0.55). The headings stay for screen readers, and the roles
   markdown.ts sets keep the table a table for them; the headings seen in a card are left out of what they read
   (aria-hidden: markdown.ts). A table whose headings hold a link stays a grid (ga-table-grid). An empty
   cell takes no room and shows no heading, but stays where it is for screen readers: the cells after it keep their
   columns. */
.ga-body{container:ga-body/inline-size}
.ga-cell-label{display:none}
@container ga-body (max-width:480px){
  .ga-content .ga-table:not(.ga-table-grid){overflow:visible;background:none}
  .ga-content .ga-table:not(.ga-table-grid) :is(table,tbody,tr,td){display:block}
  .ga-content .ga-table:not(.ga-table-grid) thead{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
  .ga-content .ga-table:not(.ga-table-grid) tr{padding:8px 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);background:var(--ga-bg)}
  .ga-content .ga-table:not(.ga-table-grid) tr+tr{margin-top:6px}
  .ga-content .ga-table:not(.ga-table-grid) td{min-width:0;padding:1px 0;border:0;white-space:normal;overflow-wrap:anywhere}
  .ga-content .ga-table:not(.ga-table-grid) td:first-child{padding-bottom:3px;font-weight:600}
  .ga-content .ga-table:not(.ga-table-grid) .ga-cell-label{display:inline;color:var(--ga-muted);font-weight:400}
  .ga-content .ga-table:not(.ga-table-grid) td:empty{padding:0}
}
/* A source's number: small, raised, muted, tight to the word before it (1.0.50). The muted text on the panel's colour
   with a hairline (1.0.54): at least 4.5:1 in every preset, light and dark, also inside a bubble (test: contrast.test.ts). */
.ga-cite{display:inline-grid;place-items:center;min-width:1.1em;height:1.3em;padding:0 .25em;margin:0 0 0 .1em;border-radius:var(--ga-radius-sm);font-size:.8em;font-weight:600;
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
/* The thanks shown for a few seconds beside the rating icons once one is pressed (XC-24). */
.ga-thanks{padding-inline:4px;font-size:var(--ga-fs-xs);color:var(--ga-muted)}
/* A link's last word, its hidden words and its new-tab icon: never apart (XC-16). */
.ga-link-end{white-space:nowrap}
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

.ga-images{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;max-width:85%;margin-bottom:4px}
.ga-image{display:block;width:120px;height:90px;border-radius:var(--ga-radius-md);overflow:hidden;border:1px solid var(--ga-border);background:var(--ga-surface)}
.ga-image img{width:100%;height:100%;object-fit:cover;display:block}
button.ga-image{padding:0;cursor:zoom-in;font:inherit}
button.ga-image:disabled{cursor:default}
button.ga-image:focus-visible{outline:2px solid var(--ga-accent-ui,var(--ga-accent));outline-offset:2px}

.ga-image-missing{display:grid;place-items:center;font-size:var(--ga-fs-xs);color:var(--ga-muted);text-align:center;padding:4px}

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
.ga-confirm b+p{margin-bottom:8px;font-size:var(--ga-fs-sm);color:inherit}
.ga-confirm dl{margin:0 0 10px;display:grid;grid-template-columns:fit-content(45%) 1fr;gap:2px 10px;font-size:var(--ga-fs-sm)}
.ga-confirm dt{color:var(--ga-muted);overflow-wrap:anywhere}
.ga-confirm dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}
.ga-confirm-row{display:flex;gap:8px}

.ga-handoff{display:flex;flex-direction:column;align-items:flex-start;gap:8px;border-inline-start:3px solid var(--ga-accent-ui,var(--ga-accent));background:var(--ga-surface-2);padding:10px 12px;border-start-start-radius:0;border-end-start-radius:0;border-start-end-radius:var(--ga-radius-md);border-end-end-radius:var(--ga-radius-md);margin:6px 0;font-size:var(--ga-fs-sm)}
/* The team's message keeps its own lines; a line in the visitor's language before it is small and grey, as notices are. */
.ga-handoff>span{white-space:pre-line}
/* The button to change a request's group (1.0.56): on the newest notice, while the request waits (its strip shows) or was not passed on. */
@supports selector(:has(a)){.ga-panel:has(.ga-wait[hidden]) .ga-handoff:not(.ga-busy)>.ga-btn,.ga-msg:has(~.ga-msg .ga-handoff) .ga-handoff>.ga-btn{display:none}}
.ga-handoff>.ga-handoff-lead{color:var(--ga-muted);font-size:var(--ga-fs-xs);margin-bottom:-4px}
/* The office's contacts look the same wherever they show (a notice, the card while nobody can answer; 1.0.54): compact, the name in the link colour, small icons. */
:is(.ga-handoff,.ga-contacts) a{max-width:100%;color:var(--ga-accent-link);overflow-wrap:anywhere}
:is(.ga-handoff,.ga-contacts) a svg{display:inline-block;width:.9em;height:.9em;margin-inline-start:3px;vertical-align:-.1em}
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
.ga-propose .ga-propose-note{margin-top:8px}
/* the office's contacts, the answers and the note under them as wide as the card, under its icon too: one left edge, a
   value stays on one line as in a notice, and long labels fit (1.0.54) */
.ga-propose :is(.ga-contacts,.ga-confirm-row,.ga-propose-note,.ga-team-pick){margin-inline-start:-38px}
/* the groups to write to (1.0.55): their line, then one button each, name first and its marks under it, all starting at one
   edge; a long name without spaces breaks over lines inside the card */
.ga-propose .ga-team-pick{margin-top:10px;color:var(--ga-fg);font-weight:600}
.ga-teams .ga-btn{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:1px;text-align:start;min-width:0;max-width:100%;overflow-wrap:anywhere}
.ga-teams .ga-btn>*{min-width:0;max-width:100%}
.ga-teams .ga-btn small{font-size:var(--ga-fs-xs);opacity:.8}
/* a list of rows to tap: 44 px and more on touch screens and phones, as the suggestions (1.0.55) */
@media (pointer:coarse),(max-width:640px){.ga-propose .ga-teams .ga-btn{min-height:44px}}
.ga-propose .ga-contacts{margin-top:8px}
.ga-propose .ga-btn{min-height:40px}

.ga-contacts{align-self:stretch;margin-top:2px;font-size:var(--ga-fs-sm)}
.ga-author-dot{flex:none;align-self:center;width:8px;height:8px;border-radius:50%;background:var(--ga-accent-ui,var(--ga-accent))}
/* Related questions as quick replies (1.0.50): small chips that wrap, at most 3, in every preset; on the visitor's side and
   at most as wide as the visitor's own message (the bubble's 85%), so a long one wraps there and every one ends at one edge;
   on a narrow panel with large text, up to the whole width (18em), so a reply keeps a few words per line. */
.ga-followups{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-top:12px}
.ga-followups-label{font-size:var(--ga-label-size);font-weight:var(--ga-label-weight);color:var(--ga-label-color);text-transform:var(--ga-label-case);letter-spacing:var(--ga-label-spacing)}

.ga-file{display:flex;max-width:260px;text-align:start;font:inherit;color:var(--ga-fg);background:var(--ga-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding-block:8px;padding-inline:8px 12px;cursor:pointer}
.ga-file:hover{background:var(--ga-surface-2)}
.ga-file-label{display:flex;align-items:center;gap:10px;min-width:0}
.ga-file-icon{flex:none;width:34px;height:34px;border-radius:var(--ga-radius-sm);display:grid;place-items:center;background:var(--ga-accent);color:var(--ga-accent-text)}
.ga-file-icon svg{width:18px;height:18px}
.ga-file-text{min-width:0;display:flex;flex-direction:column;line-height:1.3}
.ga-file-text b{font-size:var(--ga-fs-sm);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ga-file-text small{font-size:var(--ga-fs-xs);color:var(--ga-faint)}

/* A soft box, no coloured rule (1.0.50: the rule made every answer loud). */
:host([data-ga-messages=boxed]) :is(.ga-msg-assistant,.ga-greet) .ga-content{width:auto;border-radius:var(--ga-radius-md)}

/* «Nuova conversazione» under a conversation that is over (1.0.55, views/end.ts). */
.ga-end{display:flex;justify-content:center;margin:4px 0 12px}
.ga-end-btn{display:inline-flex;align-items:center;gap:8px;min-height:36px}
.ga-end-btn svg{flex:none;width:16px;height:16px}
@media (pointer:coarse){.ga-end-btn{min-height:44px}}
`;
