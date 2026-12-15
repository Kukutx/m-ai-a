/** The time zone of figures by day: the viewer's, or UTC when the server does not know it (as the classic console). */
import { ApiError } from "./session/api";

let known: string | null = null;

function viewerZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && /^[A-Za-z]/.test(zone) ? zone : "UTC";
}

/** A 400 whose details name the time zone: the server's database has no such zone. */
const unknownZone = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 400 && Array.isArray(err.details) && err.details.some((d: unknown) => (d as { reason?: string } | null)?.reason === "time_zone");

/** Calls with the viewer's time zone; once the server refuses it, with UTC from then on. */
export async function withZone<T>(call: (timeZone: string) => Promise<T>): Promise<T> {
  const zone = known ?? viewerZone();
  try {
    const result = await call(zone);
    known = zone;
    return result;
  } catch (err) {
    if (zone === "UTC" || !unknownZone(err)) throw err;
    known = "UTC";
    return call("UTC");
  }
}
