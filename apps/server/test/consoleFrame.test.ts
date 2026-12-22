/**
 * The consoles' frame (1.0.55), for the whole installation: the checks of its pictures, colour and logos, what is kept
 * of a stored frame that no longer passes them, who may change it, its pictures' public addresses, and where the
 * consoles read it (GET /v1/admin/me, never the sign-in page's GET /auth/brand).
 */
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FRAME_BAND_MIN_CONTRAST, FRAME_LOGO_MAX_BYTES, FRAME_PICTURE_MAX_BYTES, type Role } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ApiError } from "../src/lib/errors.js";
import {
  cachedConsoleFrame,
  checkFramePatch,
  EMPTY_FRAME,
  forgetConsoleFrame,
  frameShownTo,
  IMAGE_LIMITS,
  slotFromPath,
  slotPath,
  toFrame,
  whiteContrast,
} from "../src/lib/consoleFrame.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { deleteTenant } from "../src/platform/tenants.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;

/** A 1×1 PNG. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const b64 = (bytes: number[] | Buffer) => Buffer.from(bytes).toString("base64");
/**
 * The 1×1 PNG grown to `size` bytes with a chunk before IEND (still a whole PNG): a suggested palette, which is kept as
 * a part of the picture (a text chunk would be dropped as metadata, and the size with it).
 */
function pngOfSize(size: number): Buffer {
  const base = Buffer.from(PNG, "base64");
  const iend = base.length - 12;
  const data = size - base.length - 12;
  const chunk = Buffer.alloc(12 + data);
  chunk.writeUInt32BE(data, 0);
  chunk.write("sPLT", 4, "latin1");
  return Buffer.concat([base.subarray(0, iend), chunk, base.subarray(iend)]);
}
const pngUrl = (bytes: Buffer) => `data:image/png;base64,${b64(bytes)}`;
const png = `data:image/png;base64,${PNG}`;
/** A PNG chunk: length, type, data, CRC. */
const pngChunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
};
/** A 1×1 PNG of one colour, with `extra` chunks before its pixels. */
function pngPixel(rgba: number[], ...extra: Buffer[]): Buffer {
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", ihdr), ...extra, pngChunk("IDAT", deflateSync(Buffer.from([0, ...rgba]))), pngChunk("IEND", Buffer.alloc(0))]);
}
/** Another whole PNG, so two slots hold different bytes. */
const png2 = pngUrl(pngPixel([10, 106, 113, 255]));
const latin = (t: string) => [...Buffer.from(t, "latin1")];
/** A JPEG segment: marker, length, body. */
const segment = (marker: number, body: number[]) => [0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body];
/** A 1×1 JPEG that draws: JFIF, `extra` segments, frame, scan, end. */
const jpegOf = (...extra: number[][]) =>
  Buffer.from([
    0xff, 0xd8,
    ...segment(0xe0, [...latin("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...extra.flat(),
    ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    0x00, 0xff, 0xd9,
  ]);
const jpegWhole = [...jpegOf()];
const jpeg = `data:image/jpeg;base64,${b64(jpegWhole)}`;

/** Each field at fault in a refused change, as `path:reason`. */
const faults = (fn: () => void): string[] => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return ((err as ApiError).details as { path: string; reason: string }[]).map((d) => `${d.path}:${d.reason}`);
  }
  return [];
};

describe("the frame's checks", () => {
  it("measures white text on the band's colour as WCAG does", () => {
    expect(whiteContrast("#ffffff")).toBeCloseTo(1, 5);
    expect(whiteContrast("#000000")).toBeCloseTo(21, 5);
    // The usual edge of AA: #767676 passes, #777777 does not.
    expect(whiteContrast("#767676")).toBeGreaterThanOrEqual(FRAME_BAND_MIN_CONTRAST);
    expect(whiteContrast("#777777")).toBeLessThan(FRAME_BAND_MIN_CONTRAST);
    expect(whiteContrast("#0a6a71")).toBeGreaterThanOrEqual(FRAME_BAND_MIN_CONTRAST);
  });

  it("names each picture's address in kebab case, and reads only those back", () => {
    expect(["background", "backgroundDark", "bandLogo", "bandLogo2", "footerLogo"].map((s) => slotPath(s as never))).toEqual([
      "background",
      "background-dark",
      "band-logo",
      "band-logo-2",
      "footer-logo",
    ]);
    expect(slotFromPath("band-logo-2")).toBe("bandLogo2");
    expect(slotFromPath("background-dark")).toBe("backgroundDark");
    for (const bad of ["backgroundDark", "bandLogo", "band-logo-3", "", "../background", "Background", "background "]) expect(slotFromPath(bad), bad).toBeNull();
    expect(IMAGE_LIMITS).toEqual({
      background: FRAME_PICTURE_MAX_BYTES,
      backgroundDark: FRAME_PICTURE_MAX_BYTES,
      bandLogo: FRAME_LOGO_MAX_BYTES,
      bandLogo2: FRAME_LOGO_MAX_BYTES,
      footerLogo: FRAME_LOGO_MAX_BYTES,
    });
  });

  it("refuses pictures that are not whole PNG, JPEG or WebP images of their size, naming each field", () => {
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: png, backgroundDark: jpeg, bandLogo: png, bandLogoName: "Logo" }))).toEqual([]);
    // Declared PNG, but the bytes are a JPEG.
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: `data:image/png;base64,${b64(jpegWhole)}` }))).toEqual(["background:image_type"]);
    // A PNG with something after its end, or cut short; base64 of a wrong length.
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: pngUrl(Buffer.concat([Buffer.from(PNG, "base64"), Buffer.from("<html>")])) }))).toEqual(["background:image_invalid"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { backgroundDark: pngUrl(Buffer.from(PNG, "base64").subarray(0, 40)) }))).toEqual(["backgroundDark:image_invalid"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: "data:image/png;base64,iVBORw0" }))).toEqual(["background:image_invalid"]);
    // The size limits, each at its edge: a background may be larger than a logo.
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES)) }))).toEqual([]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { background: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES + 1)) }))).toEqual(["background:image_size"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { backgroundDark: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES + 1)) }))).toEqual(["backgroundDark:image_size"]);
    const logo = pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES + 1));
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandLogo: pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES)), bandLogoName: "Logo" }))).toEqual([]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandLogo: logo, bandLogoName: "Logo" }))).toEqual(["bandLogo:image_size"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandLogo2: logo, bandLogo2Name: "Logo" }))).toEqual(["bandLogo2:image_size"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { footerLogo: logo, footerLogoName: "Logo" }))).toEqual(["footerLogo:image_size"]);
  });

  it("refuses a band colour white text cannot be read on, and a logo left without its name; all faults at once", () => {
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandColor: "#7fdbff" }))).toEqual(["bandColor:band_contrast"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandColor: "#777777" }))).toEqual(["bandColor:band_contrast"]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandColor: "#767676" }))).toEqual([]);
    // A logo needs its name, in the change or already stored; a name alone is fine.
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandLogo: png }))).toEqual(["bandLogoName:logo_name"]);
    expect(faults(() => checkFramePatch({ ...EMPTY_FRAME, footerLogoName: "Example" }, { footerLogo: png }))).toEqual([]);
    expect(faults(() => checkFramePatch({ ...EMPTY_FRAME, bandLogo2: png, bandLogo2Name: "Example" }, { bandLogo2Name: null }))).toEqual(["bandLogo2Name:logo_name"]);
    expect(faults(() => checkFramePatch({ ...EMPTY_FRAME, bandLogo2: png, bandLogo2Name: "Example" }, { bandLogo2: null, bandLogo2Name: null }))).toEqual([]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandLogo2Name: "Example" }))).toEqual([]);
    expect(faults(() => checkFramePatch(EMPTY_FRAME, { bandColor: "#ffffff", footerLogo: pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES + 1)), bandLogo: png }))).toEqual([
      "footerLogo:image_size",
      "bandColor:band_contrast",
      "bandLogoName:logo_name",
      "footerLogoName:logo_name",
    ]);
  });

  it("reads a stored frame field by field, leaving out what no longer passes the checks", () => {
    expect(toFrame(null)).toEqual(EMPTY_FRAME);
    expect(toFrame("not an object")).toEqual(EMPTY_FRAME);
    expect(toFrame({ enabled: "yes", backgroundWidth: 5000, footerText: "x".repeat(121), bandColor: "teal" })).toEqual(EMPTY_FRAME);
    const kept = { enabled: true, bandColor: "#0A6A71", background: png, backgroundWidth: 2240, bandLogo: png2, bandLogoName: "Example", footerText: "A project of" };
    expect(toFrame(kept)).toEqual({ ...EMPTY_FRAME, ...kept, bandColor: "#0a6a71" });
    // A picture whose bytes are not an image, a logo without its name, a colour too light for white text.
    expect(toFrame({ ...kept, background: "data:image/png;base64,AAAA", bandLogoName: null, bandColor: "#ffffff" })).toEqual({
      ...EMPTY_FRAME,
      enabled: true,
      backgroundWidth: 2240,
      footerText: "A project of",
    });
    // A picture over its slot's limit (a background's size in a logo's place).
    expect(toFrame({ footerLogo: pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES + 1)), footerLogoName: "Example" }).footerLogo).toBeNull();
  });
});

