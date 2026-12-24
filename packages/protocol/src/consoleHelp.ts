/**
 * The console's help assistant and update notice (1.0.55): questions about using the console answered from the user
 * guide shipped with the server, and the notes for customers of the version installed.
 */
import { z } from "zod";

/** One part of the user guide: the text under one heading. */
export const HelpGuidePart = z.object({
  /** `<language>/<guide>#<anchor>`. */
  id: z.string(),
  /** The guide's title («Guida per gli amministratori»). */
  guide: z.string(),
  /** The headings down to this part, the guide's title left out. */
  path: z.array(z.string()),
  /** Its text, as Markdown (links to other pages of the guide keep only their words). */
  content: z.string(),
});
export type HelpGuidePart = z.infer<typeof HelpGuidePart>;

/** Where the question was asked: the console's language and the page open. */
const HelpContext = {
  /** The console's language (`it`, `en`, `zh`…): the guide in it, else in English; the answer in it. */
  lang: z.string().trim().min(2).max(16).default("en"),
  /** The title of the console page open when the question was asked: its words help the search a little. */
  page: z.string().trim().max(120).nullable().optional(),
};

/** The body of POST /help/search (a POST, so the question is in no address). */
export const HelpSearchQuery = z.object({
  /** As long as a question may be (HelpQuestion): the panel searches with the whole question. */
  q: z.string().trim().min(1).max(1000),
  ...HelpContext,
});
export type HelpSearchQuery = z.infer<typeof HelpSearchQuery>;

export const HelpSearchResult = z.object({
  /** Best first; empty when nothing in the guide fits. */
  parts: z.array(HelpGuidePart),
});
export type HelpSearchResult = z.infer<typeof HelpSearchResult>;

export const HelpQuestion = z.object({
  question: z.string().trim().min(1).max(1000),
  ...HelpContext,
});
export type HelpQuestion = z.infer<typeof HelpQuestion>;

/** Why there is no written answer: the parts found are shown instead. */
export const HelpNoAnswer = z.enum([
  /** The organisation has no model connection of its own that answers (Models). */
  "no_model",
  /** Nothing in the guide fits the question. */
  "no_match",
  /** The model did not answer in time. */
  "timeout",
  /** The model's call failed. */
  "failed",
  /** The model answered with nothing. */
  "empty",
  /** The model's answer cited none of the guide's parts, so it is not given: only the parts that come closest. */
  "not_in_guide",
  /** The organisation's written answers for today are used up (HELP_ANSWERS_PER_DAY_TENANT). */
  "limit",
]);
export type HelpNoAnswer = z.infer<typeof HelpNoAnswer>;

export const HelpAnswer = z.object({
  /** Markdown with the sources' numbers ([1], [2]…); null when there is none (`reason`). */
  answer: z.string().nullable(),
  reason: HelpNoAnswer.nullable(),
  /** The parts the answer cites, in the order of their numbers. */
  sources: z.array(HelpGuidePart),
  /** Other parts that fit the question (all of them when there is no answer), best first. */
  more: z.array(HelpGuidePart),
});
export type HelpAnswer = z.infer<typeof HelpAnswer>;

/** One version's notes for customers, as novita.md gives them. */
export const VersionNotes = z.object({
  version: z.string(),
  /** «Novità», «Modifiche», «Correzioni», each with its points as Markdown. */
  sections: z.array(z.object({ heading: z.string(), items: z.array(z.string()) })),
});
export type VersionNotes = z.infer<typeof VersionNotes>;

export const WhatsNew = z.object({
  /** The version the server runs. */
  version: z.string(),
  /** Its notes for customers; null when it has none. */
  current: VersionNotes.nullable(),
  /**
   * The notes the caller has not marked as seen, newest first: the versions after the last one they saw, up to the one
   * running (at most 5); only the running one's for someone who saw none. Empty: nothing to announce.
   */
  unseen: z.array(VersionNotes),
});
export type WhatsNew = z.infer<typeof WhatsNew>;

export const WhatsNewSeen = z.object({
  /** The version whose notes were read or closed (the running one). */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});
export type WhatsNewSeen = z.infer<typeof WhatsNewSeen>;
