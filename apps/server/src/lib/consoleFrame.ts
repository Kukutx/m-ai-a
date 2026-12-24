/**
 * The consoles' frame for the whole installation (1.0.55): a band on top, the content in a box on a background picture,
 * a footer. A setting of its own beside the theme, not a theme: colours stay with the theme. Off by default, and then
 * nothing of it shows. In instance_settings under 'console-frame'; the same rules as the vendor details: the
 * installation's only tenant changes it while the platform API is off, else the platform operator. Its pictures are
 * uploads (checked like the console logo, with their own size limits) served at GET /auth/frame/{slot}; the consoles
 * read the frame in GET /v1/admin/me (`brand.frame`). The sign-in page never shows it.
 */
import { createHash } from "node:crypto";
import {
  ConsoleFramePatch,
  FRAME_BAND_MIN_CONTRAST,
  FRAME_IMAGE_SLOTS,
  FRAME_LOGO_MAX_BYTES,
  FRAME_PICTURE_MAX_BYTES,
  type ConsoleFrame,
  type ConsoleFrameView,
  type FrameImageSlot,
} from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { imageProblem, pictureWithoutMetadata, type LogoImage } from "./brand.js";
import { badRequest } from "./errors.js";
import { readInstanceSetting, savedByOperator, visibleSaver, writeInstanceSetting, type StoredSetting } from "./instanceSettings.js";
import { iso } from "./time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const KEY = "console-frame";

/** The frame as stored: every field, the pictures as data URLs. */
export type StoredFrame = { [K in keyof ConsoleFramePatch]-?: Exclude<ConsoleFramePatch[K], undefined> };

export const EMPTY_FRAME: StoredFrame = {
  enabled: false,
  bandColor: null,
  background: null,
  backgroundDark: null,
  backgroundWidth: null,
  bandLogo: null,
  bandLogoName: null,
  bandLogo2: null,
  bandLogo2Name: null,
  footerText: null,
  footerLogo: null,
  footerLogoName: null,
};
const FIELDS = Object.keys(EMPTY_FRAME) as (keyof StoredFrame)[];

/** What an organization puts in its frame that is its own: its pictures, their names and its footer. */
export const ORGANIZATION_FIELDS = [
  "background", "backgroundDark", "bandLogo", "bandLogoName", "bandLogo2", "bandLogo2Name", "footerText", "footerLogo", "footerLogoName",
] as const satisfies readonly (keyof StoredFrame)[];

/** The largest size of each picture. */
export const IMAGE_LIMITS: Record<FrameImageSlot, number> = {
  background: FRAME_PICTURE_MAX_BYTES,
  backgroundDark: FRAME_PICTURE_MAX_BYTES,
  bandLogo: FRAME_LOGO_MAX_BYTES,
  bandLogo2: FRAME_LOGO_MAX_BYTES,
  footerLogo: FRAME_LOGO_MAX_BYTES,
};

/** Each logo and the field that names it: a logo is never shown without words for those who cannot see it. */
const LOGO_NAMES: [FrameImageSlot, keyof StoredFrame][] = [
  ["bandLogo", "bandLogoName"],
  ["bandLogo2", "bandLogo2Name"],
  ["footerLogo", "footerLogoName"],
];

/** WCAG contrast of white text on `#rrggbb`. */
export function whiteContrast(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05);
}

/**
 * A stored frame; a field that no longer passes the checks counts as not set, a picture too (its bytes are checked
 * again), and so does a logo without its name.
 */
export function toFrame(raw: unknown): StoredFrame {
  const out: StoredFrame = { ...EMPTY_FRAME };
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  for (const key of FIELDS) {
    const r = ConsoleFramePatch.shape[key].safeParse(stored[key] ?? (key === "enabled" ? false : null));
    if (r.success && r.data !== undefined) (out as Record<string, unknown>)[key] = r.data;
  }
  for (const slot of FRAME_IMAGE_SLOTS) {
    const value = out[slot];
    if (value && imageProblem(value, IMAGE_LIMITS[slot])) out[slot] = null;
  }
  for (const [slot, name] of LOGO_NAMES) if (out[slot] && !out[name]) out[slot] = null;
  if (out.bandColor && whiteContrast(out.bandColor) < FRAME_BAND_MIN_CONTRAST) out.bandColor = null;
  return out;
}

/**
 * What is wrong with a change, checked against the frame it changes: each picture's bytes and size, white text on the
 * band's colour, a logo left without its name. Throws a 400 naming each field at fault.
 */
