/**
 * The consoles on a phone's Home screen (1.0.60, src/http/consoleApp.ts): the manifests and the icons a browser asks for
 * without signing in, whose name and picture they carry, and the drawing of a logo as a square icon (lib/squareIcon.ts).
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { consoleAppRoutes } from "../src/http/consoleApp.js";
import type { AppEnv } from "../src/http/env.js";
import { readPng, squareIcon } from "../src/lib/squareIcon.js";

const part = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
/** A PNG of `rows` as they are written in the file: each its filter and its bytes. */
function png(width: number, rows: number[][], { depth = 8, kind = 6, interlaced = 0, extra = [] as Buffer[] } = {}): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(rows.length, 4);
  head.set([depth, kind, 0, 0, interlaced], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), ...extra, part("IDAT", deflateSync(Buffer.from(rows.flat()))), part("IEND", Buffer.alloc(0))]);
}
const RED = [200, 0, 0, 255];
const BLUE = [0, 0, 200, 255];
const plain = (colour: number[], width: number, height: number) => png(width, Array.from({ length: height }, () => [0, ...Array.from({ length: width }, () => colour).flat()]));
const at = (icon: Buffer, x: number, y: number) => {
  const p = readPng(icon)!;
  return [...p.rgba.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
};
const WHITE = [255, 255, 255, 255];

describe("reading a PNG", () => {
  it("undoes each filter", () => {
    // Four pixels a line, one step up each time, written with each of the five filters.
    const line = (y: number) => [0, 1, 2, 3].flatMap((x) => [10 * x + y, 20 * x, 7 * y, 255]);
    const filtered = [0, 1, 2, 3, 4].map((filter, y) => {
      const [now, up] = [line(y), y ? line(y - 1) : Array(16).fill(0)];
      const near = (i: number) => {
        const [a, b, c] = [i >= 4 ? now[i - 4]! : 0, up[i]!, i >= 4 ? up[i - 4]! : 0];
        if (filter === 0) return 0;
        if (filter === 1) return a;
        if (filter === 2) return b;
        if (filter === 3) return (a + b) >> 1;
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      };
      return [filter, ...now.map((v, i) => (v - near(i)) & 255)];
    });
    expect([...readPng(png(4, filtered))!.rgba]).toEqual([0, 1, 2, 3, 4].flatMap(line));
  });

  it("reads grey, palette, one clear colour and less than a byte a pixel", () => {
    expect([...readPng(png(2, [[0, 0, 90]], { kind: 0 }))!.rgba]).toEqual([0, 0, 0, 255, 90, 90, 90, 255]);
    // Eight pixels in a byte: black and white.
    expect([...readPng(png(4, [[0, 0b01010000]], { kind: 0, depth: 1 }))!.rgba].filter((_, i) => i % 4 === 0)).toEqual([0, 255, 0, 255]);
    const palette = [part("PLTE", Buffer.from([1, 2, 3, 4, 5, 6])), part("tRNS", Buffer.from([0]))];
    expect([...readPng(png(2, [[0, 0b00010000]], { kind: 3, depth: 4, extra: palette }))!.rgba]).toEqual([4, 5, 6, 255, 1, 2, 3, 0]);
    const clear = [part("tRNS", Buffer.from([0, 9, 0, 9, 0, 9]))];
    expect([...readPng(png(2, [[0, 9, 9, 9, 9, 9, 8]], { kind: 2, extra: clear }))!.rgba]).toEqual([9, 9, 9, 0, 9, 9, 8, 255]);
  });

  it("gives up on what it does not read: another picture, an interlaced one, one cut short, one too large, a colour that is not there", () => {
    expect(squareIcon(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 180)).toBeNull();
    expect(squareIcon(Buffer.alloc(0), 180)).toBeNull();
    expect(squareIcon(png(1, [[0, ...RED]], { interlaced: 1 }), 180)).toBeNull();
    const whole = plain(RED, 40, 40);
    expect(squareIcon(whole.subarray(0, whole.length - 30), 180)).toBeNull();
    // Says 3000 x 3000, whatever it holds: refused before anything is unpacked.
    const large = Buffer.from(whole);
    large.writeUInt32BE(3000, 16);
    large.writeUInt32BE(3000, 20);
    expect(squareIcon(large, 180)).toBeNull();
    expect(squareIcon(png(1, [[0, 7]], { kind: 3, extra: [part("PLTE", Buffer.from([1, 2, 3]))] }), 180)).toBeNull();
  });
});

describe("a logo as an icon", () => {
  it("is a square of the size asked, white around a picture that keeps its shape", () => {
    const icon = squareIcon(plain(RED, 40, 10), 180)!;
    const p = readPng(icon)!;
    expect([p.width, p.height]).toEqual([180, 180]);
    expect(at(icon, 90, 90)).toEqual(RED);
    // 84 % of the side across, a quarter of that down.
    expect(at(icon, 16, 90)).toEqual(RED);
    expect(at(icon, 12, 90)).toEqual(WHITE);
    expect(at(icon, 90, 90 + 17)).toEqual(RED);
    expect(at(icon, 90, 90 + 21)).toEqual(WHITE);
  });

  it("shows white, not black, where the picture is clear", () => {
    expect(at(squareIcon(plain([0, 0, 0, 0], 8, 8), 180)!, 90, 90)).toEqual(WHITE);
  });

  it("keeps the picture whole where a phone cuts a circle", () => {
    const p = readPng(squareIcon(plain(RED, 40, 40), 512, true)!)!;
    let farthest = 0;
    for (let y = 0; y < 512; y++)
      for (let x = 0; x < 512; x++) if (p.rgba[(y * 512 + x) * 4 + 1]! < 250) farthest = Math.max(farthest, Math.hypot(x - 255.5, y - 255.5));
    expect(farthest).toBeGreaterThan(190);
    expect(farthest).toBeLessThanOrEqual(512 * 0.4 + 1);
  });
});

const dir = mkdtempSync(join(tmpdir(), "console-app-"));
mkdirSync(join(dir, "admin"));
writeFileSync(join(dir, "admin", "app-icon.png"), plain(BLUE, 8, 8));
const dataUrl = (bytes: Buffer, type = "image/png") => `data:${type};base64,${bytes.toString("base64")}`;

/** The routes over an installation with these organizations' looks and this sign-in page. */
function appWith({ brands = [{}] as object[], page = {} as object, preview = true } = {}) {
  const state = { brands, page };
  const sql = (async (parts: TemplateStringsArray) => {
    const text = parts.join("?");
    if (text.includes("FROM tenants")) return state.brands.map((console_brand, i) => ({ id: `ten_${i}`, console_brand }));
    if (text.includes("FROM instance_settings")) return [{ value: state.page, updated_at: new Date(), updated_by: null, updated_by_tenant: null }];
    throw new Error(`not expected: ${text}`);
  }) as never;
  const app = new Hono<AppEnv>();
  consoleAppRoutes(app, { cfg: { CONSOLE_PREVIEW: preview, CONSOLE_PREVIEW_PLATFORM: false } as never, sql }, dir);
  const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers });
  return { state, get, manifest: async (path = "/admin/app.webmanifest") => (await get(path)).json() as Promise<any> };
}
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());

