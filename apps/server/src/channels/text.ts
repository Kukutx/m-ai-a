/**
 * How the assistant's Markdown reads on a channel (direction rule 7: "what a text-only client shows"): the channel's
 * own markup (stars, a small HTML subset, or none), tables as lines, the cited pages as numbered lines (one per page,
 * as the widget's «Fonti» since 1.0.50, so every [n] of the answer has its line), and texts split between paragraphs
 * when they are longer than the channel takes.
 */
import type { ChannelCapabilities, Citation } from "@m-ai-a/protocol";

export type Markup = ChannelCapabilities["markup"];

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (t: string) => escapeHtml(t).replace(/"/g, "&quot;");
const webUrl = (u: string) => /^https?:\/\/[^\s<>"]+$/i.test(u);

/** Placeholders for pieces already converted (control characters never come from a model's text we keep). */
const HOLD = "\u0000";

/** Inline Markdown of one line to the channel's markup. */
function inline(line: string, markup: Markup): string {
  const held: string[] = [];
  const hold = (s: string) => `${HOLD}${held.push(s) - 1}${HOLD}`;
  let t = line.replace(new RegExp(HOLD, "g"), "");
  // Code spans first: nothing inside them is markup.
  t = t.replace(/`([^`\n]+)`/g, (_, code: string) => hold(markup === "html" ? `<code>${escapeHtml(code)}</code>` : markup === "stars" ? `\`${code}\`` : code));
  // Links and images: [text](https://… "a title"), the address with balanced parentheses as Markdown reads it. A link to
  // anything else (javascript:alert(1)) keeps its words only.
  t = t.replace(/!?\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g, (_, label: string, url: string) => {
    if (!webUrl(url)) return label;
    if (markup === "html") return hold(`<a href="${escapeAttr(url)}">${escapeHtml(label)}</a>`);
    return label === url ? hold(url) : `${label} (${hold(url)})`;
  });
  // <https://…> and bare addresses: kept whole (an underscore or a star in them is not markup).
  t = t.replace(/<(https?:\/\/[^>\s]+)>/gi, (_, url: string) => hold(markup === "html" ? escapeHtml(url) : url));
  t = t.replace(/https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/gi, (url) => hold(markup === "html" ? escapeHtml(url) : url));
  if (markup === "html") t = escapeHtml(t);
  const B = "\u0001";
  const I = "\u0002";
  const S = "\u0003";
  // As the widget reads them (its markdown.ts): an italic may stand in a bold, also at its end ("**one *two***"), and a star
  // before a stop or a closing bracket is a star ("22 €*, 30 €*", "(*)").
  t = t.replace(/\*\*(?![\s,;:)\]])((?:[^*\n]|\*[^*\n]+\*)+?)(?<!\s)\*\*/g, `${B}$1${B}`).replace(/(^|[^\w])__(?!\s)([^_\n]+?)(?<!\s)__(?!\w)/g, `$1${B}$2${B}`);
  t = t.replace(/(^|[^\w*])\*(?![\s*.,;:!?)\]])([^*\n]+?)(?<![\s*])\*(?![\w*])/g, `$1${I}$2${I}`).replace(/(^|[^\w])_(?![\s_])([^_\n]+?)(?<![\s_])_(?!\w)/g, `$1${I}$2${I}`);
  t = t.replace(/~~(?!\s)([^~\n]+?)(?<!\s)~~/g, `${S}$1${S}`);
  const pair = (mark: string, open: string, close: string) => {
    let on = false;
    t = t.replace(new RegExp(mark, "g"), () => ((on = !on) ? open : close));
  };
  if (markup === "html") {
    // Tags nest: one closed while others opened after it is still open closes those first and opens them again after
    // (Telegram refuses crossed tags such as <b>a <i>b</b> c</i>, and the whole text with them).
    const tag: Record<string, string> = { [B]: "b", [I]: "i", [S]: "s" };
    const open: string[] = [];
    t = t.replace(new RegExp(`[${B}${I}${S}]`, "g"), (m) => {
      const name = tag[m]!;
      const at = open.lastIndexOf(name);
      if (at < 0) {
        open.push(name);
        return `<${name}>`;
      }
      const above = open.splice(at).slice(1);
      open.push(...above);
      return `${[...above].reverse().map((x) => `</${x}>`).join("")}</${name}>${above.map((x) => `<${x}>`).join("")}`;
    });
    t += [...open].reverse().map((x) => `</${x}>`).join("");
  } else if (markup === "stars") {
    pair(B, "*", "*");
    pair(I, "_", "_");
    pair(S, "~", "~");
  } else {
    t = t.replace(new RegExp(`[${B}${I}${S}]`, "g"), "");
  }
  return t.replace(new RegExp(`${HOLD}(\\d+)${HOLD}`, "g"), (_, i: string) => held[Number(i)] ?? "");
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
/** The line under a table's first row; one dash is enough beside a colon (":-:"). */
const TABLE_RULE = /^\s*\|?\s*(?::?-{2,}:?|:-:?|-:)\s*(?:\|\s*(?::?-{2,}:?|:-:?|-:)\s*)*\|?\s*$/;
const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** A table as lines: "• heading: value · heading: value" for each row. */
function tableLines(rows: string[]): string[] {
  const head = cells(rows[0]!);
  const body = rows.slice(1).filter((r) => !TABLE_RULE.test(r));
  if (!body.length) return [head.join(" · ")];
  return body.map((r) => `• ${cells(r).map((v, i) => (head[i] ? `${head[i]}: ${v}` : v)).filter((x) => x.trim()).join(" · ")}`);
}

