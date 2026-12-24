/**
 * What one language file of the server holds. A new language is a file `<code>.ts` that exports one
 * `ServerLanguage` (`satisfies`, so a missing text fails the build) and a line in index.ts; the widget
 * needs its own file too (packages/widget/src/i18n), and a test checks that both lists agree.
 */

/** Codes of run.failed events that carry a server-written message. */
export type FailureCode = "model_error" | "timeout" | "internal_error" | "executor_lost";

/** Texts the server writes into a conversation, and short texts for the team. */
export interface Messages {
  extractiveIntro: string;
  extractiveNothing: string;
  refusal: string;
  failed: Record<FailureCode, string>;
  /** run.cancelled of a question cut off by a pause of the widget (reason `widget_paused`): not a failure. */
  paused: string;
  /**
   * Under an answer that no model finished after it acted elsewhere (1.0.57): the steps done, and those that may have
   * been, by title in {steps}; then how to have one done again: the same words sent again do not (callsBefore).
   */
  stepsDone: string;
  stepsUnknown: string;
  stepsAgain: string;
  /** On the card, when the conversation already sent the same service a request that was done or may have been, the same one or another (1.0.57; `note` of tool.input_required). */
  stepMaybeDone: string;
  /**
   * The question the model gets for files sent without words (1.0.50): the visitor's message stays empty, showing the
   * files alone, and the answer comes in the visitor's language.
   */
  filesOnly: string;
  /** Defaults of assistant settings, used when the assistant keeps the English default. */
  handoff: string;
  /**
   * Before the admin's handoff message, kept as written, for a visitor who writes in another language: only that the
   * request went to the team and that its message follows in its own language (no promise of a reply, a time or a channel).
   */
  handoffOriginal: string;
  guardrailRefusal: string;
  guardrailSupport: string;
  /** Reply drafts: the placeholder example the model is shown, and why no draft could be written. */
  draftPlaceholder: string;
  /** What a person says to the visitor on taking the request over (1.0.51), with {operator} and {site}. */
  takeoverGreeting: string;
  draftNeedsModel: string;
  draftNoVisitor: string;
  draftNothingNew: string;
  draftFailed: string;
  /** Name visitors see for a person on the team who has none of their own. */
  teamName: string;
  /**
   * The steps shown while an answer is prepared, sent as each tool's title (tool.started) in the answer's language: the
   * search of the sources, a whole page read, a person contacted, a playbook read, a fact remembered or forgotten (the
   * widget's own memoryUpdated text). The widget shows its own texts for these (its stepSearch…), in its language;
   * other clients and the transcripts get these.
   */
  searchStep: string;
  pageStep: string;
  handoffStep: string;
  playbookStep: string;
  memoryStep: string;
  /** The step shown while the official-sites search runs (1.0.50; the widget shows its own stepOfficial since 1.0.55). */
  officialStep: string;
  /**
   * The clause an answer says before what it takes from an official website outside the organisation's own site
   * (1.0.50): the model fills in `{source}` (the body, e.g. Normattiva) and `{link}` (the page as a link).
   */
  officialNotOnSite: string;
  /** The step shown while a law's article is read (1.0.54, read_law_article; the widget shows its own stepLaw since 1.0.55). */
  lawStep: string;
  /** Said when the answer check took out a part that relied on a law the run did not read (1.0.54). */
  lawNotRead: string;
  /** Added after lawNotRead when an article was read: its link, `{link}`. */
  lawNotReadLink: string;
  /**
   * The totals of the site's lists (knowledge/listings.ts), as a source of an answer to «how many are there?», in the
   * site's language: its title (shown under the answer), its first line, what an event list adds (`{count}` events on
   * now or later) and a list read only in part (`{count}` items at least).
   */
  listTotals: { title: string; intro: string; current: string; atLeast: string };
  /**
   * Shown on the start screen while answers come only as quotes (no language model answers): they are passages of
   * the sources, not a written summary. Sent to clients in the public config (`languages[L].quotesNotice`).
   */
  quotesModeNotice: string;
  /**
   * Asking before passing the visitor to a person (1.0.47): the card's question, its line on what "yes" leads to (true in
   * every case: no promise of a reply), its two buttons, the button that cancels a waiting request, and the line shown
   * when nobody joined within the limit. Sent to clients in the public config (`languages[L].handoff`) and with the
   * `handoff.proposed` run event. While nobody of the team can answer now (1.0.54): `away` leads the office's contacts,
   * `leave` and `stay` replace yes and no, `leaveNote` says under them what leaving the request leads to (under both
   * buttons, so as a condition, «If you leave your request», before the widget's own line on when the team answers), and
   * `none` replaces `busy` after a wait nobody could answer.
   */
  handoffCard: {
    question: string;
    line: string;
    yes: string;
    no: string;
    cancel: string;
    busy: string;
    away: string;
    leave: string;
    stay: string;
    none: string;
    leaveNote: string;
  };
  /**
   * The choice of a group on the card (1.0.55, `TeamTexts`): the line over the choices, the mark of the proposed group, the
   * line of a group nobody of which can answer now, and the general queue. Neutral words: no «office» or «team».
   */
  teamCard: { pick: string; suggested: string; unavailable: string; any: string };
  /**
   * A request that goes to a group by itself (1.0.56): `by`, which one (`{team}`, its name), said before Yes on the card and
   * before the text of the request, also of one not passed on; the button and card to change it, and to leave it so.
   */
  teamAuto: { by: string; change: string; keep: string };
  /**
   * The office's contacts on the card of a run while nobody of the team can answer (1.0.54, the `handoff.proposed` run
   * event's `contacts`), so the card is all in the visitor's language: the contact page (when the assistant gives its link
   * no text of its own), a phone call, an e-mail, and what screen readers hear after a link that opens a new tab. The
   * widget's own words, word for word.
   */
  contactNames: { page: string; call: string; mail: string; newTab: string };
  /** Operator hours (1.0.47): a request for a person outside them, when it is not recorded. */
  handoffUnavailable: string;
  /** When the team is back: `{when}` is the opening, from `when.at` (i18n/phrases.ts whenText). */
  nextAvailable: string;
  /** While open and not closing today (1.0.49): someone answers now. */
  availableNow: string;
  /** While open and closing soon: `{time}` is the closing time ("18:00"). */
  availableUntil: string;
  /** A request recorded outside hours: `{when}` is when the team is back, from `when.at` (no reply promised at that time). */
  handoffRecorded: string;
  /** A request recorded within the hours while nobody of the team is online (1.0.54): as the widget's strip says, no time. */
  handoffRecordedSoon: string;
  /**
   * The same confirmations for a request to the group the visitor chose (1.0.56): `sent` as `handoff`, `back` as
   * `handoffRecorded` (by the group's own hours when it has them), `soon` as `handoffRecordedSoon`. `{team}` is the
   * group's name as written, after a colon: no article or case ending fits every name. No «office» or «team» beside it.
   */
  handoffTo: { sent: string; back: string; soon: string };
  /** A day and a time inside nextAvailable and handoffRecorded. */
  when: WhenMessages;
  /** Answer languages (1.0.47): the question is in a language the widget does not answer in. `{languages}`: the list of languageInList, joined as the language joins a list. */
  answersOnlyIn: string;
  /** One language in answersOnlyIn: `{language}`, its name in this language (fr: "en {language}", so "en italien et en anglais"). */
  languageInList: string;
  /** Under an answer citing a passage in another language: `{language}`, its name in this language; `{refs}`, the citation markers ([1], [2]). */
  officialIn: string;
  /** A page of a PDF where a citation's title or a quoted passage names it (1.0.55): `{n}`, its number. */
  pdfPage: string;
  /**
   * Lines a channel (a chat app such as Telegram or WhatsApp; 1.0.52, see channels/) sends besides answers, in the
   * person's language. The AI notice that opens each conversation is the assistant's disclaimer, else
   * `newAssistant.disclaimer`; the card offering a person is `handoffCard`, as in the widget.
   */
  channel: ChannelMessages;
}

