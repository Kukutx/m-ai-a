/**
 * A pack's one form, byte for byte: the top-level parts in a fixed order, every other object's keys sorted by their
 * UTF-16 code units, the sections sorted by slug (or machine name), two-space indent, LF, no dates. Two exports of an
 * unchanged assistant are identical. The checksum is computed after reading a file, from a form any tool can write
 * (docs/export-import.md#the-checksum), so a file an editor reformatted or reordered has the same one.
 */
import { createHash } from "node:crypto";

/** Top-level parts in the order a file shows them; any other part follows, sorted. */
const TOP = ["format", "formatVersion", "minProductVersion", "requires", "id", "name", "description", "version", "inputs", "assistant", "widgets", "sources", "playbooks", "actions", "mcpServers", "evalSuites", "info"];

/** Sections whose order means nothing, and the field each is sorted by. */
const SORTED_BY: Record<string, string> = { inputs: "name", widgets: "slug", sources: "slug", playbooks: "name", actions: "name", mcpServers: "name", evalSuites: "slug" };

/** UTF-16 code-unit order, the order RFC 8785 sorts keys by (also for keys that look like numbers). */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * JSON with every object's keys in code-unit order, written by hand: JSON.stringify puts keys that look like array
 * indices ("9", "10") first in numeric order. `indent` "" writes no whitespace at all (RFC 8785); strings and numbers
 * are written as JSON.stringify writes them, which is what RFC 8785 asks.
 */
export function canonicalJson(value: unknown, indent = "", level = 0, keys?: (o: Record<string, unknown>) => string[]): string {
  if (value === undefined || typeof value === "function") return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  const open = indent ? `\n${indent.repeat(level + 1)}` : "";
  const close = indent ? `\n${indent.repeat(level)}` : "";
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[${value.map((x) => open + canonicalJson(x, indent, level + 1)).join(",")}${close}]`;
  }
  const o = value as Record<string, unknown>;
  const names = (keys ? keys(o) : Object.keys(o).sort(byCodeUnit)).filter((k) => Object.hasOwn(o, k) && o[k] !== undefined);
  if (!names.length) return "{}";
  return `{${names.map((k) => `${open}${JSON.stringify(k)}:${indent ? " " : ""}${canonicalJson(o[k], indent, level + 1)}`).join(",")}${close}}`;
}

const sortField = (list: unknown, field: string): unknown => {
  if (!Array.isArray(list) || !list.every((x) => isObject(x) && typeof x[field] === "string")) return list;
  return [...list].sort((a, b) => byCodeUnit((a as Record<string, string>)[field]!, (b as Record<string, string>)[field]!));
};

/** The document with its sections sorted (keys are ordered when written). */
const withSortedSections = (doc: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.keys(doc).map((k) => [k, SORTED_BY[k] ? sortField(doc[k], SORTED_BY[k]) : doc[k]]));

/** The top-level parts in the order a file shows them. */
const topOrder = (o: Record<string, unknown>) => [...TOP.filter((k) => Object.hasOwn(o, k)), ...Object.keys(o).filter((k) => !TOP.includes(k)).sort(byCodeUnit)];

/** The document's bytes: its one form, two-space indent, LF, a final line break. */
export const packText = (doc: Record<string, unknown>): string => `${canonicalJson(withSortedSections(doc), "  ", 0, topOrder)}\n`;

/** Every string, keys included, in Unicode NFC: a text typed on another system may arrive decomposed. */
function nfc(value: unknown): unknown {
  if (typeof value === "string") return value.normalize("NFC");
  if (Array.isArray(value)) return value.map(nfc);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.normalize("NFC"), nfc(v)]));
  return value;
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * SHA-256 (hex) of the document without `info`: its sections sorted by slug or machine name, every string and key in
 * NFC, written as RFC 8785 JSON (no whitespace, keys in code-unit order).
 */
export function packChecksum(doc: Record<string, unknown>): string {
  const { info: _info, ...rest } = doc;
  return sha256(canonicalJson(nfc(withSortedSections(rest))));
}

/** The bytes of the document without indentation, as a client sends it back in an import (PACK_LIMITS.bytes). */
export const compactSize = (doc: unknown): number => Buffer.byteLength(JSON.stringify(doc), "utf8");

/** SHA-256 of one object's form, written as the checksum is. */
export const formChecksum = (value: unknown): string => sha256(canonicalJson(nfc(value)));

/** A slug from a name: lower-case letters, digits and `-`, at most 64 characters; not one of `taken`. */
export function slugify(name: string, taken: ReadonlySet<string>, fallback: string): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || fallback;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** An input's name made of its parts (`source`, `servizi`, `url`): lower-case letters, digits and `_`; not one of `taken`. */
export function inputName(parts: string[], taken: ReadonlySet<string>): string {
  const base = parts
    .map((p) => p.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""))
    .filter(Boolean)
    .join("_")
    .slice(0, 120)
    .replace(/_+$/, "");
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/**
 * How much of an address a file may suggest. `origin`: the scheme and host only, for addresses that may carry a key
 * in any part (actions, MCP servers, api and feed sources: a webhook's path, `?api_key=`, `#access_token=`).
 * `path`: the path too, for pages that are crawled and cited (url, sitemap and website sources), whose path is public.
 */
export type AddressKind = "origin" | "path";

/** The parts of an address: as the URL parser reads it (user names after three slashes too), else as text. */
export function addressParts(address: string): { origin: string; path: string; credentials: boolean; query: boolean; fragment: boolean } | null {
  // The path as written: an action's {name} placeholders stay as they are.
  const written = /^([a-z][a-z0-9+.-]*:)\/*([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(address);
  if (!written) return null;
  const [, scheme, authority, path, query, fragment] = written as unknown as [string, string, string, string, string | undefined, string | undefined];
  try {
    const u = new URL(address);
    if ((u.protocol === "http:" || u.protocol === "https:") && u.host) {
      return { origin: `${u.protocol}//${u.host}`, path, credentials: !!(u.username || u.password) || authority.includes("@"), query: !!u.search || query !== undefined, fragment: !!u.hash || fragment !== undefined };
    }
  } catch {
    /* read as text below: a host with {placeholders} is not a URL */
  }
  const at = authority.lastIndexOf("@");
  return { origin: `${scheme}//${at >= 0 ? authority.slice(at + 1) : authority}`, path, credentials: at >= 0, query: query !== undefined, fragment: fragment !== undefined };
}