describe("the consoles' manifests", () => {
  it("open each console in a window of its own: the classic one on the requests", async () => {
    const { get, manifest } = appWith();
    expect((await get("/admin/app.webmanifest")).headers.get("content-type")).toContain("application/manifest+json");
    expect(await manifest()).toMatchObject({ id: "/admin/", start_url: "/admin/#/app", scope: "/", display: "standalone", name: "M-AI-A", short_name: "M-AI-A" });
    expect(await manifest("/console/app.webmanifest")).toMatchObject({ id: "/console/", start_url: "/console/", display: "standalone" });
    expect((await appWith({ preview: false }).get("/console/app.webmanifest")).status).toBe(404);
  });

  it("take the organization's name, else the installation's, else the product's; never one of several organizations'", async () => {
    const page = { logoName: "Marchio" };
    expect((await appWith({ brands: [{ name: "Ente di Esempio" }], page }).manifest()).name).toBe("Ente di Esempio");
    expect((await appWith({ page }).manifest()).name).toBe("Marchio");
    expect((await appWith({ brands: [{ name: "Primo Ente" }, { name: "Secondo Ente" }], page }).manifest()).name).toBe("Marchio");
    expect((await appWith({ brands: [{ name: "Primo Ente" }, { name: "Secondo Ente" }] }).manifest()).name).toBe("M-AI-A");
  });

  it("change with the look, and answer 304 while it stays", async () => {
    const { state, get } = appWith({ brands: [{ name: "Ente di Esempio" }] });
    const etag = (await get("/admin/app.webmanifest")).headers.get("etag")!;
    expect((await get("/admin/app.webmanifest", { "if-none-match": etag })).status).toBe(304);
    state.brands = [{ name: "Nome Nuovo" }];
    expect((await get("/admin/app.webmanifest", { "if-none-match": etag })).status).toBe(200);
  });
});

