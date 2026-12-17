import { normalizeOrigin, wildcardOrigin } from "@m-ai-a/protocol";
import { parse } from "tldts";
import type { Config } from "../config.js";

/**
 * Browser origin check for public widget endpoints.
 * - No Origin header (server-to-server, curl): allowed; abuse is bounded by rate limits and budgets.
 * - Allowed list must match exactly (scheme://host[:port], compared normalized: lower case, no default
 *   port, no trailing slash), contain "*", or hold a wildcard host (https://*.example.com) that
 *   covers the origin's host. A wildcard on a public suffix (https://*.co.uk) matches nothing.
 * - An empty list allows no browser origin (fail closed).
 */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin) return true;
  if (allowed.includes("*")) return true;
  const normalized = normalizeOrigin(origin).toLowerCase();
  return allowed.some((a) => {
    const entry = normalizeOrigin(a).toLowerCase();
    return entry === normalized || matchesWildcard(normalized, entry);
  });
}

/**
 * True for a wildcard entry whose domain is a public suffix (Public Suffix List, private section
 * included): https://*.co.uk or https://*.github.io would let anyone's site in.
 */
export function publicSuffixWildcard(entry: string): boolean {
  const w = wildcardOrigin(normalizeOrigin(entry).toLowerCase());
  if (!w) return false;
  const p = parse(w.suffix, { allowPrivateDomains: true });
  return p.domain === null || p.publicSuffix === w.suffix;
}

/**
 * A subdomain of the entry's domain at any depth (not the domain itself), with the same scheme and port.
 * Not one under a public suffix inside that domain: https://*.amazonaws.com does not cover
 * bucket.s3.amazonaws.com, where anyone can have a site.
 */
function matchesWildcard(origin: string, entry: string): boolean {
  const w = wildcardOrigin(entry);
  if (!w || !origin.startsWith(w.scheme) || publicSuffixWildcard(entry)) return false;
  const rest = origin.slice(w.scheme.length);
  if (w.port ? !rest.endsWith(w.port) : /:\d+$/.test(rest)) return false;
  const host = w.port ? rest.slice(0, -w.port.length) : rest;
  if (!host.endsWith(`.${w.suffix}`)) return false;
  const sub = host.slice(0, -(w.suffix.length + 1));
  if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(sub)) return false;
  const suffix = parse(host, { allowPrivateDomains: true }).publicSuffix ?? "";
  return !suffix.endsWith(`.${w.suffix}`);
}

/**
 * Where the chat page runs (1.0.55): the origin of CHAT_PAGE_URL, else of PUBLIC_BASE_URL. A widget with its chat page
 * on answers this origin as one of its allowed websites: the page's own requests come from it, framed or not.
 */
export function chatPageOrigin(cfg: Pick<Config, "PUBLIC_BASE_URL" | "CHAT_PAGE_URL">): string {
  return new URL(cfg.CHAT_PAGE_URL ?? cfg.PUBLIC_BASE_URL).origin.toLowerCase();
}

/** Whether a widget's public API answers a browser at `origin`: one of its allowed websites, or its chat page while on. */
export function widgetAllowsOrigin(
  origin: string | undefined,
  widget: { allowed_origins: readonly string[]; features: { chatPage?: boolean } },
  pageOrigin: string,
): boolean {
  if (isOriginAllowed(origin, widget.allowed_origins)) return true;
  return widget.features.chatPage === true && normalizeOrigin(origin ?? "").toLowerCase() === pageOrigin;
}

/** An origin, or a subdomain wildcard, as a CSP source: scheme, host of DNS labels, optional port. */
const CSP_SOURCE = /^https?:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::[1-9][0-9]{0,4})?$/;

/**
 * The chat page's `frame-ancestors` for a widget's allowed websites (1.0.55): each origin and subdomain wildcard,
 * without `*` (any site may run the widget's script, but a site frames the page only when it is named), a wildcard on a
 * public suffix (it allows no site) or anything else that is not a plain origin. None left: `'none'`. A wildcard there
 * covers every subdomain, also one under a public suffix inside the domain, which isOriginAllowed leaves out.
 */
export function frameAncestors(allowed: readonly string[]): string {
  const sources = new Set<string>();
  for (const a of allowed) {
    const entry = normalizeOrigin(a).toLowerCase();
    if (!CSP_SOURCE.test(entry)) continue;
    if (entry.includes("*") && (wildcardOrigin(entry) === null || publicSuffixWildcard(entry))) continue;
    sources.add(entry);
  }
  return sources.size ? [...sources].join(" ") : "'none'";
}