export function checkFramePatch(current: StoredFrame, patch: ConsoleFramePatch): void {
  const details: { path: string; message: string; code: string; reason: string }[] = [];
  for (const slot of FRAME_IMAGE_SLOTS) {
    const value = patch[slot];
    if (!value) continue;
    const p = imageProblem(value, IMAGE_LIMITS[slot]);
    if (p) details.push({ path: slot, message: p.message, code: "custom", reason: `image_${p.kind}` });
  }
  if (patch.bandColor) {
    const ratio = whiteContrast(patch.bandColor);
    if (ratio < FRAME_BAND_MIN_CONTRAST) {
      details.push({
        path: "bandColor",
        message: `white text on it has a contrast of ${(Math.floor(ratio * 100) / 100).toFixed(2)}:1; at least ${FRAME_BAND_MIN_CONTRAST}:1 is needed (choose a darker colour)`,
        code: "custom",
        reason: "band_contrast",
      });
    }
  }
  const next: StoredFrame = { ...current };
  for (const key of FIELDS) if (patch[key] !== undefined) (next as Record<string, unknown>)[key] = patch[key];
  for (const [slot, name] of LOGO_NAMES) {
    if (next[slot] && !next[name]) details.push({ path: name, message: "a logo needs its name, read out in its place", code: "custom", reason: "logo_name" });
  }
  if (details.length) throw badRequest("invalid body", details);
}

/** A change's pictures as they are kept and served, without their metadata (pictureWithoutMetadata); 400 for one with nothing left to draw. */
function picturesWithoutMetadata(patch: ConsoleFramePatch): ConsoleFramePatch {
  const out: ConsoleFramePatch = { ...patch };
  const details: { path: string; message: string; code: "custom"; reason: string }[] = [];
  for (const slot of FRAME_IMAGE_SLOTS) {
    const value = patch[slot];
    if (!value) continue;
    const kept = pictureWithoutMetadata(value);
    if (kept) out[slot] = kept;
    else details.push({ path: slot, message: "is damaged or has too many pixels to show", code: "custom", reason: "image_invalid" });
  }
  if (details.length) throw badRequest("invalid body", details);
  return out;
}

export interface StoredConsoleFrame extends Omit<StoredSetting, "value"> {
  frame: StoredFrame;
}
const stored = (s: StoredSetting): StoredConsoleFrame => ({ frame: toFrame(s.value), updatedAt: s.updatedAt, updatedBy: s.updatedBy, updatedByTenant: s.updatedByTenant });

export async function readConsoleFrame(sql: Tx): Promise<StoredConsoleFrame> {
  return stored(await readInstanceSetting(sql, KEY));
}

/**
 * Applies a change (fields left out stay; null clears one); 400 for a picture, colour or logo that does not pass;
 * null when a tenant may not change it (another tenant exists). One change at a time: the check reads the frame the
 * write changes (a lock of the transaction, also before the first save), so two changes at once never leave a logo
 * without its name. In the caller's transaction when given one (the caller then forgets the cached frame once it
 * commits, forgetConsoleFrame); else in its own, and this instance's consoles show it at once.
 */
