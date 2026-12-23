/** The conversation's messages as the chat UI holds them. No DOM. */
import type { Citation, Message } from "@m-ai-a/protocol";

export interface ToolChip {
  callId: string;
  title: string;
  /** `stopped`: still under way or waiting when the answer was stopped (not done). `unknown`: it may have been done or not. */
  state: "running" | "waiting" | "done" | "error" | "declined" | "stopped" | "unknown";
}

/**
 * The texts of the card that asks whether the visitor wants a person (1.0.47), in the visitor's language; while nobody
 * from the team can answer (1.0.54), that line and what the card offers instead, and from a run the office's contacts'
 * names in that language (see the run event handoff.proposed).
 */
export interface ProposalTexts {
  question: string;
  line: string;
  yes: string;
  no: string;
  lang?: string;
  availability?: string;
  away?: string;
  leave?: string;
  stay?: string;
  leaveNote?: string;
  contacts?: ContactNames;
  /** The groups the visitor may write to (1.0.55), the one proposed, and the card's words for them. */
  teams?: TeamChoice[];
  proposedTeamId?: string | null;
  teamTexts?: TeamWords;
  /** Only the card that changes the group a request went to by itself (1.0.56): the words of the button that opens it. */
  label?: string;
  /** The card naming one group (1.0.56): the card with every group, for a visitor who wants another one before saying Yes, and its button's words. */
  change?: ProposalTexts;
  changeLabel?: string;
}

/** A group on the card (1.0.55): `open`, whether someone of it can answer now. */
export interface TeamChoice {
  id: string;
  name: string;
  open: boolean;
}

/** The card's words for groups (1.0.55): the line over them, the proposed one's mark, a closed one's, and the general queue; `back` (1.0.56): when each closed one is back, by its name. */
export interface TeamWords {
  pick: string;
  suggested: string;
  unavailable: string;
  any: string;
  back?: Record<string, string>;
}

/** The words of the office's contacts (1.0.54): the contact page, a phone call, an e-mail, a link that opens a new tab. */
export interface ContactNames {
  page: string;
  call: string;
  mail: string;
  newTab: string;
}

/**
 * The assistant offers the visitor a person (1.0.47): the card with Yes and No while `open` (`busy` while Yes is sent);
 * a past offer shows the visitor's answer (`said`: Yes or No), else its question. `texts`: the run's, else the settings'
 * at the time it is drawn. `focus`: the card takes the focus once drawn (the person button's).
 */
export interface Proposal {
  open: boolean;
  busy?: boolean;
  focus?: boolean;
  /** Opened with a pointer: keeps screen-reader/Esc focus without drawing a card outline. */
  quiet?: boolean;
  /** `l`: Yes to the card while nobody from the team could answer (1.0.54), the request left for the team. */
  said?: "y" | "n" | "l" | undefined;
  texts?: ProposalTexts;
  /** The group chosen on it is no longer offered (1.0.55): the person button's card again, with the groups of now, says so. */
  gone?: boolean;
}

export interface ViewMessage {
  key: string;
  id: string | null;
  /** "notice": a local status line, e.g. after asking for a person. */
  role: "user" | "assistant" | "notice";
  content: string;
  citations: Citation[];
  status: Message["status"];
  feedback: "up" | "down" | null;
  /** While streaming: finding sources, writing, written somewhere this page cannot follow, or waiting for the answer before it. */
  phase: "searching" | "thinking" | "elsewhere" | "queued" | null;
  error: string | null;
  /** user text to resend when retrying a failed answer */
  retryText?: string;
  /** The key its question was sent with, when what became of it is not known: asked again with it, the server answers once. */
  retryKey?: string;
  /** The question's images and files, sent again with it on a retry. */
  retryFiles?: PendingFile[];
  suggestions: string[];
  tools: ToolChip[];
  /** A step waiting for the visitor's approval; `labels`: its arguments as the tool's schema titles them (1.0.55). */
  confirm: { runId: string; callId: string; title: string; note?: string | undefined; input: Record<string, unknown>; labels?: Record<string, string> | undefined; busy: boolean } | null;
  handoff: Handoff | null;
  /** The language an answer is written in, as the server stored it (Message.lang, 1.0.55); absent: the panel's. */
  lang?: string | undefined;
  /** Name of the person on the team who wrote this message (null = the AI assistant). */
  author?: string | null;
  /** Images and files on a user message: local (just sent) or stored attachments loaded on demand. */
  images?: { url?: string | undefined; blob?: Blob | undefined; attachmentId?: string; name: string | null; file?: boolean; size?: number }[];
  /** ISO time: from the server, or when the message was created here. */
  createdAt: string;
  /** The run writing this answer, when the server says (an answer still streaming after a reload). */
  runId?: string | null;
  /** Made of passages from the sources only (daily budget used up, or no model available). */
  quotes?: boolean;
  /** Its stream is down: the browser is offline or reconnects keep failing. */
  offline?: boolean;
  /** No words for a while (SLOW_MS): the visitor is told that it takes longer than usual. */
  slow?: boolean;
  /** Stopped by a pause of the widget: the pause's notice and links under it, until the server takes a question again. */
  paused?: boolean;
  /** A question the server refused because the widget is paused: shown as not sent, its text back in the box, until the next one is sent. */
  unsent?: boolean;
  /** An offer of a person (1.0.47): on the assistant's message, or on a notice for the person button's own card. */
  proposal?: Proposal | null;
  /** A notice followed by the office's contacts from the settings (a wait that ended at its limit, 1.0.47). */
  contacts?: boolean;
  /** A notice that the team closed the request (1.0.55): the conversation is over, in whatever language it was said. */
  resolved?: boolean;
}

