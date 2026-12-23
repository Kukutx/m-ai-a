/**
 * The lifecycle's scheduled work (1.0.55), one instance at a time (main.ts runs it under a maintenance lock): carry
 * out deletions whose day has come, and send the links of recoveries whose wait has passed. Each item is decided
 * again under its row's lock, so a cancellation at the same moment wins or is seen.
 */
import { LINK_SECONDS } from "../auth/limits.js";
import { linkFor } from "../auth/links.js";
import type { Services } from "../http/env.js";
import { organizationForPeople } from "../lib/firstRunOrganization.js";
import { trySend } from "../lib/mail.js";
import { recordPlatformLog } from "./log.js";
import { lifecycleMailText } from "./lifecycleMail.js";
import { dueRecoveries, endUnsendable, makeRecoveryLink, unsend } from "./recovery.js";
import { deleteTenant, dueDeletions, type DeletionHooks } from "./tenants.js";

type JobServices = Pick<Services, "sql" | "log" | "mailer" | "cfg">;

/** The platform log's actors who are the provider's own: operators (also in a support session), the token and the system. */
const PROVIDER_ACTORS = ["operator", "support", "system"];

/**
 * Deletes the suspended organizations whose scheduled deletion time has passed; returns how many. `hooks` run in each
 * deleting transaction too (a deletion certificate): before the rows go, theirs; after, the platform log's clean-up and
 * its entry of the deletion, then theirs, whose throw keeps the organization.
 */
export async function runDueDeletions(s: JobServices, hooks: DeletionHooks = {}): Promise<number> {
  let n = 0;
  for (const t of await dueDeletions(s.sql)) {
    let r: Awaited<ReturnType<typeof deleteTenant>>;
    try {
      r = await deleteTenant(s.sql, t.id, {
        due: true,
        ...(hooks.beforeDelete ? { beforeDelete: hooks.beforeDelete } : {}),
        // In the deleting transaction, once the organization's rows went.
        afterDelete: async (tx, row) => {
          // What the platform log's entries about it hold of its people goes with it: the details (addresses, a written
          // request, reasons, notes, tickets) and, where anyone of the customer acted (a person, one of its keys), who,
          // from where (IP) and with what (browser). Each entry stays as what was done and when; the provider's own
          // actors (an operator, a support session, the token or the system) stay named. After the rows went: an
          // entry a customer's step wrote while this deletion ran is committed by now (the cascade waited for it).
          await tx`
            UPDATE audit_log SET changes = NULL,
              actor_id = CASE WHEN actor_type IN ${tx(PROVIDER_ACTORS)} THEN actor_id ELSE NULL END,
              actor_name = CASE WHEN actor_type IN ${tx(PROVIDER_ACTORS)} THEN actor_name ELSE NULL END,
              ip = CASE WHEN actor_type IN ${tx(PROVIDER_ACTORS)} THEN ip ELSE NULL END,
              user_agent = CASE WHEN actor_type IN ${tx(PROVIDER_ACTORS)} THEN user_agent ELSE NULL END
            WHERE about_tenant_id = ${row.id} AND tenant_id <> ${row.id}`;
          // The deletion's own entry, which outlives it with the organization's name.
          await recordPlatformLog(tx, null, { action: "tenant.delete", status: 200, tenantId: row.id, changes: { name: row.name }, customerLog: false });
          await hooks.afterDelete?.(tx, row);
        },
      });
    } catch (err) {
      // Nothing of it was deleted: the next round tries again, and the others go on.
      s.log.error({ err, tenant: t.id }, "platform: a scheduled deletion failed and is tried again at the next round");
      continue;
    }
    if (r === "deleted") {
      n++;
      s.log.warn({ tenant: t.id }, "platform: tenant deleted (its scheduled deletion)");
    }
  }
  return n;
}

/** Sends the set-password links of recoveries whose wait has passed; returns how many were sent. */
export async function sendDueRecoveries(s: JobServices): Promise<number> {
  let n = 0;
  for (const { id } of await dueRecoveries(s.sql)) {
    if (!s.mailer.configured) {
      // The link goes by e-mail only: never shown, so without mail the recovery cannot be carried out.
      await endUnsendable(s.sql, id, "mail_off");
      s.log.warn({ recovery: id }, "platform: a recovery of access ended unsent: e-mail is not set up");
      continue;
    }
    const out = await makeRecoveryLink(s.sql, id, (tx, row) =>
      recordPlatformLog(tx, null, { action: "tenant.recovery-link", status: 200, tenantId: row.tenant_id, target: { type: "recovery", id: row.id }, changes: { email: row.email, newAddress: row.new_address } }),
    );
    if (!out.sent) {
      if (out.why !== "gone" && out.why !== "not_due") {
        await endUnsendable(s.sql, id, out.why);
        s.log.warn({ recovery: id, why: out.why }, "platform: a recovery of access ended unsent");
      }
      continue;
    }
    const organisation = await organizationForPeople(s.sql, { id: out.row.tenant_id, name: out.organisation });
    const text = lifecycleMailText({
      kind: "recovery-link", organisation, url: await linkFor(s.sql, s.cfg, { tenantId: out.row.tenant_id }, out.token), hours: Math.round(LINK_SECONDS.invite / 3600), ticket: out.row.ticket,
    });
    if (await trySend(s.mailer, s.log, "recovery-link", { to: out.row.email, ...text })) n++;
    else await unsend(s.sql, id);
  }
  return n;
}

/** One round of both. */
export const lifecycleRound = (s: JobServices, hooks: DeletionHooks = {}) => async (): Promise<void> => {
  await runDueDeletions(s, hooks);
  await sendDueRecoveries(s);
};
