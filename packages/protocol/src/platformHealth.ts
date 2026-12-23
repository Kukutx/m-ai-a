/**
 * Platform API (1.0.54): the health of each organisation, as the provider's console lists it. Figures only, computed
 * from what the organisation already stores: never a conversation, a visitor, a person's address or the content of
 * its knowledge (design: provider and customer consoles, §1.1 and §2 item 1).
 */
import { z } from "zod";
import { WidgetKind } from "./channels.js";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();
const Count = z.number().int().min(0);

/** `GET /v1/platform/tenants?health=true`: each item carries `health`. Absent or `false`: the list as before, cheaper for scripts. */
export const TenantHealthQuery = z.object({ health: z.enum(["true", "false"]).optional() });
export type TenantHealthQuery = z.infer<typeof TenantHealthQuery>;

/** One site (widget) of an organisation: its readiness and today's tokens against its daily budget. */
export const SiteHealth = z.object({
  id: Id,
  name: z.string(),
  kind: WidgetKind,
  paused: z.boolean(),
  /** No blocking readiness step is open; null: its readiness check could not be computed. */
  ready: z.boolean().nullable(),
  /** Open readiness steps: `blocking` ones and pieces of `advice`; null as `ready`. */
  open: z.object({ blocking: Count, advice: Count }).nullable(),
  /** Tokens this site used today (UTC day), input and output. */
  tokensToday: Count,
  /** Its daily token budget: its own, else the organisation's, else the installation's; null: no limit. */
  dailyBudget: z.number().int().positive().nullable(),
});
export type SiteHealth = z.infer<typeof SiteHealth>;

export const TenantHealth = z.object({
  /** The latest change to any of its conversations (a question, an answer, a reply); null: none stored. */
  lastConversationAt: Timestamp.nullable(),
  /** The latest console sign-in of any of its people; null: nobody signed in yet. */
  lastSignInAt: Timestamp.nullable(),
  people: z.object({
    /** People who can sign in (not disabled). */
    active: Count,
    owners: Count,
    /**
     * Owners who sign in with a password and have no second factor (authenticator app or passkey). An owner who signs
     * in only through single sign-on is not counted: the organisation's identity provider asks for the second factor.
     */
    ownersWithoutSecondFactor: Count,
  }),
  /**
   * The invitation of the first owner, while nobody took it up (1.0.59): waiting, its e-mail not sent, or its link
   * expired; null: none open. Absent on older servers.
   */
  ownerInvitation: z.enum(["pending", "not_sent", "expired"]).nullable().optional(),
  sites: z.object({
    total: Count,
    paused: Count,
    /** Sites with at least one blocking readiness step open (GET /v1/admin/readiness); null: the check could not be computed. */
    notReady: Count.nullable(),
    /** Blocking readiness steps open, over every site; null as `notReady`. */
    blockingSteps: Count.nullable(),
  }),
  /** Tokens the organisation used today (UTC day), every site, deleted conversations included. */
  tokensToday: Count,
  /**
   * The largest share of a site's daily token budget used today: 0.5 is half, 1 or more is used up; null when no site
   * has a budget.
   */
  budgetUsedToday: z.number().min(0).nullable(),
  /** Sites whose daily token budget is used up today: they answer with quotes only until the next UTC day. */
  sitesOverBudget: Count,
  /** Knowledge sources whose last read failed, and since when the oldest of them fails. */
  failingSources: z.object({ count: Count, since: Timestamp.nullable() }),
  /** Visitors waiting for a person now (as the organisation's Overview counts them). */
  handoffsWaiting: Count,
  /** Each site, on `GET /v1/platform/tenants/{id}` only (the customer page). */
  siteList: z.array(SiteHealth).optional(),
  /** When these figures were computed. */
  computedAt: Timestamp,
});
export type TenantHealth = z.infer<typeof TenantHealth>;
