/**
 * The installation's security.txt (RFC 9116, https://www.rfc-editor.org/rfc/rfc9116): where people report a
 * vulnerability in this service. It names the vendor settings' security contact (lib/vendor.ts) and points to the
 * page /security (http/routes/security.ts) for the policy. Without a contact there is no file: the route answers 404.
 */

/** A copy someone keeps is good for this many days (RFC 9116 §2.5.5 recommends less than a year): the file is made on each request. */
export const SECURITY_TXT_DAYS = 90;

/** Where the file is (RFC 9116 §3), and the page with the policy. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";
export const SECURITY_PAGE_PATH = "/security";

/** The contact as a URI (RFC 9116 §2.5.3): an e-mail address becomes `mailto:`, an https:// page stays as it is. */
export const contactUri = (contact: string): string => (/^https:\/\//i.test(contact) || /^mailto:/i.test(contact) ? contact : `mailto:${contact}`);

/** An address on this server: PUBLIC_BASE_URL (without a trailing slash) and the path. */
export const onServer = (baseUrl: string, path: string): string => `${baseUrl.replace(/\/+$/, "")}${path}`;

/** The base address is https: only then may the file name itself (Canonical) and the policy (RFC 9116 §2.5.2, §2.5.7). */
export const isHttpsBase = (baseUrl: string): boolean => /^https:\/\//i.test(baseUrl);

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
 * when PUBLIC_BASE_URL is https, as both must begin with https:// (§2.5.2, §2.5.7). Lines end with LF (§2.2).
 */
export function securityTxt(x: SecurityTxtInput): string | null {
  if (!x.contact) return null;
  const https = isHttpsBase(x.baseUrl);
  const lines = [
    `Contact: ${contactUri(x.contact)}`,
    `Expires: ${expiresOn(x.now)}`,
    `Preferred-Languages: ${reportLanguages(x.language).join(", ")}`,
    // The file is looked for at the host's root (RFC 9116 §3), also when the server has a path behind a proxy; the page is the server's.
    ...(https ? [`Canonical: ${new URL(SECURITY_TXT_PATH, x.baseUrl).href}`, `Policy: ${onServer(x.baseUrl, SECURITY_PAGE_PATH)}`] : []),
  ];
  return `${lines.join("\n")}\n`;
}
