/**
 * Theme resolution shared by the loader and the app. Kept small: the loader ships it on every page.
 * The full theme (all preset tokens, readable link colours, variants) is applied by the app: see theme.ts.
 */
import { accessibleAccent, contrastText, luminance, toHex } from "./color.js";
import { DEFAULT_Z_INDEX, PRESET_BASE, SYSTEM_FONT, presetName, type PresetName } from "./presets.js";

export interface ThemeState {
  preset: PresetName;
  /** "#rrggbb", after the preset's contrast fix. */
  accent: string;
  dark: boolean;
  /** Saved panel radius (px); applies to the default preset only, presets define their own shape. */
  radius?: number | undefined;
  /** Stacking of the button: embed option > saved theme > preset > DEFAULT_Z_INDEX. */
  zIndex: number;
  /**
   * Stacking of the open panel: embed option > saved theme > preset > DEFAULT_Z_INDEX_OPEN. Resolved by the chat UI only
   * (theme.ts resolveTheme): the loader never shows the panel.
   */
  zIndexOpen?: number | undefined;
  /** Distance (px) from the side and the bottom of the window: embed option > saved theme; absent = token default. */
  offsetX?: number | undefined;
  offsetY?: number | undefined;
  /** Floating button shape: embed option > saved theme; absent = the preset's. */
  launcherShape?: LauncherShape | undefined;
  /** The chat's font list from the saved `font` (1.0.49); absent = the preset's (--ga-font). */
  font?: string | undefined;
  /** Factor of every text size (--ga-text-scale, 1.0.49): the saved `textSize` times the visitor's browser text size. */
  textScale: number;
  /** The saved settings this state comes from (variant choices: theme.ts resolveVariants). */
  theme?: SavedTheme | undefined;
}

/** Theme settings saved for the widget (PublicWidgetConfig.theme); every field optional, null = not set. */
export interface SavedTheme {
  accentColor?: string;
  mode?: string;
  preset?: string;
  radius?: number;
  zIndex?: number | null;
  zIndexOpen?: number | null;
  offsetX?: number | null;
  offsetY?: number | null;
  /** The distances of one kind of device (1.0.55), over offsetX and offsetY there; null or absent = those. */
  deviceOffsets?: Partial<Record<Device, { x?: number | null; y?: number | null } | null>> | null;
  feedbackStyle?: string;
  messageMeta?: string;
  messageMetaShow?: string;
  sections?: boolean;
  launcherShape?: string;
  font?: string;
  fontStack?: string | null;
  textSize?: string;
}

/**
 * The kinds of device a distance can be saved for (1.0.55), by the width of the window: phones below 768 px, tablets
 * (and small laptops) below 1200 px, the rest from 1200 px. The loader applies them (loader.ts fit).
 */
export type Device = "phone" | "tablet" | "desktop";

export type LauncherShape = "circle" | "square";
const launcherShape = (v: unknown): LauncherShape | undefined => (v === "circle" || v === "square" ? v : undefined);

/** Embed options that affect the theme (data-* / MAiAConfig). */
export interface ThemeOptions {
  preset?: string | undefined;
  accentColor?: string | undefined;
  mode?: string | undefined;
  zIndex?: number | undefined;
  zIndexOpen?: number | undefined;
  offsetX?: number | undefined;
  offsetY?: number | undefined;
  launcherShape?: string | undefined;
  /** Element probed for the host brand colour, as "tag.class.class" (default ".btn.btn-primary"; "" = none). */
  accentProbe?: string | undefined;
}

