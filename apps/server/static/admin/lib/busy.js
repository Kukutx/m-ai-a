// A read asked again when the server was too busy to take it, or the connection was lost before its answer.
// 503 and 508 from what stands in front of the application (a proxy, a shared host with a limit of requests at once) come
// as a page, not as the API's JSON: the request never reached the application and a moment later it does. An error of the
// application itself, in JSON, is an answer and is never asked again.
const WAITS_MS = [400, 1200, 2500];
const busy = (res) => (res.status === 503 || res.status === 508) && !/json/i.test(res.headers.get("content-type") ?? "");

/**
 * fetch() for a GET, asked again up to three times while the server is too busy or cannot be reached; the last answer, or
 * the last error, as it came. A request the page cancelled is not asked again.
 */
export async function fetchRead(url, init = {}) {
  for (let i = 0; ; i++) {
    const last = i >= WAITS_MS.length;
    let res = null;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (last || init.signal?.aborted || err.name === "AbortError") throw err;
      // From the server, not a damaged answer the browser kept.
      init = { ...init, cache: "reload" };
    }
    if (res && (last || !busy(res))) return res;
    // Not all at the same moment: the requests of a page were refused together.
    await new Promise((resolve) => setTimeout(resolve, WAITS_MS[i] * (0.75 + Math.random() / 2)));
    init.signal?.throwIfAborted();
  }
}
