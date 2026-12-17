/** `csv` sources (experiment): a CSV file at an address, each row a document. */
import { CsvSourceConfig } from "@m-ai-a/protocol";
import { safeFetch } from "../safeFetch.js";
import { SyncFailure } from "../syncErrors.js";
import type { SourceConnector, SourceRead } from "./connector.js";

/** RFC 4180 rows: quoted fields may hold the separator, quotes doubled and line breaks. */
function rows(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) row.push(field), (field = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field), (field = "");
      if (row.some((f) => f !== "")) out.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== "")) out.push(row);
  return out;
}

export const csvConnector: SourceConnector = {
  type: "csv",
  intake: "read",
  unit: "items",
  address: true,
  credentials: false,
  list: false,
  config: { schema: CsvSourceConfig, required: true, store: (cfg: CsvSourceConfig) => ({ config: { ...cfg } }) },
  schedule: { defaultHours: null, maxHours: null },
  async fetch(source, _plan, ctx): Promise<SourceRead> {
    const cfg = CsvSourceConfig.parse(source.config);
    const res = await safeFetch(source.url!, { allowPrivate: ctx.allowPrivate, accept: "text/csv,text/plain;q=0.9,*/*;q=0.5" });
    if (res.status >= 400) throw new SyncFailure(`HTTP ${res.status}`, { code: "http_status", params: { status: res.status, url: res.url } });
    const [head, ...body] = rows(res.body.replace(/^\uFEFF/, ""), cfg.delimiter);
    const col = (name: string | undefined) => (name ? (head ?? []).indexOf(name) : -1);
    const [title, id, url] = [col(cfg.titleColumn), col(cfg.idColumn), col(cfg.urlColumn)];
    const text = cfg.textColumns.map(col).filter((i) => i >= 0);
    const kept: string[] = [];
    let failures = 0;
    let n = 0;
    for (const r of body.slice(0, source.max_pages)) {
      ctx.check();
      n++;
      const externalId = (id >= 0 ? r[id] : null) || `row-${n}`;
      try {
        await ctx.store({ externalId, title: (title >= 0 ? r[title] : null) || externalId, url: (url >= 0 ? r[url] : null) || null, content: text.map((i) => r[i] ?? "").join("\n\n") });
      } catch (err) {
        if (ctx.endsRead(err)) throw err;
        failures++;
        kept.push(externalId);
      }
    }
    const partial = body.length > source.max_pages ? `the rows after the first ${source.max_pages}` : null;
    return {
      attempted: n,
      failures,
      kept,
      partial,
      notes: [...(failures ? [`${failures} row(s) failed`] : []), ...(partial ? [`could not read ${partial}, so nothing was removed`] : [])],
      partialNotes: partial ? [{ code: "page_limit", params: { limit: source.max_pages } }] : [],
    };
  },
};
