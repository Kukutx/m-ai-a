import type { Hono } from "hono";
import { pageTheme } from "../../lib/consoleTheme.js";
import { defaultLanguage } from "../../i18n/messages.js";
import { notFound } from "../../lib/errors.js";
import { pageLanguage, securityPage, STYLE_SOURCE } from "../../lib/securityPage.js";
import { SECURITY_PAGE_PATH, SECURITY_TXT_PATH, securityTxt } from "../../lib/securityTxt.js";
import { readVendor } from "../../lib/vendor.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

/**
 * The page's rule: no scripts, styles from this server and its own (by hash), fonts from this server, nothing framed or sent.
 * (Its stylesheets are the console's, under /admin/, when the server serves the console.)
 */
export const SECURITY_PAGE_CSP = `default-src 'none'; style-src 'self' ${STYLE_SOURCE}; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/**
 * Where people report a vulnerability in this installation (1.0.55): security.txt (RFC 9116) with the vendor settings'
 * security contact, and the page with the policy. Read on each request (one row), so a change shows at once.
 */
export function securityRoutes(app: Hono<AppEnv>, s: Services): void {
  route(
    app,
    {
      method: "get",
      path: SECURITY_TXT_PATH,
      tag: "Ops",
      summary: "security.txt (RFC 9116)",
      description:
        "Where to report a vulnerability in this installation: `Contact` is the vendor settings' security contact, with `Expires`, `Preferred-Languages` and, when PUBLIC_BASE_URL is https, `Canonical` and `Policy` (the page /security). 404 while no security contact is set.",
      auth: "none",
      response: { status: 200, description: "security.txt", contentType: "text/plain" },
    },
    async (c) => {
      const { vendor } = await readVendor(s.sql);
      const body = securityTxt({ contact: vendor.securityContact, baseUrl: s.cfg.PUBLIC_BASE_URL, language: defaultLanguage(), now: new Date() });
      if (body === null) throw notFound("security contact");
      return c.body(body, 200, { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" });
    },
  );

  // RFC 9116 §3: the top-level path may redirect to the one under /.well-known/.
  app.get("/security.txt", (c) => c.redirect(SECURITY_TXT_PATH, 301));

  // A page for people, outside route(): route() answers are never documents (routeMarks.test.ts). It runs no script and
  // no page may frame it (SECURITY_PAGE_CSP). In Italian and English: `?lang=` (it, en), else the browser's language,
  // else the installation's language when the page has it, else English.
  app.get(SECURITY_PAGE_PATH, async (c) => {
    const [{ vendor }, theme] = await Promise.all([readVendor(s.sql), pageTheme(s.sql)]);
    const html = securityPage({
      language: pageLanguage(c.req.query("lang"), c.req.header("accept-language"), defaultLanguage()),
      contact: vendor.securityContact,
      operator: vendor.legalName,
      supportMonths: vendor.supportPeriodMonths,
      version: s.version,
      theme,
      stylesheets: s.cfg.SERVE_CONSOLE,
    });
    return c.body(html, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "content-security-policy": SECURITY_PAGE_CSP, vary: "Accept-Language" });
  });
}
