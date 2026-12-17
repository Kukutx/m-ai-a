/**
 * The chat page (1.0.55): a widget's chat as a page of its own at /c/{widgetId}, for links, QR codes, apps and the sites
 * that frame it. Only for a website widget with `features.chatPage` on; any other answers 404 as an unknown widget does.
 *
 * Where it is served (ADR 0008: the console's host never serves a page meant to be framed):
 * - with CHAT_PAGE_URL, on that host name of its own: the widget's allowed websites may frame it (frame-ancestors), and
 *   that host answers nothing else (no console, no API, so no cookie of ours lives there); /c/… on the console's host is
 *   sent there;
 * - without it, on the console's host, to be opened directly: frame-ancestors 'none', as every page there.
 *
 * The page holds no chat code: the widget's loader from PUBLIC_BASE_URL, inline in a container that fills the window.
 */
import { randomBytes } from "node:crypto";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { ErrorCode, type ErrorBody } from "@m-ai-a/protocol";
import { frameAncestors } from "../auth/origin.js";
import type { Config } from "../config.js";
import { getAssistant } from "../db/store.js";
import { messages } from "../i18n/messages.js";
import { publicTextsOf } from "../i18n/versions.js";
import type { AppEnv, Services } from "./env.js";
import type { WidgetCache } from "./middleware.js";

type PageConfig = Pick<Config, "PUBLIC_BASE_URL" | "CHAT_PAGE_URL" | "DEFAULT_LANGUAGE">;

/** The paths the chat page's host answers: the page, and the probes a proxy or load balancer may ask it. */
const PAGE_PATH = /^\/c\/([A-Za-z0-9_-]{1,64})$/;
const PROBES = new Set(["/healthz", "/readyz"]);

/** A Host header as a URL's `host`: lower case, without a default port. */
function hostOf(header: string | undefined): string {
  return (header ?? "").trim().toLowerCase().replace(/:(?:80|443)$/, "");
}

/** Which of this server's addresses a request came to, by its Host header. */
export function requestedHost(c: Context, cfg: PageConfig): "page" | "main" | "other" {
  const host = hostOf(c.req.header("host") ?? new URL(c.req.url).host);
  if (cfg.CHAT_PAGE_URL && host === new URL(cfg.CHAT_PAGE_URL).host) return "page";
  return host === new URL(cfg.PUBLIC_BASE_URL).host ? "main" : "other";
}

/**
 * On the chat page's host, everything but the page and the probes is 404: the console, the admin API and the widget's
 * API live on PUBLIC_BASE_URL only. Registered before every other route.
 */
export function chatPageHostGate(cfg: PageConfig): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!cfg.CHAT_PAGE_URL || requestedHost(c, cfg) !== "page" || PAGE_PATH.test(c.req.path) || PROBES.has(c.req.path)) return next();
    const body: ErrorBody = { error: { code: ErrorCode.NotFound, message: "route not found", requestId: c.get("requestId") } };
    return c.json(body, 404);
  };
}

/** The page's rule: scripts, requests and the logo only from the assistant server; framed only where `ancestors` says. */
export function chatPageCsp(api: string, nonce: string, ancestors: string): string {
  return [
    "default-src 'none'",
    `script-src ${api}`,
    // The page's own style, and the widget's in browsers without constructed stylesheets (it takes the loader's nonce).
    `style-src 'nonce-${nonce}'`,
    // blob: files the visitor attaches; data: pictures in the site's colour; https: the widget's own pictures.
    `img-src ${api} data: blob: https:`,
    `connect-src ${api}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** A language's writing direction (Arabic: right to left). */
function direction(lang: string): "rtl" | "ltr" {
  try {
    const locale = new Intl.Locale(lang) as Intl.Locale & { getTextInfo?: () => { direction?: string }; textInfo?: { direction?: string } };
    return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === "rtl" ? "rtl" : "ltr";
  } catch {
    return "ltr";
  }
}

/**
 * The page's style: the chat fills the window, square and without a frame, inside the phone's safe areas; on a wide
 * screen (a laptop, not a frame in a side column) it is a column of readable width, the rest of the window a shade
 * darker. The note shows only when no chat came after 4 seconds (the assistant server unreachable, the widget switched
 * off meanwhile).
 */
const PAGE_STYLE =
  ":root{color-scheme:light dark}html,body{height:100%;margin:0}body{background:Canvas;color:CanvasText;font:1rem/1.5 system-ui,sans-serif}" +
  "#chat{position:fixed;inset:0;box-sizing:border-box;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px)}" +
  "#chat>[data-m-ai-a]{--ga-inline-radius:0;--ga-inline-border:none}" +
  "@media (min-width:60rem){body:has(>#chat){background:color-mix(in srgb,CanvasText 5%,Canvas)}" +
  "#chat{max-width:52rem;margin-inline:auto;box-shadow:0 0 0 1px color-mix(in srgb,CanvasText 10%,Canvas)}}" +
  ".cp-note{position:fixed;inset:0;display:grid;place-items:center;margin:0;padding:24px;text-align:center;visibility:hidden}" +
  "#chat:empty+.cp-note{animation:cp-note 0s 4s forwards}@keyframes cp-note{to{visibility:visible}}.cp-note.cp-now{visibility:visible}";

/** The page: the loader inline in #chat, already open, with no button. */
export function chatPageHtml(p: { lang: string; title: string; note: string; loader: string; widgetId: string; nonce: string }): string {
  const lang = escapeHtml(p.lang);
  return (
    `<!doctype html><html lang="${lang}" dir="${direction(p.lang)}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(p.title)}</title><style nonce="${p.nonce}">${PAGE_STYLE}</style></head>` +
    `<body><main id="chat"></main><p class="cp-note">${escapeHtml(p.note)}</p>` +
    `<script nonce="${p.nonce}" src="${escapeHtml(p.loader)}" data-widget-id="${escapeHtml(p.widgetId)}" data-target="#chat" async></script>` +
    `</body></html>`
  );
}

