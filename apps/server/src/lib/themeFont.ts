import type { Widget } from "@m-ai-a/protocol";

type Theme = Widget["theme"];

/**
 * The font settings (1.0.49) as visitors get them: a value that changes nothing is left out, so a widget saved with it
 * serves the config it served before: `font: "preset"`, `textSize: "normal"`, and `fontStack` unless `font` is
 * `custom` (a custom font without families is the preset's).
 */
export function withoutFontDefaults<T extends Theme>(theme: T): T {
  if (!("font" in theme) && !("fontStack" in theme) && !("textSize" in theme)) return theme;
  const t = { ...theme };
  if (t.font !== "custom" || !t.fontStack?.trim()) {
    delete t.fontStack;
    if (t.font === "custom") delete t.font;
  }
  if (t.font === "preset") delete t.font;
  if (t.textSize === "normal") delete t.textSize;
  return t;
}
