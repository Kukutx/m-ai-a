/**
 * A text as a messaging app shows it, by the simulator's markup setting: *bold*, _italic_, ~struck~ and `code`
 * (stars), or the small HTML subset (html). Built as React elements and text, never set as HTML in the page: the HTML
 * is parsed in a detached document, and only the allowed tags are rebuilt.
 */
import * as React from "react";

const ALLOWED: Record<string, "strong" | "em" | "u" | "s" | "code" | "pre" | "a"> = { B: "strong", STRONG: "strong", I: "em", EM: "em", U: "u", S: "s", CODE: "code", PRE: "pre", A: "a" };

function walk(node: Node, key: string): React.ReactNode[] {
  return [...node.childNodes].map((n, i) => {
    const k = `${key}.${i}`;
    if (n.nodeType !== Node.ELEMENT_NODE) return n.textContent;
    const tag = ALLOWED[n.nodeName];
    if (!tag) return n.textContent;
    const href = (n as Element).getAttribute("href") ?? "";
    const link = tag === "a" && /^https?:\/\//i.test(href) ? { href, target: "_blank", rel: "noopener noreferrer" } : {};
    // A link with no address an app would open stays as its words.
    if (tag === "a" && !("href" in link)) return n.textContent;
    return React.createElement(tag, { key: k, ...link }, ...walk(n, k));
  });
}

export function rendered(text: string, markup: string): React.ReactNode {
  if (markup === "html") return walk(new DOMParser().parseFromString(`<body>${text}</body>`, "text/html").body, "h");
  if (markup !== "stars") return text;
  const out: React.ReactNode[] = [];
  const re = /\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~|`([^`\n]+)`/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    out.push(text.slice(at, m.index));
    const key = `s${m.index}`;
    out.push(m[1] ? <strong key={key}>{m[1]}</strong> : m[2] ? <em key={key}>{m[2]}</em> : m[3] ? <s key={key}>{m[3]}</s> : <code key={key}>{m[4]}</code>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}
