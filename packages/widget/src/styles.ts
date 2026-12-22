/**
 * All widget CSS lives in the Shadow DOM, so host page styles cannot leak in or out.
 *
 * Theming: every visual decision is a design token (a CSS custom property) with its default on :host (styles/tokens.ts).
 * Presets (presets.ts) and saved theme settings replace tokens through a separate :host rule; host pages can
 * override any token with `[data-m-ai-a]{--ga-…:…}`, which wins because outer rules beat :host.
 * Structural variants are host attributes: data-ga-header (plain|solid), data-ga-suggestions (cards|list),
 * data-ga-messages (bubble|boxed), data-ga-feedback (icons|text), data-ga-meta (none|name-time),
 * data-ga-meta-show (hover|always), data-ga-sections, data-ga-scheme (light|dark). Docs: docs/theming.md.
 *
 * Each area's rules are in a file of their own under styles/, joined here in this order, which is their order in the
 * cascade: where rules for one element tie on specificity, the later area wins. A new rule goes in the file of the area
 * it styles; a rule that spans areas goes in styles/across.ts. After them, styles/institutional.ts: the institutional
 * preset's own look (as up to 1.0.53), under its host attribute data-ga-preset; then styles/mascot.ts, the mascot preset's.
 */
import { ACROSS } from "./styles/across.js";
import { COMPOSER } from "./styles/composer.js";
import { HOME } from "./styles/home.js";
import { INSTITUTIONAL } from "./styles/institutional.js";
import { MASCOT } from "./styles/mascot.js";
import { MESSAGES } from "./styles/messages.js";
import { PANEL } from "./styles/panel.js";
import { TOKENS } from "./styles/tokens.js";

export const STYLES = TOKENS + PANEL + HOME + MESSAGES + COMPOSER + ACROSS + INSTITUTIONAL + MASCOT;

export { UNREAD_STYLES } from "./styles/launcher.js";
