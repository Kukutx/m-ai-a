import type { Attachment } from "@m-ai-a/protocol";
import { ATTACHMENTS_PER_MESSAGE, ErrorCode } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { detectKind, DocumentReadError, documentProblem, extractDocument } from "../knowledge/extract.js";
import type { ParseLimits } from "../knowledge/parse.js";
import { ApiError, badRequest } from "../lib/errors.js";
import type { Logger } from "../lib/log.js";
import { newId } from "../lib/ids.js";
import type { ImageInput } from "../models/types.js";
import { bomEncoding, declaredCharset } from "../knowledge/decode.js";
import { fileName, storedName } from "./names.js";
import { activeByName, activeContentMessage, checkWordFile, zipEntries, type WordFileProblem } from "./office.js";

export { cleanName, fileName, storedName } from "./names.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
type MediaType = Attachment["mediaType"];

/** Uploads not sent with a question within this time are purged. */
export const UNATTACHED_TTL_HOURS = 24;
/** Uploads waiting to be sent, per conversation. */
export const MAX_PENDING_PER_CONVERSATION = 12;
/** Text kept from one file (about 15k tokens); the rest is cut, and the model is told so. */
export const FILE_TEXT_MAX_CHARS = 60_000;

/** How much of a visitor's file is read: a few hundred pages is far more than fits in the text kept anyway. */
export const FILE_PARSE_LIMITS: ParseLimits = { maxPages: 300, timeoutMs: 30_000, maxUnpackedBytes: 64 * 1024 * 1024, partial: true, lane: "visitor" };

export const isImage = (mediaType: string) => mediaType.startsWith("image/");

/**
 * The image type from the file's first bytes. The declared Content-Type is
 * never trusted: only these four raster formats are accepted (no SVG, which
 * can carry script).
 */
export function sniffImage(b: Uint8Array): MediaType | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, k) => b[i + k] === x);
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (b.length >= 6 && (at(0, 0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || at(0, 0x47, 0x49, 0x46, 0x38, 0x39, 0x61))) return "image/gif";
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/**
 * Read an uploaded file (PDF, Word, Markdown, plain text or CSV) as text, once.
 * The type comes from the bytes and the name, never from the declared type alone;
 * anything else (HTML, archives, executables...) is refused, and so is a Word file
 * that carries macros, embedded objects or programs (office.ts).
 */
export async function readFileText(
  data: Uint8Array,
  /**
   * `textOptional`: a document of a known type without text (scanned, password-protected) is taken, with no text.
   * `log`: where a refused Word file is named with what it carried, for whoever runs the server (bind the request to it).
   */
  o: { name: string | null; contentType: string; signal?: AbortSignal; textOptional?: boolean; log?: Pick<Logger, "warn" | "info"> },
): Promise<{ mediaType: MediaType; text: string; truncated: boolean }> {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const name = o.name ?? "";
  const kind = detectKind(o.contentType, name, bytes);
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const mediaType: MediaType | null =
    kind === "pdf"
      ? "application/pdf"
      : kind === "docx"
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : kind === "markdown"
          ? "text/markdown"
          : kind === "text"
            ? ext === "csv" || o.contentType.toLowerCase().startsWith("text/csv")
              ? "text/csv"
              : "text/plain"
            : null;
  if (!mediaType) throw new ApiError(ErrorCode.FileType, "unsupported file: use PDF, Word (.docx), text, Markdown or CSV, or an image");
  // The content must be what the type says, also for a person (who opens the file) and for a file without text.
  if (kind === "docx") {
    const word = await checkWordFile(bytes, o.signal);
    if (word?.problem === "active") o.log?.warn({ found: word.found, bytes: bytes.length }, "a visitor's Word file was refused: it carries active content");
    // A visitor who cancels stops the check halfway: that is not a damaged file.
    else if (word?.problem === "damaged" && !o.signal?.aborted) o.log?.info({ bytes: bytes.length }, "a visitor's Word file was refused: it cannot be checked whole");
    if (word) throw wordRefusal(word);
  } else {
    const wrong = contentProblem(kind!, bytes, o.contentType);
    if (wrong) throw new ApiError(ErrorCode.FileType, wrong);
  }
  let text: string;
  let partial = false;
  try {
    // The declared type as sent, so its charset (text/plain; charset=gbk) reaches the decoder.
    const doc = await extractDocument(bytes, { contentType: o.contentType || mediaType, name: name || "file", limits: FILE_PARSE_LIMITS, signal: o.signal });
    text = doc.text.trim();
    partial = doc.truncated === true;
  } catch (err) {
    // A busy server is not the file's fault: say so in a way clients retry.
    if (err instanceof DocumentReadError && err.retryable) throw new ApiError(ErrorCode.RateLimited, err.message, undefined, 30);
    const problem = documentProblem(err);
    if (problem === "file_type") throw new ApiError(ErrorCode.FileType, (err as Error).message);
    if (o.textOptional) return { mediaType, text: "", truncated: false };
    if (problem) throw new ApiError(ErrorCode.FileUnreadable, (err as Error).message);
    throw new ApiError(ErrorCode.FileUnreadable, "the file could not be read (it may be damaged or password-protected)");
  }
  if (!text) {
    if (o.textOptional) return { mediaType, text: "", truncated: false };
    throw new ApiError(ErrorCode.FileUnreadable, "the file has no text to read");
  }
  const truncated = partial || text.length > FILE_TEXT_MAX_CHARS;
  return { mediaType, text: text.slice(0, FILE_TEXT_MAX_CHARS), truncated };
}

/** A Word file refused: not one, damaged (it cannot be checked whole), or with active content, named in `details.found`. */
function wordRefusal(w: WordFileProblem): ApiError {
  if (w.problem === "not_word") return new ApiError(ErrorCode.FileType, "the file is not a Word document (.docx)");
  if (w.problem === "damaged") return new ApiError(ErrorCode.FileUnreadable, "the Word file is damaged and cannot be checked: save it again, or as PDF");
  return new ApiError(ErrorCode.FileType, activeContentMessage(w.found), { reason: "active_content", found: w.found });
}

/**
 * Why the bytes are not a file of `kind`, or null. A PDF starts with its header; a Word file is a ZIP holding the
 * document, and its parts' names show no macros, objects or programs (readFileText then checks the rest: office.ts);
 * text holds no control characters (an executable or an archive renamed .txt or .csv).
 */
export function contentProblem(kind: "pdf" | "docx" | "markdown" | "text" | "html", bytes: Buffer, contentType: string): string | null {
  if (kind === "pdf") return bytes.subarray(0, 5).toString("latin1") === "%PDF-" ? null : "the file is not a PDF";
  if (kind === "docx") {
    const entries = zipEntries(bytes);
    if (!entries?.some((e) => e.name === "word/document.xml")) return "the file is not a Word document (.docx)";
    const found = activeByName(entries);
    return found.length ? activeContentMessage(found) : null;
  }
  return looksBinary(bytes, contentType) ? "the file is not text" : null;
}

/** Bytes that are not text: control characters other than tab, line and page breaks (a DOS end-of-file mark may end it). */
function looksBinary(bytes: Buffer, contentType: string): boolean {
  const bom = bomEncoding(bytes);
  const declared = declaredCharset(contentType);
  const wide = bom?.startsWith("utf-16") ? bom : declared?.startsWith("utf-16") ? declared : null;
  let sample: string;
  try {
    sample = wide ? new TextDecoder(wide).decode(bytes) : bytes.toString("latin1");
  } catch {
    return true;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0e-\x19\x1b-\x1f]|\x1a(?!$)/.test(sample)) return true;
  if (wide || declared) return false;
  // No charset said: UTF-8, else the Western single-byte text the reader falls back to (bytes it leaves undefined are not).
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return false;
  } catch {
    return /[\x81\x8d\x8f\x90\x9d]/.test(sample);
  }
}

