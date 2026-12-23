/** The colleagues who may answer a request (1.0.58, eligible.ts), as somebody who passes it on needs them: who is there now and how many requests each one has. */
import type { Colleague } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { ONLINE_WITHIN } from "../db/store.js";
import { eligible } from "./eligible.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** Those available first, then away, then with no console open; by name, with the e-mail address where two have the same. The same presence as the widget's and the groups' (teams.ts). */
export async function colleaguesFor(sql: Tx, conv: { tenant_id: string; widget_id: string }): Promise<Colleague[]> {
  return sql<Colleague[]>`
    SELECT id, CASE WHEN count(*) OVER (PARTITION BY lower(name)) > 1 THEN name || ' (' || email || ')' ELSE name END AS name, state, handling FROM (
      SELECT u.id, u.email, coalesce(nullif(trim(u.name), ''), u.email) AS name,
        CASE WHEN NOT EXISTS (
            SELECT 1 FROM console_sessions s JOIN tenants t ON t.id = u.tenant_id
            WHERE s.user_id = u.id AND s.expires_at > now() AND s.last_seen_at > now() - ${ONLINE_WITHIN}::interval AND (s.method = 'sso' OR t.local_passwords)
          ) THEN 'offline' WHEN u.away_since IS NOT NULL THEN 'away' ELSE 'available' END AS state,
        (SELECT count(*)::int FROM conversations c WHERE c.tenant_id = u.tenant_id AND c.assignee_id = u.id AND c.mode = 'human') AS handling
      FROM console_users u WHERE u.tenant_id = ${conv.tenant_id} AND ${eligible(sql, "u", conv.widget_id)}
    ) p ORDER BY array_position(ARRAY['available', 'away', 'offline'], state), lower(name), id`;
}