/** See Messages.channel. Texts the widget also shows are the widget's own (packages/widget/src/i18n), for the same wording. */
export interface ChannelMessages {
  /** A line with the privacy notice's address: `{url}`. */
  privacy: string;
  /** The one line for a question whose answer failed (a restart in the middle of an answer too). */
  failed: string;
  /** The question could not be asked for a minute (the server busy, or too many questions from this person). */
  busy: string;
  /** Once per conversation for each kind the first version does not read. */
  unread: { audio: string; image: string; file: string; other: string };
  /** An action asked for a confirmation, which a chat cannot show. */
  declined: string;
  /** The person asked to receive nothing more. */
  stopped: string;
  /** Whole messages that ask to receive nothing more (compared without case and surrounding spaces or punctuation). */
  stopWords: string[];
  /** 1.0.55: waiting for a person on a channel, files to a person, and the person's copy and erasure by chat command. */
  more: {
    /** With «Waiting for a person» `queue`: the request waits until someone answers, in this chat. */
    queued: string;
    /** A photo or document for the person of the team that could not be taken (too large, of a kind not taken, gone). */
    mediaFailed: string;
    /** Whole messages that ask for a copy of the person's conversations, and for their erasure (compared as stopWords). */
    exportWords: string[];
    eraseWords: string[];
    /** The language's no, to that question: a message that is one of these, or begins with it, erases nothing (1.0.56). */
    noWords: string[];
    /** Its wordings that name the deletion: they say no wherever they stand in the message (1.0.56). */
    dontErase: string[];
    /** Before the copy: `{count}` messages of this chat from the last `{days}` days. */
    exportHeader: string;
    exportNone: string;
    /** After a copy cut to the most recent `{count}` messages. */
    exportRecent: string;
    /** Instead of a copy when the person had the copies allowed today (exportsPerDay). */
    exportLimit: string;
    /** Who wrote each line of the copy: the person, the assistant (a person of the team by their name). */
    you: string;
    assistant: string;
    /** A file in the copy: `{name}`. */
    file: string;
    /** Erasure asks first, with two options; then one line either way. */
    eraseConfirm: string;
    eraseYes: string;
    eraseNo: string;
    eraseKept: string;
    erased: string;
    /**
     * Instead of the `unread` line where the assistant answers their words, and only the rest is not read: once per
     * conversation for a kind that came with words (a caption), and when words were sent next to it (1.0.58). True of a
     * photo and of a voice message, of a caption and of a message of its own.
     */
    captionOnly: string;
    /** The button that opens a list of options (a WhatsApp list: at most 20 characters), and the list's title. */
    menu: string;
    /** A copy or an erasure asked in a group: only in a private chat, where nobody else reads it. */
    privateOnly: string;
  };
  /** Under options numbered on a channel without buttons. */
  chooseNumber: string;
  /** A group chosen on the card that is no longer offered (1.0.55): the card follows again. */
  teamGone: string;
  /** Before the list of cited pages (the widget's «Fonti»). */
  sources: string;
  /** Before the privacy notice to acknowledge, and the option that acknowledges it (the widget's texts). */
  ackRequired: string;
  ackButton: string;
  /** A person from the team joined: `{name}`. */
  joined: string;
  /** How a request for a person ended (the widget's texts): closed by the team, handed back, cancelled by the person. */
  closed: string;
  released: string;
  /**
   * The request moved to another group while a person had it (1.0.55): `{team}` is its name; `movedQueue` when it went
   * back to the general queue. The widget's texts, word for word.
   */
  moved: string;
  movedQueue: string;
  /**
   * Moved while nobody can answer there now (1.0.56), for the widget too (`message` of the move's event): `movedBack`
   * outside the hours, `{when}` someone is back (as handoffRecorded); `movedSoon` within them; `movedQueueBack` and
   * `movedQueueSoon` for the general queue.
   */
  movedBack: string;
  movedSoon: string;
  movedQueueBack: string;
  movedQueueSoon: string;
  cancelled: string;
  /** The person chose to go on with the assistant (the card's «no»). */
  offerNo: string;
  /** The office's contacts, one per line: their labels. */
  contactPage: string;
  phone: string;
  email: string;
  /**
   * With the leave-a-contact form on (1.0.49), where only the contacts are offered: the option to leave the request to the
   * team, who reply in this chat (the chat is the way back), and the line once it is left.
   */
  leaveRequest: string;
  leaveRequestSent: string;
}

