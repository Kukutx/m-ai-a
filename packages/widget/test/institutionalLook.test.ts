import { describe, expect, it } from "vitest";
import { PRESET_BASE } from "../src/presets.js";
import { PRESETS } from "../src/presets-full.js";
import { STYLES } from "../src/styles.js";

// The institutional preset's look, as up to 1.0.53 (styles/institutional.ts): what it is made of. In the browser:
// e2e/institutional-look.spec.js. A change here changes every public-administration site using the preset.
const css = STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
const P = ":host([data-ga-preset=institutional])";
/** The declarations of the last rule with exactly this selector. */
const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => s!.trim() === sel).pop()?.[2] ?? "";

describe("the institutional look", () => {
  it("4px corners, its derived shapes as before 1.0.54, and the variants: rows, full-width boxes, a solid header", () => {
    expect(PRESET_BASE.institutional.tokens?.["--ga-radius"]).toBe("4px");
    expect(PRESETS.institutional.tokens).toMatchObject({
      "--ga-radius-control": "var(--ga-radius-sm)",
      "--ga-radius-bubble": "min(18px,var(--ga-radius))",
      "--ga-radius-tail": "var(--ga-radius-bubble)",
      "--ga-radius-panel": "var(--ga-radius)",
      "--ga-radius-input": "min(22px,calc(var(--ga-radius) * 1.4))",
    });
    expect(PRESETS.institutional).toMatchObject({ header: "solid", suggestions: "list", messages: "boxed", sections: true });
  });

  it("the suggested questions as rows, a line under each, as wide as the list", () => {
    const list = rule(":host([data-ga-suggestions=list]) .ga-suggestion");
    for (const d of ["align-self:stretch", "border:0", "border-bottom:1px solid var(--ga-border)", "border-radius:0", "background:transparent"]) expect(list).toContain(d);
    expect(rule(":host([data-ga-preset=institutional][data-ga-suggestions=list]) .ga-suggestion")).toBe("padding:11px 4px");
    expect(rule(`${P} .ga-suggestion`)).toBe("box-shadow:none");
  });

  it("answers in a box as wide as the conversation, the preset's corners", () => {
    const boxed = rule(":host([data-ga-messages=boxed]) :is(.ga-msg-assistant,.ga-greet) .ga-content");
    expect(boxed).toContain("width:auto");
    expect(boxed).toContain("border-radius:var(--ga-radius-md)");
    // Nothing of the preset's own narrows it again.
    expect(css).not.toMatch(/data-ga-preset=institutional[^{]*\.ga-content\{[^}]*width:(?!auto)/);
  });

  it("section titles in capitals, in the primary colour", () => {
    expect(PRESETS.institutional.tokens).toMatchObject({
      "--ga-label-case": "uppercase",
      "--ga-label-color": "var(--ga-accent-link)",
      "--ga-label-weight": "700",
      "--ga-label-spacing": ".04em",
      "--ga-label-size": "var(--ga-fs-xs)",
    });
    expect(rule(".ga-section-title")).toContain("text-transform:var(--ga-label-case)");
  });

  it("the header's picture 36px in a 2px ring of the header's text colour; its own image 40px, whole", () => {
    expect(rule(`${P} .ga-avatar`)).toBe("width:36px;height:36px;border-radius:var(--ga-avatar-radius);background:transparent;color:inherit;box-shadow:inset 0 0 0 2px currentColor");
    expect(rule(`${P} .ga-avatar.ga-avatar-img`)).toBe("padding:0;background:transparent;box-shadow:inset 0 0 0 2px currentColor");
    expect(rule(`${P} .ga-avatar.ga-avatar-own`)).toBe("width:40px;height:40px;border-radius:0;box-shadow:none");
  });

  it("comes after every area, so their rules do not override it", () => {
    expect(css.lastIndexOf(P)).toBeGreaterThan(css.lastIndexOf("@media (forced-colors: active)"));
  });
});