describe.skipIf(!DB)("the consoles' frame (postgres)", () => {
  let sql: Sql;
  const PLATFORM = "platform-token-0123456789-abcdefghijklmnop";
  const built: Services[] = [];
  let app: ReturnType<typeof createApp>;
  let platformApp: ReturnType<typeof createApp>;
  let pages: ReturnType<typeof createApp>;
  let adminKey: string;
  const tokens: Record<string, string> = {};

  const call = async (a: ReturnType<typeof createApp>, token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await a.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    const json = r.headers.get("content-type")?.includes("json");
    return { status: r.status, body: json && bytes.length ? JSON.parse(bytes.toString("utf8")) : bytes, headers: r.headers };
  };
  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await call(app, adminKey, method, `/v1/admin${path}`, body);
    expect(r.status, JSON.stringify(r.body).slice(0, 500)).toBe(status);
    return r.body;
  };
  /** A change the admin API refuses, with each field at fault as `path:reason`; the stored frame stays as it was. */
  const refused = async (body: unknown) => {
    const before = (await admin("GET", "/settings/console-frame")).frame;
    const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/console-frame", body);
    expect(r.status, JSON.stringify(body).slice(0, 200)).toBe(400);
    expect((await admin("GET", "/settings/console-frame")).frame).toEqual(before);
    return (r.body.error.details as { path: string; reason?: string }[]).map((d) => `${d.path}:${d.reason ?? "no reason"}`);
  };
  const me = async (key = adminKey) => (await call(app, key, "GET", "/v1/admin/me")).body.brand;
  const picture = (path: string, headers: Record<string, string> = {}) => call(app, null, "GET", path, undefined, headers);
  const services = (extra: Record<string, string> = {}) => {
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", ...extra });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    built.push(s);
    return createApp(s);
  };
  const EMPTY = {
    enabled: false, bandColor: null, background: null, backgroundDark: null, backgroundWidth: null, bandLogo: null, bandLogoName: null,
    bandLogo2: null, bandLogo2Name: null, footerText: null, footerLogo: null, footerLogoName: null,
  };
  const URL_OF = (slot: string) => new RegExp(`^/auth/frame/${slot}\\?v=[A-Za-z0-9_-]{16}$`);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    forgetConsoleFrame();
    app = services();
    platformApp = services({ PLATFORM_ADMIN_TOKEN: PLATFORM });
    pages = services({ SERVE_CONSOLE: "true" });
    const tenantId = await createTenant(sql, "Example");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    for (const role of ["owner", "admin", "editor", "analyst", "agent", "viewer"] as Role[]) {
      const user = await createUser(sql, tenantId, { email: `${role}@example.org`, name: `${role} user`, role });
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    if (!sql) return;
    forgetConsoleFrame();
    for (const s of built) await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("starts off, with nothing set: no frame in the consoles, none on the sign-in page", async () => {
    expect(await admin("GET", "/settings/console-frame")).toEqual({
      frame: EMPTY,
      editable: true,
      updatedAt: null,
      updatedBy: null,
      limits: { picture: FRAME_PICTURE_MAX_BYTES, logo: FRAME_LOGO_MAX_BYTES },
    });
    expect((await me()).frame).toBeNull();
    expect((await call(app, null, "GET", "/auth/brand")).body).not.toHaveProperty("frame");
    for (const slot of ["background", "background-dark", "band-logo", "band-logo-2", "footer-logo"]) expect((await picture(`/auth/frame/${slot}`)).status, slot).toBe(404);
  });

  it("saves a frame, gives its pictures as addresses on this server, and shows it in the consoles (not on the sign-in page)", async () => {
    const saved = await admin("PATCH", "/settings/console-frame", {
      enabled: true,
      bandColor: " #0A6A71 ",
      background: png,
      backgroundWidth: 2240,
      bandLogo: png2,
      bandLogoName: "Example",
      footerText: "A project of",
      footerLogo: jpeg,
      footerLogoName: "Example",
    });
    expect(saved).toMatchObject({ editable: true, updatedBy: "test", frame: { enabled: true, bandColor: "#0a6a71", backgroundWidth: 2240, bandLogoName: "Example", backgroundDark: null, bandLogo2: null } });
    expect(saved.updatedAt).toEqual(expect.any(String));
    expect(saved.frame.background).toMatch(URL_OF("background"));
    expect(saved.frame.bandLogo).toMatch(URL_OF("band-logo"));
    expect(saved.frame.footerLogo).toMatch(URL_OF("footer-logo"));
    expect(saved.frame.background).not.toBe(saved.frame.bandLogo.replace("band-logo", "background"));
    // Never the picture itself in the settings or the consoles' brand: only its address.
    expect(JSON.stringify(saved)).not.toContain("data:image");

    const brand = await me();
    expect(brand.frame).toEqual({ ...saved.frame, legalName: null });
    expect(JSON.stringify(brand)).not.toContain("data:image");
    // The vendor's legal name comes with it, for the footer.
    await admin("PATCH", "/settings/vendor", { legalName: "Example S.r.l." });
    expect((await me()).frame.legalName).toBe("Example S.r.l.");
    // The sign-in page never shows the frame.
    const signIn = await call(app, null, "GET", "/auth/brand");
    expect(signIn.status).toBe(200);
    expect(signIn.body).not.toHaveProperty("frame");
    expect(JSON.stringify(signIn.body)).not.toContain("/auth/frame/");
    // The admin route's change is in the audit log, pictures shortened.
    const [entry] = (await admin("GET", "/audit-log?action=console-frame.update")).items;
    expect(entry).toMatchObject({ route: "/v1/admin/settings/console-frame", changes: { bandLogoName: "Example", enabled: true } });
    expect(JSON.stringify(entry.changes).length).toBeLessThan(16 * 1024);
  });

  it("serves each picture with its type, a cache time, an ETag and a 304, and nothing for an unknown address", async () => {
    const { frame } = await admin("GET", "/settings/console-frame");
    const r = await picture(frame.background);
    expect(r.status).toBe(200);
    expect(r.body).toEqual(Buffer.from(PNG, "base64"));
    const hash = new URL(frame.background, "http://x").searchParams.get("v");
    expect(Object.fromEntries(["content-type", "cache-control", "etag", "x-content-type-options", "content-security-policy", "cross-origin-resource-policy", "content-length"].map((h) => [h, r.headers.get(h)]))).toEqual({
      "content-type": "image/png",
      "cache-control": "public, max-age=300",
      etag: `"${hash}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
      "content-length": String(Buffer.from(PNG, "base64").length),
    });
    const again = await picture(frame.background, { "if-none-match": `"${hash}"` });
    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
    expect((await picture(frame.background, { "if-none-match": '"other"' })).status).toBe(200);

    const footer = await picture(frame.footerLogo);
    expect(footer.headers.get("content-type")).toBe("image/jpeg");
    expect(footer.body).toEqual(Buffer.from(jpegWhole));
    expect((await picture(frame.bandLogo)).body).toEqual(Buffer.from(png2.split(",")[1]!, "base64"));
    // The address without its version serves the same; one without a picture, or not a slot's, does not.
    expect((await picture("/auth/frame/background")).status).toBe(200);
    for (const path of ["/auth/frame/background-dark", "/auth/frame/band-logo-2", "/auth/frame/backgroundDark", "/auth/frame/logo", "/auth/frame/..%2Fbrand"]) {
      expect((await picture(path)).status, path).toBe(404);
    }
  });

  it("keeps and serves its pictures without what they say besides the picture: EXIF, XMP, comments, PNG text", async () => {
    const has = (b: Buffer, text: string) => b.includes(Buffer.from(text, "latin1"));
    // A phone photo's EXIF (its GPS position), a comment, and the picture.
    const exif = segment(0xe1, [...latin("Exif\0\0MM\0*"), 0, 0, 0, 8, 0, 0, ...latin("GPSPOS")]);
    const photo = jpegOf(exif, segment(0xfe, latin("Mario Rossi")));
    // PNG text, EXIF and time chunks.
    const text = pngPixel([1, 2, 3, 255], pngChunk("tEXt", Buffer.from("Author\0Mario Rossi", "latin1")), pngChunk("eXIf", Buffer.from("MM\0*GPSPOS", "latin1")), pngChunk("tIME", Buffer.from([7, 234, 12, 21, 10, 0, 0])));
    // A WebP with its EXIF and XMP, flagged in VP8X.
    const webpChunk = (type: string, data: number[]) => {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(data.length, 0);
      return [...latin(type), ...size, ...data, ...(data.length & 1 ? [0] : [])];
    };
    const body = [...latin("WEBP"), ...webpChunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...webpChunk("VP8L", [0x2f, 0, 0, 0, 0, 0]), ...webpChunk("EXIF", latin("MM\0*GPSPOS")), ...webpChunk("XMP ", latin("<x:xmpmeta/>"))];
    const riff = Buffer.alloc(8);
    riff.write("RIFF", 0, "latin1");
    riff.writeUInt32LE(body.length, 4);
    const webp = Buffer.concat([riff, Buffer.from(body)]);
    // What each one carries before it is sent.
    expect(["GPSPOS", "Mario Rossi", "Exif"].every((t) => has(photo, t))).toBe(true);
    expect(["GPSPOS", "Mario Rossi", "tIME"].every((t) => has(text, t))).toBe(true);
    expect(["GPSPOS", "xmpmeta"].every((t) => has(webp, t))).toBe(true);

    const saved = await admin("PATCH", "/settings/console-frame", {
      footerLogo: `data:image/jpeg;base64,${b64(photo)}`,
      bandLogo2: pngUrl(text),
      bandLogo2Name: "Example",
      backgroundDark: `data:image/webp;base64,${b64(webp)}`,
    });
    const served = {
      jpeg: (await picture(saved.frame.footerLogo)).body as Buffer,
      png: (await picture(saved.frame.bandLogo2)).body as Buffer,
      webp: (await picture(saved.frame.backgroundDark)).body as Buffer,
    };
    for (const [kind, b] of Object.entries(served)) {
      for (const t of ["GPSPOS", "Mario Rossi", "xmpmeta", "tIME", "Exif", "EXIF"]) expect(has(b, t), `${kind}: ${t}`).toBe(false);
    }
    // Still the same pictures: the JPEG as it was without its EXIF and comment, the PNG's pixels, the WebP's flags cleared.
    expect(served.jpeg).toEqual(jpegOf());
    expect(served.png).toEqual(pngPixel([1, 2, 3, 255]));
    expect(served.webp.readUInt32LE(4) + 8).toBe(served.webp.length);
    expect(served.webp[20]! & 0x0c).toBe(0);
    // In the database too: what is served is what is kept.
    const [row] = await sql<{ value: Record<string, string> }[]>`SELECT value FROM instance_settings WHERE key = 'console-frame'`;
    expect(row!.value.footerLogo).toBe(`data:image/jpeg;base64,${b64(jpegOf())}`);
    await admin("PATCH", "/settings/console-frame", { footerLogo: jpeg, bandLogo2: null, bandLogo2Name: null, backgroundDark: null });
  });

  it("refuses pictures, colours and texts that do not pass, with the reason, and keeps the frame as it was", async () => {
    expect(await refused({ background: "data:image/svg+xml;base64,PHN2Zy8+" })).toEqual(["background:image_type"]);
    expect(await refused({ background: "https://example.org/a.png" })).toEqual(["background:image_type"]);
    expect(await refused({ background: "/auth/frame/background" })).toEqual(["background:image_type"]);
    expect(await refused({ bandLogo: `data:image/png;base64,${b64(jpegWhole)}` })).toEqual(["bandLogo:image_type"]);
    expect(await refused({ background: pngUrl(Buffer.concat([Buffer.from(PNG, "base64"), Buffer.from("<html>")])) })).toEqual(["background:image_invalid"]);
    expect(await refused({ backgroundDark: "data:image/png;base64,iVBORw0" })).toEqual(["backgroundDark:image_invalid"]);
    // Just over the size: the bytes are counted.
    expect(await refused({ background: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES + 1)) })).toEqual(["background:image_size"]);
    expect(await refused({ bandLogo: pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES + 1)), bandLogoName: "Example" })).toEqual(["bandLogo:image_size"]);
    // White text on the band.
    expect(await refused({ bandColor: "#7fdbff" })).toEqual(["bandColor:band_contrast"]);
    expect(await refused({ bandColor: "#777777" })).toEqual(["bandColor:band_contrast"]);
    expect((await refused({ bandColor: "teal" })).length).toBe(1);
    // A logo without its name: a new one, or a stored one whose name is cleared.
    expect(await refused({ bandLogo2: png })).toEqual(["bandLogo2Name:logo_name"]);
    expect(await refused({ bandLogoName: null })).toEqual(["bandLogoName:logo_name"]);
    // Width of the picture, and the texts.
    for (const body of [{ backgroundWidth: 39 }, { backgroundWidth: 4001 }, { backgroundWidth: 12.5 }, { backgroundWidth: "2240" }, { footerText: "x".repeat(121) }, { footerText: "" }, { footerText: "  " }, { bandLogoName: "x".repeat(61) }, { enabled: "yes" }]) {
      const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/console-frame", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    // The edges that pass.
    expect((await admin("PATCH", "/settings/console-frame", { backgroundWidth: 40 })).frame.backgroundWidth).toBe(40);
    expect((await admin("PATCH", "/settings/console-frame", { backgroundWidth: 4000 })).frame.backgroundWidth).toBe(4000);
    expect((await admin("PATCH", "/settings/console-frame", { footerText: "x".repeat(120) })).frame.footerText).toHaveLength(120);
    expect((await admin("PATCH", "/settings/console-frame", { bandColor: "#767676" })).frame.bandColor).toBe("#767676");
    expect((await admin("PATCH", "/settings/console-frame", { background: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES)) })).frame.background).toMatch(URL_OF("background"));
    // A line break in a text becomes a space.
    expect((await admin("PATCH", "/settings/console-frame", { footerText: " A project\nof " })).frame.footerText).toBe("A project of");
  });

  it("gives the reason also for faults the schema finds: a picture far over its size (by its length alone), a colour that is not one", async () => {
    expect(await refused({ backgroundDark: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES + 64 * 1024)) })).toEqual(["backgroundDark:image_size"]);
    expect(await refused({ footerLogo: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES)), footerLogoName: "Example" })).toEqual(["footerLogo:image_size"]);
    expect(await refused({ bandColor: "teal" })).toEqual(["bandColor:color"]);
  });

  it("keeps fields left out, clears one with null, stores off as nothing, and serves the pictures while it is off", async () => {
    const before = (await admin("GET", "/settings/console-frame")).frame;
    const cleared = await admin("PATCH", "/settings/console-frame", { background: null, backgroundWidth: null });
    expect(cleared.frame).toEqual({ ...before, background: null, backgroundWidth: null });
    // The picture is gone at once on this instance.
    expect((await picture("/auth/frame/background")).status).toBe(404);

    const off = await admin("PATCH", "/settings/console-frame", { enabled: false });
    expect(off.frame).toEqual({ ...cleared.frame, enabled: false });
    const [row] = await sql<{ value: Record<string, unknown> }[]>`SELECT value FROM instance_settings WHERE key = 'console-frame'`;
    expect(row!.value).not.toHaveProperty("enabled");
    expect(row!.value).not.toHaveProperty("background");
    expect((await me()).frame).toBeNull();
    // For the settings' preview, the pictures stay at their addresses; without the version, or with another, there is
    // none while the frame is off (a frame being prepared is not published).
    expect((await picture(off.frame.bandLogo)).status).toBe(200);
    expect((await picture("/auth/frame/band-logo")).status).toBe(404);
    expect((await picture("/auth/frame/band-logo?v=AAAAAAAAAAAAAAAA")).status).toBe(404);
    // A change of nothing keeps who saved it and when.
    expect((await admin("PATCH", "/settings/console-frame", { enabled: false })).updatedAt).toBe(off.updatedAt);
    await admin("PATCH", "/settings/console-frame", { enabled: true });
    // On again: at its address without the version too.
    expect((await picture("/auth/frame/band-logo")).status).toBe(200);
  });

  it("shows a change in this instance's consoles at once, and other instances' within ten seconds", async () => {
    // Read (and kept) by a console, then changed here: the next read has it.
    expect((await me()).frame.footerText).toBe("A project of");
    await admin("PATCH", "/settings/console-frame", { footerText: "Changed here" });
    expect((await me()).frame.footerText).toBe("Changed here");

    // Changed by another instance (straight in the database): this one keeps its copy for ten seconds.
    forgetConsoleFrame();
    const t = Date.now();
    expect((await cachedConsoleFrame(sql, t)).frame.footerText).toBe("Changed here");
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ footerText: "Changed elsewhere" })} WHERE key = 'console-frame'`;
    expect((await cachedConsoleFrame(sql, t + 9_999)).frame.footerText).toBe("Changed here");
    expect((await cachedConsoleFrame(sql, t + 10_000)).frame.footerText).toBe("Changed elsewhere");
    // A clock that went back reads again.
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ footerText: "A project of" })} WHERE key = 'console-frame'`;
    expect((await cachedConsoleFrame(sql, t)).frame.footerText).toBe("A project of");
    forgetConsoleFrame();
  });

  it("reads a stored frame that no longer passes the checks without the fields at fault", async () => {
    const before = (await admin("GET", "/settings/console-frame")).frame;
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ bandColor: "#ffffff", backgroundDark: "data:image/png;base64,AAAA", bandLogo2: png, footerText: "x".repeat(300) })} WHERE key = 'console-frame'`;
    forgetConsoleFrame();
    expect((await admin("GET", "/settings/console-frame")).frame).toEqual({ ...before, bandColor: null, backgroundDark: null, bandLogo2: null, footerText: null });
    expect((await me()).frame).toMatchObject({ bandColor: null, backgroundDark: null, bandLogo2: null, footerText: null, enabled: true });
    for (const slot of ["background-dark", "band-logo-2"]) expect((await picture(`/auth/frame/${slot}`)).status, slot).toBe(404);
    await admin("PATCH", "/settings/console-frame", { bandColor: null, backgroundDark: null, bandLogo2: null, footerText: "A project of" });
  });

  it("serves the frame's stylesheet beside the classic console", async () => {
    const r = await pages.request("/admin/frame.css");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/css/);
    expect(await r.text()).toContain("data-console-frame");
  });

  it("lets owners and admins read and change it, no other role", async () => {
    for (const role of ["owner", "admin"]) {
      expect((await call(app, tokens[role]!, "GET", "/v1/admin/settings/console-frame")).status).toBe(200);
      expect((await call(app, tokens[role]!, "PATCH", "/v1/admin/settings/console-frame", { footerText: `By ${role}` })).status).toBe(200);
    }
    for (const role of ["editor", "analyst", "agent", "viewer"]) {
      const read = await call(app, tokens[role]!, "GET", "/v1/admin/settings/console-frame");
      expect(read.status, role).toBe(403);
      expect(read.body.error.details).toMatchObject({ permission: "security:manage" });
      expect((await call(app, tokens[role]!, "PATCH", "/v1/admin/settings/console-frame", { enabled: false })).status, role).toBe(403);
      // Every signed-in person's console shows it.
      expect((await call(app, tokens[role]!, "GET", "/v1/admin/me")).body.brand.frame).toMatchObject({ enabled: true, footerText: "By admin" });
    }
    expect((await admin("GET", "/settings/console-frame")).updatedBy).toBe("admin user");
    await admin("PATCH", "/settings/console-frame", { footerText: "A project of" });
  });

  it("leaves it to the platform operator when the platform API is on, in every tenant's audit log", async () => {
    const r = await call(platformApp, adminKey, "PATCH", "/v1/admin/settings/console-frame", { footerText: "Tenant" });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "platform_operator" });
    expect((await call(platformApp, adminKey, "GET", "/v1/admin/settings/console-frame")).body.editable).toBe(false);

    expect((await call(platformApp, PLATFORM, "GET", "/v1/platform/console-frame")).body).toMatchObject({ editable: true, frame: { enabled: true, footerText: "A project of" } });
    // Two backgrounds at their largest, as the operator uploads them: about 1.4 MB of JSON, over the platform API's usual 64 KB.
    const big = { backgroundDark: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES)), background: pngUrl(pngOfSize(FRAME_PICTURE_MAX_BYTES - 1)), bandLogo2: pngUrl(pngOfSize(FRAME_LOGO_MAX_BYTES)), bandLogo2Name: "Example" };
    expect(JSON.stringify(big).length).toBeGreaterThan(1.4 * 1024 * 1024);
    const saved = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", big);
    expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(200);
    expect(saved.body).toMatchObject({ updatedBy: "platform operator", frame: { bandLogo2Name: "Example" } });
    expect(saved.body.frame.backgroundDark).toMatch(URL_OF("background-dark"));
    expect((await picture(saved.body.frame.backgroundDark)).body.length).toBe(FRAME_PICTURE_MAX_BYTES);
    // The same checks there.
    const bad = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandColor: "#ffff00" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain("band_contrast");
    // Only that route takes a large body: another platform route still refuses one, and that one refuses over 2 MB.
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-theme", { name: "x".repeat(1.5 * 1024 * 1024) })).status).toBe(413);
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { footerText: "x".repeat(2.1 * 1024 * 1024) })).status).toBe(413);

    const audit = async () => (await call(platformApp, adminKey, "GET", "/v1/admin/audit-log?action=console-frame.update")).body.items;
    const [entry] = await audit();
    expect(entry).toMatchObject({ actor: { type: "system", name: "platform operator" }, route: "/v1/platform/console-frame", changes: { bandLogo2Name: "Example" } });
    // The pictures are shortened in the log.
    expect(JSON.stringify(entry.changes).length).toBeLessThan(16 * 1024);
    // A change of nothing keeps who saved it and when, and records nothing.
    const count = (await audit()).length;
    const same = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo2Name: "Example" });
    expect(same.body.updatedAt).toBe(saved.body.updatedAt);
    expect((await audit()).length).toBe(count);
    expect((await call(platformApp, "wrong-token", "PATCH", "/v1/platform/console-frame", { enabled: false })).status).toBe(401);
    // Without the platform API the routes do not exist.
    expect((await call(app, PLATFORM, "GET", "/v1/platform/console-frame")).status).toBe(404);
    await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { backgroundDark: null, bandLogo2: null, bandLogo2Name: null, background: png });
  });

  it("shows only the installation's frame or the organization's own, never one whose saver was deleted", () => {
    const at = new Date();
    expect(frameShownTo({ updatedAt: null, updatedBy: null, updatedByTenant: null }, "t1")).toBe(true);
    expect(frameShownTo({ updatedAt: at, updatedBy: "platform operator", updatedByTenant: null }, "t1")).toBe(true);
    expect(frameShownTo({ updatedAt: at, updatedBy: "Ada", updatedByTenant: "t1" }, "t1")).toBe(true);
    expect(frameShownTo({ updatedAt: at, updatedBy: "Ada", updatedByTenant: "t1" }, "t2")).toBe(false);
    // Deleting a tenant keeps its save without an author: the organization left alone does not get its marks.
    expect(frameShownTo({ updatedAt: at, updatedBy: null, updatedByTenant: null }, "t2")).toBe(false);
  });

  it("is the operator's once the installation has a second organization, and shows in another organization's console only once the operator saved it", async () => {
    // Saved by the only organization: its own frame, with its marks.
    expect((await admin("PATCH", "/settings/console-frame", { footerText: "A project of the first", bandLogo: png, bandLogoName: "First mark" })).updatedBy).toBe("test");
    const other = await createTenant(sql, "Second Example");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "test", k.hash, k.prefix);
    const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/console-frame", { footerText: "Mine" });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "shared_installation" });
    expect((await call(app, adminKey, "GET", "/v1/admin/settings/console-frame")).body.editable).toBe(false);
    expect((await admin("GET", "/settings/console-frame")).frame.footerText).toBe("A project of the first");
    // The first organization's console keeps it; the second's never shows the first's logos, their names or its footer.
    expect((await me(adminKey)).frame).toMatchObject({ enabled: true, footerText: "A project of the first" });
    expect((await me(k.key)).frame).toBeNull();
    // Nor do its Settings: not the texts, nor the pictures' addresses (which serve them while the frame is off).
    const seen = (await call(app, k.key, "GET", "/v1/admin/settings/console-frame")).body;
    expect(seen).toMatchObject({ frame: EMPTY_FRAME, updatedAt: null, updatedBy: null, editable: false });
    expect(JSON.stringify(seen)).not.toMatch(/First mark|A project of the first|\/auth\/frame/);
    // The operator changing only the band's colour takes the frame over: the first organization's marks and footer go.
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandColor: "#0a3d62" })).body.frame).toMatchObject({ enabled: true, bandColor: "#0a3d62", bandLogo: null, bandLogoName: null, footerText: null });
    for (const key of [adminKey, k.key]) expect((await me(key)).frame).toMatchObject({ enabled: true, bandColor: "#0a3d62", bandLogo: null, bandLogoName: null, footerText: null });
    // The installation's frame, saved by the operator: both organizations' consoles carry it.
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { footerText: "Both" })).status).toBe(200);
    expect((await me(adminKey)).frame.footerText).toBe("Both");
    expect((await me(k.key)).frame.footerText).toBe("Both");
    // The operator's change is in each organization's audit log.
    const entries = await call(platformApp, k.key, "GET", "/v1/admin/audit-log?action=console-frame.update");
    expect(entries.body.items[0]).toMatchObject({ route: "/v1/platform/console-frame", changes: { footerText: "Both" } });
  });

  it("drops what a deleted organization put in the frame, and never hands such a frame on to other consoles when the operator changes it", async () => {
    const before = (await call(platformApp, PLATFORM, "GET", "/v1/platform/console-frame")).body.frame;
    const theirs = { enabled: true, bandLogo: png, bandLogoName: "Closed mark", footerText: "A project of the closed one", footerLogo: png, footerLogoName: "Closed footer" };
    const gone = { bandLogo: null, bandLogoName: null, footerText: null, footerLogo: null, footerLogoName: null };
    const savedBy = async (tenant: string | null, by: string | null) => {
      expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", theirs)).status).toBe(200);
      await sql`UPDATE instance_settings SET updated_by_tenant = ${tenant}, updated_by = ${by} WHERE key = 'console-frame'`;
      forgetConsoleFrame();
    };
    // An organization's frame (saved while it was the only one); the organization is then deleted: what it put in goes too.
    const closed = await createTenant(sql, "Closed Example");
    await savedBy(closed, "owner user");
    expect((await picture("/auth/frame/band-logo")).status).toBe(200);
    expect((await call(platformApp, PLATFORM, "PATCH", `/v1/platform/tenants/${closed}`, { status: "suspended" })).status).toBe(200);
    expect(await deleteTenant(sql, closed)).toBe("deleted"); // as its scheduled deletion does once due
    expect((await call(platformApp, PLATFORM, "GET", "/v1/platform/console-frame")).body).toMatchObject({ frame: { enabled: true, ...gone }, updatedBy: null });
    for (const slot of ["band-logo", "footer-logo"]) expect((await picture(`/auth/frame/${slot}`)).status, slot).toBe(404);
    expect((await me(adminKey)).frame).toBeNull();
    // One deleted before 1.0.55 still holds them, without an author: the operator changing only the band's colour takes
    // it over without them, and its audit entry says what went.
    await savedBy(null, null);
    const taken = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandColor: "#0a3d62" });
    expect(taken.body.frame).toMatchObject({ enabled: true, bandColor: "#0a3d62", ...gone });
    expect((await me(adminKey)).frame).toMatchObject({ enabled: true, bandColor: "#0a3d62", ...gone });
    const entries = await call(platformApp, adminKey, "GET", "/v1/admin/audit-log?action=console-frame.update");
    expect(entries.body.items[0]).toMatchObject({ route: "/v1/platform/console-frame", changes: { bandColor: "#0a3d62", ...gone } });
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { enabled: before.enabled, bandColor: before.bandColor, footerText: before.footerText })).status).toBe(200);
  });

  it("keeps the operator's frame when an organization is deleted, and records its pictures in the audit log by type and size only", async () => {
    const before = (await call(platformApp, PLATFORM, "GET", "/v1/platform/console-frame")).body.frame;
    const mine = { enabled: true, bandLogo: png, bandLogoName: "Installation mark", footerText: "The installation's footer" };
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", mine)).status).toBe(200);
    // The entry names the picture's type and size, nothing of its bytes.
    const entry = (await call(platformApp, adminKey, "GET", "/v1/admin/audit-log?action=console-frame.update")).body.items[0];
    expect(entry.changes).toMatchObject({ bandLogoName: "Installation mark", bandLogo: expect.stringMatching(/^data:image\/png;base64,… \(\d+ bytes\)$/) });
    expect(JSON.stringify(entry)).not.toContain(png.slice(png.indexOf(",") + 1, png.indexOf(",") + 24));
    // Another organization is deleted: the operator's frame stays as it is.
    const other = await createTenant(sql, "Another Closed Example");
    expect((await call(platformApp, PLATFORM, "PATCH", `/v1/platform/tenants/${other}`, { status: "suspended" })).status).toBe(200);
    expect(await deleteTenant(sql, other)).toBe("deleted"); // as its scheduled deletion does once due
    const kept = (await call(platformApp, PLATFORM, "GET", "/v1/platform/console-frame")).body;
    expect(kept).toMatchObject({ frame: { enabled: true, bandLogoName: "Installation mark", footerText: "The installation's footer" }, updatedBy: "platform operator" });
    expect(kept.frame.bandLogo).toMatch(URL_OF("band-logo"));
    expect((await picture("/auth/frame/band-logo")).status).toBe(200);
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo: null, bandLogoName: null, footerText: before.footerText })).status).toBe(200);
  });

  it("serves the version a picture's address names, also when another instance changed it, and never keeps another version under it", async () => {
    const bytes2 = Buffer.from(png2.slice(png2.indexOf(",") + 1), "base64");
    const hash2 = createHash("sha256").update(bytes2).digest("base64url").slice(0, 16);
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo: png, bandLogoName: "Example" })).status).toBe(200);
    // This instance read the frame five seconds ago (its copy is kept for ten); then another instance saves a new logo.
    forgetConsoleFrame();
    const old = (await cachedConsoleFrame(sql, Date.now() - 5_000)).frame.bandLogo!;
    expect(old).not.toContain(hash2);
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ bandLogo: png2 })} WHERE key = 'console-frame'`;
    // The new address, from the other instance's page: the new logo, cacheable.
    const fresh = await picture(`/auth/frame/band-logo?v=${hash2}`);
    expect(fresh.status).toBe(200);
    expect(Buffer.compare(fresh.body as Buffer, bytes2)).toBe(0);
    expect(fresh.headers.get("cache-control")).toBe("public, max-age=300");
    // An address of another version gets the picture there is, never kept under that address.
    const stale = await picture(old);
    expect(stale.status).toBe(200);
    expect(Buffer.compare(stale.body as Buffer, bytes2)).toBe(0);
    expect(stale.headers.get("cache-control")).toBe("no-store");
    // An address without a version is served as before.
    expect((await picture("/auth/frame/band-logo")).headers.get("cache-control")).toBe("public, max-age=300");
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo: null, bandLogoName: null })).status).toBe(200);
  });

  it("takes changes one at a time: two at once never leave a logo without its name", async () => {
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo2: null, bandLogo2Name: "Example" })).status).toBe(200);
    // The setting's row held elsewhere, so both requests have read and checked the frame before either can write: the
    // worst timing two people saving at once can have. One adds the logo (its name is there), the other clears the name
    // (there is no logo).
    const hold = createSql(DB!, 1);
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const held = hold.begin(async (tx) => {
      await tx`SELECT 1 FROM instance_settings WHERE key = 'console-frame' FOR UPDATE`;
      locked();
      await new Promise<void>((r) => (release = r));
    });
    await isLocked;
    const add = call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo2: png });
    const clear = call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo2Name: null });
    const waiting = async () =>
      (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n;
    await expect.poll(waiting, { timeout: 10_000 }).toBe(2);
    release();
    await held;
    await hold.end({ timeout: 5 });
    const statuses = (await Promise.all([add, clear])).map((r) => r.status).sort();
    // The second one is checked against what the first saved: refused for the name.
    expect(statuses).toEqual([200, 400]);
    const [row] = await sql<{ logo: string | null; name: string | null }[]>`
      SELECT value->>'bandLogo2' AS logo, value->>'bandLogo2Name' AS name FROM instance_settings WHERE key = 'console-frame'`;
    expect(Boolean(row!.logo) && !row!.name).toBe(false);
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-frame", { bandLogo2: null, bandLogo2Name: null })).status).toBe(200);
  });

  it("changes a setting of every tenant together with each tenant's audit entry, or not at all", async () => {
    const tenants = (await sql<{ id: string }[]>`SELECT id FROM tenants ORDER BY id`).map((t) => t.id);
    expect(tenants.length).toBeGreaterThan(1);
    const count = async (action: string) => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE action = ${action}`)[0]!.n;
    const cases: [string, Record<string, unknown>, string, (b: Record<string, any>) => unknown][] = [
      ["/v1/platform/console-frame", { footerText: "Together" }, "console-frame.update", (b) => b.frame.footerText],
      ["/v1/platform/vendor", { legalName: "Together Example" }, "vendor.update", (b) => b.vendor.legalName],
      ["/v1/platform/sign-in-page", { title: "Together" }, "sign-in-page.update", (b) => b.page.title],
      ["/v1/platform/console-theme", { name: "institutional" }, "console-theme.update", (b) => b.name],
    ];
    // The last tenant's audit log refuses the entry: a database error halfway through the tenants.
    await sql.unsafe(
      `CREATE OR REPLACE FUNCTION refuse_audit_for_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.tenant_id = '${tenants.at(-1)}' THEN RAISE EXCEPTION 'refused for the test'; END IF; RETURN NEW; END $$`,
    );
    await sql.unsafe("CREATE TRIGGER refuse_audit_for_test BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_audit_for_test()");
    try {
      for (const [path, body, action, value] of cases) {
        const before = value((await call(platformApp, PLATFORM, "GET", path)).body);
        const entries = await count(action);
        expect((await call(platformApp, PLATFORM, "PATCH", path, body)).status, path).toBe(500);
        // Nothing changed and nothing recorded, in any tenant.
        expect(value((await call(platformApp, PLATFORM, "GET", path)).body), path).toEqual(before);
        expect(await count(action), path).toBe(entries);
      }
      expect((await me(adminKey)).frame.footerText).not.toBe("Together");
    } finally {
      await sql.unsafe("DROP TRIGGER refuse_audit_for_test ON audit_log; DROP FUNCTION refuse_audit_for_test()");
    }
    // The same request sent again: the change, and its entry in every tenant's log.
    for (const [path, body, action, value] of cases) {
      const entries = await count(action);
      const r = await call(platformApp, PLATFORM, "PATCH", path, body);
      expect(r.status, path).toBe(200);
      expect(value(r.body), path).toEqual(Object.values(body)[0]);
      expect(await count(action), path).toBe(entries + tenants.length);
    }
    expect((await me(adminKey)).frame.footerText).toBe("Together");
    for (const [path, body] of cases) await call(platformApp, PLATFORM, "PATCH", path, Object.fromEntries(Object.keys(body).map((k) => [k, null])));
  });
});
