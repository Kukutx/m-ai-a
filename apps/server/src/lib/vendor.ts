/**
 * Vendor settings: who supplies and runs this installation (legal name, address, privacy and security contacts,
 * support period, hosting provider and country), for the documents a data-protection officer or a tender asks for.
 * One set per installation, in instance_settings under 'vendor'; empty by default. Shared by every tenant, so a tenant
 * changes them only while it is the installation's only one and the platform API is off (else the operator does),
 * and a tenant never sees the name of another tenant's person who saved them.
 */
import { COUNTRY_CODES, isEuCountry, VendorSettingsPatch, type VendorSettings, type VendorSettingsView } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { iso } from "./time.js";
import { PLATFORM_OPERATOR, readInstanceSetting, tenantMayChangeInstance, visibleSaver, writeInstanceSetting, type StoredSetting } from "./instanceSettings.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const KEY = "vendor";
export const EMPTY_VENDOR: VendorSettings = {
  legalName: null,
  address: null,
  privacyContact: null,
  securityContact: null,
  supportPeriodMonths: null,
  hostingProvider: null,
  hostingCountry: null,
};
const FIELDS = Object.keys(EMPTY_VENDOR) as (keyof VendorSettings)[];

/** Stored settings; a field that no longer passes the checks counts as not set. */
export function toVendor(raw: unknown): VendorSettings {
  const out: VendorSettings = { ...EMPTY_VENDOR };
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  for (const key of FIELDS) {
    const r = VendorSettingsPatch.shape[key].safeParse(stored[key] ?? null);
    if (r.success && r.data !== undefined) (out as Record<string, unknown>)[key] = r.data;
  }
  return out;
}

export interface StoredVendor {
  vendor: VendorSettings;
  updatedAt: Date | null;
  updatedBy: string | null;
  /** The tenant of whoever saved them; null for the platform operator. */
  updatedByTenant: string | null;
  /** See Revision. */
  revision: number;
}

export { PLATFORM_OPERATOR };

const stored = (s: StoredSetting): StoredVendor => ({ vendor: toVendor(s.value), updatedAt: s.updatedAt, updatedBy: s.updatedBy, updatedByTenant: s.updatedByTenant, revision: s.revision });

export async function readVendor(sql: Tx): Promise<StoredVendor> {
  return stored(await readInstanceSetting(sql, KEY));
}

/** Whether a tenant may change them: not with the platform API on, nor once the installation has another tenant. */
export const tenantMayChangeVendor = tenantMayChangeInstance;

/** The country the installation runs in, or null: models on its network are where it is. */
export const hostingCountry = async (sql: Tx): Promise<string | null> => (await readVendor(sql)).vendor.hostingCountry;

/**
 * Applies a change in one statement (writeInstanceSetting): fields left out stay, null clears one. null when a tenant
 * may not change them (another tenant exists). With `revision`, 409 `changed` when they were saved since.
 */
export async function writeVendor(sql: Tx, patch: VendorSettingsPatch, by: { name: string | null; tenantId: string | null }): Promise<(StoredVendor & { changed: boolean }) | null> {
  const change = Object.fromEntries(FIELDS.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  const saved = await writeInstanceSetting(sql, KEY, change, by, patch.revision);
  return saved && { ...stored(saved), changed: saved.changed };
}

const COUNTRIES = COUNTRY_CODES.map((code) => ({ code, eu: isEuCountry(code) }));

/**
 * What the API returns: the settings, whether this caller may change them here, and the countries to choose from.
 * `viewer`: the tenant asking, or null for the platform operator. A person of another tenant is not named (null).
 */
export const vendorView = (s: StoredVendor, editable: boolean, viewer: string | null): VendorSettingsView => ({
  vendor: s.vendor,
  editable,
  hostingInEu: s.vendor.hostingCountry ? isEuCountry(s.vendor.hostingCountry) : null,
  revision: s.revision,
  updatedAt: s.updatedAt ? iso(s.updatedAt) : null,
  updatedBy: visibleSaver(s, viewer),
  countries: COUNTRIES,
});