/** A page that says the chat is not available: an unknown widget, or one whose chat page is off. */
function unavailablePage(c: Context, cfg: PageConfig, nonce: string): Response {
  const lang = cfg.DEFAULT_LANGUAGE;
  const text = escapeHtml(messages(lang).chatPageUnavailable);
  const html =
    `<!doctype html><html lang="${lang}" dir="${direction(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${text}</title><style nonce="${nonce}">${PAGE_STYLE}</style></head>` +
    `<body><p class="cp-note cp-now">${text}</p></body></html>`;
  return pageResponse(c, html, 404, `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
}

function pageResponse(c: Context, html: string, status: number, csp: string): Response {
  return new Response(c.req.method === "HEAD" ? null : html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": csp,
      // The nonce is new on every answer: shared caches keep none.
      "cache-control": "no-cache, private",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
    },
  });
}

/** The page's address for a widget: on the chat page's host when there is one. */
export const chatPageUrl = (cfg: Pick<Config, "PUBLIC_BASE_URL" | "CHAT_PAGE_URL">, widgetId: string): string =>
  `${new URL(cfg.CHAT_PAGE_URL ?? cfg.PUBLIC_BASE_URL).origin}/c/${encodeURIComponent(widgetId)}`;

export function chatPageRoutes(app: Hono<AppEnv>, s: Pick<Services, "cfg" | "sql" | "log">, widgets: WidgetCache): void {
  const cfg = s.cfg;
  const loader = `${cfg.PUBLIC_BASE_URL.replace(/\/$/, "")}/widget/loader.js`;
  const apiOrigin = new URL(cfg.PUBLIC_BASE_URL).origin;
  let warned = false;
  // HEAD as well (Hono answers it with the GET handler, without the body).
  app.get("/c/:widgetId", async (c) => {
    const id = c.req.param("widgetId");
    const nonce = randomBytes(16).toString("base64");
    if (!PAGE_PATH.test(c.req.path)) return unavailablePage(c, cfg, nonce);
    const where = requestedHost(c, cfg);
    // A link to the console's address goes to the page's own host, the only place it is served with a chat page host.
    if (cfg.CHAT_PAGE_URL && where === "main") return c.redirect(`${chatPageUrl(cfg, id)}${new URL(c.req.url).search}`, 302);
    if (cfg.CHAT_PAGE_URL && where === "other" && !warned) {
      warned = true;
      s.log.warn({ host: c.req.header("host") }, "the chat page was asked on a host that is neither PUBLIC_BASE_URL's nor CHAT_PAGE_URL's: no site may frame it there; the reverse proxy must pass the Host header");
    }
    const widget = await widgets.get(id);
    if (!widget || (widget.kind ?? "website") !== "website" || widget.features.chatPage !== true) return unavailablePage(c, cfg, nonce);
    const assistant = await getAssistant(s.sql, widget.tenant_id, widget.assistant_id);
    if (!assistant) return unavailablePage(c, cfg, nonce);
    const local = publicTextsOf(assistant, widget);
    // Framed only on the chat page's own host, and there only by the widget's allowed websites.
    const ancestors = where === "page" ? frameAncestors(widget.allowed_origins) : "'none'";
    const html = chatPageHtml({ lang: local.mainLocale, title: local.assistant.name, note: messages(local.mainLocale).chatPageUnavailable, loader, widgetId: widget.id, nonce });
    return pageResponse(c, html, 200, chatPageCsp(apiOrigin, nonce, ancestors));
  });
}