/**
 * A day and a time as one phrase of a sentence (1.0.47). Code chooses the kind and fills in `{time}` ("9:00"),
 * `{weekday}` ("lunedì") and `{date}` (day and month: "14 dicembre"), as the language writes them.
 */
export interface WhenTexts {
  /** Later today. */
  today: string;
  tomorrow: string;
  /** In 2 to 6 days: `{weekday}`. */
  weekday: string;
  /** Later: `{weekday}` and `{date}`. */
  date: string;
}

export interface WhenMessages {
  /** As nextAvailable and handoffRecorded say it: the team is back then ("on Monday at 9:00"). */
  at: WhenTexts;
  /** For a time from 1:00 to 1:59: the texts that change where the language says it in the singular (it all'1:00, es a la 1:00). */
  atOne?: Partial<WhenTexts>;
  /** availableUntil for such a time ("fino all'1:30"). */
  untilOne?: string;
  /** The first day of a month, when the language does not write it as a plain 1 (fr "1er"). */
  firstDay?: string;
}

/** A form of address: the polite "you" (Lei, Sie, vous, usted, 您) or the familiar one (tu, du, tú, 你). */
export type AddressForm = "formal" | "informal";

/**
 * The form of address of a language's `messages` (1.0.47), and its texts in the other form where they differ (only the
 * keys that change). An assistant set to a form the language has no texts in gets `messages` as they are.
 */
