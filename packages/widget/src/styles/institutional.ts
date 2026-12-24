/**
 * The institutional preset's own look (Bootstrap Italia, public administration), after every area file, under the
 * preset's host attribute (data-ga-preset, theme.ts): 4px corners and a square field with the orange focus ring, the
 * suggested questions as rows with a line and an arrow, section titles in capitals (tokens in presets-full.ts), answers
 * in full-width boxes, the header's picture straight in a ring (the header's own image 40px, whole), the welcome picture
 * above the greeting, the AI notice in the text's small size. Everything else is the other presets' (motion, buttons,
 * the start, what keeps a card in view, the source numbers' contrast). Test: e2e/institutional-look.spec.js.
 */
const P = ":host([data-ga-preset=institutional])";

export const INSTITUTIONAL = /* css */ `
/* header: the picture in a ring of the header's text colour, the header's own image larger and whole. The buttons close
   together (on touch screens side by side, panel.ts), so the name has the room for two lines ("Assistente del Comune di
   …" whole in the 400px panel); on a phone (390px with text at 125% is 312px) also a smaller ring and the name a size
   smaller. */
${P} .ga-header{gap:2px;--ga-hg:2px;padding-block:10px;padding-inline:16px 6px;min-height:64px}
${P} .ga-title{margin-inline-end:4px}
@media (any-pointer:coarse){${P} .ga-header{gap:0;--ga-hg:0px}}
@media (max-width:400px){
  ${P} .ga-header{padding-inline-start:12px}
  ${P} .ga-title{gap:8px}
  ${P} .ga-avatar:not(.ga-avatar-own){width:32px;height:32px}
  ${P} .ga-title h2{font-size:calc(var(--ga-fs-title) * .9375)}
}
${P} .ga-avatar{width:36px;height:36px;border-radius:var(--ga-avatar-radius);background:transparent;color:inherit;box-shadow:inset 0 0 0 2px currentColor}
${P} .ga-avatar.ga-avatar-img{padding:0;background:transparent;box-shadow:inset 0 0 0 2px currentColor}
${P} .ga-avatar.ga-avatar-own{width:40px;height:40px;border-radius:0;box-shadow:none}
${P} .ga-avatar-own .ga-look-img{--ga-mark-colour:var(--ga-header-fg)}

/* start screen: no fade, the picture above the greeting, rows; the questions at the end side, but from the start where
   their row scrolls sideways (safe: what overflows at the start could not be scrolled to) */
${P} .ga-body>.ga-welcome:first-child::before{content:none}
${P} .ga-welcome{gap:14px;padding:14px 4px 8px}
${P} .ga-welcome h2{margin:0 0 2px}
${P} .ga-welcome h2.ga-long{font-size:calc(var(--ga-fs) * 1.125);line-height:1.45}
${P} .ga-hello{flex-direction:column;align-items:stretch;gap:14px}
${P} .ga-hello-text{align-self:auto}
${P} .ga-hello-text>.ga-intro{margin:8px 0 0}
${P} .ga-welcome-img{align-self:flex-start;height:clamp(56px,11vh,96px);max-width:100%}
${P} .ga-section{gap:6px}
${P} .ga-section-title{margin:4px 0 0}
${P} .ga-link-card{padding:12px 14px;background:var(--ga-bg);box-shadow:none}
${P} .ga-link-card>svg:first-child{padding:0;border-radius:0;background:none}
${P} .ga-link-text b{line-height:inherit}
${P} .ga-links .ga-link-card{gap:10px;padding:12px 4px;background:transparent}
${P} .ga-suggestion{box-shadow:none}
:host([data-ga-preset=institutional][data-ga-suggestions=list]) .ga-suggestion{padding:11px 4px}
${P} .ga-start{padding:2px 0 8px}
${P} .ga-msg-notice+.ga-welcome{padding-top:4px}
${P} .ga-start.ga-started{padding:0}
${P} .ga-start .ga-greet h2{margin:0}
${P} .ga-start .ga-section{margin-top:0}
${P} .ga-start .ga-suggestions{justify-content:safe flex-end;gap:6px}
${P} .ga-greet.ga-with-icon~.ga-suggestions{margin-inline-start:0}
${P} .ga-start .ga-suggestion,${P} .ga-followup{min-height:auto;font-weight:400;background:var(--ga-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-bubble);padding:8px 14px;box-shadow:none}
@media (hover:hover){${P} .ga-start .ga-suggestion:hover,${P} .ga-followup:hover{background:var(--ga-surface-2);border-color:var(--ga-accent-ui,var(--ga-accent))}}

/* conversation: answers in full-width boxes (data-ga-messages=boxed), a person's replies as the assistant's, no discs */
${P} .ga-msg-icon{background:none;box-shadow:none}
${P} .ga-msg-person .ga-content{background:var(--ga-surface)}
${P} .ga-msg-person .ga-table{--ga-table-cover:var(--ga-surface)}

/* composer: a field with the preset's small corners, square buttons */
${P} .ga-footer{padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px))}
${P} .ga-composer{min-height:0;padding-block:6px;padding-inline:14px 6px;box-shadow:none;transition:border-color .12s}
${P} .ga-composer:focus-within{box-shadow:0 0 0 1px var(--ga-composer-focus)}
${P} .ga-input{padding:5px 0}
${P} .ga-send{width:34px;height:34px;border-radius:var(--ga-radius-control)}
${P} .ga-attach{margin-inline-start:-8px}
${P} .ga-disclaimer{margin:7px 4px 0;font-size:var(--ga-fs-sm)}

@media (max-height:480px){${P} .ga-header{min-height:44px;padding-block:3px}${P} .ga-footer{padding-top:6px}}
`;
