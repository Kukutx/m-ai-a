/** Values every surface shares. Fonts are never downloaded from another host (design §4.5 rule 7). */

/** Each platform's own interface font, then CJK fonts (the widget's SYSTEM_FONT). */
export const SYSTEM_FONT =
  'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue","Noto Sans","PingFang SC","Hiragino Sans","Microsoft YaHei",sans-serif';

export const MONO_FONT = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/**
 * The product's accent, M-AI-A's teal: whatever has no colour of its own (a new widget, the demo page, the consoles'
 * tab icon) and the "m-ai-a" theme (themes.ts). apps/server/test/defaultAccent.test.ts names the places that hold a copy.
 */
export const DEFAULT_ACCENT = "#0b7f86";
