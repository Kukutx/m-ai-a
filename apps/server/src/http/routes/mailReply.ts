/**
 * A reply by e-mail to a visitor who left an address with the leave-a-contact form (1.0.55), from the Inbox: for those who
 * reply to visitors (`conversations:reply`, as a reply in the chat). Sent with the server's mail settings (SMTP_URL,
 * MAIL_FROM's address) in the organization's name, in the conversation's language, with a footer saying it answers the
 * request left on the website (runs/mailReplyTexts.ts); the answer goes to the office's public address when one is set
 * (the group's, else the assistant's), else to MAIL_FROM. Nothing else of the visitor's goes into it. The reply is also
 * kept in the conversation as the person's message, marked as sent by e-mail (`via`, message_authors.via, 101); the
 * request stays as it is (the person resolves it).
 *
 * Audited as `conversations.reply-email` with the length of the text only: the address is the visitor's and the text is
 * kept in the conversation, under its retention, not in the audit log. At most 10 e-mails per conversation an hour and
 * 200 per organization a day.
 */
import type { Hono } from "hono";
import { ErrorCode, MailReplyRequest, MailReplyState, Message } from "@m-ai-a/protocol";
import { getAssistant, insertMessage, toMessage, type ConversationRow } from "../../db/store.js";
import { operatorName, storedConversationLanguage } from "../../runs/handoff.js";
import { mailReplyMail } from "../../runs/mailReplyTexts.js";
import { ApiError, conflictBecause, notFound } from "../../lib/errors.js";
import { metrics } from "../../lib/metrics.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { handledBy } from "./inbox.js";

/** E-mails per conversation an hour, and per organization a day. */
export const MAIL_REPLY_LIMITS = { conversationPerHour: 10, organisationPerDay: 200 } as const;

export function mailReplyRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";

  const conversation = async (tenantId: string, id: string) => {
    const [row] = await sql<(ConversationRow & { organisation: string })[]>`
      SELECT c.*, t.name AS organisation FROM conversations c JOIN tenants t ON t.id = c.tenant_id WHERE c.tenant_id = ${tenantId} AND c.id = ${id}`;
    if (!row) throw notFound("conversation");
    return row;
  };
  const state = (conv: ConversationRow & { organisation: string }): MailReplyState => {
    const reason = !s.mailer.configured ? "mail_not_configured" : !conv.handoff_contact?.email ? "no_contact_email" : null;
    return { available: reason === null, reason, from: conv.organisation };
  };

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/reply/email", tag: A, summary: "Whether a reply by e-mail can be sent",
      description:
        "Only to an address the person left with the leave-a-contact form, and only when this server sends e-mail (`SMTP_URL`). " +
        "`from` is the sender's name the e-mail carries.",
      auth: "admin", response: { status: 200, schema: MailReplyState },
    },
    async (c) => c.json(state(await conversation(c.get("tenantId"), param(c, "id")))));

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/reply/email", tag: A, summary: "Reply by e-mail to the address the person left",
      description:
        "Sends the text to the e-mail address the person left with the leave-a-contact form, in the organization's name and in the " +
        "conversation's language, with a footer saying it replies to the request they left on the website; nothing else of theirs goes in it. " +
        "The text is also kept in the conversation as a reply with `via: \"email\"` (201, the message), as conversation reads show it. The request is not taken over and stays as it is. " +
        "409: `mail_not_configured` (this server sends no e-mail), `no_contact_email` (no address left), `already_handled` (someone else is " +
        `handling it). 429 past ${MAIL_REPLY_LIMITS.conversationPerHour} e-mails per conversation an hour or ${MAIL_REPLY_LIMITS.organisationPerDay} per organization a day. ` +
        "503 `mail_failed` when the mail server did not take it: nothing is kept, try again.",
      auth: "admin", body: MailReplyRequest, response: { status: 201, schema: Message },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      const conv = await conversation(c.get("tenantId"), param(c, "id"));
      const why = state(conv).reason;
      if (why === "mail_not_configured") throw conflictBecause("this server cannot send e-mail: ask whoever runs it to set up the mail server", why);
      if (why === "no_contact_email") throw conflictBecause("the person left no e-mail address", why);
      const { name } = await operatorName(sql, conv, actor);
      if (conv.mode === "human" && !handledBy(conv, actor, name)) {
        throw conflictBecause(`${conv.assignee_name ?? "someone else"} is already handling this conversation`, "already_handled", { assignee: conv.assignee_name });
      }
      await s.limiter.hit(`mail-reply:conversation:${conv.id}`, MAIL_REPLY_LIMITS.conversationPerHour, 3600);
      await s.limiter.hit(`mail-reply:organisation:${conv.tenant_id}`, MAIL_REPLY_LIMITS.organisationPerDay, 86_400);
      const { language } = await storedConversationLanguage(sql, conv);
      const mail = mailReplyMail({ organisation: conv.organisation, content: body.content }, language);
      const replyTo = await officeAddress(conv);
      try {
        await s.mailer.send({ to: conv.handoff_contact!.email!, subject: mail.subject, text: mail.text, fromName: conv.organisation, ...(replyTo ? { replyTo } : {}) });
      } catch (err) {
        metrics.mailFailed.inc({ kind: "reply" });
        s.log.warn({ kind: "reply", err: (err as Error).message?.slice(0, 300) }, "an e-mail could not be sent");
        throw new ApiError(ErrorCode.Busy, "the mail server did not take the e-mail: try again in a few minutes", { reason: "mail_failed" }, undefined, 503);
      }
      const msg = await sql.begin(async (tx) => {
        const m = await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: body.content, status: "complete", authorName: name, authorId: actor.id });
        // Marked as sent by e-mail (101), so the Inbox does not show it as a message the visitor read in the chat.
        await tx`UPDATE message_authors SET via = 'email' WHERE message_id = ${m.id}`;
        await tx`UPDATE conversations SET updated_at = now() WHERE id = ${conv.id}`;
        return { ...m, via: "email" as const };
      });
      c.set("auditChanges", { characters: body.content.length, replyTo: !!replyTo });
      const message = toMessage(msg);
      await s.bus.appendConversation(conv.id, "message.created", { message });
      return c.json(message, 201);
    });

  /** The office's public address for answers: the group's contact e-mail, else the assistant's (both offered to visitors). */
  async function officeAddress(conv: ConversationRow): Promise<string | null> {
    if (conv.team_id) {
      const [t] = await sql<{ email: string | null }[]>`SELECT contacts->>'email' AS email FROM teams WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.team_id}`;
      if (t?.email) return t.email;
    }
    const assistant = await getAssistant(sql, conv.tenant_id, conv.assistant_id);
    return assistant?.handoff.email ?? null;
  }
}

