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
/* Room for the conversation (1.0.55): on a window under 600px high, and in the full-screen panel while the visitor writes
   (a phone's keyboard is open), the AI notice folds behind the same button. The full-screen panel is as high as the
   visible part of the page: 100dvh, and with a keyboard open the visual viewport (viewport-fit.ts), so the message
   box stays above the keyboard. Full screen, the height does not animate (a conversation kept at its end would slip
   while it did), and the message box grows at most to what leaves the header, the send button and a little of the
   conversation in view (a landscape phone with its keyboard open has 160-240px). When even then the footer has more
   than fits (files waiting to be sent, a hint, an error), it scrolls in its own box and the message box with the send
   button stays at its bottom: the footer is never shorter than that row (--ga-footer-min), and what gets the focus
   scrolls above it (--ga-row; composer.ts measures both). A footer with no room above that row (.ga-footer-tight)
   lets the row scroll away while another of its controls has the focus, so that one is in view.
   Keep the full-screen query in sync with FULLSCREEN in app.ts. */
@media (max-height:600px){.ga-notes-btn{display:grid}.ga-disclaimer:not(.ga-notes-open){display:none}}
@media (max-width:640px),(max-height:500px){
  .ga-panel:not(.ga-inline){height:100dvh;transition-property:opacity,transform}
  .ga-panel:not(.ga-inline) .ga-input{max-height:max(calc(1.5em + 12px),min(150px,calc(var(--ga-vv-height,100vh) - 160px)))}
  .ga-panel:not(.ga-inline) .ga-footer{flex:0 1 auto;min-height:var(--ga-footer-min,0px);overflow-y:auto;overscroll-behavior:contain;scroll-padding-bottom:var(--ga-row,0px)}
  .ga-panel:not(.ga-inline) .ga-composer{position:sticky;bottom:0;z-index:1}
  .ga-panel.ga-vv:not(.ga-inline){top:var(--ga-vv-top,0px);bottom:auto;height:var(--ga-vv-height,100dvh)}
  /* Short of room: one line of what is being written at least, at any text size. */
  .ga-panel.ga-short:not(.ga-inline) .ga-input{max-height:max(calc(1.5em + 12px),calc(var(--ga-vv-height,100vh) - 180px))}
  @supports selector(:has(a)){.ga-panel:not(.ga-inline):has(.ga-composer:focus-within) .ga-notes-btn{display:grid}
    .ga-panel:not(.ga-inline):has(.ga-composer:focus-within) .ga-disclaimer:not(.ga-notes-open){display:none}
    .ga-panel:not(.ga-inline) .ga-footer-tight:focus-within:not(:has(.ga-composer:focus-within)){scroll-padding-bottom:0}
    .ga-panel:not(.ga-inline) .ga-footer-tight:focus-within:not(:has(.ga-composer:focus-within)) .ga-composer{position:relative}}
}
/* Short of room (.ga-short, viewport-fit.ts): a full-screen panel under 320px, and any panel not part of the page,
   floating too, whose header, lines above the message box and footer would leave the conversation less than two lines
   (large text, a long waiting text, an error). The line of a request waiting for a person and an error take one line
   each, the cancel button kept beside the first; the footer gives its room first, down to the message box's row (it
   scrolls, the row at its bottom, as full screen), then they give theirs (the error before the waiting line), and
   take it back while one of their buttons has the focus. */
.ga-panel.ga-short:not(.ga-inline) .ga-body{padding-block:2px}
.ga-panel.ga-short:not(.ga-inline) .ga-footer{flex:0 1 auto;min-height:var(--ga-footer-min,0px);overflow-y:auto;overscroll-behavior:contain;scroll-padding-bottom:var(--ga-row,0px);
  padding-top:2px;padding-bottom:calc(4px + env(safe-area-inset-bottom,0px))}
.ga-panel.ga-short:not(.ga-inline) .ga-composer{position:sticky;bottom:0;z-index:1}
.ga-panel.ga-short:not(.ga-inline) :is(.ga-wait,.ga-banner-slot){flex-shrink:.01;min-height:0;overflow:hidden}
.ga-panel.ga-short:not(.ga-inline) .ga-banner-slot{flex-shrink:.02}
.ga-panel.ga-short:not(.ga-inline) :is(.ga-wait,.ga-banner-slot):focus-within{flex-shrink:0}
.ga-panel.ga-short:not(.ga-inline) :is(.ga-wait,.ga-banner){margin-top:2px;padding-block:2px}
.ga-panel.ga-short:not(.ga-inline) .ga-wait{flex-wrap:nowrap}
.ga-panel.ga-short:not(.ga-inline) .ga-wait-more{display:none}
.ga-panel.ga-short:not(.ga-inline) :is(.ga-wait-text,.ga-banner-text){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ga-panel.ga-short:not(.ga-inline) .ga-wait .ga-link-btn{min-height:28px}
/* On a window that low too (a landscape phone; 1.0.56): the name on one line, the subtitle after it where it fits whole,
   else not shown (it wraps onto a second line, which is hidden), and less room around the button and the message box. At
   200 % text the header's two lines left the waiting line a sliver at 170px, and the conversation as little at 200px. */
@media (max-height:480px){
  .ga-panel.ga-short:not(.ga-inline) .ga-title-text{flex-flow:wrap;align-items:baseline;gap:0 10px;max-height:calc(var(--ga-fs-title) * 1.25);overflow:hidden}
  .ga-panel.ga-short:not(.ga-inline) .ga-title h2{-webkit-line-clamp:1}
  .ga-panel.ga-short:not(.ga-inline) .ga-composer{padding-block:2px}
  .ga-panel.ga-short:not(.ga-inline) .ga-wait .ga-link-btn{padding-block:0}
}
@supports selector(:has(a)){.ga-panel.ga-short:not(.ga-inline) .ga-footer-tight:focus-within:not(:has(.ga-composer:focus-within)){scroll-padding-bottom:0}
  .ga-panel.ga-short:not(.ga-inline) .ga-footer-tight:focus-within:not(:has(.ga-composer:focus-within)) .ga-composer{position:relative}}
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
