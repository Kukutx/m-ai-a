// Languages of the widget (1.0.43): one file per interface language, the choice of language, the texts of each
// language from the public config, and the language files fetched by the chat UI. Runs without a DOM, as the
// language table must load in Node.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicWidgetConfig } from "@m-ai-a/protocol";
import { ADDRESS_FORMS, LOCALES, STRINGS, VARIANTS, textsIn, type Locale } from "../src/i18n/index.js";
import { LAUNCHER_TEXTS, ships } from "../src/i18n/launcher.js";
import { answerShips, LANGUAGE_FILE_WAIT_MS, StringsStore, stringsFrom, textsFile } from "../src/i18n/load.js";
import { localized } from "../src/i18n/versions.js";
import { chooseLanguage, offeredLanguages, type LanguageConfig } from "../src/shared.js";

const EN = STRINGS.en as unknown as Record<string, string>;

describe("texts in every language", () => {
  const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();

  it("every language has every text, with the same placeholders as English", () => {
    for (const lang of LOCALES) {
      const table = STRINGS[lang] as unknown as Record<string, string>;
      expect(Object.keys(table).sort(), lang).toEqual(Object.keys(EN).sort());
      for (const [k, v] of Object.entries(table)) {
        expect(typeof v === "string" && v.trim().length > 0, `${lang}.${k}`).toBe(true);
        expect(marks(v), `${lang}.${k}`).toBe(marks(EN[k]!));
      }
    }
  });

  it("the texts added in 1.0.42 and 1.0.43 are translated, not copied from English", () => {
    const keys = ["stillWriting", "waitingPrevious", "fileUnavailable", "imageUnavailable", "fileEmpty", "fileUnreadable", "storageFull", "filesUnavailable", "reconnecting", "textCut", "disclaimerDefault", "quotesOnly", "personUnread", "handoffReleased", "handoffMeanwhile", "handoffCancelled", "offerYes", "offerNo", "aiAssistant", "errorNoAnswer", "messageNoAnswer", "stillWaiting"] as const;
    for (const lang of LOCALES.filter((l) => l !== "en")) {
      for (const k of keys) expect(STRINGS[lang][k], `${lang}.${k}`).not.toBe(STRINGS.en[k]);
    }
    // "Idioma" is Spanish and Portuguese alike.
    expect(new Set(LOCALES.map((l) => STRINGS[l].language)).size).toBe(LOCALES.length - 1);
  });

  it("the wording for a public administration stays as it was before 1.0.55 in every language (config sector public)", () => {
    const before: Record<Locale, [string, string]> = {
      en: ["Online services", "Verified by the team"],
      it: ["Servizi online", "Verificata dalla redazione"],
      zh: ["在线服务", "工作人员已核实"],
      es: ["Servicios en línea", "Verificada por el equipo"],
      fr: ["Services en ligne", "Vérifiée par l’équipe"],
      de: ["Online-Dienste", "Vom Team geprüft"],
      ja: ["オンラインサービス", "チーム確認済み"],
      pt: ["Serviços online", "Verificada pela equipe"],
      sl: ["Spletne storitve", "Preverilo uredništvo"],
      ro: ["Servicii online", "Verificat de redacție"],
      sq: ["Shërbime online", "E verifikuar nga redaksia"],
      ar: ["الخدمات الإلكترونية", "تحقّق منها فريق التحرير"],
      uk: ["Онлайн-послуги", "Перевірено редакцією"],
    };
    expect(Object.keys(before).sort()).toEqual([...LOCALES].sort());
    for (const lang of LOCALES) expect([STRINGS[lang].servicesTitle, STRINGS[lang].verified], lang).toEqual(before[lang]);
  });

  it("the neutral wording (1.0.55) is in every language, and names no office or editorial staff", () => {
    for (const lang of LOCALES) {
      const t = STRINGS[lang];
      expect(t.usefulLinks.trim(), lang).not.toBe("");
      expect(t.verifiedTeam.trim(), lang).not.toBe("");
      expect(t.usefulLinks, lang).not.toBe(t.servicesTitle);
    }
    expect([STRINGS.it.usefulLinks, STRINGS.it.verifiedTeam]).toEqual(["Link utili", "Verificata dal team"]);
    expect(STRINGS.en.usefulLinks).toBe("Useful links");
    for (const lang of ["it", "ro", "sl", "sq", "uk", "ar"] as const) expect(STRINGS[lang].verifiedTeam, lang).not.toBe(STRINGS[lang].verified);
  });

  it("the AI tag is a short abbreviation in every language", () => {
    for (const lang of LOCALES) expect(STRINGS[lang].aiTag, lang).toMatch(/^\p{Lu}{2,3}$/u);
  });

  it("the generic error is one sentence that says what happened; the Retry button beside it says what to do (1.0.55)", () => {
    // "Something went wrong. Please try again." beside a [Try again] button said it twice.
    for (const lang of LOCALES) {
      const text = STRINGS[lang].errorGeneric;
      expect(text.split(/[.!?。！？؟](?:\s|$)|[。！？]/u).filter((s) => s.trim()).length, `${lang}: ${text}`).toBe(1);
      expect(text, lang).toMatch(/[.。]$/u);
      expect(text.toLowerCase().includes(STRINGS[lang].retry.toLowerCase()), `${lang}: ${text}`).toBe(false);
    }
    expect(STRINGS.en.errorGeneric).toBe("Something went wrong.");
  });

  it("the loader's own texts exist for exactly the languages the widget ships", () => {
    expect(Object.keys(LAUNCHER_TEXTS).sort()).toEqual([...LOCALES].sort());
    for (const lang of LOCALES) expect(ships(lang)).toBe(true);
    for (const other of ["", "xx", "pt-BR", "constructor", "__proto__"]) expect(ships(other), other).toBe(false);
  });

  it("fail the build when a text is missing, or a language has no loader texts (a scratch copy with one deleted)", () => {
    const here = fileURLToPath(new URL("../src/i18n/", import.meta.url));
    const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
    const dir = mkdtempSync(join(tmpdir(), "ga-widget-lang-"));
    try {
      // The language files, the table and the loader's texts: no DOM, no other package.
      for (const f of readdirSync(here).filter((f) => f !== "load.ts" && f !== "versions.ts")) copyFileSync(join(here, f), join(dir, f));
      const options = { strict: true, noEmit: true, target: "es2022", lib: ["es2022"], module: "nodenext", moduleResolution: "nodenext", types: [] };
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: options, include: ["*.ts"] }));
      const check = () => spawnSync(process.execPath, [tsc, "-p", dir], { encoding: "utf8" });
      const clean = check();
      expect(clean.status, clean.stdout).toBe(0);

      const it = join(dir, "it.ts");
      const text = readFileSync(it, "utf8");
      writeFileSync(it, text.replace(/^ {2}language: .*\n/m, ""));
      expect(readFileSync(it, "utf8")).not.toContain("language:");
      const broken = check();
      expect(broken.status).not.toBe(0);
      expect(broken.stdout).toMatch(/language/);
      writeFileSync(it, text);

      const launcher = join(dir, "launcher.ts");
      writeFileSync(launcher, readFileSync(launcher, "utf8").replace(/^ {2}ja: .*\n/m, ""));
      const noLoaderText = check();
      expect(noLoaderText.status).not.toBe(0);
      expect(noLoaderText.stdout).toMatch(/ja/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("choice of language", () => {
  const choose = (locale: string | undefined, cfg: LanguageConfig | undefined, choice: string | null, page: string, browser: string[]) =>
    chooseLanguage(locale, cfg, choice, ships, page, browser);
  /** Main texts in Italian, an English version. */
  const versions: LanguageConfig = { defaultLocale: "it", mainLocale: "it", texts: { en: { greeting: "Hello" } } };

  it("without versions: data-locale, the widget's language, the page's, the browser's, then the main texts' language", () => {
    const one: LanguageConfig = { defaultLocale: "it", mainLocale: "it", texts: {} };
    expect(choose("fr-CA", one, null, "de", ["es"])).toBe("fr");
    expect(choose(undefined, one, null, "de", ["es"])).toBe("it");
    const auto: LanguageConfig = { defaultLocale: null, mainLocale: "pt", texts: {} };
    expect(choose(undefined, auto, null, "de-DE", ["es"])).toBe("de");
    expect(choose(undefined, auto, null, "", ["es-ES", "fr"])).toBe("es");
    // Only the browser's first language, as before; none the widget ships: the main texts' language, not English.
    expect(choose("fa", auto, null, "ko", ["fa", "fr"])).toBe("pt");
    // An older server (no mainLocale): English last, as before.
    expect(choose(undefined, { defaultLocale: null }, null, "ko", ["fa"])).toBe("en");
    expect(choose(undefined, undefined, null, "", ["ja-JP"])).toBe("ja");
    // A choice kept from when the widget had versions counts for nothing.
    expect(choose(undefined, one, "en", "de", ["es"])).toBe("it");
  });

  it("with versions: the visitor's choice, data-locale, the page, the browser's languages, then the main texts' language", () => {
    expect(choose("it", versions, "en", "it", ["it"])).toBe("en");
    expect(choose("en-GB", versions, null, "it", ["it"])).toBe("en");
    // The page now comes before the widget's own language.
    expect(choose(undefined, versions, null, "en", ["it"])).toBe("en");
    expect(choose(undefined, versions, null, "fr", ["de", "en-US"])).toBe("en");
    expect(choose("fr", versions, null, "de", ["es"])).toBe("it");
    expect(choose(undefined, versions, "EN", "it", [])).toBe("en");
  });

  it("a choice no longer offered is ignored", () => {
    expect(choose(undefined, versions, "fr", "it", ["en"])).toBe("it");
    expect(choose(undefined, versions, "fr", "de", ["en"])).toBe("en");
  });

  it("'auto' with versions: the main texts are the installation's language", () => {
    const auto: LanguageConfig = { defaultLocale: null, mainLocale: "en", texts: { it: { greeting: "Buongiorno" } } };
    expect(choose(undefined, auto, null, "it-IT", ["de"])).toBe("it");
    expect(choose(undefined, auto, null, "de", ["fr"])).toBe("en");
  });

  it("a language the widget has no interface for is not offered", () => {
    const cfg: LanguageConfig = { defaultLocale: "it", mainLocale: "it", texts: { ko: { greeting: "안녕하세요" }, en: { greeting: "Hello" } } };
    expect(offeredLanguages(cfg, ships)).toEqual(["it", "en"]);
    expect(choose("ko", cfg, "ko", "ko", ["ko", "en"])).toBe("en");
    // Only that one besides the main language: no choice, the order without versions.
    expect(offeredLanguages({ mainLocale: "it", texts: { ko: {} } }, ships)).toEqual(["it"]);
    expect(choose(undefined, { defaultLocale: "it", mainLocale: "it", texts: { ko: {} } }, "ko", "de", [])).toBe("it");
  });

  it("offers each language once, the main one first; none on older servers", () => {
    expect(offeredLanguages({ mainLocale: "it", texts: { en: {}, de: {}, it: {} } }, ships)).toEqual(["it", "en", "de"]);
    expect(offeredLanguages({ defaultLocale: "it" }, ships)).toEqual([]);
    expect(offeredLanguages({}, ships)).toEqual([]);
  });
});

describe("answer languages (1.0.47): the chat UI shows no other language", () => {
  type Listed = LanguageConfig & { answerLanguages?: string[] };
  // As app.ts chooses: among the languages the widget ships, only the listed ones; English when none of them ships.
  const choose = (locale: string | undefined, cfg: Listed, choice: string | null, page: string, browser: string[]) =>
    chooseLanguage(locale, cfg, choice, answerShips(cfg.answerLanguages, ships), page, browser) || "en";

  it("one offered: the order without versions, skipping a language outside the list; never one outside", () => {
    const one = { defaultLocale: "it", mainLocale: "it", texts: {}, answerLanguages: ["it", "en"] };
    // data-locale listed: it wins, as before.
    expect(choose("en-GB", one, null, "de", ["fr"])).toBe("en");
    // data-locale and the page outside the list are skipped: the widget's language.
    expect(choose("fr", one, null, "de", ["es"])).toBe("it");
    const auto = { defaultLocale: null, mainLocale: "it", texts: {}, answerLanguages: ["it", "en"] };
    expect(choose("fr", auto, null, "en", ["es"])).toBe("en");
    expect(choose(undefined, auto, null, "de", ["fr"])).toBe("it");
    // Only the main language: whatever data-locale, a kept choice, the page and the browser say.
    const only = { ...one, answerLanguages: ["it"] };
    expect(choose("en", only, "en", "en", ["en"])).toBe("it");
    // None of them shipped by the widget: English, its own last language.
    expect(choose("fr", { defaultLocale: "ko", mainLocale: "ko", texts: {}, answerLanguages: ["ko"] }, null, "it", ["de"])).toBe("en");
  });

  it("several offered: the usual order among the listed ones, also when a server sends texts in another", () => {
    const cfg = { defaultLocale: "it", mainLocale: "it", texts: { de: {}, fr: {} }, answerLanguages: ["it", "de"] };
    expect(offeredLanguages(cfg, answerShips(cfg.answerLanguages, ships))).toEqual(["it", "de"]);
    expect(choose("fr", cfg, "fr", "fr", ["fr"])).toBe("it");
    expect(choose("en", cfg, null, "fr", ["de-AT"])).toBe("de");
    expect(choose("en", cfg, null, "fr", ["ja"])).toBe("it");
  });

  it("without the list, as before; the loader's choice (its button) keeps the order without it", () => {
    expect(choose("fr", { defaultLocale: "it", mainLocale: "it", texts: {} }, null, "de", [])).toBe("fr");
    expect(answerShips(undefined, ships)("fr")).toBe(true);
    expect(answerShips(["it"], ships)("fr")).toBe(false);
    expect(answerShips(["ko"], ships)("ko")).toBe(false);
    const listed = { defaultLocale: "it", mainLocale: "it", texts: {}, answerLanguages: ["it"] };
    expect(chooseLanguage("en", listed, null, ships, "de", ["fr"])).toBe("en");
  });
});

describe("forms of address (1.0.47)", () => {
  // Words of the familiar and the polite "you" in the languages that have texts in both. Sentences that speak to the
  // visitor; the visitor's own label (`you`) is left out.
  const FAMILIAR: Partial<Record<Locale, RegExp>> = {
    de: /(^|[^\p{L}])(du|dich|dir|dein|deine|deinen|deinem|deiner|brauchst|kannst|hast|bist)(?=[^\p{L}]|$)/iu,
    zh: /你/u,
  };
  const POLITE: Partial<Record<Locale, RegExp>> = {
    it: /(^|[^\p{L}'])(lei|le risponde|la ricontatterà|risponderle|vuole|sua|suo|sue|suoi|ha chiesto|ha scelto|ha annullato|ha ancora)(?=[^\p{L}]|$)/iu,
    de: /(^|[^\p{L}])(Sie|Ihr|Ihre|Ihnen|Ihren|Ihrem|Ihrer)(?=[^\p{L}]|$)/u,
    zh: /您/u,
  };
  const OWN_LABEL = new Set(["you"]);
  const texts = (lang: Locale) => Object.entries(STRINGS[lang] as unknown as Record<string, string>).filter(([k]) => !OWN_LABEL.has(k));

  it("Italian never says «Lei» to the visitor, German always says «Sie»", () => {
    for (const [k, v] of texts("it")) expect(POLITE.it!.test(v), `it.${k}: ${v}`).toBe(false);
    for (const [k, v] of texts("de")) expect(FAMILIAR.de!.test(v), `de.${k}: ${v}`).toBe(false);
  });

  it("Portuguese is Brazilian throughout", () => {
    for (const [k, v] of texts("pt")) expect(/\b(equipa|contacto|ficheiro|separador|aplicação|utilizador)\b|-lhe\b/i.test(v), `pt.${k}: ${v}`).toBe(false);
  });

  it("Italian has no polite version: its texts for visitors address nobody, so an assistant in either form reads them", () => {
    expect(VARIANTS.it).toBeUndefined();
    expect(textsIn("it", "formal")).toEqual(STRINGS.it);
    expect(textsIn("it", "informal")).toEqual(STRINGS.it);
  });

  it("every Chinese text that says 你 has its 您 version, which says 您", () => {
    const zh = VARIANTS.zh!.formal as Record<string, string>;
    for (const [k, v] of texts("zh")) if (FAMILIAR.zh!.test(v)) expect(zh[k], `zh.${k} has no 您 version: ${v}`).toBeDefined();
    for (const [k, v] of Object.entries(zh)) expect([FAMILIAR.zh!.test(v), POLITE.zh!.test(v)], `zh.formal.${k}: ${v}`).toEqual([false, true]);
  });

  it("a version holds only texts the language has, each different, with the same placeholders", () => {
    const marks = (t: string) => (t.match(/\{\w+\}/g) ?? []).sort().join();
    for (const [lang, forms] of Object.entries(VARIANTS) as [Locale, Record<string, Record<string, string>>][]) {
      expect(lang).not.toBe("en");
      for (const [form, table] of Object.entries(forms)) {
        expect(ADDRESS_FORMS).toContain(form);
        expect(Object.keys(table).length, `${lang}.${form}`).toBeGreaterThan(0);
        const base = STRINGS[lang] as unknown as Record<string, string>;
        for (const [k, v] of Object.entries(table)) {
          expect(Object.prototype.hasOwnProperty.call(base, k), `${lang}.${form}.${k}`).toBe(true);
          expect(v, `${lang}.${form}.${k}`).not.toBe(base[k]);
          expect(marks(v), `${lang}.${form}.${k}`).toBe(marks(base[k]!));
        }
      }
    }
  });

  it("names the file of each language in a form; English has one file, in the chat UI", () => {
    expect(textsFile("it", ".formal")).toBe("it.formal");
    expect(textsFile("it", "")).toBe("it");
    expect(textsFile("en", ".formal")).toBe("en");
  });

  it("each language but English has a file in each form: its version over its usual texts, else its usual texts", () => {
    for (const lang of LOCALES.filter((l) => l !== "en"))
      for (const form of ADDRESS_FORMS) expect(textsIn(lang, form), `${lang}.${form}`).toEqual({ ...STRINGS[lang], ...VARIANTS[lang]?.[form] });
    expect(textsIn("zh", "formal").placeholder).toBe("输入您的问题…");
    expect(textsIn("zh", "formal").retry).toBe(STRINGS.zh.retry);
    expect(textsIn("zh", "informal")).toEqual(STRINGS.zh);
    expect(textsIn("de", "informal")).toEqual(STRINGS.de);
    // The build writes them from this table (build.mjs).
    const build = readFileSync(fileURLToPath(new URL("../build.mjs", import.meta.url)), "utf8");
    expect(build).toMatch(/ADDRESS_FORMS\.map\(\(form\) => \[`i18n\/\$\{code\}\.\$\{form\}\.json`, Buffer\.from\(JSON\.stringify\(textsIn\(code, form\)\)\)\]\)/);
  });
});

describe("texts of a language", () => {
  const base = (): PublicWidgetConfig =>
    ({
      widgetId: "wgt_1",
      assistant: { name: "Assistente del Comune", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: "Scrivi qui", disclaimer: "Risposte automatiche." },
      theme: {
        accentColor: "#0066cc",
        mode: "light",
        position: "bottom-right",
        radius: 16,
        subtitle: "Servizi online",
        intro: "Chiedi pure.",
        notice: "Uffici chiusi il 25",
        noticeUrl: "https://www.comune.example.com/avvisi",
        privacyUrl: "https://www.comune.example.com/privacy",
        launcherLabel: "Serve aiuto?",
        teaser: "Domande?",
        links: [
          { label: "Pagare online", url: "https://www.comune.example.com/paga", description: null },
          { label: "Prenotare", url: "https://www.comune.example.com/prenota", description: null },
        ],
      },
      defaultLocale: "it",
      mainLocale: "it",
      texts: {
        en: {
          name: "Town assistant",
          greeting: "Good morning",
          links: [{ label: "Pay online", url: "https://www.comune.example.com/en/pay", description: null }],
          handoffLabel: "Talk to the office",
          signInMessage: "Sign in to the portal first.",
          teaser: "Questions?",
        },
        de: { greeting: "Guten Tag", suggestions: ["Öffnungszeiten"] },
      },
      languages: { it: { name: "Italiano" }, en: { name: "English" }, de: { name: "Deutsch" } },
      features: { feedback: true, sources: true, history: true },
      signInMessage: "Accedi al portale.",
      signInUrl: "https://www.comune.example.com/login",
      handoff: { enabled: true, url: null, label: "Parla con l'ufficio" },
      protocolVersion: "1",
    }) as unknown as PublicWidgetConfig;

  it("the main language and a language without a version show the main texts", () => {
    const cfg = base();
    expect(localized(cfg, "it")).toBe(cfg);
    expect(localized(cfg, "fr")).toBe(cfg);
    expect(localized(cfg, "constructor")).toBe(cfg);
  });

  it("each field of the version, else the main field", () => {
    const en = localized(base(), "en");
    expect(en.assistant).toMatchObject({ name: "Town assistant", greeting: "Good morning", placeholder: "Scrivi qui", disclaimer: "Risposte automatiche." });
    expect(en.theme).toMatchObject({ subtitle: "Servizi online", intro: "Chiedi pure.", teaser: "Questions?", launcherLabel: "Serve aiuto?", accentColor: "#0066cc" });
    expect(en.handoff).toEqual({ enabled: true, url: null, label: "Talk to the office" });
    expect(en.signInMessage).toBe("Sign in to the portal first.");
    expect(en.signInUrl).toBe("https://www.comune.example.com/login");
    expect(localized(base(), "de").handoff!.label).toBe("Parla con l'ufficio");
    // The config itself is left as it is.
    const cfg = base();
    localized(cfg, "en");
    expect(cfg.assistant.greeting).toBe("Buongiorno");
    expect(cfg.theme.links).toHaveLength(2);
  });

  it("the texts of the question at the first close (1.0.55): the version's, else the main ones", () => {
    const cfg = base();
    cfg.theme = { ...cfg.theme, keepAskQuestion: "Teniamo la chat per {n} giorni?", keepAskYes: "Tienila", keepAskNo: "Lascia" };
    cfg.texts = { ...cfg.texts, en: { ...cfg.texts!.en, keepAskQuestion: "Keep the chat for {n} days?", keepAskText: "Only on your own phone." } };
    expect(localized(cfg, "en").theme).toMatchObject({ keepAskQuestion: "Keep the chat for {n} days?", keepAskText: "Only on your own phone.", keepAskYes: "Tienila", keepAskNo: "Lascia" });
  });

  it("suggestions only from the version: none without its own list", () => {
    expect(localized(base(), "en").assistant.suggestions).toEqual([]);
    expect(localized(base(), "de").assistant.suggestions).toEqual(["Öffnungszeiten"]);
    expect(localized(base(), "it").assistant.suggestions).toEqual(["Orari dell'anagrafe"]);
  });

  it("the line while a person answers: the version's, else the main one (1.0.55)", () => {
    const cfg = base();
    cfg.theme.humanNotice = "Ti risponde l'ufficio.";
    (cfg.texts!.en as Record<string, unknown>).humanNotice = "The office answers you.";
    expect(localized(cfg, "en").theme.humanNotice).toBe("The office answers you.");
    expect(localized(cfg, "de").theme.humanNotice).toBe("Ti risponde l'ufficio.");
    expect(localized(cfg, "it").theme.humanNotice).toBe("Ti risponde l'ufficio.");
  });

  it("links replaced as a whole", () => {
    expect(localized(base(), "en").theme.links).toEqual([{ label: "Pay online", url: "https://www.comune.example.com/en/pay", description: null }]);
    expect(localized(base(), "de").theme.links).toHaveLength(2);
  });
});

describe("language files", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

  it("are fetched once, for the language in use, from the folder next to the chat UI", async () => {
    const fetchMock = vi.fn(async () => file(STRINGS.de));
    vi.stubGlobal("fetch", fetchMock);
    const store = new StringsStore("https://assistant.example.com/widget/i18n/");
    expect(store.now("de")).toBeNull();
    const [a, b] = await Promise.all([store.get("de"), store.get("de")]);
    expect(a).toEqual(STRINGS.de);
    expect(b).toBe(a);
    expect(store.now("de")).toBe(a);
    await store.get("de");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["https://assistant.example.com/widget/i18n/de.json", { credentials: "omit", signal: expect.any(AbortSignal) }]);
    // English is in the chat UI.
    expect(await store.get("en")).toBe(STRINGS.en);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a file that cannot be read gives null (English stands in), and a later call tries again", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("blocked by the page's Content-Security-Policy");
    });
    vi.stubGlobal("fetch", fetchMock);
    const store = new StringsStore("/widget/i18n/");
    expect(await store.get("fr")).toBeNull();
    expect(store.now("fr")).toBeNull();
    fetchMock.mockImplementationOnce(async () => file({ error: { code: "not_found" } }, 404));
    expect(await store.get("fr")).toBeNull();
    fetchMock.mockImplementationOnce(async () => file("<html>"));
    expect(await store.get("fr")).toBeNull();
    fetchMock.mockImplementationOnce(async () => file(STRINGS.fr));
    expect(await store.get("fr")).toEqual(STRINGS.fr);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("never holds the chat up: a stalled file gives null after the wait, its request is stopped, and a later call asks again", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      // As in browsers: a request stopped fails.
      const fetchMock = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, fail) => {
            signal = init?.signal;
            signal?.addEventListener("abort", () => fail(new DOMException("stopped", "AbortError")));
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const store = new StringsStore("/widget/i18n/");
      const first = store.get("ja");
      await vi.advanceTimersByTimeAsync(LANGUAGE_FILE_WAIT_MS - 100);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(100);
      expect(signal?.aborted).toBe(true);
      expect(await first).toBeNull();
      expect(store.now("ja")).toBeNull();
      fetchMock.mockImplementationOnce(async () => file(STRINGS.ja));
      expect(await store.get("ja")).toEqual(STRINGS.ja);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives null after the wait also when the request ignores being stopped (a fetch wrapped by the page)", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
      const store = new StringsStore("/widget/i18n/");
      const first = store.get("ja");
      await vi.advanceTimersByTimeAsync(LANGUAGE_FILE_WAIT_MS);
      expect(await first).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a file that comes in time is not stopped later: its timer is cleared", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: RequestInit) => {
          signal = init?.signal;
          return file(STRINGS.ja);
        }),
      );
      const store = new StringsStore("/widget/i18n/");
      expect(await store.get("ja")).toEqual(STRINGS.ja);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(signal?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the loader's copy is used as it is; a file from another version keeps English for what it lacks", () => {
    const store = new StringsStore("/widget/i18n/");
    store.put("it", false);
    expect(store.now("it")).toBeNull();
    const { language: _gone, ...older } = STRINGS.it;
    store.put("it", { ...older, send: 42, unknownKey: "x" });
    const t = store.now("it")!;
    expect(t.language).toBe(STRINGS.en.language);
    expect(t.send).toBe(STRINGS.en.send);
    expect(t.closeChat).toBe(STRINGS.it.closeChat);
    expect("unknownKey" in t).toBe(false);
    expect(stringsFrom({ error: { code: "not_found" } })).toBeNull();
    expect(stringsFrom(null)).toBeNull();
  });
});