/** The assistant's Markdown as the channel shows it. */
export function toChannelText(markdown: string, markup: Markup): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // A code block: kept as written.
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!); i++) code.push(lines[i]!);
      const text = code.join("\n");
      out.push(markup === "html" ? `<pre>${escapeHtml(text)}</pre>` : markup === "stars" ? `\`\`\`${text}\`\`\`` : text);
      continue;
    }
    // A table: rows between bars, or, over a line of dashes, any with a bar in them ("Day | Hours").
    const ruled = line.includes("|") && TABLE_RULE.test(lines[i + 1] ?? "");
    if (ruled || TABLE_ROW.test(line)) {
      const rows = [line];
      while (i + 1 < lines.length && (TABLE_ROW.test(lines[i + 1]!) || (ruled && lines[i + 1]!.includes("|")))) rows.push(lines[++i]!);
      for (const l of tableLines(rows)) out.push(inline(l, markup));
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const h = heading[1]!;
      out.push(markup === "plain" ? inline(h, markup) : inline(`**${h.replace(/\*\*/g, "")}**`, markup));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push("");
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(`${bullet[1]!.length >= 2 ? "  " : ""}• ${inline(bullet[2]!, markup)}`);
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    out.push(inline(quote ? quote[1]! : line, markup));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The cited pages under an answer, one numbered line each, "n. title: address" (a link where the channel has them):
 * every page the answer cites, so each [n] in it can be looked up (the citations are one row per page).
 */
export function sourceLines(citations: readonly Pick<Citation, "index" | "title" | "url">[], markup: Markup): string[] {
  const seen = new Set<number>();
  const lines: string[] = [];
  for (const c of [...citations].sort((a, b) => a.index - b.index)) {
    if (seen.has(c.index)) continue;
    seen.add(c.index);
    const title = (c.title || c.url || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const url = c.url && webUrl(c.url) ? c.url : null;
    if (markup === "html") lines.push(url ? `${c.index}. <a href="${escapeAttr(url)}">${escapeHtml(title)}</a>` : `${c.index}. ${escapeHtml(title)}`);
    else lines.push(url && url !== title ? `${c.index}. ${title}: ${url}` : `${c.index}. ${title}`);
  }
  return lines;
}

/** Text of the channel's markup that is plain words (for a notice or a line written by the server). */
export const plainForMarkup = (text: string, markup: Markup) => (markup === "html" ? escapeHtml(text) : text);

/** The length a channel counts: UTF-16 units (conservative for emoji). */
const unitLength = (s: string) => s.length;

/** Cut `text` at or before `max` units, at the best place: a line, a sentence, a word; never inside a surrogate pair. */
function cutPoint(text: string, max: number): number {
  const window = text.slice(0, max + 1);
  for (const sep of ["\n", ". ", "! ", "? ", "; ", ", ", " "]) {
    const at = window.lastIndexOf(sep, max - sep.length);
    if (at > max / 3) return at + sep.length;
  }
  let at = max;
  const c = text.charCodeAt(at - 1);
  if (c >= 0xd800 && c <= 0xdbff) at -= 1;
  return at;
}

/** Paragraphs of a text: blocks between blank lines, a code block kept whole. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) fence = fence ? (line.trimStart().startsWith(fence) ? null : fence) : f[1]!;
    if (!fence && !line.trim()) {
      if (current.length) out.push(current.join("\n").trim());
      current = [];
    } else current.push(line);
  }
  if (current.length) out.push(current.join("\n").trim());
  return out.filter(Boolean);
}

/** A part of an outgoing message and how it becomes the channel's markup (Markdown, plain words, or already converted). */
export interface Part {
  text: string;
  convert: (piece: string) => string;
}

/**
 * The messages to send for these parts, in order: whole paragraphs together while they fit in `max` units once
 * converted (and in `maxBytes` UTF-8 bytes, where the provider counts bytes); a paragraph too long for one message is
 * cut at a line, then a sentence, then a word. Each piece is converted on its own, so its markup is always whole.
 */
export function composeForChannel(parts: Part[], max: number, maxBytes: number | null = null): string[] {
  const pieces: string[] = [];
  let current = "";
  const within = (x: string) => unitLength(x) <= max && (maxBytes === null || Buffer.byteLength(x, "utf8") <= maxBytes);
  const pushLong = (src: string, convert: Part["convert"]) => {
    const fits = (x: string) => within(convert(x));
    let rest = src;
    while (rest && !fits(rest)) {
      // The longest cut that fits once converted (conversion can lengthen: escaped characters, links).
      let limit = Math.min(rest.length - 1, max);
      let cut = cutPoint(rest, limit);
      while (cut > 1 && !fits(rest.slice(0, cut).trim())) {
        limit = Math.max(1, Math.floor(limit * 0.8));
        cut = cutPoint(rest, limit);
      }
      cut = Math.max(1, cut);
      const piece = convert(rest.slice(0, cut).trim());
      if (piece.trim()) pieces.push(piece);
      rest = rest.slice(cut).trim();
    }
    return rest ? convert(rest) : "";
  };
  for (const part of parts) {
    for (const src of paragraphs(part.text)) {
      const converted = part.convert(src);
      if (!converted.trim()) continue;
      const joined = current ? `${current}\n\n${converted}` : converted;
      if (within(joined)) {
        current = joined;
        continue;
      }
      if (current) pieces.push(current);
      current = within(converted) ? converted : pushLong(src, part.convert);
    }
  }
  if (current.trim()) pieces.push(current);
  return pieces;
}
