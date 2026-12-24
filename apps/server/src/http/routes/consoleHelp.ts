/**
 * The console's help assistant (questions about using the console, answered from the user guide shipped with this
 * version) and its update notice (the notes for customers of the version installed, once per person). Every signed-in
 * console user and admin key may use both, the provider's staff in their own organization too: they read nothing of the
 * organisation's data.
 */
import { existsSync } from "node:fs";
import type { Context, Hono } from "hono";
import { ErrorCode, HelpAnswer, HelpQuestion, HelpSearchQuery, HelpSearchResult, HelpStarters, HelpStartersQuery, WhatsNew, WhatsNewSeen, type Permission } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import { answerHelp, findHelp, guidePart } from "../../help/answer.js";
import { guideLanguage, loadGuide, parseNotes, resolveGuideDir, unseenNotes, type Guide, type VersionNotes } from "../../help/guide.js";
import { notesFor } from "../../help/notes.js";
import { answerFolded, partsFolded } from "../../help/rows.js";
import { startersFor } from "../../help/starters.js";
import { topicsFor } from "../../help/topics.js";
import { ApiError, badRequest } from "../../lib/errors.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

/** The longest a written answer may take (local models can be slow); the panel shows the guide's parts meanwhile. */
const ANSWER_TIMEOUT_MS = 45_000;
/** Questions and searches per person per minute (the organisation's written answers per day: HELP_ANSWERS_PER_DAY_TENANT). */
const ASKS_PER_MINUTE = 20;
const SEARCHES_PER_MINUTE = 120;
const DAY_SECONDS = 86_400;

