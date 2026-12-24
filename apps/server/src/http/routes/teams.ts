/**
 * Groups of people who answer requests (1.0.55): «Uffici» or «Gruppi» in the console. Reading needs `config:read`
 * (every role, so the Inbox can name a request's group), changing `config:write`; changes are audited (`teams.create`,
 * `teams.update`, `teams.delete`, `team-settings.upsert`, `team-order.upsert`).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { MAX_TEAMS, Team, TeamInput, TeamList, TeamOrder, TeamSettingsInput } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import type { Sql } from "../../db/pool.js";
import { detachTeam, REPLY_ROLES, retryDeletion } from "../../db/store.js";
import { topicWords } from "../../inbox/teamFit.js";
import { getTeam, listTeams, teamRequests, teamSettings, teamsNow, toTeam, type TeamRow } from "../../inbox/teams.js";
import { badRequest, conflictBecause, notFound, refuseOlderRevision } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { actorName, param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
/** The days each group's requests are counted over, as the Insights periods. */
const DAYS = ["7", "30", "90"] as const;
const TeamListQuery = z.object({ days: z.enum(DAYS).default("30") });
const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** A unique-index violation on the group's name: 409 `team_name`. */
const nameTaken = (err: unknown): boolean => (err as { code?: string; constraint_name?: string })?.code === "23505" && (err as { constraint_name?: string }).constraint_name === "teams_name";

