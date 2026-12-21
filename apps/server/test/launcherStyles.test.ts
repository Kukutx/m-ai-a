/**
 * Button styles and moving hints (1.0.47): a widget that sets none of the new settings, or only values that change
 * nothing, serves its public config byte for byte as before them; one that sets them serves them as saved, and a save
 * without them drops them.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { launcherLookOf } from "../src/lib/launcherLook.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { LAUNCHER_CASES } from "./fixtures/launcherCases.js";

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://www.example.org";
/** Public configs before the button settings (a2bcff7) for the widgets of launcherCases.ts. */
const BEFORE = JSON.parse(readFileSync(new URL("./fixtures/launcher-before.json", import.meta.url), "utf8")) as Record<string, string>;
/**
 * The public config as before the button settings: byte for byte, except that a button with text and a hint is marked
 * for the styles' file (1.0.50: the hint takes the text's place), which adds that one field, and that the institutional
 * style offers the reading aids (1.0.55: on until the widget saves them off), which adds their two features.
 */
function asBefore(text: string, name: string): boolean {
  const theme = (LAUNCHER_CASES[name]!.theme ?? {}) as Record<string, unknown>;
  const marked = !!(theme.launcherLabel && theme.teaser);
  const aids = theme.preset === "institutional";
  if (!marked && !aids) return text === BEFORE[name];
  const now = JSON.parse(text) as Record<string, unknown> & { features: Record<string, unknown> };
  if (marked) {
    if (now.launcherLook !== true) return false;
    delete now.launcherLook;
  }
  if (aids) {
    if (now.features.largerText !== true || now.features.readAloud !== true) return false;
    delete now.features.largerText;
    delete now.features.readAloud;
  }
  return JSON.stringify(now) === JSON.stringify(JSON.parse(BEFORE[name]!));
}
const NEW = ["launcherStyle", "launcherSize", "teaserMode", "teaserOnHover", "iconUrlAnimated"];

