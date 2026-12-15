// @vitest-environment happy-dom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { consoleLight, contrast, THEME_ATTRIBUTE, toHex, worstOnGradient } from "@m-ai-a/tokens";
import { I18nProvider, format, langOf, useI18n } from "../src/i18n";
import { applyTheme, currentThemeName, setBrandAccent, setThemeName } from "../src/lib/theme";

function Probe() {
  const { t, plural, setLang, lang } = useI18n();
  return (
    <div>
      <p data-testid="t">{t("Hello {0}", "Ada")}</p>
      <p data-testid="missing">{t("Not translated")}</p>
      <p data-testid="one">{plural(1, "{0} widget", "{0} widgets")}</p>
      <p data-testid="many">{plural(3, "{0} widget", "{0} widgets")}</p>
      <button onClick={() => setLang(lang === "it" ? "en" : "it")}>switch</button>
    </div>
  );
}

const catalogs = { it: { "Hello {0}": "Ciao {0}", "{0} widget": "{0} widget", "{0} widgets": "{0} widget (plurale)" } };

afterEach(() => localStorage.clear());

/** A colour the page's own style sets (the organisation's, painted by setBrandAccent). */
const v = (n: string) => toHex(document.documentElement.style.getPropertyValue(`--${n}`))!;

describe("texts", () => {
  it("translates, fills placeholders, falls back to English and picks one/other", () => {
    render(
      <I18nProvider initial="it" catalogs={catalogs}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("t").textContent).toBe("Ciao Ada");
    expect(screen.getByTestId("missing").textContent).toBe("Not translated");
    expect(screen.getByTestId("one").textContent).toBe("1 widget");
    expect(screen.getByTestId("many").textContent).toBe("3 widget (plurale)");
    expect(document.documentElement.lang).toBe("it");
  });

  it("changes language without a reload and remembers it", () => {
    render(
      <I18nProvider initial="it" catalogs={catalogs}>
        <Probe />
      </I18nProvider>,
    );
    act(() => screen.getByText("switch").click());
    expect(screen.getByTestId("t").textContent).toBe("Hello Ada");
    expect(localStorage.getItem("m-ai-a-console-lang")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("reads language tags and placeholders", () => {
    expect(langOf("it-IT")).toBe("it");
    expect(langOf("en_GB")).toBe("en");
    expect(langOf("de")).toBeNull();
    expect(format("{1} {0}", ["a", "b"])).toBe("b a");
  });
});

describe("theme", () => {
  it("puts the dark class on the page for dark and takes it off for light", () => {
    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    applyTheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("makes an organisation's light accent readable as text and as a button", () => {
    setBrandAccent("#ffd700", "light"); // gold: unreadable on white as it is
    const style = document.documentElement.style;
    const primary = v("primary");
    const fg = v("primary-foreground");
    expect(contrast(primary, consoleLight.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(primary, fg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v("primary-hover"), fg), "hovered flat button").toBeGreaterThanOrEqual(4.5);
    // The main button's gradient, derived from gold, at its worst point, at rest and hovered.
    for (const h of ["", "hover-"])
      expect(worstOnGradient(v("button-foreground"), v(`button-${h}from`), v(`button-${h}via`), v(`button-${h}to`), 55), `button ${h}`).toBeGreaterThanOrEqual(4.5);
    setBrandAccent(null, "light");
    expect(style.getPropertyValue("--primary")).toBe("");
  });

  it("names the installation's theme on the page and paints the organisation's colour by its rules", () => {
    const root = document.documentElement;
    setBrandAccent("#b71c1c", "light");
    expect(v("button-from")).not.toBe(v("button-to")); // the default theme: a gradient
    setThemeName("institutional");
    expect(root.getAttribute(THEME_ATTRIBUTE)).toBe("institutional");
    expect(currentThemeName()).toBe("institutional");
    expect(v("button-from")).toBe(v("button-to")); // flat
    expect(v("button-from")).toBe(v("primary"));
    setThemeName(undefined); // the server did not say: unchanged
    expect(root.getAttribute(THEME_ATTRIBUTE)).toBe("institutional");
    setThemeName("no-such-theme"); // unknown: the default, which needs no attribute
    expect(root.hasAttribute(THEME_ATTRIBUTE)).toBe(false);
    expect(v("button-from")).not.toBe(v("button-to"));
    setBrandAccent(null, "light");
  });
});
