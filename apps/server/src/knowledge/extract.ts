/**
 * Turn files and fetched resources into markdown-ish text for chunking.
 * Supported: HTML, Markdown, plain text (and CSV/JSON as text), PDF, DOCX.
 * Parsers load lazily so the server starts fast and only pays for what it uses. Every one is read in a worker with a
 * time limit (parse.ts); what reads the text itself is in readText.ts.
 */
import { bomEncoding, decodeText } from "./decode.js";
import { KNOWLEDGE_LIMITS, type ParseLimits, ParseError, parseInWorker, readInWorker } from "./parse.js";

export interface ExtractedDocument {
  title: string;
  text: string;
  /** Canonical URL declared by an HTML page. */
  canonical?: string | null;
  /** HTML only: links to follow when crawling a website (empty when the page says nofollow). */
  links?: string[];
  /** HTML only: the page has no text, and shows its content only with JavaScript (pageSignals.ts). */
  needsJavaScript?: boolean;
  /** HTML only: the page asks not to be indexed, or not to follow its links. */
  noindex?: boolean;
  nofollow?: boolean;
  /** Dates the document declares (HTML metadata, Markdown front matter), ISO 8601. */
  published?: string | null;
  modified?: string | null;
  /** HTML only: the days of the one event the page describes (schema.org markup), YYYY-MM-DD. */
  eventStart?: string | null;
  eventEnd?: string | null;
  /** Only the beginning was read: a PDF had more pages than the limit, an HTML page or a Word file more than HTML_LIMITS. */
  truncated?: boolean;
}

export type DocumentKind = "html" | "markdown" | "text" | "pdf" | "docx";

/** Not a kind of file that can be read (an image, an archive...): skipped, never a failure. */
export class UnsupportedDocumentError extends Error {}

/** A supported file with no text in it (a scanned PDF, an empty document). */
export class DocumentWithoutTextError extends UnsupportedDocumentError {}

/**
 * A supported file (PDF, Word) that could not be read this time: damaged, too long, too
 * slow. A failure, so a crawl keeps the copy it stored before instead of pruning it.
 */
export class DocumentReadError extends Error {
  constructor(
    message: string,
    /** The server was busy, not the file at fault: the same file may read fine later. */
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** The upload code of a document error: an unsupported type, a file that cannot be read, or a server too busy to read it now. */
export function documentProblem(err: unknown): "file_type" | "file_unreadable" | "busy" | null {
  if (err instanceof DocumentReadError && err.retryable) return "busy";
  if (err instanceof DocumentWithoutTextError || err instanceof DocumentReadError) return "file_unreadable";
  return err instanceof UnsupportedDocumentError ? "file_type" : null;
}

/** Decide how to read a resource from its content type, file name and first bytes. */
export function detectKind(contentType: string, name: string, bytes: Buffer): DocumentKind | null {
  const ct = contentType.toLowerCase().split(";")[0]!.trim();
  const ext = /\.([a-z0-9]+)$/i.exec(name.split(/[?#]/)[0] ?? "")?.[1]?.toLowerCase() ?? "";
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-" || ct === "application/pdf" || ext === "pdf") return "pdf";
  if (ct === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || ext === "docx") {
    return bytes.subarray(0, 2).toString("latin1") === "PK" ? "docx" : null;
  }
  if (ct === "text/html" || ct === "application/xhtml+xml" || ext === "html" || ext === "htm") return "html";
  if (ct === "text/markdown" || ct === "text/x-markdown" || ["md", "markdown", "mdx"].includes(ext)) return "markdown";
  if (ct.startsWith("text/") || ["txt", "csv", "tsv", "json", "yaml", "yml", "rst", "adoc"].includes(ext) || ct === "application/json") {
    return /^\s*<(!doctype html|html)[\s>]/i.test(bytes.subarray(0, 512).toString("utf8")) ? "html" : "text";
  }
  // UTF-16 text (some spreadsheet and Windows exports) starts with a byte order mark.
  if (bomEncoding(bytes)?.startsWith("utf-16")) return /^\s*</.test(decodeText(bytes.subarray(0, 4096))) ? "html" : "text";
  // Unknown types: accept only if it decodes as text.
  const sample = bytes.subarray(0, 4096).toString("utf8");
  if (!sample.includes("�") && !/[\x00-\x08\x0E-\x1F]/.test(sample)) return /^\s*</.test(sample) ? "html" : "text";
  return null;
}

/** One document's text and title, read in a worker with a time limit (parse.ts, readText.ts). */
export async function extractDocument(
  bytes: Buffer,
  o: { contentType: string; name: string; baseUrl?: string; limits?: ParseLimits; signal?: AbortSignal },
): Promise<ExtractedDocument> {
  const kind = detectKind(o.contentType, o.name, bytes);
  if (!kind) throw new UnsupportedDocumentError(`unsupported file type (${o.contentType || o.name})`);
  const { contentType, name, baseUrl, limits = KNOWLEDGE_LIMITS, signal } = o;
  if (kind === "pdf") return extractPdf(bytes, name, limits, signal);
  if (kind === "docx") return extractDocx(bytes, name, limits, signal);
  return parsed(readInWorker({ kind, bytes, contentType, name, baseUrl }, limits, signal));
}

/** A file the parser could not read, as the reason people see. */
async function parsed<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof ParseError) throw new DocumentReadError(err.message, !err.badFile);
    throw err;
  }
}

async function extractPdf(bytes: Buffer, name: string, limits: ParseLimits, signal?: AbortSignal): Promise<ExtractedDocument> {
  const r = await parsed(parseInWorker("pdf", bytes, limits, signal));
  if (r.kind !== "pdf") throw new Error("unexpected parse result");
  if (r.totalPages > r.pages.length && !limits.partial) {
    // Knowledge stored in part would look complete and replace a complete earlier copy.
    throw new DocumentReadError(`the PDF has ${r.totalPages} pages, more than the ${limits.maxPages} that can be read: split it into smaller files`);
  }
  const doc = await parsed(readInWorker({ ...r, name }, limits, signal));
  if (!doc.text) throw new DocumentWithoutTextError("the PDF has no extractable text (scanned images need OCR first)");
  return doc;
}

async function extractDocx(bytes: Buffer, name: string, limits: ParseLimits, signal?: AbortSignal): Promise<ExtractedDocument> {
  const r = await parsed(parseInWorker("docx", bytes, limits, signal));
  if (r.kind !== "docx") throw new Error("unexpected parse result");
  const doc = await parsed(readInWorker({ ...r, name }, limits, signal));
  if (!doc.text.trim()) throw new DocumentWithoutTextError("the document has no text");
  return doc;
}

/** The addresses an llms.txt file lists (parseLlmsTxt), read as a document is. */
export const readLlmsTxt = (md: string, baseUrl: string, signal?: AbortSignal): Promise<string[]> => parsed(readInWorker({ kind: "links", text: md, baseUrl }, KNOWLEDGE_LIMITS, signal));
