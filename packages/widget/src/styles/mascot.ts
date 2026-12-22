/**
 * The mascot preset's own look (1.0.55), after every area file, under the preset's host attribute (data-ga-preset,
 * theme.ts). Its pictures come from the widget's settings, else the installation's (lib/mascotLook.ts on the server):
 * the header's own mark 40px, whole, on the solid header's disc in the panel's colour (panel.ts, 1.0.54), so a mark
 * drawn in the accent (an SVG of the widget's server: dom.ts; at 3:1 on the panel's colour, --ga-accent-ui, panel.ts) or
 * a logo in the brand colour stays visible on the bar in the accent, light and dark; the mark beside the answers, on the panel, without the disc; the character above the
 * greeting, 120px high (less on a short window, so the suggestions stay in view; 96px on a phone, none on a very
 * short screen: across.ts). Tokens in presets-full.ts.
 * Test: e2e/mascot-look.spec.js.
 */
const P = ":host([data-ga-preset=mascot])";

export const MASCOT = /* css */ `
${P} .ga-avatar.ga-avatar-own{width:40px;height:40px}
${P} .ga-msg-icon{background:none;box-shadow:none}
${P} .ga-hello{flex-direction:column;align-items:flex-start;gap:12px}
${P} .ga-hello-text{align-self:auto}
${P} .ga-welcome-img{height:clamp(72px,16vh,120px);max-width:100%}
@media (max-width:400px){${P} .ga-welcome-img{height:96px}}
`;