/** The entry names of a ZIP archive, walked strictly (office.ts); null when it cannot be walked so. */
export function zipNames(b: Buffer): string[] | null {
  return zipEntries(b)?.map((e) => e.name) ?? null;
}

interface AttachmentRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  message_id: string | null;
  media_type: MediaType;
  name: string | null;
  size: number;
  created_at: Date;
}

/** As every client gets it: the name is the server's, for uploads stored under an older rule too. */
const toAttachment = (r: Pick<AttachmentRow, "id" | "media_type" | "name" | "size">): Attachment => ({
  id: r.id,
  mediaType: r.media_type,
  name: storedName(r.name, r.media_type),
  size: r.size,
});

/** The tenant's attachment storage cap would be exceeded. */
export class StorageFullError extends Error {}

export async function createAttachment(
  sql: Sql,
  a: { tenantId: string; conversationId: string; mediaType: MediaType; name: string | null; data: Uint8Array; text?: string | null; truncated?: boolean },
  /** The tenant's storage cap in bytes (0 = none), checked with the insert. */
  storageCap = 0,
): Promise<Attachment> {
  return sql.begin(async (tx) => {
    if (storageCap) {
      // Serialise per tenant so concurrent uploads cannot pass the cap together (on any instance).
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`att-tenant:${a.tenantId}`}, 0))`;
      const [row] = await tx<{ used: string }[]>`SELECT coalesce(sum(size), 0)::bigint AS used FROM attachments WHERE tenant_id = ${a.tenantId}`;
      if (Number(row?.used ?? 0) + a.data.byteLength > storageCap) throw new StorageFullError();
    }
    // Serialise per conversation so the pending cap holds under concurrent uploads.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`att:${a.conversationId}`}, 0))`;
    const [pending] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM attachments WHERE conversation_id = ${a.conversationId} AND message_id IS NULL
        AND created_at > now() - make_interval(hours => ${UNATTACHED_TTL_HOURS})`;
    if ((pending?.n ?? 0) >= MAX_PENDING_PER_CONVERSATION) {
      throw badRequest(`too many attachments waiting to be sent in this conversation (at most ${MAX_PENDING_PER_CONVERSATION})`);
    }
    const rows = await tx<AttachmentRow[]>`
      INSERT INTO attachments (id, tenant_id, conversation_id, media_type, name, size, data, text, truncated)
      VALUES (${newId("att")}, ${a.tenantId}, ${a.conversationId}, ${a.mediaType}, ${a.name}, ${a.data.byteLength}, ${Buffer.from(a.data)},
              ${a.text ?? null}, ${a.truncated ?? false})
      RETURNING id, tenant_id, conversation_id, message_id, media_type, name, size, created_at`;
    return toAttachment(rows[0]!);
  });
}

/**
 * Attach uploads to the question being sent (inside the run-creation transaction).
 * Every id must be an unsent upload of this conversation; otherwise nothing is attached.
 */
export async function claimAttachments(
  tx: Tx,
  p: { tenantId: string; conversationId: string; messageId: string; ids: string[] },
): Promise<Attachment[]> {
  const ids = [...new Set(p.ids)];
  if (!ids.length) return [];
  if (ids.length > ATTACHMENTS_PER_MESSAGE) throw badRequest(`at most ${ATTACHMENTS_PER_MESSAGE} attachments per question`);
  const rows = await tx<AttachmentRow[]>`
    UPDATE attachments SET message_id = ${p.messageId}
    WHERE tenant_id = ${p.tenantId} AND conversation_id = ${p.conversationId} AND message_id IS NULL AND id IN ${tx(ids)}
    RETURNING id, tenant_id, conversation_id, message_id, media_type, name, size, created_at`;
  if (rows.length !== ids.length) throw badRequest("unknown or already sent attachment (upload it to this conversation first)");
  // Keep the order the client sent them in.
  const meta = ids.map((id) => toAttachment(rows.find((r) => r.id === id)!));
  await tx`UPDATE messages SET attachments = ${tx.json(meta as never)} WHERE id = ${p.messageId}`;
  return meta;
}

/** The images of a question, for the model, in the order they were sent. */
export async function loadImages(sql: Sql, tenantId: string, messageId: string, order: string[]): Promise<ImageInput[]> {
  if (!order.length) return [];
  const rows = await sql<{ id: string; media_type: ImageInput["mediaType"]; data: Buffer }[]>`
    SELECT id, media_type, data FROM attachments WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND media_type LIKE 'image/%'`;
  return order
    .map((id) => rows.find((r) => r.id === id))
    .filter((r) => r !== undefined)
    .map((r) => ({ mediaType: r.media_type, data: r.data.toString("base64") }));
}

export interface FileText {
  name: string;
  mediaType: string;
  text: string;
  truncated: boolean;
  /** Sent with the question being answered (otherwise earlier in the conversation). */
  current: boolean;
}

/** Text of every file sent in a conversation, newest first: the model can still read them in later questions. */
export async function loadFileTexts(sql: Sql, tenantId: string, conversationId: string, currentMessageId: string): Promise<FileText[]> {
  const rows = await sql<{ name: string | null; media_type: string; text: string; truncated: boolean; message_id: string }[]>`
    SELECT name, media_type, text, truncated, message_id FROM attachments
    WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND message_id IS NOT NULL AND text IS NOT NULL
    ORDER BY created_at DESC, id DESC LIMIT 20`;
  return rows.map((r) => ({ name: storedName(r.name, r.media_type) ?? "file", mediaType: r.media_type, text: r.text, truncated: r.truncated, current: r.message_id === currentMessageId }));
}

/** One attachment with its bytes, scoped to a conversation. */
export async function getAttachmentData(
  sql: Sql,
  tenantId: string,
  conversationId: string,
  id: string,
): Promise<{ mediaType: MediaType; name: string | null; data: Buffer } | null> {
  const rows = await sql<{ media_type: MediaType; name: string | null; data: Buffer }[]>`
    SELECT media_type, name, data FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND id = ${id}`;
  const r = rows[0];
  return r ? { mediaType: r.media_type, name: r.name, data: r.data } : null;
}

export async function deleteUnsentAttachment(sql: Sql, tenantId: string, conversationId: string, id: string): Promise<boolean> {
  const rows = await sql`
    DELETE FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND id = ${id} AND message_id IS NULL
    RETURNING id`;
  return rows.length > 0;
}

/**
 * Serve an attachment so a browser can only ever display an image, and downloads a file (never runs anything), under
 * the name a disk and a mail program take (fileName). filename* spells it whole: RFC 8187 leaves only a few characters
 * unescaped, and the apostrophe (which ends its charset), the brackets and the asterisk are not among them.
 */
export function attachmentResponse(a: { mediaType: MediaType; name?: string | null; data: Buffer }, cache: string): Response {
  // Also for files stored before 1.0.50: the name has the extension of the type served.
  const name = fileName(a.name, a.mediaType);
  const spelled = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(a.data), {
    headers: {
      "content-type": a.mediaType,
      "content-length": String(a.data.byteLength),
      "content-disposition": isImage(a.mediaType)
        ? "inline"
        : `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${spelled}`,
      "cache-control": cache,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