export async function writeConsoleFrame(
  sql: Tx,
  patch: ConsoleFramePatch,
  by: { name: string | null; tenantId: string | null },
): Promise<(StoredConsoleFrame & { changed: boolean; cleared: (keyof StoredFrame)[] }) | null> {
  const write = async (tx: Tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`instance-settings:${KEY}`}, 0))`;
    const current = await readConsoleFrame(tx);
    // An organization's frame taken over by someone else (the operator, or the organization left after its saver was
    // deleted; a deleted saver leaves no author, which is nobody's own save): what that organization put in it goes
    // unless sent again, so it never shows in other consoles. The operator keeps the rest (on or off, colour, width);
    // an organization starts from nothing, as its Settings show. The operator's frame is the installation's: kept.
    const own = savedByOperator(current) || (by.tenantId !== null && current.updatedByTenant === by.tenantId);
    const theirs = current.updatedAt !== null && !own;
    const base: Partial<StoredFrame> | null = !theirs ? null : by.tenantId === null ? Object.fromEntries(ORGANIZATION_FIELDS.map((k) => [k, null])) : EMPTY_FRAME;
    const full: ConsoleFramePatch = base ? { ...base, ...patch } : patch;
    checkFramePatch(base ? { ...current.frame, ...base } : current.frame, patch);
    const kept = picturesWithoutMetadata(full);
    // Off is the default, stored as nothing, like every field left empty.
    const change = Object.fromEntries(FIELDS.filter((k) => kept[k] !== undefined).map((k) => [k, k === "enabled" ? kept.enabled || null : kept[k]]));
    // What the takeover removed that the request did not name, for the audit entry.
    const cleared = base ? FIELDS.filter((k) => k in base && patch[k] === undefined && current.frame[k] !== EMPTY_FRAME[k]) : [];
    const saved = await writeInstanceSetting(tx, KEY, change, by);
    return saved && { saved, cleared };
  };
  const result = "savepoint" in sql ? await write(sql) : ((await (sql as Sql).begin((tx) => write(tx))) as Awaited<ReturnType<typeof write>>);
  if (!("savepoint" in sql)) forgetConsoleFrame();
  return result && { ...stored(result.saved), changed: result.saved.changed, cleared: result.cleared };
}

/**
 * When an organization is deleted: what it put in the installation's frame, if it saved it last, goes with it (its
 * pictures, their names and its footer). Inside the deletion's transaction, before its name as the saver is cleared;
 * the caller forgets the cached frame after the commit.
 */
export async function dropOrganizationFrame(tx: Tx, tenantId: string): Promise<void> {
  await tx`UPDATE instance_settings SET value = value - string_to_array(${ORGANIZATION_FIELDS.join(",")}, ',') WHERE key = ${KEY} AND updated_by_tenant = ${tenantId}`;
}

/** A picture's place in its address: kebab-case, `backgroundDark` → `background-dark`, `bandLogo2` → `band-logo-2`. */
export const slotPath = (slot: FrameImageSlot) => slot.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
/** The picture an address names, or null. */
export const slotFromPath = (path: string): FrameImageSlot | null => FRAME_IMAGE_SLOTS.find((s) => slotPath(s) === path) ?? null;

/** A picture as bytes to serve (the console logo's shape). */
function imageOf(dataUrl: string | null): LogoImage | null {
  if (!dataUrl) return null;
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  return { type: dataUrl.slice(5, dataUrl.indexOf(";")), bytes, hash: createHash("sha256").update(bytes).digest("base64url").slice(0, 16) };
}

/** The frame worked out once per read: its fields, and each picture's bytes and address. */
export interface ReadyFrame {
  stored: StoredConsoleFrame;
  images: Record<FrameImageSlot, LogoImage | null>;
  /** The images as addresses on this server, null without one. */
  frame: ConsoleFrame;
}

export function readyFrame(s: StoredConsoleFrame): ReadyFrame {
  const images = Object.fromEntries(FRAME_IMAGE_SLOTS.map((slot) => [slot, imageOf(s.frame[slot])])) as Record<FrameImageSlot, LogoImage | null>;
  const url = (slot: FrameImageSlot) => {
    const img = images[slot];
    return img ? `/auth/frame/${slotPath(slot)}?v=${img.hash}` : null;
  };
  return {
    stored: s,
    images,
    frame: {
      ...s.frame,
      background: url("background"),
      backgroundDark: url("backgroundDark"),
      bandLogo: url("bandLogo"),
      bandLogo2: url("bandLogo2"),
      footerLogo: url("footerLogo"),
    },
  };
}

/**
 * Whether a signed-in console of `tenantId` shows the frame: only the installation's own (never saved, or saved by the
 * platform operator) or this organization's. Another organization's frame, saved while it was the only one, never shows
 * here, nor one whose saver was deleted (its save keeps no author): its logos, their names and its footer are that
 * organization's.
 */
export function frameShownTo(s: Pick<StoredSetting, "updatedAt" | "updatedBy" | "updatedByTenant">, tenantId: string): boolean {
  return !s.updatedAt || savedByOperator(s) || s.updatedByTenant === tenantId;
}

export const consoleFrameView = (r: ReadyFrame, editable: boolean, viewer: string | null): ConsoleFrameView => ({
  frame: r.frame,
  editable,
  updatedAt: r.stored.updatedAt ? iso(r.stored.updatedAt) : null,
  updatedBy: visibleSaver(r.stored, viewer),
  limits: { picture: FRAME_PICTURE_MAX_BYTES, logo: FRAME_LOGO_MAX_BYTES },
});

/**
 * The frame for the consoles' pages and its pictures, which every page load asks for: read at most every FRAME_TTL_MS
 * per instance (other instances show a change within that time; this one at once, see forgetConsoleFrame). A failed
 * read is not kept.
 */
const FRAME_TTL_MS = 10_000;
let cached: { at: number; frame: Promise<ReadyFrame> } | null = null;
export function cachedConsoleFrame(sql: Tx, now = Date.now()): Promise<ReadyFrame> {
  if (cached && now - cached.at >= 0 && now - cached.at < FRAME_TTL_MS) return cached.frame;
  const entry = { at: now, frame: readConsoleFrame(sql).then(readyFrame) };
  cached = entry;
  entry.frame.catch(() => {
    if (cached === entry) cached = null;
  });
  return entry.frame;
}

/** After a change here: this instance shows it at once. */
export function forgetConsoleFrame(): void {
  cached = null;
}

/** How often a picture's address of a version this instance does not hold yet may make it read the frame again. */
const FRAME_REFRESH_MS = 1_000;

/**
 * The frame for a picture's address, which names the picture's version (`?v=`, its hash): when the copy here holds
 * another version (the frame was changed on another instance) and is older than FRAME_REFRESH_MS, it is read again, so
 * a new address serves the new picture. At most once a FRAME_REFRESH_MS, so addresses of no current version cost no more.
 */
export function consoleFrameFor(sql: Tx, slot: FrameImageSlot, version: string | undefined, now = Date.now()): Promise<ReadyFrame> {
  const current = cachedConsoleFrame(sql, now);
  if (!version) return current;
  return current.then((ready) => {
    const age = cached ? now - cached.at : 0;
    if (ready.images[slot]?.hash === version || (age >= 0 && age < FRAME_REFRESH_MS)) return ready;
    forgetConsoleFrame();
    return cachedConsoleFrame(sql, now);
  });
}
