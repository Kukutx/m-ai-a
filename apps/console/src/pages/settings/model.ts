/**
 * Settings as data: each form's values from what the server gives, the body of a save with only the fields this
 * person changed (so a colleague's save of another field stays), the revision check, and the values after someone
 * else saved meanwhile with this person's changes put back. No React here: the page draws these, the tests read them.
 */
import type { ConsoleBrand, ConsoleThemeView, SignInPage, SignInPageView, TenantSettings, VendorSettings, VendorSettingsView } from "@m-ai-a/protocol";
import { contrast, contrastText, themeColors, themeOf, toHex } from "@m-ai-a/tokens";

/** The revision the server gives with a resource (the revision check), or undefined from a server that gives none. */
export const revisionOf = (x: unknown): number | undefined => {
  const r = (x as { revision?: unknown } | null | undefined)?.revision;
  return typeof r === "number" ? r : undefined;
};

/** Two values of a form field alike (texts by their trimmed value; objects by their content). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "string" && typeof b === "string") return a.trim() === b.trim();
  if (a && b && typeof a === "object" && typeof b === "object") return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  return a === b;
}
const sorted = (o: object): unknown =>
  Array.isArray(o) ? o.map((v) => (v && typeof v === "object" ? sorted(v) : v)) : Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v && typeof v === "object" ? sorted(v) : v]));

/** The fields whose value differs between two states of a form. */
export function changedKeys<F extends object>(from: F, to: F): (keyof F)[] {
  return (Object.keys(to) as (keyof F)[]).filter((k) => !sameValue(from[k], to[k]));
}

/** Whether a form holds changes not saved yet. */
export const isDirty = <F extends object>(opened: F, form: F): boolean => changedKeys(opened, form).length > 0;

/**
 * After someone else saved (C15, "Reload and keep my changes"): the saved values, with every field this person changed
 * since the form opened put back. A field both changed keeps this person's value: they see it before saving.
 */
export function keepMyChanges<F extends object>(opened: F, mine: F, saved: F): F {
  const out = { ...saved };
  for (const k of changedKeys(opened, mine)) out[k] = mine[k];
  return out;
}

/** A text field's value for the API: trimmed, null when empty. */
const text = (v: string): string | null => v.trim() || null;
/** A number field's value for the API: null when empty. */
const count = (v: string): number | null => (v.trim() === "" ? null : Number(v));

// ------------------------------------------------------------------ data and usage

export interface DataForm {
  /** Days, or "" for the server's default (forever when it has none). */
  retentionDays: string;
  /** Tokens, or "" for the server's default (no limit when it has none). */
  dailyTokenBudget: string;
  weeklyDigest: boolean;
}

export const dataFormOf = (s: TenantSettings): DataForm => ({
  retentionDays: s.retentionDays === null ? "" : String(s.retentionDays),
  dailyTokenBudget: s.dailyTokenBudget === null ? "" : String(s.dailyTokenBudget),
  weeklyDigest: s.weeklyDigest,
});

/** PATCH /settings: the fields changed (the retention period only from an owner), and the revision read. */
export function dataBody(opened: DataForm, form: DataForm, owner: boolean, revision: number | undefined): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of changedKeys(opened, form)) {
    if (k === "retentionDays") {
      if (owner) body.retentionDays = count(form.retentionDays);
    } else if (k === "dailyTokenBudget") body.dailyTokenBudget = count(form.dailyTokenBudget);
    else body.weeklyDigest = form.weeklyDigest;
  }
  return withRevision(body, revision);
}

/** The periods offered for keeping conversations, in days: a value set elsewhere is shown as "Another period". */
export const RETENTION_CHOICES = [30, 90, 180, 365] as const;

/** Which choice of the retention list a value is: "" (the default), one of RETENTION_CHOICES, or "other". */
export function retentionChoice(days: string): string {
  if (days.trim() === "") return "";
  return (RETENTION_CHOICES as readonly number[]).includes(Number(days)) ? String(Number(days)) : "other";
}

/** Nothing is ever deleted: no period here and none by default on the server. */
export const keptForever = (form: DataForm, serverDefault: number | null | undefined): boolean => !(Number(form.retentionDays) > 0) && !serverDefault;

// ------------------------------------------------------------------ console look (the organisation's brand)

export interface LookForm {
  name: string;
  subtitle: string;
  /** A data URL, or null for none (the installation's mark, else the product's icon). */
  logo: string | null;
  /** As typed: "#1a5fb4", "1a5fb4", "#abc", or "" for the theme's own. */
  accentColor: string;
  supportContact: string;
}

export const lookFormOf = (b: ConsoleBrand): LookForm => ({
  name: b.name ?? "",
  subtitle: b.subtitle ?? "",
  logo: b.logo,
  accentColor: b.accentColor ?? "",
  supportContact: b.supportContact ?? "",
});

