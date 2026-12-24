/**
 * The start screen: the greeting with its picture, the suggested questions, the links and notices, the way back to the
 * last conversation, and the start as a conversation (views/home.ts).
 */
export const HOME = /* css */ `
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
   less (across.ts). */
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

/* Under the question whether to continue (1.0.50): the greeting only, the quick replies once the visitor chose. */
.ga-resume~.ga-welcome .ga-suggestions{display:none}

.ga-ask,.ga-team{display:flex;align-items:center;gap:12px;width:100%;text-align:start;font:inherit;color:var(--ga-fg);background:var(--ga-bg);
  border:1px solid var(--ga-border);border-radius:var(--ga-radius-md);padding-block:12px;padding-inline:16px 12px;cursor:pointer;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.ga-ask:hover,.ga-team:hover{border-color:var(--ga-faint);background:var(--ga-surface-2)}
.ga-ask-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ga-ask-text b{font-weight:600}
.ga-ask-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ga-ask-go{flex:none;width:32px;height:32px;border-radius:var(--ga-radius-control);display:grid;place-items:center;background:var(--ga-accent);color:var(--ga-accent-text)}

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
/* On a short touch screen (a phone turned sideways, 1.0.55) one row that scrolls sideways: the start takes one line and
   the next question peeks in at the panel's edge, which fades where more are hidden (views/home.ts scrollSides). With
   room, or with a mouse, they wrap: every question in view, no swipe. */
@media (pointer:coarse) and (max-height:600px){
  :host .ga-start .ga-suggestions{--ga-to:right;--ga-from:left;flex-wrap:nowrap;align-items:flex-start;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;
    scroll-snap-type:x proximity;scroll-padding-inline:28px;margin-inline-end:-16px;padding-inline-end:16px;padding-block:2px}
  :host .ga-start .ga-suggestions::-webkit-scrollbar{display:none}
  :host .ga-start .ga-suggestion{flex:none;max-width:80%;scroll-snap-align:start}
  .ga-panel[dir=rtl] .ga-start .ga-suggestions{--ga-to:left;--ga-from:right}
  .ga-start .ga-more-end{mask-image:linear-gradient(to var(--ga-to),#000 calc(100% - 40px),transparent)}
  .ga-start .ga-more-start{mask-image:linear-gradient(to var(--ga-from),#000 calc(100% - 40px),transparent)}
  .ga-start .ga-more-start.ga-more-end{mask-image:linear-gradient(to var(--ga-to),transparent,#000 40px,#000 calc(100% - 40px),transparent)}
}
/* The way to a person with whether someone answers now (1.0.55, views/availability.ts): the card of .ga-ask above, its
   state in words under its name, the dot of the header's person button at its icon's corner (green: someone answers now). */
.ga-team-icon{position:relative;flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--ga-tint);color:var(--ga-accent-link)}
.ga-team-icon::after{content:"";position:absolute;inset-block-end:0;inset-inline-end:0;width:10px;height:10px;border-radius:50%;background:var(--ga-faint);
  box-shadow:0 0 0 2px var(--ga-card-bg)}
.ga-team[data-open=true] .ga-team-icon::after{background:#16a34a}
.ga-team-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}
.ga-team-text b{font-weight:600;line-height:1.35}
.ga-team-text span{color:var(--ga-muted);font-size:var(--ga-fs-sm);line-height:1.4}
.ga-team-go{flex:none;display:flex;color:var(--ga-faint)}
.ga-greet.ga-with-icon~.ga-team{margin-inline-start:38px;width:calc(100% - 38px)}
:host([data-ga-preset=institutional]) .ga-team{box-shadow:none}
`;
