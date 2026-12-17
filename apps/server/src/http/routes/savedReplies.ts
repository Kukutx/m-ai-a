/**
 * Quick replies for the inbox (1.0.51): the team's, shared, and each person's own. Reading needs
 * `conversations:read`; writing needs `conversations:reply`, and the team's replies also `config:write`
 * (people who answer visitors keep their own; those who set up the console keep the team's).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { SavedReply, SavedReplyExamples, SavedReplyInput, SavedReplyOrder, SavedReplyPatch, TakeoverGreetingInput, TakeoverGreetingView } from "@m-ai-a/protocol";
import { can, type Actor } from "../../auth/permissions.js";
import type { Sql } from "../../db/pool.js";
import { assistantForms, readGreeting, teamForm } from "../../inbox/greeting.js";
import { examplesFor } from "../../inbox/savedReplyExamples.js";
import { mentionsAi, voiceProblems } from "../../runs/draftVoice.js";
import { badRequest, forbidden, notFound, refuseOlderRevision, savedMeanwhile } from "../../lib/errors.js";
import { CURRENT_ON_CONFLICT, savedUnlessChanged } from "../revisionConflict.js";
import { newId } from "../../lib/ids.js";
import { iso } from "../../lib/time.js";
import { param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

interface Row {
  id: string;
  owner_id: string | null;
  title: string;
  body: string;
  language: string | null;
  position: number;
  /** 064: how many times it was saved (1.0.52). Absent on rows built by older code (= 0). */
  revision?: number;
  updated_at: Date;
}

/** At most this many replies an organization keeps (team and personal together). */
export const MAX_SAVED_REPLIES = 500;

const toReply = (r: Row): SavedReply => ({
  id: r.id,
  title: r.title,
  body: r.body,
  language: r.language,
  personal: r.owner_id !== null,
  position: r.position,
  revision: r.revision ?? 0,
  updatedAt: iso(r.updated_at),
});

/** The console user's id, for their own replies; an API key has none. */
const ownerOf = (a: Actor): string | null => (a.type === "user" ? a.id : null);

/** Who may change a reply: its owner; a team reply, whoever may change the console's set-up. */
function mayChange(a: Actor, r: Pick<Row, "owner_id">): boolean {
  return r.owner_id === null ? can(a.role, "config:write") : r.owner_id === ownerOf(a);
}

