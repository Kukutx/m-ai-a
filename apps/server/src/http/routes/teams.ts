/**
 * Groups of people who answer requests (1.0.55): «Uffici» or «Gruppi» in the console. Reading needs `config:read`
 * (every role, so the Inbox can name a request's group), changing `config:write`; changes are audited (`teams.create`,
 * `teams.update`, `teams.delete`, `team-settings.upsert`, `team-order.upsert`).
 */
import type { Context, Hono } from "hono";
import { MAX_TEAMS, Team, TeamInput, TeamList, TeamOrder, TeamSettingsInput } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import type { Sql } from "../../db/pool.js";
import { detachTeam, REPLY_ROLES } from "../../db/store.js";
import { getTeam, listTeams, teamLabel, teamsNow, toTeam, type TeamRow } from "../../inbox/teams.js";
import { badRequest, conflictBecause, notFound, refuseOlderRevision } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { actorName, param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** A unique-index violation on the group's name: 409 `team_name`. */
const nameTaken = (err: unknown): boolean => (err as { code?: string; constraint_name?: string })?.code === "23505" && (err as { constraint_name?: string }).constraint_name === "teams_name";

export function teamRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: groups";

  async function view(c: Context<AppEnv>): Promise<TeamList> {
    const rows = await listTeams(sql, tid(c));
    const now = await teamsNow(sql, tid(c), rows);
    // Who may be a member, for those who change groups only: the others need no list of their colleagues' addresses.
    const people = can(c.get("actor"), "config:write")
      ? await sql<{ id: string; name: string }[]>`
          SELECT id, coalesce(nullif(name, ''), email) AS name FROM console_users
          WHERE tenant_id = ${tid(c)} AND NOT disabled AND role = ANY(${REPLY_ROLES}) ORDER BY lower(coalesce(nullif(name, ''), email)), id`
      : undefined;
    return { label: await teamLabel(sql, tid(c)), teams: rows.map((r) => toTeam(r, now.get(r.id)!)), ...(people ? { people } : {}) };
  }

  async function one(tenantId: string, id: string): Promise<Team> {
    const r = await getTeam(sql, tenantId, id);
    if (!r) throw notFound("team");
    return toTeam(r, (await teamsNow(sql, tenantId, [r])).get(r.id)!);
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
        "No group: every request is in the general queue, as before. `people` (for those who may change groups): who may be a member.",
      auth: "admin", response: { status: 200, schema: TeamList },
    },
    async (c) => c.json(await view(c)));

  route(app, {
      method: "post", path: "/v1/admin/teams", tag: A, summary: "Add a group",
      description: `1.0.55. At most ${MAX_TEAMS}. A name already used (any letter case): 409 \`team_name\`. Members must be people who may reply to visitors (400 \`team_member\`).`,
      auth: "admin", body: TeamInput, response: { status: 201, schema: Team },
    },
    async (c, { body }) => {
      const id = newId("team");
      try {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${`teams:${tid(c)}`}))`;
          const [n] = await tx<{ n: string; last: number | null }[]>`SELECT count(*) AS n, max(position) AS last FROM teams WHERE tenant_id = ${tid(c)}`;
          if (Number(n?.n ?? 0) >= MAX_TEAMS) throw badRequest(`at most ${MAX_TEAMS} groups`, { reason: "too_many" });
          await checkMembers(tx, tid(c), body.memberIds);
          await tx`
            INSERT INTO teams (id, tenant_id, name, description, hours, contacts, position)
            VALUES (${id}, ${tid(c)}, ${body.name}, ${body.description}, ${body.hours ? tx.json(body.hours as never) : null}, ${contactsValue(tx, body.contacts)}, ${(n?.last ?? -1) + 1})`;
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
      description: `1.0.55. The whole group, as when it was added. ${REVISION_CHECK}`,
      auth: "admin", body: TeamInput, response: { status: 200, schema: Team },
    },
    async (c, { body }) => {
      const id = param(c, "id");
      try {
        await sql.begin(async (tx) => {
          const [r] = await tx<Pick<TeamRow, "id" | "revision">[]>`SELECT id, revision FROM teams WHERE tenant_id = ${tid(c)} AND id = ${id} FOR UPDATE`;
          if (!r) throw notFound("team");
          refuseOlderRevision("group", body.revision, r.revision);
          await checkMembers(tx, tid(c), body.memberIds);
          await tx`
            UPDATE teams SET name = ${body.name}, description = ${body.description}, hours = ${body.hours ? tx.json(body.hours as never) : null},
              contacts = ${contactsValue(tx, body.contacts)}, revision = revision + 1, updated_at = now()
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
      await sql.begin(async (tx) => {
        const [gone] = await tx<{ name: string }[]>`DELETE FROM teams WHERE tenant_id = ${tid(c)} AND id = ${id} RETURNING name`;
        if (!gone) throw notFound("team");
        await detachTeam(tx, tid(c), id, { by: actorName(c), note: `Removed with the deleted group "${gone.name}"` });
      });
      return c.body(null, 204);
    });

  route(app, {
      method: "put", path: "/v1/admin/team-settings", tag: A, summary: "The word for groups",
      description: "1.0.55. `groups` (the default) or `offices`, as the console names them; the public-services setup sets `offices`.",
      auth: "admin", body: TeamSettingsInput, response: { status: 200, schema: TeamList },
    },
    async (c, { body }) => {
      await sql`
        INSERT INTO team_settings (tenant_id, label) VALUES (${tid(c)}, ${body.label})
        ON CONFLICT (tenant_id) DO UPDATE SET label = EXCLUDED.label, updated_at = now()`;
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
