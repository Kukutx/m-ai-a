/**
 * A reply by e-mail to a visitor who left an address with the leave-a-contact form (1.0.55), from the Inbox: for those who
 * reply to visitors (`conversations:reply`, as a reply in the chat), where the organization has it on (`tenants.mail_reply`,
 * on by default) and the server sends e-mail. Sent with the server's mail settings (SMTP_URL, MAIL_FROM's address) in the
 * organization's name, in the conversation's language, with a footer saying it answers the request left on the website
 * (runs/mailReplyTexts.ts). The person's answer goes to the office's public address (Reply-To: the group's contact e-mail,
 * else the assistant's handoff e-mail); with none, never to MAIL_FROM (one address for every organization on the server):
 * the footer says answers are not read and to go back to the website, and the console says so before sending. Nothing
 * else of the visitor's goes into it. The reply is also kept in the conversation as the person's message, marked as sent
 * by e-mail and to which address (message_authors.via 101, via_address 105); the request stays as it is.
 *
 * No transaction is open while the mail server has the e-mail. A short one, under the conversation's row lock, compares the
 * address the caller saw with the one stored (409 `contact_changed`), sees a colleague who took the request over
 * (`already_handled`), returns the first e-mail's message for a repeat of the same key (a retry from the same dialog), refuses
 * the same text to the same address by the same person within MAIL_REPLY_REPEAT_MINUTES (another tab or dialog:
 * `already_sent`, with `state: "uncertain"` when not confirmed, or `being_sent` while the other is still being sent), counts the limits (every try counts) and keeps the reply as being sent (via_state 'sending'). Then the e-mail is
 * sent (at most SEND_DEADLINE_MS, lib/mail.ts). Sent: the mark is cleared. Refused by the mail server: the reply is removed
 * and the caller may try again. No answer (a timeout, a lost connection): it may have gone out, so the reply stays, marked
 * uncertain (202), and the console says to check before sending again.
 *
 * Audited as `conversations.reply-email` with the length of the text and whether answers reach the office: the address is
 * the visitor's and the text is kept in the conversation, under its retention, not in the audit log.
 */
import type { Hono } from "hono";
import { ErrorCode, MailReplyRequest, MailReplyState, Message } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import type { Sql, TransactionSql } from "postgres";
import { getAssistant, getMessage, insertMessage, toMessage, type ConversationRow } from "../../db/store.js";
import { operatorName, storedConversationLanguage } from "../../runs/handoff.js";
import { mailReplyMail } from "../../runs/mailReplyTexts.js";
import { ApiError, conflictBecause, notFound } from "../../lib/errors.js";
import { organizationForPeople } from "../../lib/firstRunOrganization.js";
import { mailOutcome, SEND_DEADLINE_MS } from "../../lib/mail.js";
import { metrics } from "../../lib/metrics.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { handledBy } from "./inbox.js";

/** E-mails per conversation an hour, per person an hour, and per organization a day (only those the mail server took). */
export const MAIL_REPLY_LIMITS = { conversationPerHour: 10, personPerHour: 30, organisationPerDay: 200 };
/** The same text to the same address by the same person within these minutes is not sent again (409 `already_sent`). */
export const MAIL_REPLY_REPEAT_MINUTES = 10;

type Row = ConversationRow & { organisation: string; mail_reply: boolean };

/**
 * A reply still with the mail server: 'sending' and younger than a send can take (with a margin). Older, the server stopped
 * during the send (a restart): it may have gone out, as one not confirmed.
 */
const stillSending = (state: string | null, createdAt: Date): boolean =>
  state === "sending" && Date.now() - new Date(createdAt).getTime() < SEND_DEADLINE_MS + 15_000;
type Tx = Sql | TransactionSql<{}>;