export function savedReplyRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";
  const tid = (c: Context<AppEnv>) => c.get("tenantId");

  /** The replies the caller sees: the team's and their own. */
  const visible = (c: Context<AppEnv>) => {
    const owner = ownerOf(c.get("actor"));
    return sql<Row[]>`
      SELECT * FROM saved_replies WHERE tenant_id = ${tid(c)} AND (owner_id IS NULL ${owner ? sql`OR owner_id = ${owner}` : sql``})
      ORDER BY position, lower(title), id`;
  };

  async function one(c: Context<AppEnv>, tx: Sql | import("postgres").TransactionSql<{}> = sql): Promise<Row> {
    const owner = ownerOf(c.get("actor"));
    const [r] = await tx<Row[]>`
      SELECT * FROM saved_replies WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")}
        AND (owner_id IS NULL ${owner ? tx`OR owner_id = ${owner}` : tx``}) FOR UPDATE`;
    if (!r) throw notFound("saved reply");
    if (!mayChange(c.get("actor"), r)) throw forbidden("only people who set up the console change the team's quick replies", { reason: "team_reply" });
    return r;
  }

  /** Checks a new reply's owner and its limit (the team's, or this person's own); the next position at the end. */
  async function place(c: Context<AppEnv>, tx: Sql | import("postgres").TransactionSql<{}>, personal: boolean, adding: number): Promise<{ owner: string | null; position: number }> {
    const actor = c.get("actor");
    const owner = personal ? ownerOf(actor) : null;
    if (personal && !owner) throw badRequest("an API key keeps team replies only: send personal: false", { reason: "personal_needs_user" });
    if (!personal && !can(actor.role, "config:write")) throw forbidden("only people who set up the console add team quick replies", { reason: "team_reply" });
    // One at a time per organization, so the limit holds.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`saved_replies:${tid(c)}`}))`;
    // Each person's own count apart from the team's: one person's replies never keep the team from adding its own.
    const [n] = await tx<{ n: string; last: number | null }[]>`
      SELECT count(*) FILTER (WHERE ${owner ? tx`owner_id = ${owner}` : tx`owner_id IS NULL`}) AS n, max(position) AS last FROM saved_replies WHERE tenant_id = ${tid(c)}`;
    if (Number(n?.n ?? 0) + adding > MAX_SAVED_REPLIES) throw badRequest(`at most ${MAX_SAVED_REPLIES} ${owner ? "quick replies of one's own" : "team quick replies"}`, { reason: "too_many" });
    return { owner, position: (n?.last ?? -1) + 1 };
  }

  route(app, {
      method: "get", path: "/v1/admin/saved-replies", tag: A, summary: "Quick replies",
      description: "1.0.51. The team's quick replies and the caller's own, in their order. `language` keeps those in that language and those for every language.",
      auth: "admin", query: z.object({ language: z.string().max(12).optional() }), response: { status: 200, schema: z.array(SavedReply) },
    },
    async (c, { query }) => {
      const rows = await visible(c);
      const lang = query.language?.split("-")[0]?.toLowerCase();
      return c.json(rows.filter((r) => !lang || !r.language || r.language.split("-")[0] === lang).map(toReply));
    });

  route(app, {
      method: "post", path: "/v1/admin/saved-replies", tag: A, summary: "Add a quick reply",
      auth: "admin", body: SavedReplyInput, response: { status: 201, schema: SavedReply },
    },
    async (c, { body }) => {
      const row = await sql.begin(async (tx) => {
        const { owner, position } = await place(c, tx, body.personal, 1);
        const [r] = await tx<Row[]>`
          INSERT INTO saved_replies (id, tenant_id, owner_id, title, body, language, position)
          VALUES (${newId("rep")}, ${tid(c)}, ${owner}, ${body.title}, ${body.body}, ${body.language}, ${position}) RETURNING *`;
        return r!;
      });
      return c.json(toReply(row), 201);
    });

  /** The greeting as its form reads it, with its revision (081). */
  const greetingView = async (tenantId: string): Promise<TakeoverGreetingView> => {
    const [t] = await sql<{ g: unknown; greeting_revision: number }[]>`SELECT takeover_greeting AS g, greeting_revision FROM tenants WHERE id = ${tenantId}`;
    return { ...readGreeting(t?.g, await assistantForms(sql, tenantId)), revision: t?.greeting_revision ?? 0 };
  };

  route(app, {
      method: "get", path: "/v1/admin/saved-replies/greeting", tag: A, summary: "The greeting sent on taking a request over",
      description:
        "1.0.51. What a person says to the visitor by themselves on taking a request over, as that person: on by default with `defaults`, " +
        "in the team's form of address (tu or Lei), the same in every conversation and in the example quick replies: the organization's assistants' when they all use one, else formal.",
      auth: "admin", response: { status: 200, schema: TakeoverGreetingView },
    },
    async (c) => c.json(await greetingView(tid(c))));

  route(app, {
      method: "put", path: "/v1/admin/saved-replies/greeting", tag: A, summary: "Change the greeting sent on taking a request over",
      description:
        "1.0.51. `enabled` false: nothing is sent. `texts`: the organization's own text per language, with `{operator}` for the name visitors see (another variable: `400`, " +
        "`reason: greeting_variable`); a language without one gets the built-in text. Needs `config:write`. A text that speaks as the AI assistant is refused (`400`, `reason: speaks_as_ai`). " +
        `${REVISION_CHECK} ${CURRENT_ON_CONFLICT}`,
      auth: "admin", body: TakeoverGreetingInput, response: { status: 200, schema: TakeoverGreetingView },
    },
    async (c, { body }) => {
      if (!can(c.get("actor").role, "config:write")) throw forbidden("only people who set up the console change the take-over greeting", { reason: "team_reply" });
      for (const [language, text] of Object.entries(body.texts)) {
        if (mentionsAi(text) || voiceProblems(text, null).includes("speaks_as_ai")) throw badRequest(`the ${language} greeting speaks as the AI assistant: a person sends it`, { reason: "speaks_as_ai", language });
      }
      const value = { enabled: body.enabled, texts: body.texts };
      const sent = body.revision ?? null;
      // Checked in the update itself, on the row as it locks it: of two saves sent from the same revision, one is saved.
      const [saved] = await savedUnlessChanged(async () => {
        const rows = await sql<{ greeting_revision: number }[]>`
          UPDATE tenants SET takeover_greeting = ${sql.json(value)}, greeting_revision = greeting_revision + 1
          WHERE id = ${tid(c)} AND (${sent}::int IS NULL OR greeting_revision = ${sent}::int) RETURNING greeting_revision`;
        if (!rows.length) throw savedMeanwhile("greeting", (await greetingView(tid(c))).revision);
        return rows;
      }, () => greetingView(tid(c)));
      return c.json({ ...readGreeting(value, await assistantForms(sql, tid(c))), revision: saved?.greeting_revision ?? 0 });
    });

  route(app, {
      method: "post", path: "/v1/admin/saved-replies/examples", tag: A, summary: "Add the ready-made quick replies for a public office",
      description:
        "1.0.51. Seven short replies in Italian, English or Chinese (checking, a detail needed, online service, appointment, no personal data in chat, still there?, closing), " +
        "in the team's form of address (tu or Lei), the same as the take-over greeting: the organization's assistants' when they all use one, else formal.",
      auth: "admin", body: SavedReplyExamples, response: { status: 201, schema: z.array(SavedReply) },
    },
    async (c, { body }) => {
      const list = examplesFor(body.language, teamForm(await assistantForms(sql, tid(c)), body.language));
      const rows = await sql.begin(async (tx) => {
        const { owner, position } = await place(c, tx, body.personal, list.length);
        const out: Row[] = [];
        for (const [i, e] of list.entries()) {
          const [r] = await tx<Row[]>`
            INSERT INTO saved_replies (id, tenant_id, owner_id, title, body, language, position)
            VALUES (${newId("rep")}, ${tid(c)}, ${owner}, ${e.title}, ${e.body}, ${body.language}, ${position + i}) RETURNING *`;
          out.push(r!);
        }
        return out;
      });
      return c.json(rows.map(toReply), 201);
    });

  route(app, {
      method: "put", path: "/v1/admin/saved-replies/order", tag: A, summary: "Put quick replies in order",
      description: "1.0.51. The ids listed come first, in that order; the others keep their order after them. Ids the caller cannot change are refused.",
      auth: "admin", body: SavedReplyOrder, response: { status: 200, schema: z.array(SavedReply) },
    },
    async (c, { body }) => {
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`saved_replies:${tid(c)}`}))`;
        const owner = ownerOf(c.get("actor"));
        const rows = await tx<Row[]>`
          SELECT * FROM saved_replies WHERE tenant_id = ${tid(c)} AND (owner_id IS NULL ${owner ? tx`OR owner_id = ${owner}` : tx``})
          ORDER BY position, lower(title), id`;
        const byId = new Map(rows.map((r) => [r.id, r]));
        const wanted = [...new Set(body.ids)];
        for (const id of wanted) {
          const r = byId.get(id);
          if (!r) throw notFound("saved reply");
          if (!mayChange(c.get("actor"), r)) throw forbidden("only people who set up the console change the team's quick replies", { reason: "team_reply" });
        }
        const order = [...wanted, ...rows.map((r) => r.id).filter((id) => !wanted.includes(id))];
        for (const [i, id] of order.entries()) {
          const r = byId.get(id)!;
          if (r.position !== i && mayChange(c.get("actor"), r)) await tx`UPDATE saved_replies SET position = ${i} WHERE id = ${id}`;
        }
      });
      const rows = await visible(c);
      return c.json(rows.map(toReply));
    });

  route(app, {
      method: "patch", path: "/v1/admin/saved-replies/{id}", tag: A, summary: "Change a quick reply",
      description: REVISION_CHECK,
      auth: "admin", body: SavedReplyPatch, response: { status: 200, schema: SavedReply },
    },
    async (c, { body }) => {
      const row = await sql.begin(async (tx) => {
        const r = await one(c, tx);
        refuseOlderRevision("quick reply", body.revision, r.revision ?? 0);
        const [u] = await tx<Row[]>`
          UPDATE saved_replies SET title = ${body.title ?? r.title}, body = ${body.body ?? r.body},
            language = ${body.language !== undefined ? body.language : r.language}, revision = revision + 1, updated_at = now()
          WHERE id = ${r.id} RETURNING *`;
        return u!;
      });
      return c.json(toReply(row));
    });

  route(app, { method: "delete", path: "/v1/admin/saved-replies/{id}", tag: A, summary: "Delete a quick reply", auth: "admin", response: { status: 204 } },
    async (c) => {
      await sql.begin(async (tx) => {
        const r = await one(c, tx);
        await tx`DELETE FROM saved_replies WHERE id = ${r.id}`;
      });
      return c.body(null, 204);
    });
}
