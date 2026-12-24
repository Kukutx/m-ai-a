// ------------------------------------------------------------------ which version this console is
// The page names the version it was served with (the server writes it on <html>). Read when asked, not when this file is
// loaded, and without the rest of the console: the frame's footer needs it on every page (lib/frame.js).

/** A request that hangs is given up after this, so the next checks still run. */
const WAIT = 10_000;

/** The server's version now, also while it is not ready (its 503 names it too); null when it cannot tell. */
export async function serverVersion() {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT);
  try {
    // Never an answer kept by the browser or a proxy: it would hide the upgrade.
    const r = await fetch("/readyz", { cache: "no-store", signal: stop.signal });
    const v = (await r.json())?.version;
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let own = null;
let asking = null;

/** The console's own version as known now: the one its page names, else the first one the server said; null while unknown. */
export const knownVersion = () => (own ??= document.documentElement?.dataset?.consoleVersion || null);

/** The first version seen on the server is the console's own, when its page names none. Returns the console's own. */
export function learnVersion(seen) {
  return knownVersion() ?? (own = seen);
}

/**
 * The console's own version: the one its page names, which stays true in a tab the browser brought back from its cache
 * after an upgrade. A page that names none: the server's when it loaded, or null while unknown.
 */
export const consoleVersion = () => (knownVersion() ? Promise.resolve(own) : (asking ??= serverVersion().then(learnVersion)).then(knownVersion));
