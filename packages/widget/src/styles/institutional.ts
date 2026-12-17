/**
 * The institutional preset (Bootstrap Italia, public administration) as it looked up to 1.0.53: square 4px corners,
 * questions as rows, answers in full-width boxes, section titles in capitals, the header's picture in a ring. 1.0.54's
 * modern look (bubbles, pills, cards, discs, the coloured fade) stays for the other presets; these rules put the
 * institutional one back, under the preset's host attribute (data-ga-preset, theme.ts) and after every area, so the area
 * files stay as they are. Its tokens are in presets.ts and presets-full.ts. Kept from 1.0.54 on purpose: the source
 * number's contrast (4.5:1), the header's long name on up to three lines, and what keeps a card in view.
 * Test: institutionalLook.test.ts pins what the look is made of.
 */
const P = ":host([data-ga-preset=institutional])";

export const INSTITUTIONAL = /* css */ `
${P} .ga-panel{transform:translateY(12px) scale(.98);transition:opacity .16s ease,transform .16s ease,width .2s ease,height .2s ease}
${P} .ga-panel.ga-open{transform:none}
@media (max-width:640px),(max-height:500px){${P} .ga-panel{transform:translateY(16px)}${P} .ga-panel.ga-open{transform:none}}
${P} .ga-panel ::-webkit-scrollbar{width:10px;height:10px}
${P} .ga-panel ::-webkit-scrollbar-thumb{border-radius:var(--ga-radius-md);border:3px solid transparent}

/* header: the picture in a ring of the header's text colour, the header's own image larger and whole */
${P} .ga-header{gap:6px;padding-block:10px;padding-inline:16px 10px;min-height:64px}
${P} .ga-title{margin-inline-end:0}
${P} .ga-avatar{width:36px;height:36px;border-radius:var(--ga-avatar-radius);background:transparent;color:inherit;box-shadow:inset 0 0 0 2px currentColor}
${P} .ga-avatar.ga-avatar-img{padding:0;background:transparent;box-shadow:inset 0 0 0 2px currentColor}
${P} .ga-avatar.ga-avatar-own{width:40px;height:40px;border-radius:0;box-shadow:none}
${P} .ga-avatar-own .ga-look-img{--ga-mark-colour:var(--ga-header-fg)}
${P} .ga-icon-btn{width:34px;height:34px}
${P} .ga-actions .ga-icon-btn{width:30px;height:30px}
${P} .ga-banner .ga-icon-btn{width:26px;height:26px}
${P} .ga-dictation .ga-icon-btn{width:40px;height:40px}
@media (pointer:coarse),(max-width:640px){${P} .ga-dictation .ga-icon-btn{width:44px;height:44px}}

/* start screen: no fade, the picture above the greeting, rows */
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
${P} .ga-resume{gap:10px;margin:0 0 6px;padding:12px 14px}
${P} .ga-start{padding:2px 0 8px}
${P} .ga-msg-notice+.ga-welcome{padding-top:4px}
${P} .ga-start.ga-started{padding:0}
${P} .ga-start .ga-greet h2{margin:0}
${P} .ga-start .ga-section{margin-top:0}
${P} .ga-start .ga-suggestions{justify-content:flex-end;gap:6px}
${P} .ga-greet.ga-with-icon~.ga-suggestions{margin-inline-start:0}
${P} .ga-start .ga-suggestion,${P} .ga-followup{min-height:auto;font-weight:400;background:var(--ga-bg);border:1px solid var(--ga-border);border-radius:var(--ga-radius-bubble);padding:8px 14px;box-shadow:none}
@media (hover:hover){${P} .ga-start .ga-suggestion:hover,${P} .ga-followup:hover{background:var(--ga-surface-2);border-color:var(--ga-accent-ui,var(--ga-accent))}}

/* conversation: answers in full-width boxes (data-ga-messages=boxed), a person's replies as the assistant's */
${P} .ga-msg-icon{background:none;box-shadow:none}
${P} .ga-msg-assistant.ga-with-icon+.ga-msg-assistant.ga-with-icon>.ga-msg-icon{visibility:visible}
${P} .ga-msg-person .ga-content{background:var(--ga-surface)}
${P} .ga-msg.ga-msg-notice{margin-bottom:18px}
:host([data-ga-preset=institutional][data-ga-meta-show=hover]) .ga-msg.ga-msg-notice{margin-bottom:calc(var(--ga-fs-xs) * 1.3 + 8px)}
@supports selector(:has(a)){:host([data-ga-preset=institutional][data-ga-meta-show=hover]) .ga-msg:has(+.ga-msg-notice){margin-bottom:calc(var(--ga-fs-xs) * 1.3 + 8px)}}
${P} .ga-bubble{padding:9px 14px}
${P} .ga-dots{gap:3px;height:auto;align-items:normal}
${P} .ga-dots i{width:5px;height:5px;opacity:1;animation:ga-bounce-pa 1.2s infinite ease-in-out}
${P} .ga-dots i:nth-child(2){animation-delay:.15s}
${P} .ga-dots i:nth-child(3){animation-delay:.3s}
@keyframes ga-bounce-pa{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}
@media (prefers-reduced-motion:reduce){${P} .ga-dots i{animation:none}}
${P} .ga-wait-body{flex:1 1 12em}

/* composer: a field with the preset's small corners, square buttons */
${P} .ga-footer{padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px))}
${P} .ga-composer{min-height:0;padding-block:6px;padding-inline:14px 6px;box-shadow:none;transition:border-color .12s}
${P} .ga-composer:focus-within{box-shadow:0 0 0 1px var(--ga-composer-focus)}
${P} .ga-input{padding:5px 0}
${P} .ga-send{width:34px;height:34px;border-radius:var(--ga-radius-control)}
${P} .ga-attach{margin-inline-start:-8px}
${P} .ga-disclaimer{margin:7px 4px 0;font-size:var(--ga-fs-sm)}
${P} .ga-ack-btn{font-weight:600}

@media (max-height:480px){${P} .ga-header{min-height:44px;padding-block:3px}${P} .ga-footer{padding-top:6px}}
`;
