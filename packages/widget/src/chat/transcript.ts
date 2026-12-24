/**
 * The visitor's own copy of the conversation (1.0.55): a plain-text file made in the browser from the messages on screen,
 * or from a conversation of History read from the server as the chat would show it. Nothing new is sent or kept: the
 * file is handed to the browser's download and its address freed.
 */
import type { Message } from "@m-ai-a/protocol";
import type { Client } from "../client.js";
import { maskedData } from "../format.js";
import type { Strings } from "../i18n/types.js";
import { begun, citationNumbers, collapseCitations, plainText } from "../markdown.js";
import type { Env } from "../state.js";
import { fromMessage, type ViewMessage } from "./model.js";

export interface TranscriptOf {
  t: Strings;
  /** The visitor's language, for the dates. */
  lang?: string | undefined;
  /** The assistant's name, as the header shows it. */
  name: string;
  /** The site the conversation is on (its host). */
  site: string;
  /** The widget's AI notice (its disclaimer), as shown under the input; none: left out. */
  notice?: string | null | undefined;
  /** The answers' sources and their markers, as the screen shows them: not where the widget hides them (features.sources off). */
  sources?: boolean;
  messages: readonly ViewMessage[];
  now?: Date;
}

/** A date and time in the visitor's language: day, month, year, hours and minutes. */
function when(at: Date, lang?: string): string {
  try {
    return at.toLocaleString(lang, { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return at.toISOString().slice(0, 16).replace("T", " ");
  }
}

/** Who wrote a message, as the file names them: the visitor, the person on the team, or the assistant with its AI tag. */
function speaker(o: TranscriptOf, m: ViewMessage): string {
  if (m.role === "user") return o.t.you;
  if (m.author) return m.author;
  return `${o.name || o.t.poweredBy} (${o.t.aiTag})`;
}

/** Source markers wait in these private-use characters while the Markdown becomes plain text (which drops "[n]"). */
const OPEN = "\uE010";
const CLOSE = "\uE011";

/**
 * An answer's words with its source markers numbered as on screen ("[1]", "[2]" in order of first use), and its sources
 * in that order: the cited ones with their numbers, then the others after them. Without `cite` (the widget hides
 * sources), neither: the markers go as they go on screen.
 */
function answerText(t: Strings, m: ViewMessage, cite: boolean): { text: string; sources: string[] } {
  const known = new Set(m.citations.map((c) => c.index));
  const md = m.role === "assistant" && !m.author ? collapseCitations(m.status === "cancelled" ? begun(m.content, true).replace(/\s+\*\*$/, "**") : m.content) : m.content;
  const shown = m.role === "assistant" && cite ? citationNumbers(md, known) : new Map<number, number>();
  const marked = shown.size ? md.replace(/\[(\d{1,2})\](?!\()/g, (all, n: string) => (shown.has(Number(n)) ? `${OPEN}${shown.get(Number(n))}${CLOSE}` : all)) : md;
  const text = plainText(maskedData(t, marked), { urls: true }).replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g"), "[$1]");
  if (m.role !== "assistant" || !cite) return { text, sources: [] };
  let next = shown.size;
  const numbered = m.citations
    .filter((c) => c.title || c.url)
    .map((c) => ({ c, n: shown.get(c.index) ?? ++next }))
    .sort((a, b) => a.n - b.n);
  return { text, sources: numbered.map(({ c, n }) => `[${n}] ${[c.title, c.url].filter(Boolean).join(" — ")}`) };
}

/**
 * The text of the file: a heading line, the widget's AI notice, then each message with its author and time, the files
 * sent with it, an answer's sources under it, and the notices of the conversation (a request for a person, someone
 * joining) as lines of their own. Answers still being written and failed ones are left out; masked personal data stays
 * masked.
 */
export function transcriptText(o: TranscriptOf): string {
  const { t } = o;
  const now = o.now ?? new Date();
  const head = t.transcriptHead.replace("{name}", o.name || t.poweredBy).replace("{site}", o.site).replace("{date}", when(now, o.lang));
  const out = [head, "=".repeat(Math.min(head.length, 72)), ""];
  const notice = o.notice?.trim() ? plainText(o.notice) : "";
  if (notice) out.push(notice, "");
  for (const m of o.messages) {
    if (m.status === "streaming" || m.error || m.unsent) continue;
    if (m.role === "notice") {
      const words = [m.content, m.handoff?.message].filter((s): s is string => !!s?.trim()).join("\n");
      const text = words && plainText(maskedData(t, words), { urls: true });
      if (text) out.push(`— ${text.replace(/\n+/g, " ")} —`, "");
      continue;
    }
    const { text, sources } = answerText(t, m, o.sources !== false);
    const files = (m.images ?? []).map((f) => `[${f.file ? t.attachedFile : t.attachedImage}${f.name ? `: ${f.name}` : ""}]`);
    if (!text && !files.length) continue;
    const at = new Date(m.createdAt);
    out.push(Number.isNaN(at.getTime()) ? speaker(o, m) : `${speaker(o, m)} · ${when(at, o.lang)}`);
    if (text) out.push(text);
    out.push(...files);
    if (m.status === "cancelled") out.push(t.stopped);
    if (sources.length) out.push("", `${t.sources}:`, ...sources);
    out.push("");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

/** The file's name: the word for a conversation in the visitor's language, the date and the time ("conversazione-2026-12-21-2105.txt"). */
export function transcriptName(t: Strings, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stem =
    t.transcriptFile
      .toLowerCase()
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^-+|-+$/g, "") || "conversation";
  return `${stem}-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.txt`;
}

/**
 * Hands the text to the browser as a file download, from a link placed in `where` (the widget's own shadow root, so
 * the host page's handlers see nothing) and removed at once; the file's address is freed once the browser took it.
 * UTF-8 with its byte-order mark, so that older editors (Notepad before 2019) do not garble accented letters.
 */
export function saveTranscript(text: string, name: string, where: Node & ParentNode): void {
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.hidden = true;
  where.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Saves `messages` as a file named for the visitor's language and now: the assistant's name and AI notice, this site,
 * and the sources only where the widget shows them.
 */
export function downloadTranscript(env: Pick<Env, "t" | "lang" | "cfg">, messages: readonly ViewMessage[], where: Node & ParentNode): void {
  const now = new Date();
  const assistant = env.cfg?.assistant;
  const sources = env.cfg?.features.sources !== false;
  // The file keeps the AI notice whatever `theme.aiNotice` says: it is read away from the chat and its AI tag.
  const text = transcriptText({ t: env.t, lang: env.lang, name: assistant?.name ?? "", notice: assistant?.disclaimer, site: location.host, messages, now, sources });
  saveTranscript(text, transcriptName(env.t, now), where);
}

/** At most this many messages of a conversation of History are read for its file. */
export const MAX_MESSAGES = 1000;

/** A conversation of History, read whole from the server (its pages go back in time), as the chat would show it. */
export async function storedMessages(client: Pick<Client, "listMessages">, id: string): Promise<ViewMessage[]> {
  const all: Message[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listMessages(id, cursor);
    all.unshift(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && all.length < MAX_MESSAGES);
  return all.map(fromMessage);
}
