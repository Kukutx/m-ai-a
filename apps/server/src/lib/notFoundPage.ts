/**
 * What a person reads at an address that does not exist (1.0.58). Programs keep the JSON error: only a browser's
 * navigation outside the API gets this page. In Italian and English, the installation's look, no script; nothing of
 * the request is written into it.
 */
import { createHash } from "node:crypto";
import { DEFAULT_THEME } from "./consoleTheme.js";
import type { PageLanguage } from "./securityPage.js";

/** The addresses programs use: their 404 is always JSON. */
const API_ROOTS = ["/v1", "/auth", "/mcp", "/healthz", "/readyz", "/metrics", "/openapi.json", "/.well-known"];
const isApiPath = (path: string): boolean => API_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));

/** Whether Accept names HTML, weighted at least as high as JSON (at the same weight, the one written first). */
function prefersHtml(accept: string): boolean {
  const ranked = accept.split(",").map((part, i) => {
    const [type = "", ...params] = part.trim().toLowerCase().split(";");
    const q = Number(params.find((p) => p.trim().startsWith("q="))?.trim().slice(2) ?? 1);
    return { type: type.trim(), q: Number.isFinite(q) ? q : 0, i };
  });
  const html = ranked.find((r) => r.type === "text/html" && r.q > 0);
  const json = ranked.find((r) => (r.type === "application/json" || r.type === "application/*") && r.q > 0);
  return !!html && (!json || html.q > json.q || (html.q === json.q && html.i < json.i));
}

/** A person's navigation. A browser says so itself (Sec-Fetch-Mode); without that header, Accept tells. */
export function isPageVisit(method: string, path: string, accept: string | undefined, fetchMode: string | undefined): boolean {
  if ((method !== "GET" && method !== "HEAD") || isApiPath(path)) return false;
  return fetchMode ? fetchMode === "navigate" : prefersHtml(accept ?? "");
}

/**
 * The way from an address back to the server's root ("" or "../…"), so that the page's links follow it behind a path
 * prefix. Only the number of slashes is taken from the address.
 */
export const toRoot = (pathname: string): string => "../".repeat(Math.max(0, pathname.split("/").length - 2));

const WORDS: Record<PageLanguage, { title: string; text: string; signIn: string }> = {
  it: {
    title: "Pagina non trovata",
    text: "A questo indirizzo non c'è nessuna pagina. Controlla che sia scritto correttamente.",
    signIn: "Vai all'accesso per chi gestisce il servizio",
  },
  en: {
    title: "Page not found",
    text: "There is no page at this address. Check that it is written correctly.",
    signIn: "Go to the sign-in for those who run the service",
  },
};

/** The console theme's variables (themes.css, when served) with the default theme's colours as fallbacks. */
const STYLE = `
:root{color-scheme:light dark;--page:#f3f6f6;--card:#fff;--line:#dde8e8;--text:#2b3f42;--head:#12302f;--link:#0b7a81}
@media (prefers-color-scheme:dark){:root{--page:#0e1718;--card:#152122;--line:#263a3b;--text:#d5e3e3;--head:#f0f7f7;--link:#54a5aa}}
body{margin:0;background:var(--bg,var(--page));color:var(--fg,var(--text));font:1rem/1.6 var(--font-text,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}
main{max-width:32rem;margin:0 auto;padding:4rem 1rem 2rem}
.card{background:var(--panel,var(--card));border:1px solid var(--border,var(--line));border-radius:var(--radius-base,.625rem);padding:1.5rem}
h1{font-family:var(--font-heading,inherit);color:var(--ink,var(--head));font-size:1.5rem;line-height:1.25;margin:0 0 .75rem}
p{margin:0}
p+p{margin-top:1rem}
a{color:var(--accent,var(--link));text-underline-offset:.15em}
a:focus-visible{outline:2px solid var(--ring,var(--link));outline-offset:2px;border-radius:2px}
`;

/** Styles and fonts from this server and the page's own (by hash); nothing else loads, runs, frames or is sent. */
export const NOT_FOUND_CSP =
  `default-src 'none'; style-src 'self' 'sha256-${createHash("sha256").update(STYLE).digest("base64")}'; font-src 'self'; ` +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface NotFoundPageInput {
  language: PageLanguage;
  theme: string;
  /** toRoot() of the address, and whether the console (its stylesheets and sign-in) is served (SERVE_CONSOLE). */
  root: string;
  console: boolean;
}

export function notFoundPage(x: NotFoundPageInput): string {
  const w = WORDS[x.language];
  const theme = x.theme !== DEFAULT_THEME && /^[a-z0-9-]+$/.test(x.theme) ? ` data-console-theme="${x.theme}"` : "";
  const sheets = x.console ? `<link rel="stylesheet" href="${x.root}admin/fonts/fonts.css">\n<link rel="stylesheet" href="${x.root}admin/themes.css">\n` : "";
  // "/" only redirects to the console: without it there is nowhere to send a visitor.
  const onward = x.console ? `<p><a href="${x.root}admin/">${w.signIn}</a></p>\n` : "";
  return `<!doctype html>
<html lang="${x.language}"${theme}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${w.title}</title>
${sheets}<style>${STYLE}</style>
</head>
<body>
<main>
<div class="card">
<h1>${w.title}</h1>
<p>${w.text}</p>
${onward}</div>
</main>
</body>
</html>
`;
}
