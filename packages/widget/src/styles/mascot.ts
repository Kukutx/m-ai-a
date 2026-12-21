/**
 * The mascot preset's own look (1.0.55), after every area file, under the preset's host attribute (data-ga-preset,
 * theme.ts). Its pictures come from the widget's settings, else the installation's (lib/mascotLook.ts on the server):
 * the header's own mark 40px, whole, without the disc (a mark has its ring), drawn in the header's text colour where it
 * is an SVG of the widget's server (dom.ts); the mark beside the answers without the disc; the character above the
 * greeting, 120px high (96px on a phone, none on a very short screen: across.ts). Tokens in presets-full.ts.
 * Test: e2e/mascot-look.spec.js.
 */
const P = ":host([data-ga-preset=mascot])";

export const MASCOT = /* css */ `
${P} .ga-header{min-height:64px}
${P} .ga-avatar.ga-avatar-own{width:40px;height:40px;padding:0;border-radius:0;background:none;box-shadow:none}
${P} .ga-avatar-own .ga-look-img{--ga-mark-colour:var(--ga-header-fg)}
${P} .ga-msg-icon{background:none;box-shadow:none}
${P} .ga-hello{flex-direction:column;align-items:flex-start;gap:12px}
${P} .ga-hello-text{align-self:auto}
${P} .ga-welcome-img{height:120px;max-width:100%}
@media (max-width:400px){${P} .ga-welcome-img{height:96px}}
`;
