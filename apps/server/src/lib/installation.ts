/**
 * The installation's language and the first run (1.0.55), in instance_settings under 'installation':
 * `{ language?, setUp? }`. The language chosen in the console wins over DEFAULT_LANGUAGE (the default until then);
 * `setUp` ends the first run, whose console card asks the language and the organization's name once. Migration 096
 * marks an installation that already had an organization as set up, so nothing is asked there.
 */
import type { InstallationInput, InstallationView } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { updateAssistant } from "../db/store.js";
import { isLanguage, LANGUAGE_FILES, LANGUAGES, type Language } from "../i18n/languages/index.js";
import { defaultLanguage, setDefaultLanguage } from "../i18n/messages.js";
import { readInstanceSetting, tenantMayChangeInstance, writeInstanceSetting } from "./instanceSettings.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const KEY = "installation";

export interface Installation {
  /** The language chosen in the console; null: DEFAULT_LANGUAGE. */
  language: Language | null;
  setUp: boolean;
}

export async function readInstallation(sql: Tx): Promise<Installation> {
  const v = (await readInstanceSetting(sql, KEY)).value as { language?: unknown; setUp?: unknown };
  return { language: typeof v.language === "string" && isLanguage(v.language) ? v.language : null, setUp: v.setUp === true };
}

/** The installation's language as stored, else `configured` (DEFAULT_LANGUAGE): set as the server's default language. */
export async function useInstallationLanguage(sql: Tx, configured: Language): Promise<Language> {
  const language = (await readInstallation(sql)).language ?? configured;
  setDefaultLanguage(language);
  return language;
}

/**
 * useInstallationLanguage for a process that goes on without it, the server or a command that writes to people: when the
 * database cannot be read, the language in use stays (DEFAULT_LANGUAGE at the start) and the log says so.
 */
export const followInstallationLanguage = (sql: Tx, configured: Language, log: Pick<Logger, "warn">): Promise<void> =>
  useInstallationLanguage(sql, configured).then(
    () => {},
    (err: unknown) => log.warn({ err }, "the installation's language could not be read"),
  );

/** What the console shows: the first run, the language, the organization's name, whether this caller may set them. */
export async function installationView(sql: Tx, tenantId: string, platformApi: boolean): Promise<InstallationView> {
  const [installation, [tenant], editable] = await Promise.all([
    readInstallation(sql),
    sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${tenantId}`,
    tenantMayChangeInstance(sql, platformApi),
  ]);
  return {
    firstRun: !installation.setUp,
    language: defaultLanguage(),
    languages: LANGUAGES.map((code) => ({ code, name: LANGUAGE_FILES[code].name })),
    organization: tenant?.name ?? "",
    editable,
  };
}

/**
 * Sets the installation's language and the organization's name in one transaction, and ends the first run. On the
 * first run only, what `seed` wrote in another language and nobody changed since is written again in this one
 * (seedTextsIn): later, a demo widget kept as it was may be live on a site, and a save in Settings leaves it alone.
 * null when this tenant may not change them (another tenant exists).
 */
export async function setUpInstallation(sql: Sql, tenantId: string, input: InstallationInput, by: { name: string | null; tenantId: string }): Promise<Language | null> {
  if (!isLanguage(input.language)) return null;
  const to = input.language;
  const done = await sql.begin(async (tx) => {
    const firstRun = !(await readInstallation(tx)).setUp;
    const saved = await writeInstanceSetting(tx, KEY, { language: to, setUp: true }, by);
    if (!saved) return false;
    await tx`UPDATE tenants SET name = ${input.organization}, updated_at = now() WHERE id = ${tenantId}`;
    if (firstRun) for (const from of LANGUAGES) if (from !== to) await seedTextsIn(tx, tenantId, from, to, by.name);
    return true;
  });
  if (!done) return null;
  setDefaultLanguage(to);
  return to;
}

/**
 * The seed's texts in `from`, still as written, become the same texts in `to`, each only where it is unchanged: the
 * first assistant's (a new version of it, by `by`), the demo widget's name and language, the demo source's name.
 * `seed --lang` may have written them in another language than the installation's, so every language is tried.
 */
async function seedTextsIn(tx: Tx, tenantId: string, from: Language, to: Language, by: string | null): Promise<void> {
  const [a, b] = [LANGUAGE_FILES[from], LANGUAGE_FILES[to]];
  const assistants = await tx<{ id: string }[]>`
    SELECT id FROM assistants
    WHERE tenant_id = ${tenantId} AND name = ${a.seed.assistantName} AND greeting = ${a.seed.greeting} AND suggestions = ${tx.json(a.seed.suggestions)}
      AND disclaimer IS NOT DISTINCT FROM ${a.seed.disclaimer} AND coalesce(main_language, ${from}) = ${from}
    FOR NO KEY UPDATE`;
  for (const { id } of assistants)
    await updateAssistant(tx, tenantId, id, { name: b.seed.assistantName, greeting: b.seed.greeting, suggestions: b.seed.suggestions, disclaimer: b.seed.disclaimer, mainLanguage: to }, { by });
  await tx`
    UPDATE widgets SET name = ${b.seedNames.widget}, default_locale = ${to}, revision = revision + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND name = ${a.seedNames.widget} AND default_locale = ${from} AND answer_languages IS NULL`;
  await tx`UPDATE knowledge_sources SET name = ${b.seedNames.source}, revision = revision + 1, updated_at = now() WHERE tenant_id = ${tenantId} AND name = ${a.seedNames.source} AND type = 'manual'`;
}

/** The interval at which a server re-reads the installation's language, so another process's choice reaches it. */
export const INSTALLATION_REFRESH_MS = 60_000;