export function mailReplyRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";

  const conversation = async (tx: Tx, tenantId: string, id: string, lock: boolean): Promise<Row> => {
    const [row] = await tx<Row[]>`
      SELECT c.*, t.name AS organisation, t.mail_reply FROM conversations c JOIN tenants t ON t.id = c.tenant_id
      WHERE c.tenant_id = ${tenantId} AND c.id = ${id} ${lock ? tx`FOR UPDATE OF c` : tx``}`;
    if (!row) throw notFound("conversation");
    return { ...row, organisation: await organizationForPeople(tx, { id: tenantId, name: row.organisation }) };
  };
  const reasonOf = (conv: Row): MailReplyState["reason"] =>
    !conv.mail_reply ? "mail_reply_off" : !s.mailer.configured ? "mail_not_configured" : !conv.handoff_contact?.email ? "no_contact_email" : null;

  /** The office's public address for answers: the group's contact e-mail, else the assistant's (both offered to visitors). */
  async function officeAddress(tx: Tx, conv: ConversationRow): Promise<string | null> {
    if (conv.team_id) {
      const [t] = await tx<{ email: string | null }[]>`SELECT contacts->>'email' AS email FROM teams WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.team_id}`;
      if (t?.email) return t.email;
    }
    const assistant = await getAssistant(tx, conv.tenant_id, conv.assistant_id);
    return assistant?.handoff.email ?? null;
  }

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/reply/email", tag: A, summary: "Whether a reply by e-mail can be sent",
      description:
        "Readable by whoever reads conversations (`conversations:read`); `to`, the address the person left, only for those who reply to visitors (null for the others). " +
        "Only to an address the person left with the leave-a-contact form, where the organization has `mailReply` on and this server sends e-mail (`SMTP_URL`). " +
        "`from` is the sender's name the e-mail carries; `replyTo` where the person's answer goes (null: none is set, and answers are not read).",
      auth: "admin", response: { status: 200, schema: MailReplyState },
    },
    async (c) => {
      const conv = await conversation(sql, c.get("tenantId"), param(c, "id"), false);
      const reason = reasonOf(conv);
      const contact = can(c.get("actor"), "conversations:reply");
      return c.json({
        available: reason === null,
        reason,
        from: conv.organisation,
        to: contact ? (conv.handoff_contact?.email ?? null) : null,
        replyTo: await officeAddress(sql, conv),
      } satisfies MailReplyState);
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/reply/email", tag: A, summary: "Reply by e-mail to the address the person left",
      description:
        "Sends the text to the e-mail address the person left with the leave-a-contact form (`to`: the address the caller showed), in the organization's name and in the " +
        "conversation's language, with a footer saying it replies to the request they left on the website; nothing else of theirs goes in it. Answers go to the office's " +
        "public address (`replyTo` of the GET); with none, the footer says answers are not read. " +
        "The text is also kept in the conversation as a reply with `via: \"email\"` (201, the message), as conversation reads show it. The request is not taken over and stays as it is. " +
        "With `key` (one per reply being written), a repeat returns the first e-mail's message (200) and sends nothing. " +
        `The same text to the same address by the same person within ${MAIL_REPLY_REPEAT_MINUTES} minutes is refused (409 \`already_sent\`, \`messageId\` and, when the mail server did not confirm it, \`state: "uncertain"\` in the details; \`being_sent\` while it is still being sent). ` +
        "202 when the mail server did not confirm it (a timeout, a lost connection): it may have gone out, the message is kept with `viaUncertain`; check before sending again. " +
        "409: `mail_reply_off` (the organization does not reply by e-mail), `mail_not_configured` (this server sends no e-mail), `no_contact_email` (no address left), " +
        "`contact_changed` (the person left another address meanwhile: `to` in the details; nothing sent), `already_handled` (someone else is handling it), `already_sent`, `being_sent`. " +
        `429 past ${MAIL_REPLY_LIMITS.conversationPerHour} tries per conversation an hour, ${MAIL_REPLY_LIMITS.personPerHour} per person an hour or ` +
        `${MAIL_REPLY_LIMITS.organisationPerDay} per organization a day (every try counts). ` +
        "503 `mail_failed` when the mail server refused it: nothing is kept, try again.",
      auth: "admin", body: MailReplyRequest, response: { status: 201, schema: Message },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      // A short transaction: the checks under the conversation's row lock, the limits, and the reply kept as being sent.
      const kept = await sql.begin(async (tx) => {
        const conv = await conversation(tx, c.get("tenantId"), param(c, "id"), true);
        if (body.key) {
          // A repeat (a retry from the same dialog): the first e-mail's message, nothing sent again.
          const [first] = await tx<{ message_id: string; via_address: string | null; via_state: string | null }[]>`
            SELECT message_id, via_address, via_state FROM message_authors
            WHERE conversation_id = ${conv.id} AND author_id = ${actor.id} AND request_key = ${body.key}`;
          const row = first && (await getMessage(tx, conv.tenant_id, first.message_id));
          // Still being sent, it may yet be refused (and removed): not said to be kept, nor to have gone.
          if (row && stillSending(first.via_state, row.created_at)) {
            throw conflictBecause("this reply is still being sent: check the conversation in a minute", "being_sent", { messageId: row.id, repeat: true });
          }
          if (row) return { repeat: true as const, conv, row, to: first.via_address ?? "", uncertain: first.via_state !== null };
        }
        const why = reasonOf(conv);
        if (why === "mail_reply_off") throw conflictBecause("this organization does not reply by e-mail: an owner or admin can turn it on in the settings", why);
        if (why === "mail_not_configured") throw conflictBecause("this server cannot send e-mail: ask whoever runs it to set up the mail server", why);
        if (why === "no_contact_email") throw conflictBecause("the person left no e-mail address", why);
        const to = conv.handoff_contact!.email!;
        if (to.toLowerCase() !== body.to.toLowerCase()) throw conflictBecause("the person left another e-mail address meanwhile: check it and send again", "contact_changed", { to });
        const { name } = await operatorName(tx, conv, actor);
        if (conv.mode === "human" && !handledBy(conv, actor, name)) {
          throw conflictBecause(`${conv.assignee_name ?? "someone else"} is already handling this conversation`, "already_handled", { assignee: conv.assignee_name });
        }
        // The same text to the same address by the same person a few minutes ago (another tab or dialog): not again.
        const [same] = await tx<{ id: string; via_state: string | null; created_at: Date }[]>`
          SELECT m.id, a.via_state, m.created_at FROM message_authors a JOIN messages m ON m.id = a.message_id AND m.tenant_id = a.tenant_id
          WHERE a.conversation_id = ${conv.id} AND a.author_id = ${actor.id} AND a.via = 'email' AND lower(a.via_address) = ${to.toLowerCase()}
            AND m.content = ${body.content} AND m.created_at > now() - make_interval(mins => ${MAIL_REPLY_REPEAT_MINUTES})
          LIMIT 1`;
        // Being sent (another window): it may still be refused, so not said to have gone; not confirmed: it may have gone.
        if (same && stillSending(same.via_state, same.created_at)) throw conflictBecause("the same text is being sent to this address from another window: check the conversation in a minute", "being_sent", { messageId: same.id });
        if (same) {
          const uncertain = same.via_state !== null; // not confirmed, or left being sent by a stopped server
          throw conflictBecause(
            uncertain
              ? "the same text went to this address a few minutes ago, not confirmed by the mail server: it may have gone out; it is in the conversation"
              : "the same text went to this address a few minutes ago: it is in the conversation",
            "already_sent",
            { messageId: same.id, ...(uncertain ? { state: "uncertain" } : {}) },
          );
        }
        // Every try counts, and the counters' rows are held only by this short transaction.
        await s.limiter.hit(`mail-reply:conversation:${conv.id}`, MAIL_REPLY_LIMITS.conversationPerHour, 3600, tx);
        await s.limiter.hit(`mail-reply:person:${actor.id}`, MAIL_REPLY_LIMITS.personPerHour, 3600, tx);
        await s.limiter.hit(`mail-reply:organisation:${conv.tenant_id}`, MAIL_REPLY_LIMITS.organisationPerDay, 86_400, tx);
        const { language } = await storedConversationLanguage(tx, conv);
        const replyTo = await officeAddress(tx, conv);
        const mail = mailReplyMail({ organisation: conv.organisation, content: body.content, answered: replyTo !== null }, language);
        const m = await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: body.content, status: "complete", authorName: name, authorId: actor.id });
        // Marked as sent by e-mail and to which address, being sent (105), so the Inbox does not show it as a message the visitor read in the chat.
        await tx`UPDATE message_authors SET via = 'email', via_address = ${to}, request_key = ${body.key ?? null}, via_state = 'sending' WHERE message_id = ${m.id}`;
        await tx`UPDATE conversations SET updated_at = now() WHERE id = ${conv.id}`;
        return { repeat: false as const, conv, row: m, to, replyTo, mail, uncertain: false };
      });
      if (kept.repeat) {
        const message = toMessage({ ...kept.row, via: "email" });
        return c.json({ ...message, viaAddress: kept.to, ...(kept.uncertain ? { viaUncertain: true as const } : {}) }, 200);
      }
      const { conv, row, to, replyTo, mail } = kept;
      // Outside any transaction: a slow mail server holds no row and no connection of the pool.
      let outcome: "sent" | "refused" | "uncertain" = "sent";
      try {
        await s.mailer.send({ to, subject: mail.subject, text: mail.text, fromName: conv.organisation, ...(replyTo ? { replyTo } : {}) });
      } catch (err) {
        outcome = mailOutcome(err);
        metrics.mailFailed.inc({ kind: "reply" });
        s.log.warn({ kind: "reply", outcome, err: (err as Error).message?.slice(0, 300) }, "an e-mail could not be sent");
      }
      if (outcome === "refused") {
        await sql.begin(async (tx) => {
          await tx`DELETE FROM message_authors WHERE message_id = ${row.id} AND tenant_id = ${conv.tenant_id}`;
          await tx`DELETE FROM messages WHERE id = ${row.id} AND tenant_id = ${conv.tenant_id}`;
        });
        throw new ApiError(ErrorCode.Busy, "the mail server refused the e-mail: nothing was kept, try again in a few minutes", { reason: "mail_failed" }, undefined, 503);
      }
      await sql`UPDATE message_authors SET via_state = ${outcome === "sent" ? null : "uncertain"} WHERE message_id = ${row.id} AND tenant_id = ${conv.tenant_id}`;
      const message = toMessage({ ...row, via: "email" });
      c.set("auditChanges", { characters: body.content.length, replyTo: replyTo !== null, ...(outcome === "uncertain" ? { uncertain: true } : {}) });
      await s.bus.appendConversation(conv.id, "message.created", { message });
      if (outcome === "uncertain") return c.json({ ...message, viaAddress: to, viaUncertain: true as const }, 202);
      return c.json({ ...message, viaAddress: to }, 201);
    });
}
