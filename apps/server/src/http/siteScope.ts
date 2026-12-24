/**
 * People limited to some sites (1.0.51, `console_users.widget_scope`): every admin route that reads or changes one
 * conversation, or one site, answers 404 for a conversation or a site outside the scope, as if it did not exist; erasing a visitor and their
 * memories (`/subjects`, across every site) and the topic analyses (`/insights/topics`, of every site's questions, or of
 * an assistant's on all its sites) and the provider's daily token ceiling (`/usage/ceiling`) are refused. Lists, counts and exports filter by the scope themselves, and
 * the lists quoting visitors (insights) withhold the quotes (`canReadQuotes`).
 */
import type { MiddlewareHandler } from "hono";
import { forbidden, notFound } from "../lib/errors.js";
import type { AppEnv, Services } from "./env.js";

/** `/v1/admin/conversations/<id>` and anything under it, except the list's own sub-paths. */
const ONE = /^\/v1\/admin\/conversations\/([^/]+)(?:\/|$)/;
const LIST_PATHS = new Set(["export", "counts", "events"]);
/** `/v1/admin/widgets/<id>` and anything under it: a site outside the scope is not there. */
const WIDGET = /^\/v1\/admin\/widgets\/([^/]+)(?:\/|$)/;

export function siteScope(s: Services): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const scope = c.get("actor")?.widgetScope;
    if (!scope) return next();
    const path = c.req.path;
    if (/^\/v1\/admin\/subjects(?:\/|$)/.test(path)) throw forbidden("people limited to some sites cannot erase a visitor's data across every site", { reason: "site_scope" });
    if (/^\/v1\/admin\/insights\/topics(?:\/|$)/.test(path)) throw forbidden("topic analyses cover the questions of every site: people limited to some sites neither read nor start them", { reason: "site_scope" });
    if (path === "/v1/admin/usage/ceiling") throw forbidden("the daily token ceiling counts every site: people limited to some sites are told only when it is used up", { reason: "site_scope" });
    const w = WIDGET.exec(path);
    if (w && !scope.includes(decodeURIComponent(w[1]!))) throw notFound("widget");
    const m = ONE.exec(path);
    if (m && !LIST_PATHS.has(m[1]!)) {
      const id = decodeURIComponent(m[1]!);
      const [row] = await s.sql<{ widget_id: string }[]>`SELECT widget_id FROM conversations WHERE tenant_id = ${c.get("tenantId")} AND id = ${id}`;
      if (!row || !scope.includes(row.widget_id)) throw notFound("conversation");
    }
    return next();
  };
}
