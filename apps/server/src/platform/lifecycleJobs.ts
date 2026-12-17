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
import { deleteTenant, dueDeletions } from "./tenants.js";

type JobServices = Pick<Services, "sql" | "log" | "mailer" | "cfg">;

/** Deletes the suspended organizations whose scheduled deletion time has passed; returns how many. */
export async function runDueDeletions(s: JobServices): Promise<number> {
  let n = 0;
  for (const t of await dueDeletions(s.sql)) {
    const r = await deleteTenant(s.sql, t.id, {
      due: true,
      // In the deleting transaction, before the organization's rows go: the platform log's entry outlives them.
      beforeDelete: (tx, row) => recordPlatformLog(tx, null, { action: "tenant.delete", status: 200, tenantId: row.id, changes: { name: row.name }, customerLog: false }),
    });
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
export const lifecycleRound = (s: JobServices) => async (): Promise<void> => {
  await runDueDeletions(s);
  await sendDueRecoveries(s);
};
