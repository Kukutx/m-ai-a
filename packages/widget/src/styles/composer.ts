/**
 * Writing: the message box, its send, dictation and attach buttons, the tray of files picked, the AI notice under it,
 * the privacy acknowledgement, and the leave-a-contact form (composer.ts, privacy-ack.ts, chat/contact-form.ts).
 */
export const COMPOSER = /* css */ `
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
.ga-send.ga-quiet:focus-visible{outline:none}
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

.ga-panel.ga-drop .ga-composer{border-color:var(--ga-accent-ui,var(--ga-accent));box-shadow:0 0 0 3px color-mix(in srgb,var(--ga-accent-ui,var(--ga-accent)) 25%,transparent)}
@keyframes ga-pulse{50%{box-shadow:0 0 0 6px color-mix(in srgb,var(--ga-accent-ui,var(--ga-accent)) 25%,transparent)}}

/* The AI notice in full, the privacy link on its last line, in the faint colour (4.5:1 and more in every preset): at
   least 12px, also with a smaller text size, and larger with the visitor's text size and the larger text picked in the panel (1.0.55; 10.2px on a computer before, and
   capped at 11.75px). A long address or word in it wraps, so the footer never pans sideways. */
.ga-disclaimer{margin:6px -8px 0;font-size:max(12px,calc(12px * var(--ga-text-scale) * var(--ga-reader,1)),calc(var(--ga-fs-xs) * .88));line-height:1.4;color:var(--ga-faint);text-align:var(--ga-disclaimer-align);
  overflow-wrap:anywhere}
.ga-disclaimer a,.ga-ack-text a,.ga-keep-d a{color:var(--ga-accent-link);text-decoration:underline;text-underline-offset:2px}
.ga-disclaimer a{white-space:nowrap}

.ga-disclaimer a svg,.ga-ack-text a svg,.ga-keep-d a svg{display:inline-block;width:.9em;height:.9em;margin-inline-start:2px;vertical-align:-.1em}
.ga-ack{display:flex;align-items:center;gap:10px 12px;flex-wrap:wrap;margin:0 0 8px;padding:10px 12px;border:1px solid var(--ga-border);border-radius:var(--ga-radius-sm);background:var(--ga-surface-2)}
/* A long text scrolls on its own, so the button stays in the panel on small screens; the padding keeps the focus ring of its links whole. */
.ga-ack-text{flex:1 1 12em;margin:-4px;padding:4px;font-size:var(--ga-fs-sm);line-height:1.45;overflow-wrap:anywhere;max-height:25vh;overflow:auto}
.ga-ack-btn{flex:none;min-height:36px}

/* files in the tray and on messages */
.ga-tray-item.ga-tray-file{width:auto;max-width:240px;display:flex;align-items:center;padding-block:0;padding-inline:8px 16px;background:var(--ga-bg)}
/* After the first complete answer (1.0.55), the widget's own notice longer than a line (composer.ts FOLD_CHARS): one short line of the
   widget's own, «AI answers: check them · Privacy notice»; pressed, the full text again. Where :has() is not understood the full text stays. Size and wrapping follow .ga-disclaimer. */
.ga-disclaimer-short{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;align-items:center;gap:3px;
  text-decoration:underline dotted;text-underline-offset:2px;overflow-wrap:inherit;text-align:inherit}
.ga-disclaimer-short svg{flex:none;width:1.15em;height:1.15em}
.ga-disclaimer-short::after{content:attr(aria-label)}
.ga-disclaimer-short,.ga-disclaimer-dot{display:none}
.ga-disclaimer-text:focus{outline:0}
@supports selector(:has(a)){
  .ga-panel:has(.ga-msg-assistant .ga-actions) .ga-disclaimer.ga-foldable:not(.ga-full,.ga-notes-open) .ga-disclaimer-text{display:none}
  .ga-panel:has(.ga-msg-assistant .ga-actions) .ga-disclaimer.ga-foldable:not(.ga-full,.ga-notes-open) .ga-disclaimer-short{display:inline-flex}
  .ga-panel:has(.ga-msg-assistant .ga-actions) .ga-disclaimer.ga-foldable:not(.ga-full,.ga-notes-open) .ga-disclaimer-dot{display:inline}
}
/* On touch screens the short line is 44 px high (no taller than the text it folds); the link answers a touch over the gap
   above and the padding below, not over the field. */
@media (pointer:coarse){.ga-disclaimer-short{min-height:44px}.ga-disclaimer>a{position:relative}.ga-disclaimer>a::before{content:"";position:absolute;inset:-6px -3px -8px}}
`;