/** A language's texts in another form of address: only those that change; a channel's lines key by key (1.0.55). */
export type AddressedMessages = Partial<Omit<Messages, "channel">> & {
  channel?: Partial<Omit<ChannelMessages, "unread" | "more">> & { unread?: Partial<ChannelMessages["unread"]>; more?: Partial<ChannelMessages["more"]> };
};

export interface LanguageAddress {
  /** The form `messages` use; absent: the language has only one (English). */
  default?: AddressForm;
  formal?: AddressedMessages;
  informal?: AddressedMessages;
}

/** The texts that differ for a public administration (see ServerLanguage.publicSector). */
export interface PublicSectorTexts {
  extractiveNothing?: string;
  /** The handoff card's line (Messages.handoffCard.line). */
  handoffLine?: string;
  /** A chat channel's line while the person waits for someone (Messages.channel.more.queued). */
  channelQueued?: string;
}

export interface ServerLanguage {
  /** The language's own name ("Italiano"), for visitors choosing a language. */
  name: string;
  /** Its English name ("Italian"), for instructions to a model. */
  englishName: string;
  address: LanguageAddress;
  messages: Messages;
  /**
   * The texts written for a public administration (1.0.55), for an organization whose sector is `public`: what every
   * organization read before 1.0.55, word for word. `messages` holds the neutral words of every other organization;
   * a language whose text was already neutral leaves it out.
   */
  publicSector: PublicSectorTexts;
  /** Texts a new assistant in the console starts with. */
  newAssistant: { greeting: string; disclaimer: string };
  /** The first assistant `seed` creates (each text can be replaced with an option or a SEED_* variable). */
  seed: { assistantName: string; greeting: string; suggestions: string[]; disclaimer: string };
  /** Its questions as earlier versions wrote them, where they differ: an assistant that has them is still the seed's (seedQuestions). */
  earlierSeedSuggestions?: string[][];
  /** The names `seed` gives the organization, the demo widget and the demo source (1.0.55); the console's first run asks the organization's own. */
  seedNames: { organization: string; widget: string; source: string };
}
