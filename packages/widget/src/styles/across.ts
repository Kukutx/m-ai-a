/**
 * Rules that span areas, after all of them: icons turned in a right-to-left panel, fields large enough that phones do
 * not zoom, very short viewports, and forced colours. A rule for one area goes in that area's file.
 */
export const ACROSS = /* css */ `
.ga-panel[dir=rtl] :is(.ga-suggestion,.ga-link-card,.ga-team,.ga-notice,.ga-source,.ga-help-row,.ga-menu-item,.ga-content a) svg.ga-dir{transform:scaleX(-1)}

/* Phones zoom into fields under 16px: at least 16px on touch and small screens. After the rules of every area, which reset the font. */
@media (pointer:coarse),(max-width:640px){.ga-input,.ga-search-input,.ga-contact-field :is(input,textarea){font-size:max(16px,1em)}}

.ga-panel[dir=rtl] :is(p,h1,h2,h3,h4,li,b,span,small,input,textarea){unicode-bidi:plaintext}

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
@media (forced-colors: active){.ga-panel,.ga-composer,.ga-suggestion,.ga-followup,.ga-notice,.ga-link-card,.ga-ask,.ga-team,.ga-search,.ga-file,.ga-menu,.ga-msg-user .ga-bubble,.ga-signin-btn,.ga-ack,.ga-to-latest{border:1px solid CanvasText}
  .ga-tab[aria-current=page],.ga-actions [aria-pressed=true],.ga-rate-btn[aria-pressed=true]{outline:2px solid Highlight;outline-offset:1px}
  .ga-tab[aria-current=page]::before{background:Highlight}
  .ga-send{border:1px solid ButtonText;forced-color-adjust:none;background:ButtonText;color:ButtonFace}.ga-composer:focus-within{outline:2px solid Highlight}}
/* Any touch screen, a laptop's too (1.0.55): every control answers a touch of at least 44px, in a box of its own where
   it stands beside another (the header's, panel.ts): the copy and rating buttons under an answer 44px boxes side by
   side (their icons where they were: the row moved back by the box's extra half; the line after them as far from the
   last icon as the icons are from each other, and in line with the answer where it goes under them), text buttons
   (Riprova, cancel a request, Sì/No and the other answers of a card) 44px high, the banner's close button 44px; a
   source number in the text a touch area 24px high around it (an inline target, its line's height). Round buttons alone
   keep their 44px area (panel.ts). */
@media (any-pointer:coarse){
  .ga-actions .ga-icon-btn{width:44px;height:44px}
  .ga-actions .ga-icon-btn::before{content:none}
  .ga-actions:not(.ga-actions-text){gap:0;margin-inline-start:-13px}
  .ga-actions:not(.ga-actions-text)>.ga-meta{margin-inline-start:13px;max-width:calc(100% - 13px)}
  .ga-link-btn,.ga-confirm-row .ga-btn{min-height:44px}
  .ga-banner .ga-icon-btn{width:44px;height:44px;margin-block:-9px}
  .ga-cite{position:relative}
  .ga-cite::before{content:"";position:absolute;inset:-6px -2px}
}
`;
