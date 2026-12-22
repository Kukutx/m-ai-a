/**
 * The lifecycle's scheduled work (1.0.55), one instance at a time (main.ts runs it under a maintenance lock): carry
 * out deletions whose day has come, and send the links of recoveries whose wait has passed. Each item is decided
 * again under its row's lock, so a cancellation at the same moment wins or is seen.
 */
import { LINK_SECONDS } from "../auth/limits.js";
import { linkUrl } from "../auth/links.js";
import type { Services } from "../http/env.js";
import { trySend } from "../lib/mail.js";
import { recordPlatformLog } from "./log.js";
import { lifecycleMailText } from "./lifecycleMail.js";
import { dueRecoveries, endUnsendable, makeRecoveryLink, unsend } from "./recovery.js";
import { deleteTenant, dueDeletions, type DeletionHooks } from "./tenants.js";

type JobServices = Pick<Services, "sql" | "log" | "mailer" | "cfg">;

/**
 * Deletes the suspended organizations whose scheduled deletion time has passed; returns how many. `hooks` run in each
 * deleting transaction too (a deletion certificate): the platform log's entry first, then theirs; after the rows went,
 * theirs, whose throw keeps the organization.
 */
export async function runDueDeletions(s: JobServices, hooks: DeletionHooks = {}): Promise<number> {
  let n = 0;
  for (const t of await dueDeletions(s.sql)) {
    let r: Awaited<ReturnType<typeof deleteTenant>>;
    try {
      r = await deleteTenant(s.sql, t.id, {
        due: true,
        // In the deleting transaction, before the organization's rows go: the platform log's entry outlives them.
        beforeDelete: async (tx, row) => {
          // What the platform log's entries about it hold of its people goes with it: the details (addresses, a written
          // request, reasons, notes, tickets) and, where one of its own people acted, who (id, address), from where (IP)
          // and with what (browser). Each entry stays as what was done and when; an operator's stays named.
          await tx`
            UPDATE audit_log SET changes = NULL,
              actor_id = CASE WHEN actor_type = 'user' THEN NULL ELSE actor_id END,
              actor_name = CASE WHEN actor_type = 'user' THEN NULL ELSE actor_name END,
              ip = CASE WHEN actor_type = 'user' THEN NULL ELSE ip END,
              user_agent = CASE WHEN actor_type = 'user' THEN NULL ELSE user_agent END
            WHERE about_tenant_id = ${row.id} AND tenant_id <> ${row.id}`;
          await recordPlatformLog(tx, null, { action: "tenant.delete", status: 200, tenantId: row.id, changes: { name: row.name }, customerLog: false });
          await hooks.beforeDelete?.(tx, row);
        },
        ...(hooks.afterDelete ? { afterDelete: hooks.afterDelete } : {}),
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
    const text = lifecycleMailText({
      kind: "recovery-link", organisation: out.organisation, url: linkUrl(s.cfg.PUBLIC_BASE_URL, out.token), hours: Math.round(LINK_SECONDS.invite / 3600), ticket: out.row.ticket,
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
