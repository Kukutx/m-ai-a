/**
 * The console's sign-in page for the whole installation (1.0.51): the texts beside the form, the images (addresses on
 * this server, hosted by the installation) and the lines about who provides the service. In instance_settings under
 * 'sign-in-page'; empty by default (the product's generic texts, no images). Its texts are in `language` (null: the
 * installation's), with versions in other languages in `texts` (1.0.52). The same rules as the vendor details:
 * the installation's only tenant changes it while the platform API is off, else the platform operator.
 */
import { SignInPagePatch, type SignInPage, type SignInPageView } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { readInstanceSetting, savedByOperator, visibleSaver, writeInstanceSetting, type StoredSetting } from "./instanceSettings.js";
import { iso } from "./time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const KEY = "sign-in-page";
export const EMPTY_SIGN_IN_PAGE: SignInPage = {
  title: null,
  text: null,
  logo: null,
  logoName: null,
  mascot: null,
  background: null,
  serviceText: null,
  serviceLogo: null,
  poweredByName: null,
  poweredByLogo: null,
  language: null,
  texts: {},
};
const FIELDS = Object.keys(EMPTY_SIGN_IN_PAGE) as (keyof SignInPage)[];

/**
 * A stored page; a field that no longer passes the checks counts as not set, and so does a language's version (the
 * others stay). Texts saved before 1.0.52 have no `language`: they are in the installation's (null).
 */
export function toSignInPage(raw: unknown): SignInPage {
  const out: SignInPage = { ...EMPTY_SIGN_IN_PAGE, texts: {} };
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  for (const key of FIELDS) {
    if (key === "texts") continue;
    const r = SignInPagePatch.shape[key].safeParse(stored[key] ?? null);
    if (r.success && r.data !== undefined) (out as Record<string, unknown>)[key] = r.data;
  }
  const versions = stored.texts && typeof stored.texts === "object" ? Object.entries(stored.texts as Record<string, unknown>) : [];
  for (const [code, version] of versions) {
    const r = SignInPagePatch.shape.texts.safeParse({ [code]: version });
    const v = r.success ? r.data?.[code] : undefined;
    if (v && Object.keys(v).length) out.texts![code] = v;
  }
  return out;
}

export interface StoredSignInPage extends Omit<StoredSetting, "value"> {
  page: SignInPage;
}
const stored = (s: StoredSetting): StoredSignInPage => ({ page: toSignInPage(s.value), updatedAt: s.updatedAt, updatedBy: s.updatedBy, updatedByTenant: s.updatedByTenant, revision: s.revision });

export async function readSignInPage(sql: Tx): Promise<StoredSignInPage> {
  return stored(await readInstanceSetting(sql, KEY));
}

/**
 * Applies a change (fields left out stay; null clears one); null when a tenant may not change it (another tenant exists).
 * With `revision`, 409 `changed` when it was saved since.
 */
export async function writeSignInPage(sql: Tx, patch: SignInPagePatch, by: { name: string | null; tenantId: string | null }): Promise<(StoredSignInPage & { changed: boolean }) | null> {
  const change = Object.fromEntries(FIELDS.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  const saved = await writeInstanceSetting(sql, KEY, change, by, patch.revision);
  return saved && { ...stored(saved), changed: saved.changed };
}

/**
 * The page as a signed-in console reads it (GET /v1/admin/me), where its logo and name stand in for an organization that
 * set none: only when they are this organization's or the installation's own (never saved, saved by the platform operator,
 * by this organization, or on an installation with one organization). Another organization's mark, saved while it was the
 * only one (also one since deleted, whose save keeps no author), never names this console: then the product's name and
 * icon do.
 */
export async function signInPageFor(sql: Tx, s: StoredSignInPage, tenantId: string): Promise<SignInPage> {
  if (!s.updatedAt || savedByOperator(s) || s.updatedByTenant === tenantId) return s.page;
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT 1 FROM tenants LIMIT 2) t`;
  return r!.n <= 1 ? s.page : { ...s.page, logo: null, logoName: null };
}

/** What the API returns. `viewer`: the tenant asking, or null for the platform operator. */
export const signInPageView = (s: StoredSignInPage, editable: boolean, viewer: string | null): SignInPageView => ({
  page: s.page,
  editable,
  revision: s.revision,
  updatedAt: s.updatedAt ? iso(s.updatedAt) : null,
  updatedBy: visibleSaver(s, viewer),
});
