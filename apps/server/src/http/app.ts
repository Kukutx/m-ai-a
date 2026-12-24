import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ANSWERS_FILE_MAX_BYTES, ATTACHMENT_FILE_MAX_BYTES, ATTACHMENT_MAX_BYTES, ErrorCode, KNOWLEDGE_UPLOAD_MAX_BYTES, STORABLE_TEXT_HINT, type ErrorBody } from "@m-ai-a/protocol";
import { statementStopped } from "../db/pool.js";
import { auditTrail } from "../lib/audit.js";
import { metrics } from "../lib/metrics.js";
import { ApiError } from "../lib/errors.js";
import { UnreadableSecretError } from "../lib/storedSecrets.js";
import type { AppEnv, Services } from "./env.js";
import { signedInBodyLimit } from "./bodyLimits.js";
import { headRequests } from "./headRequests.js";
import { adminAuth, DATABASE_BUSY_RETRY_SECONDS, databaseRoom, publicCors, requestContext, sessionAuth, visitorNoStore, WidgetCache } from "./middleware.js";
import { siteScope } from "./siteScope.js";
import { adminRoutes } from "./routes/admin.js";
import { authRoutes } from "./routes/auth.js";
import { accountRoutes } from "./routes/accounts.js";
import { signInRoutes } from "./routes/signIn.js";
import { secondFactorRoutes } from "./routes/secondFactor.js";
import { inboxRoutes } from "./routes/inbox.js";
import { noteRoutes } from "./routes/notes.js";
import { mailReplyRoutes } from "./routes/mailReply.js";
import { operatorAlertRoutes } from "./routes/operatorAlerts.js";
import { operatorReminderRoutes } from "./routes/operatorReminders.js";
import { readinessRoutes } from "./routes/readiness.js";
import { evalRoutes } from "./routes/evals.js";
import { platformAuth, platformRoutes } from "./routes/platform.js";
import { platformLifecycleRoutes } from "./routes/platformLifecycle.js";
import { platformRuleRefusal } from "../platform/organization.js";
import { adminAgentRoutes } from "./routes/adminAgent.js";
import { mcpRoutes } from "../mcp/server.js";
import { adminMcpRoutes } from "./routes/adminMcp.js";
import { adminModelRoutes } from "./routes/adminModels.js";
import { operatorHoursRoutes } from "./routes/operatorHours.js";
import { presenceRoutes } from "./routes/presence.js";
import { installationRoutes } from "./routes/installation.js";
import { handoffMailRoutes } from "./routes/handoffMail.js";
import { teamRoutes } from "./routes/teams.js";
import { savedReplyRoutes } from "./routes/savedReplies.js";
import { sourcePageRoutes } from "./routes/sourcePages.js";
import { chatRoutes } from "./routes/chat.js";
import { memoryRoutes } from "./routes/memory.js";
import { helpRoutes } from "./routes/help.js";
import { consoleHelpRoutes } from "./routes/consoleHelp.js";
import { updatesRoutes } from "./routes/updates.js";
import { searchRoutes } from "./routes/search.js";
import { playbookRoutes } from "./routes/playbooks.js";
import { supportRoutes } from "./routes/support.js";
import { supportGuard } from "../support/guard.js";
import { opsRoutes } from "./routes/ops.js";
import { publicRoutes } from "./routes/public.js";
import { securityRoutes } from "./routes/security.js";
import { channelRoutes } from "./routes/channels.js";
import { CONSOLE_SESSION_PATHS, consoleSessionGate, consoleSessionRoutes } from "./routes/consoleSession.js";
import { newConsoleOn } from "../config.js";
import { newConsoleRoutes, resolveNewConsoleDir } from "./newConsole.js";
import { PREVIEW_PICTURE_PATH, previewPicture } from "./previewPicture.js";
import { platformConsoleOnly } from "../platform/consoleGate.js";
import { resolveConsoleBundle, serveConsoleBundle } from "./consoleBundle.js";
import { allowInlineScripts, themedPage } from "./consolePage.js";
import { setupRoutes } from "./routes/setup.js";
import { pageTheme } from "../lib/consoleTheme.js";
import { isPageVisit, NOT_FOUND_CSP, notFoundPage, toRoot } from "../lib/notFoundPage.js";
import { pageLanguage } from "../lib/securityPage.js";
import { defaultLanguage } from "../i18n/messages.js";
import { serveDir, serveWidgetFiles } from "./static.js";
import { demoSitesPayload, findDemoGallery, type InstalledSite, withInstalled } from "../templates/gallery.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Every API route group, in one place: the server and the OpenAPI command (cli/openapi.ts) both use it. */
export function registerRoutes(app: Hono<AppEnv>, s: Services, widgets: WidgetCache): void {
  opsRoutes(app, s);
  publicRoutes(app, s, widgets);
  securityRoutes(app, s);
  chatRoutes(app, s, widgets);
  memoryRoutes(app, s);
  searchRoutes(app, s);
  helpRoutes(app, s);
  consoleHelpRoutes(app, s);
  updatesRoutes(app, s);
  adminRoutes(app, s, widgets);
  sourcePageRoutes(app, s);
  adminAgentRoutes(app, s);
  adminMcpRoutes(app, s);
  adminModelRoutes(app, s);
  operatorHoursRoutes(app, s);
  presenceRoutes(app, s);
  installationRoutes(app, s);
  setupRoutes(app, s, widgets);
  handoffMailRoutes(app, s);
  teamRoutes(app, s);
  savedReplyRoutes(app, s);
  authRoutes(app, s);
  signInRoutes(app, s);
  secondFactorRoutes(app, s);
  accountRoutes(app, s);
  consoleSessionRoutes(app, s);
  // Before the inbox: its stream's path would be read as a conversation's id.
  operatorAlertRoutes(app, s);
  operatorReminderRoutes(app, s);
  inboxRoutes(app, s);
  noteRoutes(app, s);
  mailReplyRoutes(app, s);
  channelRoutes(app, s);
  evalRoutes(app, s);
  readinessRoutes(app, s);
  playbookRoutes(app, s);
  supportRoutes(app, s);
  platformRoutes(app, s);
  platformLifecycleRoutes(app, s);
  mcpRoutes(app, s);
}
/** apps/server/{src,dist}/http -> repository root */
const repoRoot = join(here, "..", "..", "..", "..");

