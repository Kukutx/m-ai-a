/**
 * The installation's console theme (1.0.51): one of the themes of packages/tokens (THEMES), by name, for both consoles.
 * In instance_settings under 'console-theme' ({ name }); the default theme when unset or no longer known. The same
 * rules as the vendor details: the installation's only tenant changes it while the platform API is off, else the
 * platform operator. The pages of both consoles carry it as `data-console-theme` on <html> (http/consolePage.ts).
 */
import type { ConsoleThemePatch, ConsoleThemeView } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { badRequest } from "./errors.js";
import { readInstanceSetting, visibleSaver, writeInstanceSetting, type StoredSetting } from "./instanceSettings.js";
import { iso } from "./time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The themes the product ships, the default first: the keys of THEMES in @m-ai-a/tokens (consoleTheme.test.ts holds them equal). */
export const THEME_NAMES = ["m-ai-a", "institutional"] as const;
export const DEFAULT_THEME = THEME_NAMES[0];

const KEY = "console-theme";

/** A stored or requested name as a theme the product has; anything else is the default. */
export const themeName = (raw: unknown): string => (typeof raw === "string" && (THEME_NAMES as readonly string[]).includes(raw) ? raw : DEFAULT_THEME);

export interface StoredConsoleTheme extends Omit<StoredSetting, "value"> {
  name: string;
}
const stored = (s: StoredSetting): StoredConsoleTheme => ({
  name: themeName((s.value as { name?: unknown } | null)?.name),
  updatedAt: s.updatedAt,
  updatedBy: s.updatedBy,
  updatedByTenant: s.updatedByTenant,
  revision: s.revision,
});

export async function readConsoleTheme(sql: Tx): Promise<StoredConsoleTheme> {
  return stored(await readInstanceSetting(sql, KEY));
}

/**
 * Saves a theme (null: back to the default); 400 for a name the product does not have; null when a tenant may not change
 * it. With `revision`, 409 `changed` when it was saved since.
 */
export async function writeConsoleTheme(sql: Tx, patch: ConsoleThemePatch, by: { name: string | null; tenantId: string | null }): Promise<(StoredConsoleTheme & { changed: boolean }) | null> {
  if (patch.name !== undefined && patch.name !== null && !(THEME_NAMES as readonly string[]).includes(patch.name)) {
    throw badRequest("invalid body", [{ path: "name", message: `must be one of ${THEME_NAMES.join(", ")}`, code: "custom", reason: "theme_unknown" }]);
  }
  // The default is stored as nothing, so a later default stays the default.
  const change = patch.name === undefined ? {} : { name: patch.name === DEFAULT_THEME ? null : patch.name };
  const saved = await writeInstanceSetting(sql, KEY, change, by, patch.revision);
  return saved && { ...stored(saved), changed: saved.changed };
}

export const consoleThemeView = (s: StoredConsoleTheme, editable: boolean, viewer: string | null): ConsoleThemeView => ({
  name: s.name,
  themes: [...THEME_NAMES],
  editable,
  revision: s.revision,
  updatedAt: s.updatedAt ? iso(s.updatedAt) : null,
  updatedBy: visibleSaver(s, viewer),
});

/**
 * The theme for the consoles' pages, which every page load asks for: read at most every THEME_TTL_MS per instance (other
 * instances show a change within that time; this one at once, see forgetConsoleTheme). A failed read gives the default
 * this time and is not kept.
 */
const THEME_TTL_MS = 10_000;
let cached: { at: number; name: Promise<string> } | null = null;
export function pageTheme(sql: Tx, now = Date.now()): Promise<string> {
  if (cached && now - cached.at >= 0 && now - cached.at < THEME_TTL_MS) return cached.name;
  const entry: { at: number; name: Promise<string> } = { at: now, name: Promise.resolve(DEFAULT_THEME) };
  entry.name = readConsoleTheme(sql).then(
    (t) => t.name,
    () => {
      if (cached === entry) cached = null;
      return DEFAULT_THEME;
    },
  );
  cached = entry;
  return entry.name;
}

/** After a change here: this instance's pages show it at once. */
export function forgetConsoleTheme(): void {
  cached = null;
}