/** "#abc", "abc" or "#aabbcc" → "#aabbcc"; "" → null; anything else → undefined (not a colour). */
export function parseHex(value: string): string | null | undefined {
  let v = value.trim().toLowerCase();
  if (!v) return null;
  if (!v.startsWith("#")) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join("")}`;
  return /^#[0-9a-f]{6}$/.test(v) ? v : undefined;
}

/** PATCH /settings with `brand`: the fields changed, and the revision read. */
export function lookBody(opened: LookForm, form: LookForm, revision: number | undefined): Record<string, unknown> {
  const brand: Record<string, unknown> = {};
  for (const k of changedKeys(opened, form)) {
    if (k === "logo") brand.logo = form.logo;
    else if (k === "accentColor") brand.accentColor = parseHex(form.accentColor) ?? null;
    else brand[k] = text(form[k]);
  }
  return withRevision(Object.keys(brand).length ? { brand } : {}, revision);
}

/** Everything the organisation set for its look, removed: the console's default look. */
export const DEFAULT_LOOK: LookForm = { name: "", subtitle: "", logo: null, accentColor: "", supportContact: "" };

/**
 * How the theme shows an accent colour on its light pages: the colour itself, or a darker shade it uses instead so
 * that links and text on it stay readable (4.5:1). `textContrast`: of the button text on the colour itself.
 */
export function accentOnLight(hex: string, theme: string | null | undefined): { shown: string; adjusted: boolean; textContrast: number } {
  const colors = themeColors(themeOf(theme), "light", hex);
  const shown = toHex(colors.primary) ?? hex;
  return { shown, adjusted: shown !== hex, textContrast: contrast(hex, contrastText(hex)) };
}

// ------------------------------------------------------------------ the installation's theme and sign-in page

export interface ThemeForm {
  name: string;
}
export const themeFormOf = (v: ConsoleThemeView): ThemeForm => ({ name: v.name });
/** PATCH /settings/console-theme. */
export const themeBody = (form: ThemeForm, revision: number | undefined): Record<string, unknown> => withRevision({ name: form.name }, revision);

/** The sign-in page's texts written per language. */
export const PAGE_TEXTS = ["title", "text", "serviceText"] as const;
export type PageText = (typeof PAGE_TEXTS)[number];
/** The longest each may be (as the server checks). */
export const PAGE_TEXT_MAX: Record<PageText, number> = { title: 80, text: 200, serviceText: 120 };
/** The page's pictures: addresses on this server. */
export const PAGE_IMAGES = ["logo", "mascot", "background", "serviceLogo", "poweredByLogo"] as const;
/** Names shown with a picture (not written per language). */
export const PAGE_NAMES = ["logoName", "poweredByName"] as const;

export type SignInForm = Record<PageText | (typeof PAGE_IMAGES)[number] | (typeof PAGE_NAMES)[number], string> & {
  /** The main texts' language; "" while it follows the installation's (texts saved before it could be chosen). */
  language: string;
  /** The texts in other languages, by language code: each field "" when not written (the console's own then). */
  texts: Record<string, Record<PageText, string>>;
};

const emptyVersion = (): Record<PageText, string> => ({ title: "", text: "", serviceText: "" });

export function signInFormOf(p: SignInPage): SignInForm {
  const texts: SignInForm["texts"] = {};
  for (const [code, v] of Object.entries(p.texts ?? {})) texts[code] = { ...emptyVersion(), ...Object.fromEntries(PAGE_TEXTS.map((k) => [k, v[k] ?? ""])) };
  return {
    title: p.title ?? "",
    text: p.text ?? "",
    serviceText: p.serviceText ?? "",
    logo: p.logo ?? "",
    mascot: p.mascot ?? "",
    background: p.background ?? "",
    serviceLogo: p.serviceLogo ?? "",
    poweredByLogo: p.poweredByLogo ?? "",
    logoName: p.logoName ?? "",
    poweredByName: p.poweredByName ?? "",
    language: p.language ?? "",
    texts,
  };
}

/** A version with its empty fields left out (people then read the console's own text in that language). */
const versionValue = (v: Record<PageText, string>): Record<string, string> =>
  Object.fromEntries(PAGE_TEXTS.filter((k) => v[k].trim()).map((k) => [k, v[k].trim()]));

/**
 * PATCH /settings/sign-in-page: the fields changed; `texts` whole when any version changed (the server replaces every
 * version with it), each version without its empty fields and without a version left empty.
 */
export function signInBody(opened: SignInForm, form: SignInForm, revision: number | undefined): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of changedKeys(opened, form)) {
    if (k === "texts") {
      const texts: Record<string, Record<string, string>> = {};
      for (const [code, v] of Object.entries(form.texts)) {
        const value = versionValue(v);
        if (Object.keys(value).length) texts[code] = value;
      }
      body.texts = texts;
    } else if (k === "language") body.language = form.language || null;
    else body[k] = text(form[k]);
  }
  return withRevision(body, revision);
}

/** A new version, empty. */
export const newVersion = emptyVersion;

/** How many main texts a version lacks (written in the main language, empty in the version). */
export const missingInVersion = (form: SignInForm, code: string): number =>
  PAGE_TEXTS.filter((k) => form[k].trim() && !form.texts[code]?.[k]?.trim()).length;

/** The page's view: whether this organisation may change it here. */
export const pageEditable = (v: SignInPageView | ConsoleThemeView | VendorSettingsView): boolean => v.editable;

// ------------------------------------------------------------------ vendor details

export type VendorForm = Record<keyof VendorSettings, string>;

export const vendorFormOf = (v: VendorSettings): VendorForm => ({
  legalName: v.legalName ?? "",
  address: v.address ?? "",
  privacyContact: v.privacyContact ?? "",
  securityContact: v.securityContact ?? "",
  supportPeriodMonths: v.supportPeriodMonths === null ? "" : String(v.supportPeriodMonths),
  hostingProvider: v.hostingProvider ?? "",
  hostingCountry: v.hostingCountry ?? "",
});

/** PATCH /settings/vendor: the fields changed, and the revision read. */
export function vendorBody(opened: VendorForm, form: VendorForm, revision: number | undefined): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of changedKeys(opened, form)) body[k] = k === "supportPeriodMonths" ? count(form[k]) : text(form[k]);
  return withRevision(body, revision);
}

// ------------------------------------------------------------------ API keys

/** The access tags with a meaning of their own: everyone, and anyone signed in. Any other tag is a group's name. */
export const EVERYONE = "public";
export const SIGNED_IN = "users";

export type KeyAccess = "everyone" | "signedIn" | "groups";

const names = (list: readonly string[]): string[] => [...new Set(list.map((t) => t.trim()).filter(Boolean))];
/** Group names typed with commas. */
export const groupList = (typed: string): string[] => names(typed.split(","));

/**
 * A new key's tags: it reads as a person would, everyone's knowledge always and "also" what is for anyone signed in or
 * for some groups (the server matches a key's tags as they are, so everyone's knowledge needs "public" among them).
 */
export function keyAccessTags(choice: KeyAccess, groups: readonly string[]): string[] {
  if (choice === "everyone") return [EVERYONE];
  if (choice === "signedIn") return [EVERYONE, SIGNED_IN];
  return [EVERYONE, ...names(groups).filter((t) => t !== EVERYONE)];
}

/** What is wrong with the group names typed, or null: none ("empty"), or a name with an option of its own ("reserved"). */
export function groupsProblem(groups: readonly string[]): { reason: "empty" } | { reason: "reserved"; name: string } | null {
  const list = names(groups);
  if (!list.length) return { reason: "empty" };
  const reserved = list.find((t) => t === EVERYONE || t === SIGNED_IN);
  return reserved ? { reason: "reserved", name: reserved } : null;
}

// ------------------------------------------------------------------ erasing a visitor's data

/** What erasing a visitor removes, counted before asking: conversations (with their dates) and what assistants remember. */
export interface ErasePreview {
  subjectId: string;
  conversations: number;
  /** The first conversation's start and the last one's last activity; null without conversations. */
  from: string | null;
  to: string | null;
  memories: number;
  /** A person on a channel (`channel:<thread>`): their address and the channel's messages go too. */
  channel: boolean;
}

/** The conversations of exactly this visitor among a page of a search (which also matches titles and parts of ids). */
export function ownConversations<T extends { subjectId: string; createdAt: string; updatedAt: string }>(subjectId: string, items: readonly T[]): T[] {
  return items.filter((c) => c.subjectId === subjectId);
}

/** The preview from the conversations found and the memories listed. */
export function erasePreview(subjectId: string, conversations: readonly { createdAt: string; updatedAt: string }[], memories: number): ErasePreview {
  const starts = conversations.map((c) => c.createdAt).sort();
  const ends = conversations.map((c) => c.updatedAt).sort();
  return {
    subjectId,
    conversations: conversations.length,
    from: starts[0] ?? null,
    to: ends.at(-1) ?? null,
    memories,
    channel: subjectId.startsWith("channel:"),
  };
}

/** Nothing to erase: no conversation and nothing remembered. */
export const nothingToErase = (p: ErasePreview): boolean => p.conversations === 0 && p.memories === 0 && !p.channel;

/** The word typed to confirm (in the console's language), compared without case or spaces around it. */
export const confirmed = (typed: string, word: string): boolean => typed.trim().toLocaleLowerCase() === word.trim().toLocaleLowerCase();

// ------------------------------------------------------------------ helpers

function withRevision(body: Record<string, unknown>, revision: number | undefined): Record<string, unknown> {
  return revision === undefined ? body : { ...body, revision };
}

/** Whether a body sends anything but its revision. */
export const sendsChanges = (body: Record<string, unknown>): boolean => Object.keys(body).some((k) => k !== "revision");

export type { TenantSettings };