export function resolveWidgetDir(configured: string | undefined): string {
  return configured ?? join(repoRoot, "packages", "widget", "dist");
}
export const CONSOLE_DIR = join(here, "..", "..", "static");

/** The classic console's rule. Its page adds the hashes of the scripts written in it (consolePage.ts allowInlineScripts). */
export const CONSOLE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'";

/** The consoles' frame stylesheet of @m-ai-a/tokens (one for both consoles), or null without the package. */
export function resolveFrameCss(): string | null {
  try {
    return fileURLToPath(import.meta.resolve("@m-ai-a/tokens/frame.css"));
  } catch {
    return null;
  }
}

/** The brand fonts of @m-ai-a/tokens (fonts.css and its WOFF2 files, one copy in the repository), or null without the package. */
export function resolveFontsDir(): string | null {
  try {
    return dirname(fileURLToPath(import.meta.resolve("@m-ai-a/tokens/fonts.css")));
  } catch {
    return null;
  }
}

/**
 * The demo page's rule. It is served on the console's origin, whose tabs hold console sign-ins: scripts only from this
 * server (the page's own script and the widget's), images also from https sites (a widget's own icon), requests also to
 * https sites (1.0.49: the widget reads an SVG picture made to take the site's colour from its host; images from any
 * https site already allow as much), styles inline as well (the page's own, and the widget's in browsers without
 * constructed stylesheets), and no page may frame it.
 */
export const DEMO_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const tooLarge = (c: Context) => {
  const body: ErrorBody = { error: { code: ErrorCode.BadRequest, message: "request body too large" } };
  return c.json(body, 413);
};
/** The visitor API behind a session token (sessionAuth). In Hono "/x/*" also matches "/x". */
const VISITOR_SESSION_PATHS = ["/v1/conversations/*", "/v1/runs/*", "/v1/messages/*", "/v1/memories/*", "/v1/search", "/v1/help/*"];
const publicBodyLimit = bodyLimit({ maxSize: 64 * 1024, onError: tooLarge });

