/**
 * The consoles on a phone's Home screen (1.0.60): what makes a browser add them as an app with a window of its own, which
 * on an iPhone is also the only place where notifications reach a console. Each console has its manifest; the name and the
 * icon are the sign-in page's: the organization's when the installation has one, else the installation's mark, else the
 * product's (a browser asks for them without signing in, so with several organizations it cannot be told whose they are).
 * Nothing is kept on the phone for reading without a network: there is no worker that answers for the server.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { defaultLanguage } from "../i18n/messages.js";
import { newConsoleOn } from "../config.js";
import { logoImage, signInBrand, type LogoImage } from "../lib/brand.js";
import { PRODUCT_NAME } from "../lib/firstRunOrganization.js";
import { readSignInPage } from "../lib/signInPage.js";
import { squareIcon } from "../lib/squareIcon.js";
import type { AppEnv, Services } from "./env.js";
import { matchesEtag } from "./middleware.js";

const ICON = "/admin/app-icon";
/** An iPhone's icon, and the two Android and computers ask for. */
const SIZES = [180, 192, 512];

/** What the icon is made from: a picture held here, or the address of one the installation hosts on this server. */
type Mark = { image: LogoImage } | { address: string };

/** The type of a picture at an address, by its ending; undefined when that does not say it. */
const typeAt = (address: string): string | undefined => {
  const end = /\.(png|jpe?g|webp|svg)(?:\?|$)/i.exec(address)?.[1]?.toLowerCase();
  return end && (end === "svg" ? "image/svg+xml" : `image/${end === "jpg" ? "jpeg" : end}`);
};

/** A picture this server cannot draw (JPEG, WebP), whole in a white square: for browsers that take an SVG as an icon. */
const wrapped = (image: LogoImage): Buffer =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><image x="22" y="22" width="56" height="56" href="data:${image.type};base64,${image.bytes.toString("base64")}"/></svg>`,
  );

export function consoleAppRoutes(app: Hono<AppEnv>, s: Pick<Services, "cfg" | "sql">, consoleDir: string): void {
  let product: Promise<LogoImage> | null = null;
  const productMark = () =>
    (product ??= readFile(join(consoleDir, "admin", "app-icon.png")).then((bytes) => ({ type: "image/png", bytes, hash: createHash("sha256").update(bytes).digest("base64url").slice(0, 16) })));

  const mark = async (): Promise<Mark> => {
    const logo = logoImage((await signInBrand(s.sql)).logo);
    if (logo) return { image: logo };
    const address = (await readSignInPage(s.sql)).page.logo;
    return address ? { address } : { image: await productMark() };
  };

  /** Icons drawn, by picture, size and shape: drawing one takes some 30 ms, and an installation has one picture. */
  const drawn = new Map<string, Buffer | null>();
  const draw = (image: LogoImage, size: number, maskable: boolean): Buffer | null => {
    const key = `${image.hash} ${size} ${maskable}`;
    if (!drawn.has(key)) {
      if (drawn.size >= 20) drawn.clear();
      drawn.set(key, squareIcon(image.bytes, size, maskable));
    }
    return drawn.get(key)!;
  };

  const icons = (m: Mark) => {
    if ("address" in m) return [{ src: m.address, sizes: "any", type: typeAt(m.address) }];
    const at = (size: number | "any", maskable = false) => `${ICON}/${size}?${maskable ? "maskable&" : ""}v=${m.image.hash}`;
    if (!draw(m.image, 512, true)) return [{ src: at("any"), sizes: "any", type: "image/svg+xml", purpose: "any maskable" }];
    return [
      ...[192, 512].map((size) => ({ src: at(size), sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
      { src: at(512, true), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ];
  };

  const manifest = (id: string, start: string) => async (c: Context<AppEnv>) => {
    const [brand, { page }, m] = await Promise.all([signInBrand(s.sql), readSignInPage(s.sql), mark()]);
    const name = brand.name || page.logoName || PRODUCT_NAME;
    const body = JSON.stringify({
      id,
      name,
      short_name: name,
      lang: defaultLanguage(),
      start_url: start,
      // The sign-in through the organization's own provider and the other console stay in the app's window.
      scope: "/",
      display: "standalone",
      background_color: "#ffffff",
      icons: icons(m),
    });
    const etag = `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`;
    const headers = { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache", etag, "x-content-type-options": "nosniff" };
    return matchesEtag(c.req.header("if-none-match"), etag) ? c.body(null, 304, headers) : c.body(body, 200, headers);
  };
  // «#/app»: the Inbox for who answers requests, the first page for the others (static/admin/admin.js).
  app.get("/admin/app.webmanifest", manifest("/admin/", "/admin/#/app"));
  // The new console has no Inbox yet: it opens on its first page.
  if (newConsoleOn(s.cfg)) app.get("/console/app.webmanifest", manifest("/console/", "/console/"));

  app.get(`${ICON}/:size`, async (c) => {
    const asked = c.req.param("size");
    const size = SIZES.find((n) => String(n) === asked);
    if (!size && asked !== "any") return c.notFound();
    const m = await mark();
    // A phone does not draw an SVG as an icon: the product's stands in.
    if ("address" in m && typeAt(m.address) !== "image/svg+xml") return c.redirect(m.address);
    const image = "address" in m ? await productMark() : m.image;
    const maskable = c.req.query("maskable") !== undefined;
    const png = size ? draw(image, size, maskable) : null;
    // One this server cannot draw goes as it is to who asks for a size (an iPhone): better the organization's than ours.
    const [bytes, type] = png ? [png, "image/png"] : size ? [image.bytes, image.type] : [wrapped(image), "image/svg+xml"];
    const etag = `"${image.hash}-${asked}${maskable ? "m" : ""}"`;
    const headers = {
      "content-type": type,
      "cache-control": "public, max-age=300",
      etag,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src data:; frame-ancestors 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    };
    return matchesEtag(c.req.header("if-none-match"), etag) ? c.body(null, 304, headers) : c.body(new Uint8Array(bytes), 200, headers);
  });
}