/**
 * The address to suggest. Never its user name or password, query string or fragment, and for `origin` never its path:
 * any of them may hold a key, and a list of secret-looking names would miss `key`, `code` or `sig`. `incomplete` when
 * something was left out: the import asks for the address in full.
 */
export function suggestedAddress(address: string, kind: AddressKind): { suggested: string; incomplete: boolean } {
  const p = addressParts(address);
  if (!p) return { suggested: "", incomplete: true };
  const keepsPath = kind === "path";
  const cutPath = !keepsPath && p.path !== "" && p.path !== "/";
  return { suggested: keepsPath ? `${p.origin}${p.path}` : p.origin, incomplete: p.credentials || p.query || p.fragment || cutPath };
}

/** The scheme and host of an address, never more (what a dry run may show of a stored one). */
export const originOf = (address: string): string => addressParts(address)?.origin ?? "";

/** The host of an address (with its port), or null. */
export function hostOf(address: string): string | null {
  try {
    const u = new URL(address);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host || null : null;
  } catch {
    return null;
  }
}

/** Every string of a value with its keys: compared as lists, so a key with a dot in it never stands for a path. */
export function* stringsOf(value: unknown, keys: string[] = []): Generator<[string[], string]> {
  if (typeof value === "string") yield [keys, value];
  else if (Array.isArray(value)) for (let i = 0; i < value.length; i++) yield* stringsOf(value[i], [...keys, String(i)]);
  else if (isObject(value)) for (const [k, v] of Object.entries(value)) yield* stringsOf(v, [...keys, k]);
}

/** Keys as a path for people (`sources.0.url`). */
export const pathOf = (keys: (string | number)[]): string => keys.join(".");