/**
 * A Postgres error about text it cannot store: a NUL character (22021, 22P05 in JSON) or an
 * unpaired surrogate in JSON (22P02 about Unicode).
 */
export function unstorableTextError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown; detail?: unknown } | null;
  if (!e || typeof e.code !== "string") return false;
  if (e.code === "22021" || e.code === "22P05") return true;
  return e.code === "22P02" && /unicode|surrogate/i.test(`${String(e.message ?? "")} ${String(e.detail ?? "")}`);
}

/**
 * A transaction the database ended so that another could go on (a deadlock, or a serialization failure): nothing of
 * it was kept. The step is started again (a passkey step has used its challenge before its transaction: it needs new
 * options).
 */
export function retryableDbError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "40P01" || code === "40001";
}

/** @simplewebauthn/browser's UMD bundle (global SimpleWebAuthnBrowser); null when the package is missing. */
function webAuthnBundle(): string | null {
  try {
    // Its `exports` hide package.json: the package folder is two levels above the entry file.
    const entry = createRequire(import.meta.url).resolve("@simplewebauthn/browser");
    return readFileSync(join(dirname(dirname(entry)), "dist", "bundle", "index.umd.min.js"), "utf8");
  } catch {
    return null;
  }
}

export function createApp(s: Services): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const widgets = new WidgetCache(s.sql);

  app.use("*", requestContext(s));
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  });

  app.onError((err, c) => {
    const requestId = c.get("requestId");
    if (err instanceof ApiError) {
      if (err.retryAfterSeconds) c.header("Retry-After", String(err.retryAfterSeconds));
      const body: ErrorBody = { error: { code: err.code, message: err.message, requestId, ...(err.details !== undefined ? { details: err.details } : {}) } };
      return c.json(body, err.status as 400);
    }
    if (err instanceof UnreadableSecretError) {
      // A stored secret saved under another SECRET_KEY (logged once where it was read): the admin enters it again.
      const body: ErrorBody = { error: { code: ErrorCode.BadRequest, message: err.message, requestId, details: { reason: err.code } } };
      return c.json(body, 400);
    }
    const rule = platformRuleRefusal(err);
    if (rule) {
      const body: ErrorBody = { error: { code: ErrorCode.Conflict, message: rule.message, requestId, details: { reason: rule.reason } } };
      return c.json(body, 409);
    }
    if (retryableDbError(err)) {
      s.log.warn({ requestId, route: c.req.routePath, code: (err as { code?: string }).code }, "a database transaction was ended to let another go on; the client may try again");
      c.header("Retry-After", "1");
      const body: ErrorBody = { error: { code: ErrorCode.Busy, message: "the server was busy with a change at the same moment, and this change was not made: start this step again", requestId, details: { reason: "retry" } } };
      return c.json(body, 503);
    }
    if (statementStopped(err)) {
      // Rolled back: the server's normal "busy, try again" answer instead of an internal error.
      metrics.rejected.inc({ reason: "database_statement" });
      s.log.warn({ requestId, route: c.req.routePath }, "a database statement ran past DATABASE_STATEMENT_TIMEOUT_MS and was stopped: the request was refused as busy");
      c.header("Retry-After", String(DATABASE_BUSY_RETRY_SECONDS));
      const body: ErrorBody = { error: { code: ErrorCode.Busy, message: "the server is busy: try again in a moment", requestId } };
      return c.json(body, 503);
    }
    if (unstorableTextError(err)) {
      // A safety net: request text is checked before it reaches the database.
      s.log.warn({ requestId, route: c.req.routePath, code: (err as { code?: string }).code }, "text the database cannot store was refused");
      const body: ErrorBody = { error: { code: ErrorCode.BadRequest, message: `text ${STORABLE_TEXT_HINT}`, requestId, details: [{ path: "", message: STORABLE_TEXT_HINT, code: "custom", reason: "text_unstorable" }] } };
      return c.json(body, 400);
    }
    s.log.error({ err, requestId, route: c.req.routePath }, "unhandled error");
    const body: ErrorBody = { error: { code: ErrorCode.Internal, message: "internal error", requestId } };
    return c.json(body, 500);
  });
  app.notFound(async (c) => {
    if (isPageVisit(c.req.method, c.req.path, c.req.header("accept"), c.req.header("sec-fetch-mode"))) {
      const html = notFoundPage({
        language: pageLanguage(undefined, c.req.header("accept-language"), defaultLanguage()),
        theme: await pageTheme(s.sql),
        root: toRoot(new URL(c.req.url).pathname),
        console: s.cfg.SERVE_CONSOLE,
      });
      return c.body(html, 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": NOT_FOUND_CSP, vary: "Accept, Accept-Language, Sec-Fetch-Mode" });
    }
    const body: ErrorBody = { error: { code: ErrorCode.NotFound, message: "route not found", requestId: c.get("requestId") } };
    return c.json(body, 404);
  });

  // Public widget API: CORS for any origin, allowlist enforced per widget in the handlers.
  // Note: in Hono "/x/*" also matches "/x", so each prefix is listed once.
  for (const p of ["/v1/widgets/*", "/v1/sessions/*", "/v1/conversations/*", "/v1/runs/*", "/v1/messages/*", "/v1/memories/*", "/v1/search", "/v1/help/*"]) {
    app.use(p, publicCors());
  }
  // A visitor's sessions and conversations: no answer is stored on the way, errors before authentication included.
  for (const p of ["/v1/sessions/*", ...VISITOR_SESSION_PATHS]) app.use(p, visitorNoStore());
  app.use("*", headRequests());
  // Bound request bodies before anything parses them. The routes behind sign-in with large limits (the admin API, a
  // visitor's attachments) read no byte of a body before the caller is signed in (signedInBodyLimit): a body that
  // declares more than its route takes is refused from its header, and one sent without a length is read only after
  // sign-in, within the same limit.
  // File uploads get a larger limit; everything else in the admin API stays small.
  const adminLimit = signedInBodyLimit({ maxSize: 4 * 1024 * 1024, onError: tooLarge });
  // With the form's few bytes around the files.
  const uploadLimit = signedInBodyLimit({ maxSize: KNOWLEDGE_UPLOAD_MAX_BYTES + 64 * 1024, onError: tooLarge });
  // A file of verified answers: its own limit, with the form's few bytes around it, refused with the file's code.
  const answersFileLimit = signedInBodyLimit({
    maxSize: ANSWERS_FILE_MAX_BYTES + 64 * 1024,
    onError: (c) => c.json({ error: { code: ErrorCode.FileTooLarge, message: "the file is too large", details: { limit: ANSWERS_FILE_MAX_BYTES } } } satisfies ErrorBody, 413),
  });
  const adminBodyLimit = (path: string) =>
    /^\/v1\/admin\/sources\/[^/]+\/files$/.test(path) ? uploadLimit : /^\/v1\/admin\/sources\/[^/]+\/answers\/import-file$/.test(path) ? answersFileLimit : adminLimit;
  app.use("/v1/admin/*", (c, next) => adminBodyLimit(c.req.path).beforeSignIn(c, next));
  app.use("/mcp", bodyLimit({ maxSize: 256 * 1024, onError: tooLarge }));
  app.use("/auth/*", bodyLimit({ maxSize: 16 * 1024, onError: tooLarge }));
  // Visitor uploads (images and files) are the only large public bodies.
  const attachmentMax = Math.max(ATTACHMENT_MAX_BYTES, ATTACHMENT_FILE_MAX_BYTES);
  const attachmentLimit = signedInBodyLimit({
    maxSize: attachmentMax + 1024,
    onError: (c) => c.json({ error: { code: ErrorCode.FileTooLarge, message: "file too large", details: { limit: attachmentMax } } } satisfies ErrorBody, 413),
  });
  const attachmentUpload = (c: Context) => c.req.method === "POST" && /^\/v1\/conversations\/[^/]+\/attachments$/.test(c.req.path);
  // A messaging provider may send several messages in one call (channels, 1.0.52).
  const channelLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  app.use("/v1/*", async (c, next) => {
    if (c.req.path.startsWith("/v1/admin/") || c.req.path.startsWith("/v1/platform/")) return next();
    if (attachmentUpload(c)) return attachmentLimit.beforeSignIn(c, next);
    if (c.req.path.startsWith("/v1/channels/")) return channelLimit(c, next);
    return publicBodyLimit(c, next);
  });
  for (const p of ["/v1/*", "/auth/*", "/mcp"]) app.use(p, databaseRoom(s));
  const chatAuth = sessionAuth(s, widgets);
  for (const p of VISITOR_SESSION_PATHS) {
    app.use(p, async (c, next) => (c.req.method === "OPTIONS" ? next() : chatAuth(c, next)));
  }
  app.use("/v1/conversations/*", (c, next) => (attachmentUpload(c) ? attachmentLimit.afterSignIn(c, next) : next()));
  // The frame's pictures are the only large bodies of the platform API (two backgrounds and three logos, base64): read
  // only once the operator is known, as the admin API's uploads.
  const platformLimit = bodyLimit({ maxSize: 64 * 1024, onError: tooLarge });
  const frameLimit = signedInBodyLimit({ maxSize: 2 * 1024 * 1024, onError: tooLarge });
  const frameBody = (c: Context) => c.req.path === "/v1/platform/console-frame";
  app.use("/v1/platform/*", (c, next) => (frameBody(c) ? frameLimit.beforeSignIn(c, next) : platformLimit(c, next)));
  app.use("/v1/platform/*", platformAuth(s));
  app.use("/v1/platform/*", (c, next) => (frameBody(c) ? frameLimit.afterSignIn(c, next) : next()));
  // The browser's console session: with CONSOLE_PREVIEW off its routes do not exist (before anything reads them).
  const gate = consoleSessionGate(s);
  for (const p of CONSOLE_SESSION_PATHS) app.use(p, gate);
  app.use("/v1/admin/*", adminAuth(s));
  // CONSOLE_PREVIEW=platform: the new console's calls only from the provider's operators and their support sessions.
  app.use("/v1/admin/*", platformConsoleOnly(s));
  app.use("/v1/admin/*", (c, next) => adminBodyLimit(c.req.path).afterSignIn(c, next));
  // Support sessions: their scope's allow-list before anything else, their reads recorded (support/guard.ts).
  app.use("/v1/admin/*", supportGuard(s));
  app.use("/v1/admin/*", siteScope(s));
  app.use("/v1/admin/*", auditTrail(s));

  registerRoutes(app, s, widgets);
  // Fixed pages typed with a final slash. The target is written here, relative so that it follows a path prefix.
  const dropSlash = (name: string) => app.get(`/${name}/`, (c) => c.redirect(`../${name}${new URL(c.req.url).search}`, 308));
  dropSlash("security");

  if (s.cfg.SERVE_WIDGET) {
    const widgetDir = resolveWidgetDir(s.cfg.WIDGET_DIST_DIR);
    if (!existsSync(widgetDir)) s.log.warn({ widgetDir }, "widget bundle not found; run `pnpm build` (serving /widget disabled)");
    const serveWidget = serveWidgetFiles(widgetDir);
    // Type declarations under their name before 1.0.45 too, until 1.0.48.
    const widgetFile = (rel: string) => (rel === "embed-assistant.d.ts" ? "m-ai-a.d.ts" : rel); // alias until 1.0.48
    app.get("/widget/*", async (c) => (await serveWidget(c, widgetFile(c.req.path.slice("/widget/".length)))) ?? c.notFound());
  }

  if (s.cfg.SERVE_CONSOLE) {
    const serveConsole = serveDir({ root: CONSOLE_DIR, cacheControl: () => "no-cache", headers: { "content-security-policy": CONSOLE_CSP } });
    // The built server gives the console in a few files (consoleBundle.ts), unless CONSOLE_BUNDLE is off.
    const bundleDir = resolveConsoleBundle(s.cfg.CONSOLE_BUNDLE, s.log);
    const serveBundle = bundleDir ? serveConsoleBundle(bundleDir, { "content-security-policy": CONSOLE_CSP }) : null;
    const newConsoleDir = resolveNewConsoleDir(s.cfg.CONSOLE_NEXT_DIST_DIR);
    // The console's page carries the server's version, the installation's theme and whether /console/ is there (consolePage.ts).
    const consolePage = themedPage(bundleDir ? join(bundleDir, "index.html") : join(CONSOLE_DIR, "admin", "index.html"), s.version, () => pageTheme(s.sql), (html) => ({
      "content-security-policy": allowInlineScripts(CONSOLE_CSP, html),
    }), newConsoleOn(s.cfg) && existsSync(join(newConsoleDir, "index.html")));
    // The fonts a theme names, from the tokens package: a browser downloads one only when the theme's stack uses it.
    const fontsDir = resolveFontsDir();
    if (!fontsDir) s.log.warn("the fonts of @m-ai-a/tokens were not found (/admin/fonts/ answers 404)");
    const serveFonts = fontsDir ? serveDir({ root: fontsDir, cacheControl: () => "public, max-age=86400" }) : null;
    const serveDemo = serveDir({ root: CONSOLE_DIR, cacheControl: () => "no-cache", headers: { "content-security-policy": DEMO_CSP } });
    // The browser side of passkeys, from its package (the console has no build step), loaded only when used.
    const webauthn = webAuthnBundle();
    app.get("/admin/vendor/webauthn.js", (c) => {
      if (!webauthn) return c.notFound();
      return c.body(webauthn, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" });
    });
    newConsoleRoutes(app, s, newConsoleDir, () => pageTheme(s.sql));
    app.get("/", (c) => c.redirect("/admin/"));
    app.get("/admin", (c) => c.redirect("/admin/"));
    app.get("/admin/fonts/*", async (c) => {
      const rel = c.req.path.slice("/admin/fonts/".length);
      // Only the stylesheet and the font files (not the licence's neighbours or anything else in the folder).
      if (!serveFonts || !/^[\w.-]+\.(?:woff2|css)$/.test(rel)) return c.notFound();
      return (await serveFonts(c, rel)) ?? c.notFound();
    });
    // A picture on another site in the widget editor's preview, in a frame of its own (previewPicture.ts).
    app.get(PREVIEW_PICTURE_PATH, previewPicture);
    // The frame's stylesheet, the same file the new console builds in.
    const frameCss = resolveFrameCss();
    if (!frameCss) s.log.warn("the frame stylesheet of @m-ai-a/tokens was not found (/admin/frame.css answers 404)");
    const serveFrame = frameCss ? serveDir({ root: dirname(frameCss), cacheControl: () => "no-cache" }) : null;
    app.get("/admin/frame.css", async (c) => (serveFrame && (await serveFrame(c, basename(frameCss!)))) || c.notFound());
    app.get("/admin/*", async (c) => {
      const rel = c.req.path.slice("/admin/".length) || "index.html";
      if (rel === "index.html") return (await consolePage(c)) ?? c.notFound();
      const bundled = await serveBundle?.(c, rel);
      if (bundled) return bundled;
      return (await serveConsole(c, `admin/${rel}`)) ?? c.notFound();
    });
    // The demo page embeds the widget like a third-party site would, on the console's origin: its own rule (DEMO_CSP).
    app.get("/demo", async (c) => (await serveDemo(c, "demo.html")) ?? c.notFound());
    dropSlash("demo");
    app.get("/demo/demo.js", async (c) => (await serveDemo(c, "demo.js")) ?? c.notFound());
    // Every site, with the installed gallery's widget (null when not installed) and its colour: /demo without parameters
    // shows those. Looked up at most every 10 s, as the page is public; without the database, the sites without widgets.
    const sites = demoSitesPayload();
    let gallery: { at: number; ids: Promise<Map<string, InstalledSite>> } | null = null;
    app.get("/demo/sites.json", async (c) => {
      if (!gallery || Date.now() - gallery.at > 10_000) gallery = { at: Date.now(), ids: findDemoGallery(s.sql) };
      const pending = gallery;
      const ids = await pending.ids.catch((err: unknown) => {
        if (gallery === pending) gallery = null;
        s.log.warn({ err, route: c.req.routePath }, "the demo gallery could not be looked up");
        return new Map<string, InstalledSite>();
      });
      c.header("cache-control", "no-cache");
      return c.json(withInstalled(sites, ids));
    });
  }

  return app;
}
