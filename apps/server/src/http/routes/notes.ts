/** Notes among colleagues beside a conversation (1.0.58): see inbox/notes.ts for what never reads them. */
import type { Hono } from "hono";
import { ConversationNote, ConversationNoteInput } from "@m-ai-a/protocol";
import { z } from "zod";
import { can } from "../../auth/permissions.js";
import { adminGetConversation } from "../../db/store.js";
import { queueOperatorAlert } from "../../inbox/alerts.js";
import { eligibleUsers } from "../../inbox/eligible.js";
import { addNote, deleteNote, listNotes } from "../../inbox/notes.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

export function noteRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/notes", tag: A, summary: "Read the notes among colleagues",
      description:
        "1.0.58. What the team wrote to each other beside the conversation, oldest first (the latest 500): never shown to the visitor, given to a model, sent to a " +
        "webhook or put into an export. For those who read conversations.",
      auth: "admin", response: { status: 200, schema: z.array(ConversationNote) },
    },
    async (c) => {
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      const actor = c.get("actor");
      return c.json(await listNotes(sql, conv.tenant_id, conv.id, actor.id, can(actor, "config:write")));
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/notes", tag: A, summary: "Write a note for colleagues",
      description:
        "1.0.58. At any time, whoever has the request and also without one; it changes nothing else. `mentionIds` names colleagues who may answer on the " +
        "conversation's site (GET …/colleagues; 400 `person_cannot_answer` for others): each is alerted that a note names them, never with its text, and " +
        "their list marks the conversation (`mentioned`) until their console has shown it. An assistant that masks personal data masks it in notes too. The " +
        "audit log keeps the note's length, not its text. Deleted with the conversation.",
      auth: "admin", body: ConversationNoteInput, response: { status: 201, schema: ConversationNote },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      if (body.mentionIds.length) {
        const may = new Set(await eligibleUsers(sql, conv));
        if (body.mentionIds.some((id) => !may.has(id))) throw badRequest("a note names only people who may answer on this site", { reason: "person_cannot_answer" });
      }
      const note = await addNote(sql, conv, { id: actor.id, name: actor.name?.trim() || actor.email || actor.id }, body, can(actor, "config:write"));
      if (note.mentions.some((m) => m.id !== actor.id)) await queueOperatorAlert(sql, conv, "mention", s.log, { noteId: note.id, except: actor.id });
      return c.json(note, 201);
    });

  route(app, {
      method: "delete", path: "/v1/admin/conversations/{id}/notes/{noteId}", tag: A, summary: "Delete a note",
      description: "1.0.58. One's own; anybody's for those who change the settings. 404 for another's.",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      const actor = c.get("actor");
      if (!(await deleteNote(sql, c.get("tenantId"), param(c, "id"), param(c, "noteId"), can(actor, "config:write") ? null : actor.id))) throw notFound("note");
      return c.body(null, 204);
    });
}
