/**
 * The mascot design (1.0.55): the installation's pictures (WIDGET_MASCOT_*) where a widget sets none of its own, the
 * button a picture with its text beside it, the welcome page with the character; for a widget saved with it and for a
 * page that asks for it (`?preset=mascot`, the loader's data-preset). Other designs serve the config they served before.
 * The route tests need TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import type { MascotPictures, PublicWidgetConfig } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { ConfigError, loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { mascotLook, mascotPictures } from "../src/lib/mascotLook.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

type Theme = PublicWidgetConfig["theme"];

const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: "postgres://u:p@localhost:5432/db", LOG_LEVEL: "silent" };
const ENV = {
  PUBLIC_BASE_URL: "https://assistant.example.com",
  WIDGET_MASCOT_BUTTON: "/images/mascot-256.png",
  WIDGET_MASCOT_BUTTON_MOVING: "https://cdn.example.org/mascot-moving.webp",
  WIDGET_MASCOT_HEADER: "/images/mark.svg",
  WIDGET_MASCOT_MESSAGE: "/images/mark-64.png",
  WIDGET_MASCOT_WELCOME: "/images/mascot-320.png",
};
const PICTURES: MascotPictures = {
  button: "https://assistant.example.com/images/mascot-256.png",
  buttonMoving: "https://cdn.example.org/mascot-moving.webp",
  header: "https://assistant.example.com/images/mark.svg",
  message: "https://assistant.example.com/images/mark-64.png",
  welcome: "https://assistant.example.com/images/mascot-320.png",
};
const NONE: MascotPictures = { button: null, buttonMoving: null, header: null, message: null, welcome: null };
const theme = (t: Partial<Theme> = {}): Theme => ({ accentColor: "#0e6674", mode: "auto", position: "bottom-right", radius: 16, preset: "mascot", icon: "chat", iconUrl: null, ...t }) as Theme;

describe("the installation's mascot pictures (WIDGET_MASCOT_*)", () => {
  it("an address on this server is served on PUBLIC_BASE_URL's host; an https address as it is; unset is none", () => {
    expect(mascotPictures(loadConfig({ ...BASE, ...ENV }))).toEqual(PICTURES);
    expect(mascotPictures(loadConfig({ ...BASE, WIDGET_MASCOT_HEADER: "" }))).toEqual(NONE);
  });

  it("refuses anything else, naming the setting", () => {
    // Addresses a browser cannot load either: a port out of range, a host that does not parse, no host.
    const unparsable = ["https://cdn.example.org:99999/m.png", "https://[", "https://exa%zz.org/m.png", "https:///x.png"];
    // A user name or password would be published to every site (and is not loaded), port 0 is never loaded.
    const unloadable = ["https://user:token@cdn.example.org/m.png", "https://user@cdn.example.org/m.png", "https://:token@cdn.example.org/m.png", "https://cdn.example.org:0/m.png"];
    for (const bad of ["http://cdn.example.org/a.png", "images/a.png", "//evil.example/a.png", "/images/../admin/x.png", "javascript:alert(1)", ...unparsable, ...unloadable]) {
      expect(() => loadConfig({ ...BASE, WIDGET_MASCOT_BUTTON: bad }), bad).toThrow(ConfigError);
      expect(() => loadConfig({ ...BASE, WIDGET_MASCOT_BUTTON: bad }), bad).toThrow(/WIDGET_MASCOT_BUTTON/);
    }
  });
});

describe("mascotLook", () => {
  it("fills every picture the widget leaves empty, a picture button with its text at 64px, and the welcome page", () => {
    expect(mascotLook(theme(), PICTURES, undefined)).toMatchObject({
      iconUrl: PICTURES.button,
      iconUrlAnimated: PICTURES.buttonMoving,
      headerIconUrl: PICTURES.header,
      messageIconUrl: PICTURES.message,
      welcomeImageUrl: PICTURES.welcome,
      launcherStyle: "avatar-capsule",
      launcherSize: 64,
      welcomeStyle: "hero",
    });
  });

  it("keeps the widget's own pictures, and the mascot's moving picture only with its still one", () => {
    const own = { iconUrl: "https://www.example.org/logo.png", headerIconUrl: "https://www.example.org/h.svg", messageIconUrl: "https://www.example.org/m.png", welcomeImageUrl: "https://www.example.org/w.png" };
    const t = mascotLook(theme(own), PICTURES, undefined);
    expect(t).toMatchObject(own);
    expect(t.iconUrlAnimated).toBeUndefined();
    expect(mascotLook(theme({ iconUrlAnimated: "https://www.example.org/own.webp" }), PICTURES, undefined).iconUrlAnimated).toBe("https://www.example.org/own.webp");
  });

  it("keeps the button style, size and start the widget chose; a page asking for the design gets its look", () => {
    const chosen = theme({ launcherStyle: "pill", launcherSize: 56 });
    expect(mascotLook(chosen, PICTURES, "bubble")).toMatchObject({ launcherStyle: "pill", launcherSize: 56 });
    expect(mascotLook(chosen, PICTURES, "bubble").welcomeStyle).toBeUndefined();
    expect(mascotLook(theme({ launcherStyle: "avatar", launcherSize: 72 }), PICTURES, "bubble", true)).toMatchObject({ launcherStyle: "avatar", launcherSize: 72, welcomeStyle: "hero" });
    expect(mascotLook(chosen, PICTURES, "bubble", true)).toMatchObject({ launcherStyle: "avatar-capsule", launcherSize: 64, welcomeStyle: "hero" });
  });

  it("without pictures anywhere: the button and the start stay as the widget has them", () => {
    const t = mascotLook(theme(), NONE, undefined, true);
    expect(t).toEqual(theme());
  });
});

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://www.example.org";

describe.skipIf(!DB)("the mascot design in the admin API and the public config (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let assistantId = "";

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
  const config = async (widgetId: string, query = "") => json(req("GET", `/v1/widgets/${widgetId}/config${query}`, undefined, false), 200);
  const widget = async (t: Record<string, unknown>) =>
    (await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], theme: t }), 201)).widget;
  const PICTURE_KEYS = ["iconUrl", "iconUrlAnimated", "headerIconUrl", "messageIconUrl", "welcomeImageUrl"] as const;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ ...BASE, ...ENV, DATABASE_URL: DB, SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    assistantId = (await json(req("POST", "/v1/admin/assistants", { name: "A" }), 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a widget saved with it serves the installation's pictures and the look's button and start", async () => {
    const w = await widget({ preset: "mascot" });
    expect(w.theme.preset).toBe("mascot");
    const c = await config(w.id);
    expect(c.theme).toMatchObject({
      preset: "mascot",
      iconUrl: PICTURES.button,
      iconUrlAnimated: PICTURES.buttonMoving,
      headerIconUrl: PICTURES.header,
      messageIconUrl: PICTURES.message,
      welcomeImageUrl: PICTURES.welcome,
      launcherStyle: "avatar-capsule",
      launcherSize: 64,
      welcomeStyle: "hero",
    });
    // The picture button is drawn by the button's own file.
    expect(c.launcherLook).toBe(true);
    // Stored as saved: nothing of the installation's is written into the widget.
    expect((await json(req("GET", `/v1/admin/widgets/${w.id}`), 200)).theme).not.toHaveProperty("headerIconUrl");
  });

  it("the start the console saved stays, and so do the widget's own pictures", async () => {
    const own = "https://www.example.org/own-mark.svg";
    const w = await widget({ preset: "mascot", welcomeStyle: "bubble", headerIconUrl: own });
    const c = await config(w.id);
    expect(c.theme.headerIconUrl).toBe(own);
    expect(c.theme).not.toHaveProperty("welcomeStyle");
  });

  it("a page asking for it (?preset=mascot) gets the look on any widget; another design or an unknown name changes nothing", async () => {
    const plain = await widget({ welcomeStyle: "bubble", launcherStyle: "pill" });
    const before = await config(plain.id);
    for (const k of PICTURE_KEYS) expect(before.theme[k] ?? null, k).toBeNull();
    const asked = await config(plain.id, "?preset=mascot");
    expect(asked.theme).toMatchObject({ iconUrl: PICTURES.button, headerIconUrl: PICTURES.header, welcomeImageUrl: PICTURES.welcome, launcherStyle: "avatar-capsule", launcherSize: 64, welcomeStyle: "hero" });
    expect(asked.launcherLook).toBe(true);
    for (const q of ["?preset=institutional", "?preset=nothing", "?preset="]) expect((await config(plain.id, q)).theme, q).toEqual(before.theme);
    // A widget saved with it, asked for another design by its page: none of the mascot's parts.
    const mascot = await widget({ preset: "mascot" });
    const other = await config(mascot.id, "?preset=default");
    for (const k of PICTURE_KEYS) expect(other.theme[k] ?? null, k).toBeNull();
  });

  it("the console learns the installation's pictures from the settings", async () => {
    expect((await json(req("GET", "/v1/admin/settings"), 200)).serverDefaults.mascot).toEqual(PICTURES);
  });
});
