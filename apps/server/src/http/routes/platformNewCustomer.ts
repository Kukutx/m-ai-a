/**
 * A new customer through the platform API: with its first admin key, as scripts and self-hosted installations use it, or
 * (1.0.59) with its first owner invited and no key made; and a new link for that invitation, to the same address or a
 * corrected one, while nobody took it up. Everything a request saves, its log entries included, is one transaction; the
 * e-mail goes after it.
 */
import type { Context, Hono } from "hono";
import { OwnerInvitationInput, OwnerInvitationSent, TenantCreateInput, TenantCreated } from "@m-ai-a/protocol";
import { LINK_SECONDS } from "../../auth/limits.js";
import { linkFor } from "../../auth/links.js";
import { mailLanguage, mailText } from "../../auth/mailTexts.js";
import { ApiError, conflictBecause, forbidden, notFound } from "../../lib/errors.js";
import { trySend } from "../../lib/mail.js";
import { readVendor } from "../../lib/vendor.js";
import { recordPlatformLog } from "../../platform/log.js";
import { operatorName } from "../../platform/operators.js";
import { createWithOwner, inviteAgain, madeByRequest, recordInvitationMail, requestHash, type InviteAgainRefusal, type Invited } from "../../platform/ownerInvitation.js";
import { firstAdminKey, getTenant, insertTenant, nameInUse, setManagement, toTenant } from "../../platform/tenants.js";
import { recordManagementSet } from "../../support/grants.js";
import { confirmedFirst } from "../confirmFirst.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { acting } from "./platformLifecycle.js";

type InTx = import("postgres").TransactionSql<{}>;

type MadeEarlier = Exclude<Awaited<ReturnType<typeof madeByRequest>>, "other" | null>;
/** What a request for a new customer came to: the customer an earlier one made, or this one's with its key or its invitation. */
type Made = { earlier: MadeEarlier } | { earlier: null; id: string; key: string | null; invited: Invited | null };

const T = "Platform: tenants";

/** The code was right, but another call used it. */
const codeWasUsed = (refusal: unknown) => refusal instanceof ApiError && (refusal.details as { cause?: unknown } | undefined)?.cause === "code_used";

/** Who made the link, as console_password_links keeps it; the logs name the operator. */
const ISSUED_BY = "platform:owner-invitation";

const REFUSALS: Record<InviteAgainRefusal, () => Error> = {
  not_found: () => notFound("tenant"),
  no_invitation: () => conflictBecause("no invitation of a first owner is open: it was taken up, or the customer was made without one", "no_invitation"),
  suspended: () => conflictBecause("the customer is suspended: reactivate it first", "tenant_suspended"),
  passwords_off: () => conflictBecause("this organization does not allow passwords: its people sign in with single sign-on", "passwords_off"),
  in_use: () => conflictBecause("somebody else can already enter this organization: its owners invite people, or its access is recovered", "organization_in_use"),
  email_taken: () => conflictBecause("another person of this organization has this address", "email_taken"),
};

