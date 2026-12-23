/**
 * The platform area's addresses: what each page keeps in its address (filters), checked as the router reads them.
 * Kept small and apart from the pages, which load only when an operator opens them.
 */
export const CUSTOMER_TABS = ["overview", "people", "sites", "usage", "audit", "access", "settings"] as const;
export type CustomerTab = (typeof CUSTOMER_TABS)[number];

/** As the state badge says them: `activating` is an active one whose first owner has not come in yet, `active` the others. */
export const CUSTOMER_STATUSES = ["activating", "active", "suspended"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_MANAGEMENTS = ["managed", "status_only"] as const;
export type CustomerManagement = (typeof CUSTOMER_MANAGEMENTS)[number];

/** How the customers are shown: as cards in a column per management (the default), or as a table. */
export const CUSTOMER_VIEWS = ["board", "list"] as const;
export type CustomerView = (typeof CUSTOMER_VIEWS)[number];

/** The customers' list: a name to look for, a status, how we look after them, and the view. */
export interface CustomersSearch {
  q?: string;
  status?: CustomerStatus;
  management?: CustomerManagement;
  view?: CustomerView;
}

const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (list.includes(v as T) ? (v as T) : undefined);

export function customersSearch(s: Record<string, unknown>): CustomersSearch {
  const q = text(s.q, 200);
  const status = oneOf(s.status, CUSTOMER_STATUSES);
  const management = oneOf(s.management, CUSTOMER_MANAGEMENTS);
  const view = oneOf(s.view, CUSTOMER_VIEWS);
  return { ...(q ? { q } : {}), ...(status ? { status } : {}), ...(management ? { management } : {}), ...(view ? { view } : {}) };
}

export const GRANT_STATUSES = ["requested", "active", "denied", "cancelled", "expired", "revoked", "ended"] as const;
export type GrantStatus = (typeof GRANT_STATUSES)[number];

export function grantsSearch(s: Record<string, unknown>): { status?: GrantStatus } {
  const status = oneOf(s.status, GRANT_STATUSES);
  return status ? { status } : {};
}

/** The platform log's filters: one customer, what kind of action (a prefix of the action's name). */
export const LOG_KINDS = ["tenant.", "support.", "operators.", "platform-keys.", "vendor."] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export function logSearch(s: Record<string, unknown>): { tenantId?: string; action?: LogKind } {
  const tenantId = typeof s.tenantId === "string" && /^[\w-]{1,64}$/.test(s.tenantId) ? s.tenantId : undefined;
  const action = oneOf(s.action, LOG_KINDS);
  return { ...(tenantId ? { tenantId } : {}), ...(action ? { action } : {}) };
}

export const isCustomerTab = (v: string): v is CustomerTab => (CUSTOMER_TABS as readonly string[]).includes(v);