describe("the hint on hover in the public theme (1.0.52)", () => {
  const look = (theme: Record<string, unknown>, ...rest: [Record<string, { teaser?: string | null }>?, boolean?, ("notice" | "hide" | null)?]) =>
    launcherLookOf(theme as Parameters<typeof launcherLookOf>[0], ...rest).theme;

  it("keeps it turned off on a picture button, where absent shows it; elsewhere off is what absent is", () => {
    for (const launcherStyle of ["avatar", "avatar-capsule"]) {
      expect(look({ launcherStyle, teaser: "Ciao!", teaserOnHover: false }), launcherStyle).toHaveProperty("teaserOnHover", false);
      // A greeting in a language version counts too.
      expect(look({ launcherStyle, teaserOnHover: false }, { en: { teaser: "Hello!" } }), launcherStyle).toHaveProperty("teaserOnHover", false);
      expect(look({ launcherStyle, teaser: "Ciao!", teaserOnHover: true }), launcherStyle).toHaveProperty("teaserOnHover", true);
      // Absent stays absent (the widget shows it on a picture by itself).
      expect(look({ launcherStyle, teaser: "Ciao!" }), launcherStyle).not.toHaveProperty("teaserOnHover");
      // Off stays off without a saved greeting too: the page may bring one (data-teaser), and absent would show it.
      expect(look({ launcherStyle, teaserOnHover: false }), launcherStyle).toHaveProperty("teaserOnHover", false);
      expect(look({ launcherStyle, launcherLabel: "Chiedi", teaserOnHover: false }), launcherStyle).toHaveProperty("teaserOnHover", false);
      // Paused, no hint shows at all.
      expect(look({ launcherStyle, teaser: "Ciao!", teaserOnHover: false }, {}, true, "notice"), launcherStyle).not.toHaveProperty("teaserOnHover");
    }
    for (const launcherStyle of ["icon", "pill", undefined]) {
      expect(look({ launcherStyle, launcherLabel: "Aiuto", teaser: "Ciao!", teaserOnHover: false }), String(launcherStyle)).not.toHaveProperty("teaserOnHover");
      expect(look({ launcherStyle, launcherLabel: "Aiuto", teaser: "Ciao!", teaserOnHover: true }), String(launcherStyle)).toHaveProperty("teaserOnHover", true);
    }
  });

  it("keeps it where the hover shows the rotating questions without a greeting; not without a question to show", () => {
    expect(look({ launcherStyle: "pill", launcherLabel: "Aiuto", teaserMode: "rotate", teaserOnHover: true })).toHaveProperty("teaserOnHover", true);
    expect(look({ launcherStyle: "avatar", teaserMode: "rotate", teaserOnHover: false })).toHaveProperty("teaserOnHover", false);
    expect(look({ launcherStyle: "pill", launcherLabel: "Aiuto", teaserMode: "rotate", teaserOnHover: true }, {}, false)).not.toHaveProperty("teaserOnHover");
  });

  it("keeps the close buttons off where there is one to hide: a hint, or the text always shown beside a picture", () => {
    expect(look({ teaser: "Ciao!", teaserClosable: false })).toHaveProperty("teaserClosable", false);
    expect(look({ teaserMode: "rotate", teaserClosable: false })).toHaveProperty("teaserClosable", false);
    expect(look({ launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", teaserClosable: false })).toHaveProperty("teaserClosable", false);
    // Nothing to close: left out, as before.
    expect(look({ launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", launcherLabelMode: "hover", teaserClosable: false })).not.toHaveProperty("teaserClosable");
    expect(look({ launcherStyle: "avatar", launcherLabel: "Chiedi a noi", teaserClosable: false })).not.toHaveProperty("teaserClosable");
    expect(look({ launcherStyle: "avatar-capsule", teaserClosable: false })).not.toHaveProperty("teaserClosable");
  });

  it("paused with a notice, the text beside a picture still shows: its close button stays off; the hint's settings go", () => {
    const capsule = { launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", teaser: "Ciao!", teaserClosable: false, teaserPlacement: "beside" };
    expect(look(capsule, {}, true, "notice")).toHaveProperty("teaserClosable", false);
    expect(look(capsule, {}, true, "notice")).not.toHaveProperty("teaserPlacement");
    expect(launcherLookOf(capsule as Parameters<typeof launcherLookOf>[0], {}, true, "notice").look).toBe(true);
    // No text beside the picture, or hidden: nothing to close.
    expect(look({ ...capsule, launcherStyle: "avatar" }, {}, true, "notice")).not.toHaveProperty("teaserClosable");
    expect(look({ ...capsule, launcherLabelMode: "hover" }, {}, true, "notice")).not.toHaveProperty("teaserClosable");
    expect(look(capsule, {}, true, "hide")).not.toHaveProperty("teaserClosable");
  });
});

describe.skipIf(!DB)("button styles and moving hints in the public config (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let assistantId = "";
  /** An assistant with suggested questions, which a rotating hint shows. */
  let asking = "";
  /** One with a suggested question in English only. */
  let askingEn = "";

  const req = (method: string, path: string, body?: unknown, auth = true) =>
    app.request(path, {
      method,
      headers: { origin: SITE, ...(auth ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Promise<Response>, status: number) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const configText = async (widgetId: string) => {
    const res = await req("GET", `/v1/widgets/${widgetId}/config`, undefined, false);
    expect(res.status).toBe(200);
    return res.text();
  };
  const widget = async (extra: Record<string, unknown>, status = 201) => {
    const r = await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], ...extra }), status);
    return status === 201 ? r.widget : r;
  };
  /** A widget paused with `mode`: "notice" (the button stays, no hint) or "hide" (no button). */
  const paused = async (extra: Record<string, unknown>, mode: "notice" | "hide") => {
    const w = await widget(extra);
    await json(req("POST", `/v1/admin/widgets/${w.id}/pause`, { mode }), 200);
    return w;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    assistantId = (await json(req("POST", "/v1/admin/assistants", { name: "A" }), 201)).id;
    asking = (await json(req("POST", "/v1/admin/assistants", { name: "Q", suggestions: ["Come rinnovo la carta d'identità?", "Quando è aperta l'anagrafe?"] }), 201)).id;
    askingEn = (await json(req("POST", "/v1/admin/assistants", { name: "E", mainLanguage: "it", texts: { en: { suggestions: ["Opening hours"] } } }), 201)).id;
  });

  /** With a language model that answers now: the typed questions show (else only those a quote answers). */
  const answering = async <T>(run: () => Promise<T>) => {
    const spy = vi.spyOn(ModelRegistry.prototype, "answersNow").mockReturnValue(true);
    try {
      return await run();
    } finally {
      spy.mockRestore();
    }
  };

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("serves the same public config as before for widgets without the new settings", async () => {
    for (const [name, extra] of Object.entries(LAUNCHER_CASES)) {
      const w = await widget(extra);
      for (const k of NEW) expect(w.theme, name).not.toHaveProperty(k);
      expect(asBefore((await configText(w.id)).replaceAll(w.id, "WIDGET"), name), name).toBe(true);
    }
  });

  it("leaves out the settings at the values that change nothing: no mark, and the public config byte for byte as before", async () => {
    // The round style changes nothing without a button text in any language, the pill with one in every language (the
    // button is so anyway); a rotating hint without a question to show (this assistant lists none) is the hint alone.
    const quiets = [
      { teaserMode: "once", launcherSize: 56, teaserOnHover: false, iconUrlAnimated: null },
      { teaserMode: "rotate", launcherSize: 56 },
    ];
    for (const quiet of quiets)
      for (const [name, extra] of Object.entries(LAUNCHER_CASES)) {
        const theme = extra.theme as Record<string, unknown>;
        // Each case's button text is in its main texts, so in every language.
        const labelled = !!theme.launcherLabel;
        const w = await widget({ ...extra, theme: { ...theme, ...quiet, launcherStyle: labelled ? "pill" : "icon" } });
        // Stored as saved (the console shows them so).
        expect(w.theme, name).toMatchObject(quiet);
        expect(asBefore((await configText(w.id)).replaceAll(w.id, "WIDGET"), name), name).toBe(true);
      }
    for (const [what, extra] of [
      ["a moving image without a still one", { theme: { iconUrlAnimated: "https://cdn.example.org/moving.webp" } }],
      ["the hint on hover without a hint message in any language", { defaultLocale: "it", theme: { teaserOnHover: true }, texts: { en: { launcherLabel: "Help" } } }],
      ["a rotating hint without a question", { theme: { teaserMode: "rotate", teaser: "Ciao!" } }],
      ["a rotating hint whose questions no quote answers yet", { assistantId: asking, theme: { teaserMode: "rotate", teaser: "Ciao!" } }],
      // A language version without its own button text shows the main one: the pill has a text in every language.
      ["the pill with a main text and a version without its own", { defaultLocale: "it", theme: { launcherStyle: "pill", launcherLabel: "Chiedi a noi" }, texts: { en: { subtitle: "Hello!" } } }],
    ] as const) {
      const w = await widget(extra);
      const cfg = JSON.parse(await configText(w.id));
      expect(cfg, what).not.toHaveProperty("launcherLook");
      for (const k of NEW) expect(cfg.theme, what).not.toHaveProperty(k);
    }
    // Paused, no hint shows: the hint's settings change nothing (with a notice), and hidden, nothing does.
    for (const [what, extra, mode] of [
      ["the hint on hover, paused with a notice", { theme: { teaserOnHover: true, teaser: "Ciao!" } }, "notice"],
      ["a rotating hint with questions, paused with a notice", { assistantId: asking, theme: { teaserMode: "rotate", teaser: "Ciao!" } }, "notice"],
      ["the size 64, paused and hidden", { theme: { launcherSize: 64, launcherStyle: "avatar-capsule", teaserOnHover: true, teaser: "Ciao!" } }, "hide"],
    ] as const) {
      const w = await paused(extra, mode);
      const cfg = await answering(async () => JSON.parse(await configText(w.id)));
      expect(cfg.paused, what).toEqual({ mode });
      expect(cfg, what).not.toHaveProperty("launcherLook");
      for (const k of NEW) expect(cfg.theme, what).not.toHaveProperty(k);
    }
    // For signed-in visitors only, no question is shown, with a language model too.
    const signedIn = await widget({ assistantId: asking, access: "signed-in", signInUrl: "https://www.example.org/accedi", theme: { teaserMode: "rotate", teaser: "Ciao!" } });
    const cfg = await answering(async () => JSON.parse(await configText(signedIn.id)));
    expect(cfg.assistant.suggestions.length).toBeGreaterThan(0);
    expect(cfg).not.toHaveProperty("launcherLook");
    expect(cfg.theme).not.toHaveProperty("teaserMode");
  });

  it("marks a widget whose settings change something, for the loader to fetch the styles' file", async () => {
    for (const [what, extra] of [
      // A button with text and a hint: the hint takes the text's place (1.0.50), never a second prompt above it.
      ["a button text with a hint", { theme: { launcherLabel: "Chiedi a noi", teaser: "Ciao!" } }],
      ["a button text with a hint in a language", { defaultLocale: "it", theme: { launcherLabel: "Chiedi a noi" }, texts: { en: { teaser: "Hello!" } } }],
      ["size 64", { theme: { launcherSize: 64 } }],
      ["rotation", { assistantId: asking, theme: { teaserMode: "rotate" } }],
      ["rotation with a question in a language", { assistantId: askingEn, defaultLocale: "it", theme: { teaserMode: "rotate" } }],
      ["hover", { theme: { teaserOnHover: true, teaser: "Ciao!" } }],
      ["hover with a hint message in a language", { defaultLocale: "it", theme: { teaserOnHover: true }, texts: { en: { teaser: "Hello!" } } }],
      ["pill", { theme: { launcherStyle: "pill" } }],
      ["pill with a button text in a language", { defaultLocale: "it", theme: { launcherStyle: "pill" }, texts: { en: { launcherLabel: "Help" } } }],
      ["round with a button text", { theme: { launcherStyle: "icon", launcherLabel: "Aiuto" } }],
      ["round with a button text in a language", { defaultLocale: "it", theme: { launcherStyle: "icon" }, texts: { en: { launcherLabel: "Help" } } }],
      ["moving image with a still one", { theme: { iconUrl: "https://cdn.example.org/still.png", iconUrlAnimated: "https://cdn.example.org/moving.webp" } }],
      // A picture shows the greeting on hover unless it is turned off (1.0.52): off is served.
      ["a picture with the hint on hover turned off", { theme: { launcherStyle: "avatar", iconUrl: "https://cdn.example.org/still.png", teaser: "Ciao!", teaserOnHover: false } }],
    ] as const) {
      const w = await widget(extra);
      // The suggested questions show (a language model answers).
      const cfg = await answering(async () => JSON.parse(await configText(w.id)));
      if (what === "rotation with a question in a language") expect([cfg.assistant.suggestions, cfg.texts.en?.suggestions]).toEqual([[], ["Opening hours"]]);
      expect(cfg.launcherLook, what).toBe(true);
      for (const [k, v] of Object.entries(extra.theme)) if (NEW.includes(k)) expect(cfg.theme[k], what).toEqual(v);
    }
    // Paused with a notice, the button keeps its look; only the hint's settings are left out.
    const notice = await paused({ assistantId: asking, theme: { launcherSize: 64, launcherStyle: "avatar", iconUrl: "https://cdn.example.org/still.png", teaserMode: "rotate", teaserOnHover: true, teaser: "Ciao!" } }, "notice");
    const kept = await answering(async () => JSON.parse(await configText(notice.id)));
    expect(kept.launcherLook).toBe(true);
    expect(kept.theme).toMatchObject({ launcherSize: 64, launcherStyle: "avatar" });
    for (const k of ["teaserMode", "teaserOnHover"]) expect(kept.theme).not.toHaveProperty(k);
    // A value that changes nothing beside one that does is still left out.
    const w = await widget({ theme: { launcherSize: 64, teaserMode: "rotate", teaserOnHover: true, launcherStyle: "pill", launcherLabel: "Aiuto" } });
    const cfg = JSON.parse(await configText(w.id));
    expect(cfg.launcherLook).toBe(true);
    expect(cfg.theme.launcherSize).toBe(64);
    for (const k of ["teaserMode", "teaserOnHover", "launcherStyle"]) expect(cfg.theme).not.toHaveProperty(k);
  });

  it("serves the new settings as saved, and a save without them drops them", async () => {
    const set = {
      launcherStyle: "avatar-capsule",
      launcherSize: 64,
      teaserMode: "rotate",
      teaserOnHover: true,
      iconUrl: "https://cdn.example.org/still.png",
      iconUrlAnimated: "https://cdn.example.org/moving.webp",
    };
    const w = await widget({ assistantId: asking, theme: { launcherLabel: "Chiedi a noi", teaser: "Domande?", ...set } });
    expect(w.theme).toMatchObject(set);
    const served = await answering(async () => JSON.parse(await configText(w.id)));
    expect(served.theme).toMatchObject(set);
    expect(served.launcherLook).toBe(true);
    const { theme: plain } = await json(req("PATCH", `/v1/admin/widgets/${w.id}`, { theme: { launcherLabel: "Chiedi a noi", teaser: "Domande?", iconUrl: set.iconUrl } }), 200);
    const again = JSON.parse(await configText(w.id));
    // Still a button text with a hint: the styles' file places the hint in the text's place (1.0.50).
    expect(again.launcherLook).toBe(true);
    const read = again.theme;
    for (const k of NEW) {
      expect(plain).not.toHaveProperty(k);
      expect(read).not.toHaveProperty(k);
    }
    await json(req("PATCH", `/v1/admin/widgets/${w.id}`, { theme: { launcherLabel: "Chiedi a noi", iconUrl: set.iconUrl } }), 200);
    expect(JSON.parse(await configText(w.id))).not.toHaveProperty("launcherLook");
  });

  it("refuses values that are not one of them", async () => {
    for (const theme of [{ launcherSize: 60 }, { launcherStyle: "neon" }, { teaserMode: "loop" }, { iconUrlAnimated: "http://cdn.example.org/moving.webp" }]) {
      const r = await widget({ theme }, 400);
      expect(r.error.code, JSON.stringify(theme)).toBe("bad_request");
    }
  });
});
