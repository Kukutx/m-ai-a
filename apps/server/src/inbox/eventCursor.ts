/**
 * How far the conversation events are all visible, for the console's streams (1.0.55). An event's id is taken when it
 * is written and becomes visible when its transaction commits, so a later id can show before an earlier one; a stream
 * that moved past the earlier one would never send it. The cursor stops below the first id missing, for `waitMs` at
 * most (the id of a transaction rolled back never shows), and tells the stream to look again soon (`held`).
 */
import type { Sql } from "../db/pool.js";

export const EVENT_GAP_WAIT_MS = 3_000;

/** The newest event id visible now. */
export const newestEventId = async (sql: Sql): Promise<number> =>
  Number((await sql<{ id: string | null }[]>`SELECT max(id) AS id FROM conversation_events`)[0]?.id ?? 0);

export function eventCursor(sql: Sql, waitMs = EVENT_GAP_WAIT_MS) {
  let gap: { id: number; since: number } | null = null;
  /**
   * From `last` (every event up to it read), how far up to `to` every event is visible; `more` when it stopped at the
   * most it reads at once (1000 events), to be asked again at once.
   */
  return async (last: number, to: number): Promise<{ upTo: number; held: boolean; more: boolean }> => {
    if (to <= last) return { upTo: last, held: false, more: false };
    const ids = await sql<{ id: string }[]>`SELECT id FROM conversation_events WHERE id > ${last} AND id <= ${to} ORDER BY id LIMIT 1000`;
    let upTo = last;
    for (const { id } of ids) {
      const n = Number(id);
      if (n !== upTo + 1) {
        if (gap?.id !== upTo + 1) gap = { id: upTo + 1, since: Date.now() };
        if (Date.now() - gap.since < waitMs) return { upTo, held: true, more: false };
      }
      upTo = n;
    }
    return { upTo, held: false, more: ids.length === 1000 && upTo < to };
  };
}