export function consoleHelpRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  // Found at start (said once in the log when missing); read once, on first use: the guide is the installed version's
  // and does not change while it runs.
  const dir = resolveGuideDir(s.cfg.GUIDE_DIR);
  if (!dir || !existsSync(dir))
    s.log.warn({ dir: s.cfg.GUIDE_DIR ?? null }, "user guide not found: the console's help finds nothing in it and no notice of what changed shows (set GUIDE_DIR)");
  let guide: Guide | null = null;
  let notes: VersionNotes[] | null = null;
  const theGuide = (): Guide => (guide ??= loadGuide(dir));
  const allNotes = (): VersionNotes[] => (notes ??= parseNotes(theGuide().notes ?? ""));
  const who = (c: Context<AppEnv>) => {
    const a = c.get("actor");
    return { a, key: `${a.type}:${a.id}`, asker: { role: a.role, can: (perm: Permission) => can(a, perm), provider: Boolean(a.platformRole) } };
  };

  const H = "Admin: console help";
  route(app, {
      method: "post", path: "/v1/admin/help/search", tag: H, summary: "Search the user guide",
      description:
        "The parts of the user guide shipped with this version that best fit `q`, best first, at most three (no model). " +
        "`lang`: the console's language (the guide in it, else in English); `pageId` (or `page`, its title): the console page " +
        "open, whose parts come first; `before`: the question this one goes on from; `folded`: the console's lists show a row " +
        "by its name alone, as on a phone, and the steps say to press it first. Parts about pages the caller's role does " +
        "not open are left out. `excerpt`: the lines of a part that fit. A POST, so the question is in no address a proxy's log keeps; it changes nothing and " +
        "is not recorded in the audit log. Any signed-in console user or admin key.",
      auth: "admin", body: HelpSearchQuery, response: { status: 200, schema: HelpSearchResult },
    },
    async (c, { body: query }) => {
      await s.limiter.hit(`console-help-search:${who(c).key}`, SEARCHES_PER_MINUTE, 60);
      const { hits, offered } = findHelp(theGuide(), { question: query.q, lang: query.lang, page: query.page, pageId: query.pageId, before: query.before, who: who(c).asker });
      const parts = hits.slice(0, offered).map(guidePart);
      return c.json({ parts: query.folded ? partsFolded(parts) : parts } satisfies HelpSearchResult);
    });

  route(app, {
      method: "post", path: "/v1/admin/help/ask", tag: H, summary: "Ask the console's help assistant",
      description:
        "Searches the user guide and, when a part fits, asks the organisation's own model connection (Models; never the " +
        "server's own models) to answer from those parts only, in `lang` (`sources`: the parts used). A question that is the name " +
        "of an entry of the guide's «How to», or that the model knows as one, has the entry itself, in the guide's words: " +
        "`answer` and `reason` null, the entry first in `more`. `history`: the turns " +
        "before it, for a question that goes on from them. `pages`: the console's pages it is about, with whether the caller's " +
        "role opens them and which roles do. The provider's staff have the provider's guide. Without a connection that answers, `answer` is null with `reason` (`no_model`, " +
        "`timeout`, `failed`, `empty`, `limit`) and `found` says what the guide has: `answer` (the first part of `more`, its " +
        "`lead` first), `near` (parts that may be about it) or `nothing` (`starters`: questions to begin again from). " +
        "`no_match` when nothing in the guide fits, `not_about` when the question is surely not about the console; `not_in_guide` when the parts do not answer or the answer rests on none " +
        "of them (it is not given); `other_role` when it is something the caller's role does not do (`other`: what, the " +
        "roles that do, and `how`: how to do it is asked, not how it is now; `pages`: where the caller can see it, when their role opens that page); " +
        "`no_question` when nothing is asked yet («hello», «what do I do now?»; `starters`: where to start, then the page's); `limit` past the organisation's written answers for the day " +
        "(HELP_ANSWERS_PER_DAY_TENANT). Neither question nor history is stored (the audit log keeps who asked and when); the call's tokens count in Usage like other " +
        "calls outside conversations.",
      auth: "admin", body: HelpQuestion, response: { status: 200, schema: HelpAnswer },
    },
    async (c, { body }) => {
      const { a, key, asker } = who(c);
      await s.limiter.hit(`console-help-ask:${key}`, ASKS_PER_MINUTE, 60);
      // Counted only when the model is about to be called: a question the guide has nothing on costs nothing.
      const mayAnswer = async (): Promise<boolean> => {
        try {
          await s.limiter.consume(`console-help-answers:${a.tenantId}`, 1, s.cfg.HELP_ANSWERS_PER_DAY_TENANT, DAY_SECONDS);
          return true;
        } catch (err) {
          if (err instanceof ApiError && err.code === ErrorCode.RateLimited) return false;
          throw err;
        }
      };
      const r = await answerHelp(theGuide(), s.models.forTenant(a.tenantId).ownConnections(), { question: body.question, lang: body.lang, page: body.page ?? null, pageId: body.pageId, history: body.history, who: asker }, {
        timeoutMs: ANSWER_TIMEOUT_MS,
        signal: c.req.raw.signal,
        mayAnswer,
      });
      return c.json((body.folded ? answerFolded(r) : r) satisfies HelpAnswer);
    });

  route(app, {
      method: "get", path: "/v1/admin/help/starters", tag: H, summary: "Questions to start from",
      description: "A few questions about the console page `page` (its id) the caller can do something with, in `lang`; each has its answer in the guide. `topics`: everything the guide's «How to» explains that the caller's role does, by its headings; asked by its name, each has its entry for an answer.",
      auth: "admin", query: HelpStartersQuery, response: { status: 200, schema: HelpStarters },
    },
    (c, { query }) => {
      const { asker } = who(c);
      return c.json({ questions: startersFor(query.page, query.lang, asker), topics: topicsFor(theGuide(), guideLanguage(query.lang), asker) } satisfies HelpStarters);
    });

  const ME = "Admin: my account";
  const seenOf = async (c: Context<AppEnv>): Promise<string | null> => {
    const a = c.get("actor");
    const rows =
      a.type === "user"
        ? await sql<{ v: string | null }[]>`SELECT notes_seen_version AS v FROM console_users WHERE tenant_id = ${a.tenantId} AND id = ${a.id}`
        : await sql<{ v: string | null }[]>`SELECT notes_seen_version AS v FROM admin_keys WHERE tenant_id = ${a.tenantId} AND id = ${a.id}`;
    return rows[0]?.v ?? null;
  };

  route(app, {
      method: "get", path: "/v1/admin/me/whats-new", tag: ME, summary: "What changed in the version installed",
      description:
        "The notes for customers of the version the server runs (`current`, from the user guide's «Novità per i clienti», in " +
        "Italian; what to do before upgrading left out) and those the caller has not marked as seen (`unseen`), without the " +
        "points about pages their role does not open: the console shows them once per person and version, on any device. A " +
        "new account or key starts with the version it is made on as seen.",
      auth: "admin", response: { status: 200, schema: WhatsNew },
    },
    async (c) => {
      const all = allNotes();
      const body: WhatsNew = { version: s.version, current: all.find((v) => v.version === s.version) ?? null, unseen: notesFor(unseenNotes(all, s.version, await seenOf(c)), who(c).asker) };
      c.header("Cache-Control", "no-store");
      return c.json(body);
    });

  route(app, {
      method: "post", path: "/v1/admin/me/whats-new/seen", tag: ME, summary: "Mark the version's notes as seen",
      description:
        "Stored with the account (or the admin key), so the notice does not come back on another device. Only the version " +
        "the server runs (`400`, `reason: not_running` otherwise); an older one never replaces a newer one already stored.",
      auth: "admin", body: WhatsNewSeen, response: { status: 204 },
    },
    async (c, { body }) => {
      if (body.version !== s.version) throw badRequest("only the notes of the version the server runs can be marked as seen", { reason: "not_running", version: s.version });
      const a = c.get("actor");
      // A newer version stored by a newer server during an upgrade (two versions side by side) is kept.
      if (a.type === "user")
        await sql`UPDATE console_users SET notes_seen_version = ${body.version}
                  WHERE tenant_id = ${a.tenantId} AND id = ${a.id}
                    AND (notes_seen_version IS NULL OR string_to_array(notes_seen_version, '.')::int[] < string_to_array(${body.version}, '.')::int[])`;
      else
        await sql`UPDATE admin_keys SET notes_seen_version = ${body.version}
                  WHERE tenant_id = ${a.tenantId} AND id = ${a.id}
                    AND (notes_seen_version IS NULL OR string_to_array(notes_seen_version, '.')::int[] < string_to_array(${body.version}, '.')::int[])`;
      return c.body(null, 204);
    });
}