export function platformNewCustomerRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;

  /** E-mails the link and keeps whether it left; answers the link itself only when it did not. */
  const deliver = async (r: Invited, managed: boolean): Promise<OwnerInvitationSent> => {
    const url = await linkFor(sql, cfg, { tenantId: r.tenant.id }, r.link.token);
    const answer = { email: r.user.email, expiresAt: r.link.expiresAt.toISOString() };
    if (!s.mailer.configured) return { ...answer, sent: false, url };
    const provider = (await readVendor(sql)).vendor.legalName;
    const text = mailText({ kind: "first-owner", organisation: r.tenant.name, provider, url, hours: LINK_SECONDS.invite / 3600, managed }, r.language);
    const sent = await trySend(s.mailer, s.log, "invite", { to: r.user.email, ...text });
    await recordInvitationMail(sql, r.tenant.id, r.link, sent);
    return { ...answer, sent, ...(sent ? {} : { url }) };
  };

  route(app, {
      method: "post", path: "/v1/platform/tenants", confirm: { action: "platform.key", when: "on-change" }, tag: T, summary: "Create a tenant",
      description:
        "Without `owner`: answers the tenant and its first admin API key, shown once; use it to configure the tenant or to invite its people. " +
        "With `owner` (1.0.59): no key is made; the tenant's first owner is invited with a set-password link (72 hours), e-mailed in `owner.language` " +
        "(default: the installation's) when the server can send e-mail; `invitation.url` only when it was not e-mailed: hand it over. `sector` (whom it " +
        "serves) and `management` go with either; `managed` only by a named operator (`403 operator_required`). `requestKey`, with `owner`: the same " +
        "request sent again answers the tenant it made, with `repeated: true` and without a link, and makes no other; with anything else in it, " +
        "`409 request_key_used`. `409 external_id_taken`; `409 address_is_operator` for an operator's own address. An address a person already uses in " +
        "another tenant is accepted, and nothing in the answer says so: they get a separate access. `sameName`: another tenant has this name (allowed).",
      auth: "platform", permission: "platform:tenants.write", body: TenantCreateInput, response: { status: 201, schema: TenantCreated },
    },
    async (c, { body }) => {
      const op = c.get("operator");
      // As PUT …/management: opening a customer to the operators is a person's decision, never a key's or the shared token's.
      if (body.management === "managed" && (op.kind !== "operator" || !op.id)) {
        throw forbidden("only a named operator, confirming with their code, makes a customer managed", { reason: "operator_required" });
      }
      const customer = body.owner ? { ...body, owner: { ...body.owner, language: body.owner.language ?? mailLanguage() } } : null;
      const request = customer && body.requestKey ? { key: `${op.kind}:${op.id ?? ""}:${body.requestKey}`, hash: requestHash(customer) } : null;
      const madeEarlier = async (tx: InTx): Promise<MadeEarlier | null> => {
        const earlier = request && (await madeByRequest(tx, request.key, request.hash));
        if (earlier === "other") throw conflictBecause("this requestKey already made another tenant: use a new one", "request_key_used");
        return earlier;
      };
      const create = async (): Promise<Made> => (await sql.begin(async (tx): Promise<Made> => {
        // Before the code is asked for: a request sent twice carries the same one, which works once.
        const earlier = await madeEarlier(tx);
        if (earlier) return { earlier };
        await c.get("confirm")?.("platform.key", tx);
        if (body.externalId) {
          const [dup] = await tx`SELECT id FROM tenants WHERE external_id = ${body.externalId}`;
          if (dup) throw conflictBecause(`a tenant with externalId ${body.externalId} already exists (${dup.id})`, "external_id_taken");
        }
        const invited = customer && (await createWithOwner(tx, customer, ISSUED_BY, s.mailer.configured, request));
        const tenant = invited ? invited.tenant : await insertTenant(tx, body);
        const key = invited ? null : await firstAdminKey(tx, tenant.id, body.adminKeyName);
        await recordPlatformLog(tx, c, {
          action: "tenant.create", status: 201, tenantId: tenant.id,
          changes: {
            name: body.name, externalId: body.externalId, ...(body.sector ? { sector: body.sector } : {}),
            ...(invited ? { owner: { email: invited.user.email, language: invited.language } } : { adminKeyName: body.adminKeyName }),
          },
        });
        if (body.management === "managed") {
          const setBy = await operatorName(tx, op.id!, op.email ?? op.name);
          await setManagement(tx, tenant.id, "managed");
          await recordManagementSet(tx, tenant.id, setBy);
          await recordPlatformLog(tx, c, { action: "tenant.management", status: 201, tenantId: tenant.id, changes: { management: "managed", before: "status_only", setBy, ended: [] } });
        }
        return { earlier: null, id: tenant.id, key, invited };
      })) as Made;
      // Sent twice at once, the second finds the code used by the first, which may still be saving the customer.
      const made = await confirmedFirst(c, create, async (refusal) => {
        if (!request || !codeWasUsed(refusal)) return null;
        for (const ms of [0, 100, 200, 400, 800]) {
          await new Promise((r) => setTimeout(r, ms));
          const earlier = (await sql.begin(madeEarlier)) as MadeEarlier | null;
          if (earlier) return { earlier };
        }
        return null;
      });
      const id = made.earlier ? made.earlier.tenantId : made.id;
      const tenant = toTenant((await getTenant(sql, id))!);
      const sameName = await nameInUse(sql, tenant.name, id);
      if (made.earlier) {
        const { email, expiresAt, sent } = made.earlier;
        return c.json({ tenant, sameName, invitation: { email, expiresAt: expiresAt.toISOString(), sent }, repeated: true }, 201);
      }
      s.log.info({ tenant: id }, "platform: tenant created");
      if (!made.invited) return c.json({ tenant, sameName, adminKey: made.key }, 201);
      return c.json({ tenant, sameName, invitation: await deliver(made.invited, body.management === "managed"), repeated: false }, 201);
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/owner-invitation", confirm: { action: "platform.key", when: "on-change" }, tag: T,
      summary: "Invite a tenant's first owner again",
      description:
        "1.0.59. While the first owner of a tenant made with `owner` has not come in: a new link (72 hours) to the same address or, with `email`, to the " +
        "right one; the older link stops working at once, and with a corrected address an open recovery of access for the older one ends. E-mailed when the server can send e-mail; `url` only when it was not e-mailed. `409`: `no_invitation` " +
        "once it was taken up (or for a tenant made with a key), `organization_in_use` once anybody else can enter (a person, an admin key), from when access " +
        "is recovered with `POST /v1/platform/tenants/{id}/recoveries`; `email_taken`, `address_is_operator`, `tenant_suspended`, `passwords_off`. In the " +
        "platform log and the tenant's audit log.",
      auth: "platform", permission: "platform:tenants.write", body: OwnerInvitationInput, response: { status: 200, schema: OwnerInvitationSent },
    },
    async (c, { body }) => {
      const r = await inviteAgain(sql, param(c, "id"), body, ISSUED_BY, s.mailer.configured, {
        by: acting(c).name,
        confirm: async (tx) => void (await c.get("confirm")?.("platform.key", tx)),
        onInvited: async (tx, done) => {
          await recordPlatformLog(tx, c, {
            action: "tenant.owner-invite", status: 200, tenantId: done.tenant.id, target: { type: "user", id: done.user.id },
            changes: { email: done.user.email, language: done.language, ...(done.was ? { was: done.was } : {}) },
          });
          // What a correction ended is its own entry, as when somebody cancels it.
          for (const ended of done.ended) {
            await recordPlatformLog(tx, c, {
              action: "tenant.recovery-cancel", status: 200, tenantId: done.tenant.id, target: { type: "recovery", id: ended.id },
              changes: { by: ended.cancelled_by, why: "address_changed" },
            });
          }
        },
      });
      if (typeof r === "string") throw REFUSALS[r]();
      return c.json(await deliver(r, r.tenant.management === "managed"));
    });
}