export function teamRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: groups";

  async function view(c: Context<AppEnv>, days = 30): Promise<TeamList> {
    const rows = await listTeams(sql, tid(c));
    const now = await teamsNow(sql, tid(c), rows);
    const requests = rows.length ? await teamRequests(sql, tid(c), days) : null;
    // Who may be a member, for those who change groups only: the others need no list of their colleagues' addresses.
    const people = can(c.get("actor"), "config:write")
      ? await sql<{ id: string; name: string }[]>`
          SELECT id, coalesce(nullif(name, ''), email) AS name FROM console_users
          WHERE tenant_id = ${tid(c)} AND NOT disabled AND role = ANY(${REPLY_ROLES}) ORDER BY lower(coalesce(nullif(name, ''), email)), id`
      : undefined;
    return {
      ...(await teamSettings(sql, tid(c))),
      days,
      teams: rows.map((r) => ({ ...toTeam(r, now.get(r.id)!), requests: requests?.get(r.id) ?? { sent: 0, stayed: 0 } })),
      ...(people ? { people } : {}),
    };
  }

  async function one(tenantId: string, id: string): Promise<Team> {
    const r = await getTeam(sql, tenantId, id);
    if (!r) throw notFound("team");
    return toTeam(r, (await teamsNow(sql, tenantId, [r])).get(r.id)!);
  }

  /** Each topic must name a subject (400 `team_topic`): with only words like «informazioni» no request could be told by it. */
  function checkTopics(topics: string[] | undefined): void {
    const wrong = (topics ?? []).filter((t) => !topicWords(t).length);
    if (wrong.length) throw badRequest("each topic must name a subject", { reason: "team_topic", topics: wrong });
  }

  /** The members must be people of this organization who may reply to visitors (400 `team_member`). */
  async function checkMembers(tx: Tx, tenantId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await tx<{ id: string }[]>`SELECT id FROM console_users WHERE tenant_id = ${tenantId} AND id IN ${tx(ids)} AND role = ANY(${REPLY_ROLES})`;
    const found = new Set(rows.map((r) => r.id));
    const wrong = ids.filter((id) => !found.has(id));
    if (wrong.length) throw badRequest("each member must be a person of this organization who may reply to visitors", { reason: "team_member", ids: wrong });
  }

  async function setMembers(tx: Tx, tenantId: string, teamId: string, ids: string[]): Promise<void> {
    await tx`DELETE FROM team_members WHERE tenant_id = ${tenantId} AND team_id = ${teamId} AND NOT (user_id = ANY(${ids}))`;
    for (const id of ids) await tx`INSERT INTO team_members (tenant_id, team_id, user_id) VALUES (${tenantId}, ${teamId}, ${id}) ON CONFLICT DO NOTHING`;
  }

  /** Contacts with none of the three set are stored as none: the assistant's are used. */
  const contactsValue = (tx: Tx, v: TeamInput["contacts"]) => (v && (v.url || v.phone || v.email) ? tx.json(v as never) : null);

  route(app, {
      method: "get", path: "/v1/admin/teams", tag: A, summary: "Groups of people who answer requests",
      description:
        "1.0.55. The word the console uses for them (`label`: `groups` or `offices`) and the groups in their order, each with its members, its hours " +
        "(null: the organization's operator hours), its contacts for when nobody of it can answer (null: the assistant's) and whether someone of it can answer now. " +
        "No group: every request is in the general queue, as before. `people` (for those who may change groups): who may be a member. " +
        "1.0.56: `choice`, who chooses a request's group (`visitor` or `auto`), each group's `topics`, and its `requests` in the last `days` days: " +
        "`sent`, those that first went to it, and `stayed`, those nobody moved afterwards.",
      auth: "admin", query: TeamListQuery, response: { status: 200, schema: TeamList },
    },
    async (c, { query }) => c.json(await view(c, Number(query.days))));

  route(app, {
      method: "post", path: "/v1/admin/teams", tag: A, summary: "Add a group",
      description: `1.0.55. At most ${MAX_TEAMS}. A name already used (any letter case): 409 \`team_name\`. Members must be people who may reply to visitors (400 \`team_member\`). ` +
        "1.0.56: `topics`, what it handles in a few words each («identity card»); one that names no subject is 400 `team_topic`.",
      auth: "admin", body: TeamInput, response: { status: 201, schema: Team },
    },
    async (c, { body }) => {
      const id = newId("team");
      checkTopics(body.topics);
      try {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${`teams:${tid(c)}`}))`;
          const [n] = await tx<{ n: string; last: number | null }[]>`SELECT count(*) AS n, max(position) AS last FROM teams WHERE tenant_id = ${tid(c)}`;
          if (Number(n?.n ?? 0) >= MAX_TEAMS) throw badRequest(`at most ${MAX_TEAMS} groups`, { reason: "too_many" });
          await checkMembers(tx, tid(c), body.memberIds);
          await tx`
            INSERT INTO teams (id, tenant_id, name, description, topics, hours, contacts, position)
            VALUES (${id}, ${tid(c)}, ${body.name}, ${body.description}, ${tx.json(body.topics ?? [])}, ${body.hours ? tx.json(body.hours as never) : null}, ${contactsValue(tx, body.contacts)}, ${(n?.last ?? -1) + 1})`;
          await setMembers(tx, tid(c), id, body.memberIds);
        });
      } catch (err) {
        if (nameTaken(err)) throw conflictBecause("another group already has this name", "team_name");
        throw err;
      }
      return c.json(await one(tid(c), id), 201);
    });

  route(app, {
      method: "put", path: "/v1/admin/teams/{id}", tag: A, summary: "Change a group",
      description: `1.0.55. The whole group, as when it was added; without \`topics\` (1.0.56) they stay as they are. ${REVISION_CHECK}`,
      auth: "admin", body: TeamInput, response: { status: 200, schema: Team },
    },
    async (c, { body }) => {
      const id = param(c, "id");
      checkTopics(body.topics);
      try {
        await sql.begin(async (tx) => {
          const [r] = await tx<Pick<TeamRow, "id" | "revision">[]>`SELECT id, revision FROM teams WHERE tenant_id = ${tid(c)} AND id = ${id} FOR UPDATE`;
          if (!r) throw notFound("team");
          refuseOlderRevision("group", body.revision, r.revision);
          await checkMembers(tx, tid(c), body.memberIds);
          await tx`
            UPDATE teams SET name = ${body.name}, description = ${body.description}, hours = ${body.hours ? tx.json(body.hours as never) : null},
              topics = ${body.topics ? tx.json(body.topics) : tx`topics`}, contacts = ${contactsValue(tx, body.contacts)}, revision = revision + 1, updated_at = now()
            WHERE tenant_id = ${tid(c)} AND id = ${id}`;
          await setMembers(tx, tid(c), id, body.memberIds);
        });
      } catch (err) {
        if (nameTaken(err)) throw conflictBecause("another group already has this name", "team_name");
        throw err;
      }
      return c.json(await one(tid(c), id));
    });

  route(app, {
      method: "delete", path: "/v1/admin/teams/{id}", tag: A, summary: "Delete a group",
      description:
        "1.0.55. Its requests go back to the general queue; their history keeps the group's name. An assistant limited to some groups " +
        "(`handoff.teamIds`, 1.0.56) loses it from its list, saved as a new version; with none left it offers no group.",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      const id = param(c, "id");
      const remove = () => sql.begin(async (tx) => {
        // Its requests before the group, as whoever asks for a person does: the other way round each could wait for the other.
        await tx`SELECT count(*) FROM (SELECT 1 FROM conversations WHERE tenant_id = ${tid(c)} AND team_id = ${id} ORDER BY id FOR NO KEY UPDATE) held`;
        const [gone] = await tx<{ name: string }[]>`DELETE FROM teams WHERE tenant_id = ${tid(c)} AND id = ${id} RETURNING name`;
        if (!gone) throw notFound("team");
        await detachTeam(tx, tid(c), id, { by: actorName(c), note: `Removed with the deleted group "${gone.name}"` });
      });
      // Again when one that came to the group in that moment still stops it.
      await retryDeletion(sql, remove);
      return c.body(null, 204);
    });

  route(app, {
      method: "put", path: "/v1/admin/team-settings", tag: A, summary: "The word for groups, and who chooses one",
      description:
        "1.0.55. `label`: `groups` (the default) or `offices`, as the console names them; the public-services setup sets `offices`. " +
        "1.0.56: `choice`: `visitor` (the default), on the card that lists the groups, or `auto`: a request goes to the group one of whose topics the visitor " +
        "names, or that they ask for by name; they read which one and may change it. When none fits clearly they are asked. A field left out is unchanged.",
      auth: "admin", body: TeamSettingsInput, response: { status: 200, schema: TeamList },
    },
    async (c, { body }) => {
      await sql`
        INSERT INTO team_settings (tenant_id, label, choice) VALUES (${tid(c)}, ${body.label ?? "groups"}, ${body.choice ?? "visitor"})
        ON CONFLICT (tenant_id) DO UPDATE SET label = ${body.label ?? sql`team_settings.label`}, choice = ${body.choice ?? sql`team_settings.choice`}, updated_at = now()`;
      return c.json(await view(c));
    });

  route(app, {
      method: "put", path: "/v1/admin/team-order", tag: A, summary: "Put groups in order",
      description: "1.0.55. The ids listed come first, in that order; the others keep their order after them. The visitor sees the groups in this order.",
      auth: "admin", body: TeamOrder, response: { status: 200, schema: TeamList },
    },
    async (c, { body }) => {
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`teams:${tid(c)}`}))`;
        const rows = await listTeams(tx, tid(c));
        const known = new Set(rows.map((r) => r.id));
        const wanted = [...new Set(body.ids)];
        if (wanted.some((id) => !known.has(id))) throw notFound("team");
        const order = [...wanted, ...rows.map((r) => r.id).filter((id) => !wanted.includes(id))];
        for (const [i, id] of order.entries()) await tx`UPDATE teams SET position = ${i} WHERE tenant_id = ${tid(c)} AND id = ${id} AND position <> ${i}`;
      });
      return c.json(await view(c));
    });
}
