/**
 * The frame the classic console's widget preview shows a picture on another site in (1.0.55): https addresses only,
 * escaped, its own strict rule, and only as a frame of this server's own pages. The console's rule stays as it was.
 */
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { CONSOLE_CSP, createApp } from "../src/http/app.js";
import { allowInlineScripts } from "../src/http/consolePage.js";
import type { AppEnv } from "../src/http/env.js";
import { PREVIEW_PICTURE_CSP, PREVIEW_PICTURE_PATH, previewPicture } from "../src/http/previewPicture.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices, type Services } from "../src/services.js";

const PIC = "https://images.example.test/mark.png";
const FRAMED = { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" };

const app = new Hono<AppEnv>();
app.get(PREVIEW_PICTURE_PATH, previewPicture);

const ask = (params: Record<string, string>, headers: Record<string, string> = FRAMED) =>
  app.request(`${PREVIEW_PICTURE_PATH}?${new URLSearchParams(params)}`, { headers });

describe("the preview's picture frame", () => {
  it("answers a frame of this server's page with the picture over its caption, under its own rule", async () => {
    const r = await ask({ src: PIC, caption: "Header image", bg: "#17181b" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(
      "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    );
    expect(r.headers.get("content-security-policy")).toBe(PREVIEW_PICTURE_CSP);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toBe("private, max-age=300");
    expect(r.headers.get("vary")).toBe("Sec-Fetch-Dest, Sec-Fetch-Site");
    const body = await r.text();
    expect(body).toContain(`<img src="${PIC}" alt="" data-caption="Header image">`);
    expect(body).toContain("<title>Header image</title>");
    expect(body).toContain('<span class="c">Header image</span>');
    expect(body).toContain("background:#17181b");
    // A picture that does not load shows the picture frame and the caption in its place (drawn on its own box).
    expect(body).toContain("img::before{content:\"\";position:absolute;inset:0;background:#17181b url(\"data:image/svg+xml,");
    expect(body).toContain("img::after{content:attr(data-caption);");
    // The picture after the frame and its caption, so it is drawn over them; no script at all.
    expect(body.indexOf("<img")).toBeGreaterThan(body.indexOf('class="f"'));
    expect(body).not.toMatch(/<script|\son\w+=/i);
  });

  it("is refused outside a frame of this server's own pages: the address itself, another site's frame, no Fetch Metadata", async () => {
    for (const headers of [
      { "sec-fetch-dest": "document", "sec-fetch-site": "none", "sec-fetch-mode": "navigate" },
      { "sec-fetch-dest": "document", "sec-fetch-site": "same-origin" },
      { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" },
      { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-site" },
      { "sec-fetch-dest": "image", "sec-fetch-site": "same-origin" },
      {},
    ]) {
      const r = await ask({ src: PIC, caption: "Pay here: 555-0100" }, headers);
      expect(r.status, JSON.stringify(headers)).toBe(400);
      expect(r.headers.get("content-security-policy")).toBe(PREVIEW_PICTURE_CSP);
      expect(r.headers.get("cache-control")).toBe("no-store");
      // The picture frame alone: neither the picture nor the caption.
      const body = await r.text();
      expect(body).not.toContain("<img");
      expect(body).not.toContain("images.example.test");
      expect(body).not.toContain("555-0100");
      expect(body).toContain("<svg");
    }
  });

  it("takes only a whole https address without a username or password, at most 2048 characters", async () => {
    const base = "https://images.example.test/";
    for (const src of [
      "",
      "http://images.example.test/mark.png",
      "javascript:alert(1)",
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
      "/admin/icon.svg",
      "images.example.test/mark.png",
      "https://user:secret@images.example.test/mark.png",
      "https://user@images.example.test/mark.png",
      "https://:secret@images.example.test/mark.png",
      `${base}${"a".repeat(2049 - base.length)}`,
      // 728 characters typed, about 4,228 once the parser percent-encodes them: the address written is capped too.
      `${base}${"é".repeat(700)}`,
      // Read whole only up to the cap: the URL parser drops tabs, so this one's address would be short.
      `${PIC}${"\t".repeat(2048)}`,
    ]) {
      const r = await ask({ src, caption: "Icon" });
      expect(r.status, src).toBe(400);
      expect(r.headers.get("content-type"), src).toMatch(/^text\/plain/);
    }
    const r = await app.request(`${PREVIEW_PICTURE_PATH}?caption=Icon`, { headers: FRAMED });
    expect(r.status).toBe(400);
    const longest = `${base}${"a".repeat(2048 - base.length)}`;
    expect((await ask({ src: longest, caption: "Icon" })).status).toBe(200);
  });

  it("escapes the address and the caption, caps the caption and takes only a colour as the colour", async () => {
    const r = await ask({ src: `${PIC}?a=1&b="x"&c=<y>`, caption: `"><script>alert(1)</script>&'` });
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).not.toContain("<script");
    expect(body).toContain("<title>&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;&#38;&#39;</title>");
    // The address as the URL parser writes it (quotes and angle brackets encoded), its & escaped in the attribute.
    expect(body).toContain(`<img src="${PIC}?a=1&#38;b=%22x%22&#38;c=%3Cy%3E" alt="" data-caption="&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;&#38;&#39;">`);
    expect((await ask({ src: PIC, caption: "x".repeat(200) })).status).toBe(200);
    expect((await ask({ src: PIC, caption: "x".repeat(201) })).status).toBe(400);
    for (const bg of ["#fff", "#116777", "#11677780"]) expect((await ask({ src: PIC, caption: "Icon", bg })).status, bg).toBe(200);
    for (const bg of ["red", "#ff", "#fff;background:url(https://x.example/)", "#fff}img{display:none"]) expect((await ask({ src: PIC, caption: "Icon", bg })).status, bg).toBe(400);
    // Without a colour: the picture on the frame's own (transparent) background.
    const plain = await (await ask({ src: PIC, caption: "Icon" })).text();
    expect(plain).not.toMatch(/img\{[^}]*background/);
    expect(plain).toContain("img::before{content:\"\";position:absolute;inset:0;background:transparent url(");
  });
});

describe("the frame in the server", () => {
  let s: Services;
  let server: ReturnType<typeof createApp>;

  beforeAll(() => {
    const db = process.env.TEST_DATABASE_URL;
    if (!db) throw new Error("TEST_DATABASE_URL must be set (no query is made)");
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: db, PUBLIC_BASE_URL: "https://console.example.com", SERVE_CONSOLE: "true" });
    s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    server = createApp(s);
  });
  afterAll(async () => {
    await s?.sql.end({ timeout: 1 });
  });

  it("answers at its address before the console's files, and the console's own rule stays images from itself only", async () => {
    const r = await server.request(`${PREVIEW_PICTURE_PATH}?${new URLSearchParams({ src: PIC, caption: "Icon" })}`, { headers: FRAMED });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(PREVIEW_PICTURE_CSP);
    expect((await server.request(PREVIEW_PICTURE_PATH)).status).toBe(400);
    const page = await server.request("/admin/");
    expect(page.headers.get("content-security-policy")).toBe(allowInlineScripts(CONSOLE_CSP, await page.text()));
    expect(CONSOLE_CSP).toContain("img-src 'self' data: blob:;");
    expect(CONSOLE_CSP).not.toMatch(/img-src[^;]*https:/);
  });
});
