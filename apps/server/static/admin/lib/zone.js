// The viewer's time zone, for the pages that count whole days.

/** The browser's IANA zone; the server refuses UTC offsets ("+02:00"), so anything else counts as UTC. */
export function viewerZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && /^[A-Za-z]/.test(zone) ? zone : "UTC";
}

/** Reads with the viewer's zone; one the server does not know (an alias, a newer one) counts days in UTC. */
export async function withZone(read) {
  const zone = viewerZone();
  const unknown = (err) => err?.status === 400 && (err.details ?? []).some((d) => d.reason === "time_zone");
  return read(zone).catch((err) => (zone !== "UTC" && unknown(err) ? read("UTC") : Promise.reject(err)));
}
