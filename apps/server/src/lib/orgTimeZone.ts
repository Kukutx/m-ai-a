/**
 * The time zone an organization's people read times in (1.0.55: the console's security e-mails): the zone of its
 * operator hours, else the one most of its assistants answer in, else the installation's (the server's TZ).
 */
import { isTimeZone } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The installation's time zone: the server's (TZ), UTC when it names none. */
export const installationTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * The organization's zone (see above). Never fails: when the database cannot be read, the installation's, so a security
 * e-mail is still sent.
 */
export async function teamTimeZone(sql: Tx, tenantId: string): Promise<string> {
  try {
    const [r] = await sql<{ hours: string | null; assistants: string | null }[]>`
      SELECT nullif(t.operator_hours->>'timeZone', '') AS hours,
        (SELECT a.style->>'timeZone' FROM assistants a
          WHERE a.tenant_id = t.id AND coalesce(a.style->>'timeZone', '') <> ''
          GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1) AS assistants
      FROM tenants t WHERE t.id = ${tenantId}`;
    return [r?.hours, r?.assistants].find((tz): tz is string => !!tz && isTimeZone(tz)) ?? installationTimeZone();
  } catch {
    return installationTimeZone();
  }
}

/**
 * A time as an e-mail writes it, in `zone`, with the zone and its offset named: "2026-12-21 22:05 Europe/Rome
 * (UTC+01:00)", or "2026-12-21 21:05 UTC" for UTC itself.
 */
export function zonedTime(d: Date, zone: string): string {
  const parts: Record<string, string> = {};
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  for (const p of format.formatToParts(d)) parts[p.type] = p.value;
  const [y, mo, da, h, mi] = [parts.year, parts.month, parts.day, parts.hour, parts.minute].map(Number) as [number, number, number, number, number];
  const at = `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  if (zone === "UTC" || zone === "Etc/UTC") return `${at} UTC`;
  // The offset from the wall clock itself, so it reads the same whatever the runtime's time zone data names it.
  const minutes = Math.round((Date.UTC(y, mo - 1, da, h, mi) - Math.floor(d.getTime() / 60_000) * 60_000) / 60_000);
  const abs = Math.abs(minutes);
  const offset = `${minutes < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${at} ${zone} (UTC${offset})`;
}
