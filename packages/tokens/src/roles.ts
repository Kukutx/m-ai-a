/** Values every surface shares. Fonts are never downloaded from another host (design §4.5 rule 7). */

/** Each platform's own interface font, then CJK fonts (the widget's SYSTEM_FONT). */
export const SYSTEM_FONT =
  'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue","Noto Sans","PingFang SC","Hiragino Sans","Microsoft YaHei",sans-serif';

export const MONO_FONT = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** The product's accent: buttons, links and highlights, until an organisation sets its own. */
export const DEFAULT_ACCENT = "#2563eb";

/** The accent in dark mode, on dark surfaces (the classic console's dark accent). */
export const DEFAULT_ACCENT_DARK = "#5b8def";
