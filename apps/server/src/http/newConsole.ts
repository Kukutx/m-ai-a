/**
 * The new console (React, preview) at /console/, its permanent path on the server's own address (console design
 * §9.1, browser-session design §2.1). Only when CONSOLE_PREVIEW is `true` or `platform`; off, the path does not exist.
 * With `platform` the page is the same: who may use it is decided when its calls sign in (platform/consoleGate.ts).
 * Files under assets/ carry a hash: cached for good, and a missing one is a 404 (a tab on an older build then
 * offers to reload). Any other path answers the console's page, so an address with an id (which may hold dots)
 * opens the console.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { newConsoleOn } from "../config.js";
import type { AppEnv, Services } from "./env.js";
import { themedPage } from "./consolePage.js";
import { serveDir } from "./static.js";

/** The console's page rule (console design §6.2 point 1): no weaker than the classic console's, with three additions. */
export const NEW_CONSOLE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; " +
  "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

/** Files at the top of the build that are not the page. */
const ROOT_FILES = new Set(["icon.svg"]);

/** apps/server/{src,dist}/http -> apps/console/dist */
export function resolveNewConsoleDir(configured: string | undefined): string {
  return configured ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "console", "dist");
}

/** `theme`: the installation's console theme, written into the page (consolePage.ts). */
export function newConsoleRoutes(app: Hono<AppEnv>, s: Pick<Services, "cfg" | "log" | "version">, dir: string, theme: () => Promise<string>): void {
  if (!newConsoleOn(s.cfg)) return;
  if (!existsSync(join(dir, "index.html"))) s.log.warn({ dir }, "new console not built; run `pnpm build` (/console/ answers 404)");
  const serve = serveDir({
    root: dir,
    cacheControl: (rel) => (rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache"),
    headers: { "content-security-policy": NEW_CONSOLE_CSP, "referrer-policy": "no-referrer" },
  });
  const page = themedPage(join(dir, "index.html"), s.version, theme, { "content-security-policy": NEW_CONSOLE_CSP, "referrer-policy": "no-referrer" });
  app.get("/console", (c) => c.redirect("/console/"));
  app.get("/console/*", async (c) => {
    const rel = c.req.path.slice("/console/".length);
    if (rel.startsWith("assets/") || ROOT_FILES.has(rel)) return (await serve(c, rel)) ?? c.notFound();
    return (await page(c)) ?? c.notFound();
  });
}
