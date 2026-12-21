/**
 * The installation's security.txt (RFC 9116, https://www.rfc-editor.org/rfc/rfc9116): where people report a
 * vulnerability in this service. It names the vendor settings' security contact (lib/vendor.ts) and points to the
 * page /security (http/routes/security.ts) for the policy. Without a contact there is no file: the route answers 404.
 */
import { domainToASCII } from "node:url";

/** A copy someone keeps is good for this many days (RFC 9116 §2.5.5 recommends less than a year): the file is made on each request. */
export const SECURITY_TXT_DAYS = 90;

/** Where the file is (RFC 9116 §3), and the page with the policy. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";
export const SECURITY_PAGE_PATH = "/security";

/**
 * The contact as a URI (RFC 9116 §2.5.3 asks for one, RFC 3986): an https:// page as the URL parser writes it (the host
 * in punycode, the rest percent-encoded); an e-mail address as `mailto:` (RFC 6068 §2): in the part before the @,
 * what a URI cannot hold and `%`, `&`, `;`, `=` and `,` (which separates addresses) percent-encoded; the domain in
 * punycode.
 */
export function contactUri(contact: string): string {
  // The URL parser leaves a few characters RFC 3986 does not allow (such as |): those are percent-encoded too.
  if (/^https:\/\//i.test(contact)) return new URL(contact).href.replace(/[^A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/g, (ch) => encodeURIComponent(ch));
  const address = contact.replace(/^mailto:/i, "");
  const at = address.lastIndexOf("@");
  const local = address.slice(0, at).replace(/%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9\-._~!$'()*+%]/gu, (ch) => encodeURIComponent(ch));
  const domain = address.slice(at + 1);
  return `mailto:${local}@${domainToASCII(domain) || encodeURIComponent(domain)}`;
}

/** An address on this server: PUBLIC_BASE_URL (without a trailing slash) and the path. */
export const onServer = (baseUrl: string, path: string): string => `${baseUrl.replace(/\/+$/, "")}${path}`;

/** The base address is https: only then may the file name itself (Canonical) and the policy (RFC 9116 §2.5.2, §2.5.7). */
export const isHttpsBase = (baseUrl: string): boolean => /^https:\/\//i.test(baseUrl);

/** The server is at the root of its host: only then is its file the host's own (RFC 9116 §3, §3.1). */
const atHostRoot = (baseUrl: string): boolean => new URL(baseUrl).pathname.replace(/\/+$/, "") === "";

/**
 * The languages reports may be written in (Preferred-Languages, RFC 9116 §2.5.8): the installation's language
 * (DEFAULT_LANGUAGE), and English, which RFC 9116 assumes when nothing is said.
 */
export const reportLanguages = (installation: string): string[] => [...new Set([installation, "en"])];

/** The end of the file's validity: SECURITY_TXT_DAYS from the start of today (UTC), so the file is the same all day. */
export function expiresOn(now: Date): string {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(day + SECURITY_TXT_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export interface SecurityTxtInput {
  /** The vendor settings' security contact (an e-mail address, optionally mailto:, or an https:// page); null = not set. */
  contact: string | null;
  /** PUBLIC_BASE_URL. */
  baseUrl: string;
  /** DEFAULT_LANGUAGE. */
  language: string;
  now: Date;
}

/**
 * The file, or null without a contact (RFC 9116 §2.5.3: Contact must always be present). Canonical and Policy only
 * when PUBLIC_BASE_URL is https, as both must begin with https:// (§2.5.2, §2.5.7), and Canonical only when the server
 * is at the root of its host. Lines end with LF (§2.2).
 */
export function securityTxt(x: SecurityTxtInput): string | null {
  if (!x.contact) return null;
  const https = isHttpsBase(x.baseUrl);
  const lines = [
    `Contact: ${contactUri(x.contact)}`,
    `Expires: ${expiresOn(x.now)}`,
    `Preferred-Languages: ${reportLanguages(x.language).join(", ")}`,
    // Canonical only when the server is the host's root: the file applies to the whole host (RFC 9116 §3.1), and under a
    // path the host's own file (its owner's) is the one that applies. The policy is this server's page either way.
    ...(https && atHostRoot(x.baseUrl) ? [`Canonical: ${onServer(x.baseUrl, SECURITY_TXT_PATH)}`] : []),
    ...(https ? [`Policy: ${onServer(x.baseUrl, SECURITY_PAGE_PATH)}`] : []),
  ];
  return `${lines.join("\n")}\n`;
}
