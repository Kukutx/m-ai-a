// @vitest-environment happy-dom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { consoleLight, contrast, HOVER_ALPHA, mix, toHex } from "@m-ai-a/tokens";
import { I18nProvider, format, langOf, useI18n } from "../src/i18n";
import { applyTheme, setBrandAccent } from "../src/lib/theme";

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
    const primary = toHex(style.getPropertyValue("--primary"))!;
    const fg = toHex(style.getPropertyValue("--primary-foreground"))!;
    expect(contrast(primary, consoleLight.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(primary, fg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(mix(primary, consoleLight.background, HOVER_ALPHA), fg), "hovered button").toBeGreaterThanOrEqual(4.5);
    setBrandAccent(null, "light");
    expect(style.getPropertyValue("--primary")).toBe("");
  });
});
