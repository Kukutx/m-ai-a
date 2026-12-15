/**
 * The console's sign-in page for the whole installation (1.0.51): the texts beside the form, the images (addresses on
 * this server, hosted by the installation) and the lines about who provides the service. In instance_settings under
 * 'sign-in-page'; empty by default (the product's generic texts, no images). The same rules as the vendor details:
 * the installation's only tenant changes it while the platform API is off, else the platform operator.
 */
import { SignInPagePatch, type SignInPage, type SignInPageView } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { readInstanceSetting, visibleSaver, writeInstanceSetting, type StoredSetting } from "./instanceSettings.js";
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
};
const FIELDS = Object.keys(EMPTY_SIGN_IN_PAGE) as (keyof SignInPage)[];

/** A stored page; a field that no longer passes the checks counts as not set. */
export function toSignInPage(raw: unknown): SignInPage {
  const out: SignInPage = { ...EMPTY_SIGN_IN_PAGE };
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  for (const key of FIELDS) {
    const r = SignInPagePatch.shape[key].safeParse(stored[key] ?? null);
    if (r.success && r.data !== undefined) (out as Record<string, unknown>)[key] = r.data;
  }
  return out;
}

export interface StoredSignInPage extends Omit<StoredSetting, "value"> {
  page: SignInPage;
}
const stored = (s: StoredSetting): StoredSignInPage => ({ page: toSignInPage(s.value), updatedAt: s.updatedAt, updatedBy: s.updatedBy, updatedByTenant: s.updatedByTenant });

export async function readSignInPage(sql: Tx): Promise<StoredSignInPage> {
  return stored(await readInstanceSetting(sql, KEY));
}

/** Applies a change (fields left out stay; null clears one); null when a tenant may not change it (another tenant exists). */
export async function writeSignInPage(sql: Tx, patch: SignInPagePatch, by: { name: string | null; tenantId: string | null }): Promise<(StoredSignInPage & { changed: boolean }) | null> {
  const change = Object.fromEntries(FIELDS.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  const saved = await writeInstanceSetting(sql, KEY, change, by);
  return saved && { ...stored(saved), changed: saved.changed };
}

/** What the API returns. `viewer`: the tenant asking, or null for the platform operator. */
export const signInPageView = (s: StoredSignInPage, editable: boolean, viewer: string | null): SignInPageView => ({
  page: s.page,
  editable,
  updatedAt: s.updatedAt ? iso(s.updatedAt) : null,
  updatedBy: visibleSaver(s, viewer),
});