describe("the consoles' icon", () => {
  /** Every icon of the manifest, as the server gives it. */
  const all = async (a: ReturnType<typeof appWith>) =>
    Promise.all((await a.manifest()).icons.map(async (i: { src: string; sizes: string; type: string; purpose: string }) => ({ ...i, answer: await a.get(i.src) })));

  it("is the organization's logo, drawn at each size said in the manifest", async () => {
    const a = appWith({ brands: [{ logo: dataUrl(plain(RED, 40, 10)) }], page: { logo: "/images/altro.png" } });
    const icons = await all(a);
    expect(icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    for (const { sizes, type, answer } of icons) {
      expect(answer.headers.get("content-type")).toBe(type);
      const icon = await bytes(answer);
      expect(`${readPng(icon)!.width}x${readPng(icon)!.height}`).toBe(sizes);
      expect(at(icon, readPng(icon)!.width / 2, readPng(icon)!.width / 2)).toEqual(RED);
    }
    const phone = await a.get("/admin/app-icon/180");
    expect(readPng(await bytes(phone.clone() as Response))!.width).toBe(180);
    expect((await a.get("/admin/app-icon/180", { "if-none-match": phone.headers.get("etag")! })).status).toBe(304);
  });

  it("follows a new logo", async () => {
    const a = appWith({ brands: [{ logo: dataUrl(plain(RED, 8, 8)) }] });
    const [before] = await all(a);
    a.state.brands = [{ logo: dataUrl(plain(BLUE, 9, 9)) }];
    const [after] = await all(a);
    expect(after!.src).not.toBe(before!.src);
    expect(at(await bytes(after!.answer), 96, 96)).toEqual(BLUE);
  });

  it("is the product's without a logo, and with several organizations", async () => {
    for (const brands of [[{}], [{ logo: dataUrl(plain(RED, 8, 8)) }, {}]]) {
      expect(at(await bytes(await appWith({ brands }).get("/admin/app-icon/180")), 90, 90)).toEqual(BLUE);
    }
  });

  it("of a JPEG or WebP goes whole in an SVG to who takes one, and as it is to an iPhone", async () => {
    // The start of a JPEG of 1 x 1, as far as the logo's checks read.
    const jpeg = Buffer.from(
      "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
      "base64",
    );
    const a = appWith({ brands: [{ logo: dataUrl(jpeg, "image/jpeg") }] });
    const [icon, ...more] = await all(a);
    expect(more).toEqual([]);
    expect(icon).toMatchObject({ sizes: "any", type: "image/svg+xml", purpose: "any maskable" });
    expect(icon!.answer.headers.get("content-type")).toBe("image/svg+xml");
    expect(await icon!.answer.text()).toContain("data:image/jpeg;base64,/9j/");
    expect((await a.get("/admin/app-icon/180")).headers.get("content-type")).toBe("image/jpeg");
  });

  it("is the picture at the installation's address; where that is an SVG an iPhone gets the product's", async () => {
    const a = appWith({ page: { logo: "/images/logo.png" } });
    expect((await a.manifest()).icons).toEqual([{ src: "/images/logo.png", sizes: "any", type: "image/png" }]);
    expect((await a.get("/admin/app-icon/180")).headers.get("location")).toBe("/images/logo.png");
    const svg = appWith({ page: { logo: "/images/logo.svg" } });
    expect((await svg.manifest()).icons[0]).toMatchObject({ src: "/images/logo.svg", type: "image/svg+xml" });
    expect(at(await bytes(await svg.get("/admin/app-icon/180")), 90, 90)).toEqual(BLUE);
  });

  it("as an SVG runs nothing, loads nothing from elsewhere and is never framed", async () => {
    const any = await appWith().get("/admin/app-icon/any");
    expect(any.headers.get("content-type")).toBe("image/svg+xml");
    expect(any.headers.get("content-security-policy")).toBe("default-src 'none'; img-src data:; frame-ancestors 'none'; sandbox");
  });

  it("has no other sizes", async () => {
    for (const size of ["181", "0", "4096", "180.0", "x"]) expect((await appWith().get(`/admin/app-icon/${size}`)).status, size).toBe(404);
  });
});

it("the product's own icon is a square with room for every size", () => {
  const p = readPng(readFileSync(join(import.meta.dirname, "..", "static", "admin", "app-icon.png")))!;
  expect([p.width, p.height]).toEqual([512, 512]);
});
