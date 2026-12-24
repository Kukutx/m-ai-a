/**
 * A newer console on the server. A tab keeps the console's code it was opened with; its page names that version (the
 * server writes it on <html>). After an upgrade the tab notices (the public readiness check names the server's version)
 * and offers a reload, in the frame (UpdateNotice) and on the sign-in (UpdateLine). It never reloads by itself: what is typed in it would be lost. The
 * classic console's lib/update.js, with the same rules and times.
 */
import * as React from "react";

/** When the tab comes back (shown again, or focused), it asks at most once in this time. */
const RETURN_EVERY = 60_000;
/** While the tab is in view, it asks this often. */
const EVERY = 5 * 60_000;
/** A request that hangs is given up after this, so the next checks still run. */
const WAIT = 10_000;

/** The server's version now, also while it is not ready (its 503 names it too); null when it cannot tell. */
async function readVersion(): Promise<string | null> {
  try {
    // Never an answer kept by the browser or a proxy: it would hide the upgrade.
    const r = await fetch("/readyz", { cache: "no-store", signal: AbortSignal.timeout(WAIT) });
    const v = ((await r.json()) as { version?: unknown } | null)?.version;
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  }
}

let loaded: string | null = document.documentElement.dataset.consoleVersion || null;
let loading: Promise<void> | null = null;
/**
 * The console's own version: the one its page names, which stays true in a tab the browser brought back from its cache
 * after an upgrade. A page that names none (the development server's): the server's when it loaded, or null while unknown.
 */
export const consoleVersion = (): Promise<string | null> =>
  loaded ? Promise.resolve(loaded) : (loading ??= readVersion().then((v) => void (loaded ??= v))).then(() => loaded);

/** A version seen on the server other than the console's own, and the one whose notice was put off. */
let latest: string | null = null;
let closed: string | null = null;
const lines = new Set<() => void>();
const redraw = () => lines.forEach((draw) => draw());

const newer = () => latest !== null;
/** A newer console waits for a reload, and was not put off. */
export const updateOpen = () => newer() && latest !== closed;
const listen = (draw: () => void) => {
  lines.add(draw);
  return () => void lines.delete(draw);
};
/** Whether a newer console waits for a reload; for a notice that can be put off, also that it was not. */
export const useUpdateOffered = (closable: boolean): boolean => React.useSyncExternalStore(listen, closable ? updateOpen : newer);

/** Puts the notice off for this version; a later one shows it again. The sign-in's line stays. */
export function closeUpdate() {
  closed = latest;
  redraw();
}

/** Focus and visibility often arrive together: the first of them sets it, and the second asks nothing (RETURN_EVERY). */
let lastAsked = 0;
async function check(): Promise<void> {
  lastAsked = Date.now();
  await consoleVersion();
  const now = await readVersion();
  // Not known when the page loaded (the check failed then): the first answer is the console's own version.
  loaded ??= now;
  if (!now) return;
  // The console's own again (the upgrade was taken back): nothing newer to load.
  latest = now === loaded ? null : now;
  redraw();
}

/**
 * Starts the checks: when the tab is shown again or focused, at most once a minute, and every 5 minutes while it is in
 * view. Quiet: an error waits for the next check. Returns a function that stops them.
 */
export function watchVersion(): () => void {
  const hidden = () => document.visibilityState === "hidden";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  // Every 5 minutes from the last request: each request starts the wait again.
  const later = () => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(tick, EVERY);
  };
  const tick = () => {
    if (hidden()) later();
    else void check().finally(later);
  };
  const back = () => {
    if (!hidden() && Date.now() - lastAsked >= RETURN_EVERY) void check().finally(later);
  };
  // A tab brought back by the browser may be older than the server from its first moment.
  void (loaded ? check() : consoleVersion());
  lastAsked = Date.now();
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  later();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("focus", back);
  };
}
