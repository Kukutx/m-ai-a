/**
 * The visitor's own copy of the conversation (1.0.55): a plain-text file made in the browser from the messages on screen.
 * Nothing is sent to the server or kept anywhere: the file is handed to the browser's download and its address freed.
 */
import { maskedData } from "../format.js";
import type { Strings } from "../i18n/types.js";
import { plainText } from "../markdown.js";
import type { ViewMessage } from "./model.js";

export interface TranscriptOf {
  t: Strings;
  /** The visitor's language, for the dates. */
  lang?: string | undefined;
  /** The assistant's name, as the header shows it. */
  name: string;
  /** The site the conversation is on (its host). */
  site: string;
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

/**
 * The text of the file: a heading line, then each message with its author and time, an answer's sources under it, and the
 * notices of the conversation (a request for a person, someone joining) as lines of their own. Answers still being
 * written, failed ones and cards with no words are left out; masked personal data stays masked.
 */
export function transcriptText(o: TranscriptOf): string {
  const { t } = o;
  const now = o.now ?? new Date();
  const head = t.transcriptHead.replace("{name}", o.name || t.poweredBy).replace("{site}", o.site).replace("{date}", when(now, o.lang));
  const out = [head, "=".repeat(Math.min(head.length, 72)), ""];
  for (const m of o.messages) {
    if (m.status === "streaming" || m.error || m.unsent) continue;
    const words = [m.content, m.role === "notice" ? m.handoff?.message : ""].filter((s): s is string => !!s?.trim());
    const text = plainText(maskedData(t, words.join("\n")), { urls: true });
    if (!text) continue;
    if (m.role === "notice") {
      out.push(`— ${text.replace(/\n+/g, " ")} —`, "");
      continue;
    }
    const at = new Date(m.createdAt);
    out.push(`${speaker(o, m)} · ${Number.isNaN(at.getTime()) ? "" : when(at, o.lang)}`.replace(/ · $/, ""), text);
    const sources = m.role === "assistant" ? m.citations.filter((c) => c.title || c.url) : [];
    if (sources.length) {
      out.push("", `${t.sources}:`);
      sources.forEach((c, i) => out.push(`[${i + 1}] ${[c.title, c.url].filter(Boolean).join(" — ")}`));
    }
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
 */
export function saveTranscript(text: string, name: string, where: Node & ParentNode): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.hidden = true;
  where.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