/** The value when it is an integer from 0 to max, else undefined. */
export const intIn = (v: unknown, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : undefined;

export const MAX_Z = 2147483647;

/**
 * Accent precedence: explicit embed colour > host page brand colour ("auto", or a preset that asks for it)
 * > saved setting > default. Preset: embed option > saved setting > "default". Numbers: embed option > saved > preset.
 * `prefersDark`: the visitor's system; `auto` follows the page (pageDark), the system only where the page leaves it so.
 */
export function resolveTheme(options: ThemeOptions, saved: SavedTheme | undefined, prefersDark: boolean, fallbackAccent: string): ThemeState {
  const preset = presetName(options.preset ?? saved?.preset);
  const base = PRESET_BASE[preset];
  const explicit = toHex(options.accentColor);
  const wantsHost = options.accentColor === "auto" || (!explicit && base.accentFromHost);
  const accent = explicit ?? (wantsHost ? hostAccent(options.accentProbe) : undefined) ?? toHex(saved?.accentColor) ?? base.accent ?? fallbackAccent;
  const mode = options.mode ?? saved?.mode ?? "auto";
  return {
    preset,
    accent: base.accessibleAccent ? accessibleAccent(accent) : accent,
    dark: mode === "dark" || (mode === "auto" && pageDark(prefersDark)),
    radius: saved?.radius,
    zIndex: intIn(options.zIndex, MAX_Z) ?? intIn(saved?.zIndex, MAX_Z) ?? base.zIndex ?? DEFAULT_Z_INDEX,
    offsetX: intIn(options.offsetX, 400) ?? intIn(saved?.offsetX, 400),
    offsetY: intIn(options.offsetY, 400) ?? intIn(saved?.offsetY, 400),
    launcherShape: launcherShape(options.launcherShape) ?? launcherShape(saved?.launcherShape),
    font: fontOf(saved),
    textScale: round(textSizeFactor(saved?.textSize) * visitorTextScale()),
    theme: saved,
  };
}

/**
 * Whether the page under the widget is dark, for `auto` (1.0.55): the background its body, else its root, paints (more
 * than half opaque), by its brightness; else the page's canvas, dark only where its CSS `color-scheme` says `dark`, and
 * with `light dark` as the visitor's system (`system`).
 */
export function pageDark(system: boolean): boolean {
  try {
    const root = document.documentElement;
    for (const el of [document.body, root]) {
      // Browsers give the computed colour as rgb(r, g, b) or rgba(r, g, b, a); another colour space is skipped.
      const c = el && /^rgba?\(([\d.]+)\D+([\d.]+)\D+([\d.]+)(?:\D+([\d.]+))?/.exec(getComputedStyle(el).backgroundColor);
      if (c && !(+c[4]! < 0.5)) return +c[1]! * 0.299 + +c[2]! * 0.587 + +c[3]! * 0.114 < 128;
    }
    const scheme = getComputedStyle(root).colorScheme;
    return /dark/.test(scheme) && (system || !/light/.test(scheme));
  } catch {
    return system; // no access to styles: the system's
  }
}

/** Factors of the saved `textSize` (protocol TEXT_SIZE_FACTORS); anything else is 1. */
const TEXT_SIZE_FACTORS: Record<string, number> = { small: 0.9, large: 1.125, xlarge: 1.25 };
export const textSizeFactor = (size: string | undefined): number => TEXT_SIZE_FACTORS[size ?? ""] ?? 1;
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The visitor's own text size against the usual 16px: the browser's default font size (`font-size:medium`, which the
 * page's own html font size does not change) ÷ 16, within 0.75–2. 1 when it cannot be read.
 */
export function visitorTextScale(): number {
  try {
    const probe = document.createElement("span");
    probe.style.cssText = "font-size:medium!important;position:fixed;visibility:hidden";
    document.documentElement.appendChild(probe);
    const px = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return Number.isFinite(px) && px > 0 ? Math.min(2, Math.max(0.75, px / 16)) : 1;
  } catch {
    return 1;
  }
}

/** A font list that cannot end a CSS declaration: no ; { } ( ) < > \ and quotes in pairs. */
const safeFonts = (v: string | null | undefined): string | undefined => {
  const s = v?.trim();
  return s && !/[;{}()<>\\]/.test(s) && paired(s, '"') && paired(s, "'") ? s : undefined;
};
/** Whether the quote mark comes an even number of times. */
function paired(s: string, quote: string): boolean {
  return (s.split(quote).length - 1) % 2 == 0;
}

/**
 * The font list of the saved `font`: `site` the page's own (the body's font), `system` the device's, `custom` the saved
 * families; each with the device's font after it. Undefined for `preset`, absent or unreadable: the preset's font.
 */
export function fontOf(saved: SavedTheme | undefined): string | undefined {
  const choice = saved?.font;
  if (choice === "system") return SYSTEM_FONT;
  let fonts: string | undefined;
  if (choice === "custom") fonts = safeFonts(saved?.fontStack);
  else if (choice === "site") {
    try {
      fonts = safeFonts(getComputedStyle(document.body ?? document.documentElement).fontFamily);
    } catch {
      fonts = undefined; // no access to styles: the device's font
    }
    if (!fonts) return SYSTEM_FONT;
  }
  return fonts ? `${fonts},${SYSTEM_FONT}` : undefined;
}

/** Host page custom properties that may hold the brand colour: ours first, then Bootstrap (Italia) and common names. */
const HOST_COLOR_VARS = ["--ga-brand", "--bs-primary", "--primary", "--color-primary", "--theme-primary"];
const probed = new Map<string, string | undefined>();

/** A host colour usable as accent: not Bootstrap's stock blue ("not customised"), not near-white (a white theme-color). */
const brand = (value: string | null | undefined): string | undefined => {
  const hex = toHex(value);
  return hex && hex !== "#0d6efd" && luminance(hex) < 0.85 ? hex : undefined;
};

/**
 * Brand colour of the host page, the first found: --ga-brand, the CSS variables above, the background of a
 * probe element (".btn.btn-primary"), <meta name="theme-color">. Cheap to call again (the probe runs once).
 */
export function hostAccent(probe = ".btn.btn-primary"): string | undefined {
  try {
    const css = getComputedStyle(document.documentElement);
    for (const name of HOST_COLOR_VARS) {
      const hex = brand(css.getPropertyValue(name));
      if (hex) return hex;
    }
    return (probe ? probeColor(probe) : undefined) ?? brand(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content);
  } catch {
    return undefined; // no access to styles: keep the configured colour
  }
}

/** Background of a temporary element built from "tag.class.class": not rendered (display:none), removed at once. */
function probeColor(selector: string): string | undefined {
  if (probed.has(selector)) return probed.get(selector);
  const m = /^([a-z][a-z0-9-]*)?((?:\.[\w-]+)+)$/i.exec(selector.trim());
  if (m && !document.body) return undefined; // too early: try again on the next call
  let color: string | undefined;
  if (m) {
    const el = document.createElement(m[1] || "span");
    el.className = m[2]!.replace(/\./g, " ").trim();
    el.style.setProperty("display", "none", "important");
    document.body.appendChild(el);
    color = brand(getComputedStyle(el).backgroundColor);
    el.remove();
  }
  probed.set(selector, color);
  return color;
}

export const cssBlock = (selector: string, tokens: Record<string, string>): string =>
  `${selector}{${Object.entries(tokens)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")}}`;

type NamedSheet = CSSStyleSheet & { gaName?: string };

/**
 * Nonce for the <style> fallback of setStyle (data-nonce, or the loader script's own nonce). Kept on the root,
 * not in this module, because the loader and the chat UI are separate bundles with their own module state.
 */
export function setStyleNonce(root: ShadowRoot, nonce: string | undefined): void {
  (root as ShadowRoot & { gaNonce?: string | undefined }).gaNonce = nonce;
}

/**
 * Writes (or replaces) the named stylesheet of the root. The sheet moves last, so the latest theme wins; `first`
 * puts it before all others instead (defaults that everything overrides). Constructed stylesheets are not subject
 * to a page's CSP (style-src); without them, a <style> carrying the nonce.
 */
export function setStyle(root: ShadowRoot, name: string, css: string, first = false): void {
  if ("adoptedStyleSheets" in ShadowRoot.prototype && "replaceSync" in CSSStyleSheet.prototype) {
    // Found by name on the sheet itself: the other bundle may have created it.
    let sheet: NamedSheet | undefined = root.adoptedStyleSheets.find((s) => (s as NamedSheet).gaName === name);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.gaName = name;
    }
    sheet.replaceSync(css);
    const others = root.adoptedStyleSheets.filter((s) => s !== sheet);
    root.adoptedStyleSheets = first ? [sheet, ...others] : [...others, sheet];
    return;
  }
  let style = root.querySelector<HTMLStyleElement>(`style[data-ga-${name}]`);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute(`data-ga-${name}`, "");
    const nonce = (root as ShadowRoot & { gaNonce?: string }).gaNonce;
    if (nonce) style.setAttribute("nonce", nonce);
  }
  style.textContent = css;
  if (first) root.prepend(style);
  else root.appendChild(style);
}

/**
 * Colour around the focus ring (--ga-focus-halo): white or near-black, whichever stands out from the ring.
 * Here the ring is the preset's focus colour or the accent; the full theme (theme.ts) redoes it for the chat UI's ring.
 */
export function focusHalo(state: ThemeState, dark: boolean): string {
  const base = PRESET_BASE[state.preset];
  return contrastText(toHex((dark && base.dark?.["--ga-focus"]) || base.tokens?.["--ga-focus"]) ?? state.accent);
}

/**
 * Tokens that come from the state rather than the preset: accent, the button's stacking, offsets, saved radius, launcher
 * shape, focus halo. The open panel's stacking (--ga-z-index-open) is the chat UI's: theme.ts themeCss.
 */
export function stateTokens(state: ThemeState): Record<string, string> {
  const t: Record<string, string> = {
    "--ga-accent": state.accent,
    "--ga-accent-text": contrastText(state.accent),
    "--ga-z-index": String(state.zIndex),
    "--ga-focus-halo": focusHalo(state, false),
  };
  if (state.preset === "default" && Number.isFinite(state.radius)) t["--ga-radius"] = `${state.radius}px`;
  if (state.offsetX !== undefined) t["--ga-offset-x"] = `${state.offsetX}px`;
  if (state.offsetY !== undefined) t["--ga-offset-y"] = `${state.offsetY}px`;
  // An explicit shape wins over the preset's launcher radii.
  if (state.launcherShape === "square") Object.assign(t, { "--ga-launcher-radius": "4px", "--ga-launcher-pill-radius": "4px" });
  if (state.launcherShape === "circle") Object.assign(t, { "--ga-launcher-radius": "50%", "--ga-launcher-pill-radius": "26px" });
  if (state.font) t["--ga-font"] = state.font;
  if (state.textScale !== 1) t["--ga-text-scale"] = String(state.textScale);
  return t;
}

/** What the loader needs before the app exists: the preset's launcher tokens, the state tokens, the colour scheme. */
export function applyBaseTheme(root: ShadowRoot, state: ThemeState): void {
  const base = PRESET_BASE[state.preset];
  setStyle(
    root,
    "base-theme",
    cssBlock(":host", { ...base.tokens, ...stateTokens(state) }) +
      cssBlock(":host([data-ga-scheme=dark])", { ...base.dark, "--ga-focus-halo": focusHalo(state, true) }),
  );
  setHostAttr(root.host, "scheme", state.dark ? "dark" : "light");
}

/** A structural attribute on the host, data-ga-<name> (sites' CSS selects it). */
export function setHostAttr(host: Element, name: string, value: string): void {
  host.setAttribute(`data-ga-${name}`, value);
}
