/**
 * The console's help assistant and update notice (1.0.55): questions about using the console answered from the user
 * guide shipped with the server, and the notes for customers of the version installed.
 */
import { z } from "zod";
import { Role } from "./admin.js";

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
  /** The lines of it that fit the question (1.0.59); all of it when it is short. */
  excerpt: z.string(),
  /** What to show of it first (1.0.59): all of a «How to» entry, else its sentences that say most; empty when none does alone. */
  lead: z.string(),
});
export type HelpGuidePart = z.infer<typeof HelpGuidePart>;

/** A page of the console that an answer names, for this person (1.0.59): the console draws the link, never an address. */
export const HelpPageLink = z.object({
  /** The page's id, one of the console's own (`widgets`, `inbox`…). */
  page: z.string(),
  /** Whether this person's role opens it. */
  open: z.boolean(),
  /** The roles that open it, or change something there, when this person's does not; empty when it does. */
  roles: z.array(Role),
});
export type HelpPageLink = z.infer<typeof HelpPageLink>;

/** Where the question was asked: the console's language and the page open. */
const HelpContext = {
  /** The console's language (`it`, `en`, `zh`…): the guide in it, else in English; the answer in it. */
  lang: z.string().trim().min(2).max(16).default("en"),
  /** The title of the console page open when the question was asked. */
  page: z.string().trim().max(120).nullable().optional(),
  /** Its id (`widgets`, `inbox`…, 1.0.59): the parts of the guide about it come first. */
  pageId: z.string().trim().max(40).nullable().optional(),
  /** The console's lists show a row by its name alone, as on a phone (1.0.59): the steps say to press the name first. */
  folded: z.boolean().optional(),
};

/** A question and its answer before this one, in the same open panel (1.0.59): nothing of it is stored. */
export const HelpTurn = z.object({ question: z.string().trim().min(1).max(1000), answer: z.string().trim().max(8000) });
export type HelpTurn = z.infer<typeof HelpTurn>;

/** The body of POST /help/search (a POST, so the question is in no address). */
export const HelpSearchQuery = z.object({
  /** As long as a question may be (HelpQuestion): the panel searches with the whole question. */
  q: z.string().trim().min(1).max(1000),
  /** The question before this one, for one that goes on from it («and on the phone?»). */
  before: z.string().trim().max(1000).nullable().optional(),
  ...HelpContext,
});
export type HelpSearchQuery = z.infer<typeof HelpSearchQuery>;

export const HelpSearchResult = z.object({
  /** Best first, at most three; empty when nothing in the guide fits. */
  parts: z.array(HelpGuidePart),
});
export type HelpSearchResult = z.infer<typeof HelpSearchResult>;

export const HelpQuestion = z.object({
  question: z.string().trim().min(1).max(1000),
  /** The last turns before it, oldest first. */
  history: z.array(HelpTurn).max(3).optional(),
  ...HelpContext,
});
export type HelpQuestion = z.infer<typeof HelpQuestion>;

/** What kept a written answer from coming: what the guide says is shown instead (`found`). */
export const HelpNoAnswer = z.enum([
  /** The organisation has no model connection of its own that answers (Models). */
  "no_model",
  /** Nothing in the guide fits the question. */
  "no_match",
  /** The same, and it is surely not about the console: a tax, a timetable, the weather (1.0.59). */
  "not_about",
  /** The model did not answer in time. */
  "timeout",
  /** The model's call failed. */
  "failed",
  /** The model answered with nothing. */
  "empty",
  /** The parts do not answer it, or the model's answer rests on none of them. */
  "not_in_guide",
  /** The organisation's written answers for today are used up (HELP_ANSWERS_PER_DAY_TENANT). */
  "limit",
  /** It is something this person's role does not do (1.0.59): `other` says what, and the roles that do. */
  "other_role",
  /** Nothing is asked yet («hello», «what do I do now?», 1.0.59): `starters`, where to start first. */
  "no_question",
]);
export type HelpNoAnswer = z.infer<typeof HelpNoAnswer>;

/** What the console shows of an answer (1.0.59). A part that only comes near is never given as the answer. */
export const HelpFound = z.enum([
  /** The written answer, or the first of `more`. */
  "answer",
  /** Not sure: the parts of `more` may be about it. */
  "near",
  /** Not found in the guide: `starters` are the questions to begin again from. */
  "nothing",
]);
export type HelpFound = z.infer<typeof HelpFound>;

export const HelpAnswer = z.object({
  /** Markdown, without links; null when there is none. */
  answer: z.string().nullable(),
  /** Null too when the entry of the guide's «How to» asked for is the answer: the first of `more`, in the guide's words. */
  reason: HelpNoAnswer.nullable(),
  found: HelpFound,
  /** The parts the answer is taken from. */
  sources: z.array(HelpGuidePart),
  /** Other parts that fit the question (all of them when there is no answer), best first. */
  more: z.array(HelpGuidePart),
  /**
   * The pages of the console it is about (1.0.59), at most two: from a closed list, never from what the model writes. With
   * `other`, the page where this person sees what they cannot change; none when they do not open it.
   */
  pages: z.array(HelpPageLink),
  /** What another role does (`other_role`): its name in the guide, the roles, and whether how to do it is asked, not how it is now; null otherwise. */
  other: z.object({ name: z.string(), roles: z.array(Role), how: z.boolean() }).nullable(),
  starters: z.array(z.string()),
});
export type HelpAnswer = z.infer<typeof HelpAnswer>;

/** The questions the help offers for a page and this person's role (1.0.59). */
export const HelpStartersQuery = z.object({
  lang: z.string().trim().min(2).max(16).default("en"),
  page: z.string().trim().max(40).optional(),
});
export type HelpStartersQuery = z.infer<typeof HelpStartersQuery>;

/** Entries of the guide's «How to» under one of its headings, by their names: a name is a question too. */
export const HelpTopics = z.object({ name: z.string(), topics: z.array(z.string()) });
export type HelpTopics = z.infer<typeof HelpTopics>;

export const HelpStarters = z.object({
  questions: z.array(z.string()),
  /** All this person's role can do. */
  topics: z.array(HelpTopics),
});
export type HelpStarters = z.infer<typeof HelpStarters>;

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
