/**
 * A photo or document a person sends on a channel, for the person of the team handling the chat (1.0.55): taken as the
 * website chat takes a visitor's file to a person (POST /v1/conversations/{id}/attachments with files to a person on),
 * with the same checks. The type comes from the bytes, never from what the provider says; a picture is stored without
 * what it says about where, when and with what it was taken; a document of a known type is taken even without text
 * (the person of the team opens it); anything else is refused. The tenant's storage cap holds.
 */
import { ATTACHMENT_FILE_MAX_BYTES, ATTACHMENT_MAX_BYTES, type Attachment } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { createAttachment, readFileText, sniffImage, storedName } from "../attachments/attachments.js";
import { withoutMetadata } from "../attachments/metadata.js";
import { redactPii } from "../lib/pii.js";

/** The largest file fetched from a provider: a document's limit (an image's is checked once it is known to be one). */
export const CHANNEL_MEDIA_MAX_BYTES = ATTACHMENT_FILE_MAX_BYTES;

/**
 * Store a fetched file as an upload of the conversation, ready to go with a message to the person of the team. Throws
 * when the file is not one the chat takes (its type, its size, a damaged picture, the storage full): the caller tells
 * the person in one line.
 */
export async function storeChannelMedia(
  sql: Sql,
  p: { tenantId: string; conversationId: string; data: Uint8Array; mime: string | null; name: string | null; redact: boolean; storageCap: number },
): Promise<Attachment> {
  const image = sniffImage(p.data);
  if (image) {
    if (p.data.byteLength > ATTACHMENT_MAX_BYTES) throw new Error("image larger than the chat takes");
    const clean = withoutMetadata(p.data, image);
    return createAttachment(sql, { tenantId: p.tenantId, conversationId: p.conversationId, mediaType: image, name: storedName(p.name, image), data: clean }, p.storageCap);
  }
  if (p.data.byteLength > ATTACHMENT_FILE_MAX_BYTES) throw new Error("file larger than the chat takes");
  const file = await readFileText(p.data, { name: p.name, contentType: p.mime ?? "", textOptional: true });
  const text = p.redact ? redactPii(file.text) : file.text;
  return createAttachment(
    sql,
    { tenantId: p.tenantId, conversationId: p.conversationId, mediaType: file.mediaType, name: storedName(p.name ?? "file", file.mediaType), data: p.data, text, truncated: file.truncated },
    p.storageCap,
  );
}
