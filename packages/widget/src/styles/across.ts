/**
 * Rules that span areas, after all of them: icons turned in a right-to-left panel, fields large enough that phones do
 * not zoom, very short viewports, and forced colours. A rule for one area goes in that area's file.
 */
export const ACROSS = /* css */ `
.ga-panel[dir=rtl] :is(.ga-suggestion,.ga-link-card,.ga-notice,.ga-source,.ga-help-row,.ga-menu-item,.ga-content a) svg.ga-dir{transform:scaleX(-1)}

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
@media (forced-colors: active){.ga-panel,.ga-composer,.ga-suggestion,.ga-followup,.ga-notice,.ga-link-card,.ga-ask,.ga-search,.ga-file,.ga-menu,.ga-msg-user .ga-bubble,.ga-signin-btn,.ga-ack,.ga-to-latest{border:1px solid CanvasText}
  .ga-tab[aria-current=page],.ga-actions [aria-pressed=true],.ga-rate-btn[aria-pressed=true]{outline:2px solid Highlight;outline-offset:1px}
  .ga-tab[aria-current=page]::before{background:Highlight}
  .ga-send{border:1px solid ButtonText;forced-color-adjust:none;background:ButtonText;color:ButtonFace}.ga-composer:focus-within{outline:2px solid Highlight}}
`;