/**
 * A request for a person, as confirmed to the visitor: its message and contact link; from 1.0.46 servers, the language
 * of the text the message ends with (`lang`) and the line in the visitor's language before it (`lead`), if any.
 */
export interface Handoff {
  message: string;
  url: string | null;
  lang?: string;
  lead?: { text: string; lang: string };
  /** Not passed on to the team (outside operator hours, 1.0.49): the message is followed by the office's contacts. */
  recorded?: boolean;
  /** Passed on while nobody from the team could answer (1.0.54): the leave-a-contact form follows, when on. */
  available?: boolean;
  /**
   * The chosen group's phone and e-mail (1.0.55), while nobody of it can answer: shown in place of the assistant's, each
   * one it lacks the assistant's (`url` is its page already).
   */
  contacts?: { phone: string | null; email: string | null };
  /** The group chosen on the card that asked (1.0.55; null: none): a contact left under it goes there too. Absent: no card with groups. */
  team?: string | null;
  /** The request went to a group by itself (1.0.56): the card to change it, while nobody has taken it. */
  change?: ProposalTexts | undefined;
}

/** The handoff as the server sent it: only the parts it has; `team`, the group it was asked for on a card with groups. */
export const handoffOf = (r: Omit<Handoff, "team">, team?: string | null): Handoff => ({
  message: r.message,
  url: r.url,
  ...(r.lang ? { lang: r.lang } : {}),
  ...(r.lead ? { lead: r.lead } : {}),
  ...(r.recorded === false ? { recorded: false } : {}),
  ...(r.available === false ? { available: false } : {}),
  ...(r.contacts ? { contacts: { phone: r.contacts.phone ?? null, email: r.contacts.email ?? null } } : {}),
  ...(team !== undefined ? { team } : {}),
  change: r.change,
});

/** The visitor's language in a request's notice (1.0.54): its line before a text in another language, else its text's. */
export const langOf = (ho?: Handoff | null) => ho?.lead?.lang ?? ho?.lang;

/** A text shown or read out, with its language when the server gave one. */
export interface Part {
  text: string;
  lang?: string;
}

/**
 * The handoff message in its parts: a line in the visitor's language before a text in another one, then that text (the
 * message as one text when the line is not at its start).
 */
export function handoffParts(ho: Handoff): Part[] {
  const lead = ho.lead && ho.message.startsWith(`${ho.lead.text}\n`) ? ho.lead : null;
  const text = { text: lead ? ho.message.slice(lead.text.length + 1) : ho.message, lang: ho.lang };
  return lead ? [lead, text] : [text];
}

/** An image or file chosen for the next question. */
export interface PendingFile {
  blob: Blob;
  name: string;
  /** Preview URL (images only). */
  url: string | null;
  image: boolean;
  /** Why the server did not take it (shown in the tray). */
  error?: string;
  /** Already uploaded to this conversation and not sent yet: reused instead of uploading again. */
  uploaded?: { conversationId: string; id: string };
  /** Uploaded when picked (1.0.50): on its way (with `progress`, 0 to 1), on the server, or refused (`error`). */
  state?: "uploading" | "ready" | "failed";
  progress?: number;
  /** Refused for a reason a retry may get past (the network, a busy server), not for the file itself. */
  retryable?: boolean;
  /** The upload on its way, and how to stop it. */
  uploading?: Promise<void>;
  abort?: AbortController;
}

/** Fields of a stored message from newer servers, read when present. */
type Extra = { runId?: string | null; mode?: string | null };

/** Answer modes that show the "passages only" notice (others are ignored). */
const QUOTES = new Set(["quotes_budget", "quotes_fallback"]);

/** True for an answer made of passages only. */
export const quotesOnly = (m: Message): boolean => QUOTES.has(String((m as Message & Extra).mode));

/**
 * How an answer was written, as far as its stored message tells: quotes, or by a model when it cites its sources
 * (refusals, requests for a person and a team's replies cite nothing). null: not known.
 */
export const writtenBy = (m: Pick<ViewMessage, "quotes" | "citations">): "quotes" | "model" | null => (m.quotes ? "quotes" : m.citations.length ? "model" : null);

let keySeq = 0;

/** A message made here: a question, an answer being written, a notice. */
export function localMessage(role: ViewMessage["role"], content: string, extra?: Partial<ViewMessage>): ViewMessage {
  return {
    key: `m${++keySeq}`,
    id: null,
    role,
    content,
    citations: [],
    status: "complete",
    feedback: null,
    phase: null,
    error: null,
    suggestions: [],
    tools: [],
    confirm: null,
    handoff: null,
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

/** A message as the server stores it. */
export function fromMessage(m: Message): ViewMessage {
  return localMessage(m.role, m.content, {
    id: m.id,
    ...(m.attachments?.length
      ? { images: m.attachments.map((a) => ({ attachmentId: a.id, name: a.name, file: !a.mediaType.startsWith("image/"), size: a.size })) }
      : {}),
    citations: m.citations,
    status: m.status,
    feedback: m.feedback,
    suggestions: m.suggestions ?? [],
    author: m.author?.name ?? null,
    createdAt: m.createdAt,
    runId: m.status === "streaming" ? ((m as Message & Extra).runId ?? null) : null,
    quotes: quotesOnly(m),
    ...(m.lang ? { lang: m.lang } : {}),
    // Past until the conversation's state says it is still open (Human.offers).
    ...(m.handoffProposed ? { proposal: { open: false } } : {}),
  });
}
