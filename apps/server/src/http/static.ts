import { open, readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { Context } from "hono";

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

/**
 * Cache-Control of the widget's files: a content-hashed bundle never changes under its name, so browsers keep it for
 * good; the loader, the manifest, the texts and the other files without a hash keep their name across versions, so
 * browsers ask each time whether they changed (a 304 while they have not) and a page loads the new version as soon as
 * the server has it.
 */
export const widgetCacheControl = (rel: string): string => (/\.[0-9a-f]{8,}\.js$/.test(rel) ? "public, max-age=31536000, immutable" : "no-cache");

export interface StaticOptions {
  root: string;
  /** Cache-Control for a given relative path. */
  cacheControl: (rel: string) => string;
  /** Allow any origin to load these files (widget scripts are embedded cross-origin). */
  cors?: boolean;
  headers?: Record<string, string>;
  /** The folder holds a `.br` and a `.gz` beside each file, made at build time: the browser gets the one it accepts. */
  compressed?: boolean;
}

/** The compressed form to answer with, by the request's Accept-Encoding ("br;q=0" refuses it). */
export function acceptedEncoding(header: string | undefined): "br" | "gzip" | null {
  const accepted = new Map((header ?? "").split(",").map((part) => {
    const [name = "", ...params] = part.trim().toLowerCase().split(";");
    return [name.trim(), !params.some((p) => /^\s*q=0(?:\.0*)?\s*$/.test(p))] as const;
  }));
  return accepted.get("br") ? "br" : accepted.get("gzip") ? "gzip" : null;
}

/** Minimal static file responder with traversal protection and in-memory caching in production. */
export function serveDir(opts: StaticOptions) {
  // Absolute, without a trailing separator ("dist/" and "dist" are the same folder).
  const root = resolve(opts.root);
  const inside = root.endsWith(sep) ? root : root + sep;
  const cache = new Map<string, { body: Uint8Array<ArrayBuffer>; etag: string }>();
  const production = process.env.NODE_ENV === "production";

  const read = async (safe: string) => {
    let entry = production ? cache.get(safe) : undefined;
    if (!entry) {
      try {
        // One handle for both: the tag is of the content read, also while the file is being replaced.
        const file = await open(safe);
        try {
          const st = await file.stat();
          if (!st.isFile()) return null;
          const body = new Uint8Array(await file.readFile());
          entry = { body, etag: `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"` };
        } finally {
          await file.close();
        }
        if (production) cache.set(safe, entry);
      } catch {
        return null;
      }
    }
    return entry;
  };

  return async (c: Context, rel: string): Promise<Response | null> => {
    const safe = normalize(join(root, rel || "index.html"));
    if (safe !== root && !safe.startsWith(inside)) return null;
    const encoding = opts.compressed ? acceptedEncoding(c.req.header("accept-encoding")) : null;
    const packed = encoding && (await read(`${safe}.${encoding === "br" ? "br" : "gz"}`));
    const entry = packed || (await read(safe));
    if (!entry) return null;
    const headers: Record<string, string> = {
      "content-type": TYPES[extname(safe)] ?? "application/octet-stream",
      "cache-control": opts.cacheControl(rel),
      etag: entry.etag,
      "x-content-type-options": "nosniff",
      ...opts.headers,
    };
    if (opts.compressed) headers.vary = "accept-encoding";
    if (packed) headers["content-encoding"] = encoding!;
    if (opts.cors) {
      headers["access-control-allow-origin"] = "*";
      headers["cross-origin-resource-policy"] = "cross-origin";
    }
    if (c.req.header("if-none-match") === entry.etag) return new Response(null, { status: 304, headers });
    return new Response(c.req.method === "HEAD" ? null : entry.body, { status: 200, headers });
  };
}

/** What the loader names by its hash, and where the widget's manifest.json says how it is called now (packages/widget/build.mjs). */
const LOADED_LATER = { assistant: "app", launcher: "launcher" } as const;

/**
 * The widget's files. A page opened before an upgrade has the loader of that version, which asks for the chat UI (or the
 * button's look) by the name it had then, only when the visitor opens the chat: the server no longer has that file and
 * gives today's, never to be kept under that name. The loader and these files share one contract, which an older loader
 * keeps to as well (packages/widget/src/shared.ts).
 */
export function serveWidgetFiles(root: string) {
  const serve = serveDir({ root, cors: true, cacheControl: widgetCacheControl });
  return async (c: Context, rel: string): Promise<Response | null> => {
    const file = await serve(c, rel);
    const part = file ? undefined : /^(assistant|launcher)\.[0-9a-f]{10}\.js$/.exec(rel)?.[1];
    if (!part) return file;
    const names = await readFile(join(root, "manifest.json"), "utf8")
      .then((text) => JSON.parse(text) as Record<string, unknown>)
      .catch(() => null);
    const name = names?.[LOADED_LATER[part as keyof typeof LOADED_LATER]];
    const current = typeof name === "string" ? await serve(c, name) : null;
    current?.headers.set("cache-control", "no-cache");
    return current;
  };
}
