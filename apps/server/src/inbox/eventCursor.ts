/**
 * How far the conversation events are all visible, for the console's streams (1.0.55). An event's id is taken when it
 * is written and becomes visible when its transaction commits, so a later id can show before an earlier one; a stream
 * that moved past the earlier one would never send it. The cursor stops below the first id missing, for `waitMs` at
 * most (the id of a transaction rolled back never shows), and tells the stream to look again soon (`held`). The ids it
 * then goes past (`skipped`) are looked for again by the stream for LATE_MS (lateEvents): one that shows is sent then,
 * out of order (the console keeps each event once, by its id). These numbers stay on the server: the streams send
 * positions and event ids of the organization instead (lib/streamIds.ts).
 */
import type { Sql } from "../db/pool.js";

export const EVENT_GAP_WAIT_MS = 3_000;
/** How long a stream looks again for an id the cursor went past. */
export const LATE_MS = 60_000;
/** Ids of one gap looked for again at most (a larger jump is the sequence's, not transactions still open). */
const MOST_LATE = 100;
/** How far back a stream resumes (Last-Event-ID): an alert older than this is not worth showing (as push, alerts.ts). */
export const RESUME_MS = 5 * 60_000;

/** The newest event id visible now. */
export const newestEventId = async (sql: Sql): Promise<number> =>
  Number((await sql<{ id: string | null }[]>`SELECT max(id) AS id FROM conversation_events`)[0]?.id ?? 0);

/**
 * Where a stream resumed with Last-Event-ID starts: after `after` (the position it read back, lib/streamIds.ts), but
 * never before the events of the last RESUME_MS (an old position), nor past the newest (a database restored from before
 * it). Without a position: the newest.
 */
export async function resumeAfter(sql: Sql, after: number | null, newest: number): Promise<number> {
  if (after === null || !Number.isSafeInteger(after) || after < 0) return newest;
  const [first] = await sql<{ id: string }[]>`
    SELECT id FROM conversation_events WHERE created_at >= now() - make_interval(secs => ${RESUME_MS / 1000}) ORDER BY created_at, id LIMIT 1`;
  const floor = first ? Number(first.id) - 1 : newest;
  return Math.min(newest, Math.max(after, floor));
}

export function eventCursor(sql: Sql, waitMs = EVENT_GAP_WAIT_MS) {
  let gap: { id: number; since: number } | null = null;
  /**
   * From `last` (every event up to it read), how far up to `to` every event is visible; `more` when it stopped at the
   * most it reads at once (1000 events), to be asked again at once; `skipped`, the ids it went past after waiting.
   */
  return async (last: number, to: number): Promise<{ upTo: number; held: boolean; more: boolean; skipped: number[] }> => {
    if (to <= last) return { upTo: last, held: false, more: false, skipped: [] };
    const ids = await sql<{ id: string }[]>`SELECT id FROM conversation_events WHERE id > ${last} AND id <= ${to} ORDER BY id LIMIT 1000`;
    let upTo = last;
    const skipped: number[] = [];
    for (const { id } of ids) {
      const n = Number(id);
      if (n !== upTo + 1) {
        if (gap?.id !== upTo + 1) gap = { id: upTo + 1, since: Date.now() };
        if (Date.now() - gap.since < waitMs) return { upTo, held: true, more: false, skipped };
        for (let k = upTo + 1; k < n && k <= upTo + MOST_LATE; k++) skipped.push(k);
      }
      upTo = n;
    }
    return { upTo, held: false, more: ids.length === 1000 && upTo < to, skipped };
  };
}

/**
 * The ids a stream went past, looked for again until they show or LATE_MS passed. Each event is sent once: the stream
 * looks here only for ids up to the position it has read (`upTo`; a newer one is still to come in its own read), and
 * says which ones it sent (`found`), wherever they came from.
 */
export function lateEvents() {
  const late = new Map<number, number>();
  return {
    add: (ids: number[]) => ids.forEach((id) => late.set(id, Date.now())),
    /** The ids up to `upTo` still looked for (those past LATE_MS dropped). */
    ids: (upTo: number): number[] => {
      for (const [id, at] of late) if (Date.now() - at > LATE_MS) late.delete(id);
      return [...late.keys()].filter((id) => id <= upTo);
    },
    found: (id: number) => late.delete(id),
  };
}
