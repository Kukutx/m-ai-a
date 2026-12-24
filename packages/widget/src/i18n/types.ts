/**
 * The interface texts (the chrome: buttons, labels, notices). Answers follow the visitor's language by themselves.
 * Each language is a file in this folder that exports one `Strings` (`satisfies`, so a missing text fails the build).
 */
export interface Strings {
  closeChat: string;
  newChat: string;
  /** Asked when the chat opens again with a previous conversation (1.0.50); its buttons: this, and newChat. */
  resumeQuestion: string;
  resumeContinue: string;
  /** On the start screen after an open left a conversation for a new one (1.0.54): back to it. */
  resumePrevious: string;
  /** The round button to the newest content, while it is out of view (1.0.54). */
  toLatest: string;
  /** The same button while the visitor reads further up and one new message, or `{n}`, came below (1.0.58). */
  newMessage: string;
  newMessages: string;
  /** A file pasted or dropped while the question whether to continue shows: choose first; {continue} and {new} are the buttons. */
  resumeFirst: string;
  /** The menu item that deletes the conversation from this device (1.0.50), and what is read out after. */
  clearChat: string;
  chatCleared: string;
  /** Deleted from the device, but the conversation's id goes on: the server could not be told, or a person was asked for (1.0.56). */
  chatClearedHere: string;
  history: string;
  back: string;
  placeholder: string;
  send: string;
  stop: string;
  sources: string;
  /** Label of a source that is an answer checked by the site's team: for a public administration (config `sector`). */
  verified: string;
  /** The same label in neutral words (1.0.55), for every other organization. */
  verifiedTeam: string;
  copy: string;
  copied: string;
  helpful: string;
  notHelpful: string;
  thanks: string;
  /**
   * Downloading the conversation (1.0.55, the header menu): the item, what is read out after, the file's first line
   * (`{name}`: the assistant, `{site}`: the site's address, `{date}`: when) and the word that starts its name.
   */
  download: string;
  downloaded: string;
  transcriptHead: string;
  transcriptFile: string;
  /** Asked before the menu's clearChat deletes the conversation from this device (1.0.55), with clearChat and `cancel` as its buttons. */
  clearConfirm: string;
  /** History's delete asks first (1.0.55): the conversation goes from the server, for good. */
  deleteConfirm: string;
  /** A button that goes back on a choice: in a notice (keeping, deleting). */
  cancel: string;
  /** In the downloaded conversation: a file the visitor sent (as attachedImage for a picture). */
  attachedFile: string;
  /** In the tab's title, after «(1)», while a reply waits unseen (the chat closed, or the tab in the background). */
  titleReply: string;
  /** Read out after a Help search: the articles found (`{n}`, 2 or more; searchOne for one, noArticles for none). */
  searchCount: string;
  searchOne: string;
  /** Under the leave-a-contact form's field that is wrong (1.0.55). */
  contactEmailInvalid: string;
  contactPhoneInvalid: string;
  /**
   * The one line shown for the widget's own AI notice (`disclaimerDefault`), which a press on it shows whole (1.0.56): it
   * says AI answers and can be wrong, short enough for one line with the privacy link on a phone, with larger text too.
   */
  disclaimerShort: string;
  retry: string;
  thinking: string;
  searching: string;
  noConversations: string;
  /** Under the list of conversations when it holds only the latest ones. */
  olderConversations: string;
  deleteConversation: string;
  /** The general error: one sentence, where a Retry button beside it says the rest (a failed answer). */
  errorGeneric: string;
  /** The general error with what to do next, where nothing beside it offers a retry (banners). */
  errorTryAgain: string;
  errorRateLimited: string;
  errorBusy: string;
  /** Shown in place of personal data the server masked ("[tax id]"). */
  maskedData: string;
  errorBudget: string;
  errorNetwork: string;
  /** The server did not answer within the time a request waits (1.0.58). */
  errorNoAnswer: string;
  /** The same for a message to a person, back in the box: whether it arrived is not known (1.0.58). */
  messageNoAnswer: string;
  errorUnavailable: string;
  stopped: string;
  untitled: string;
  expand: string;
  collapse: string;
  answerReady: string;
  poweredBy: string;
  talkToHuman: string;
  /** The start screen's card while nobody can answer (1.0.55): a tap leaves a request for the team, or shows only the office's contacts. */
  teamLeave: string;
  teamContacts: string;
  approvalNeeded: string;
  allow: string;
  deny: string;
  /** A yes-or-no value of an action the visitor is asked to allow (not the answers to the feedback question). */
  valueYes: string;
  valueNo: string;
  declined: string;
  /** On an action's step (1.0.56): it was sent, but whether it went through is not known. Of the outcome, not of the visitor's answer. */
  unsure: string;
  approved: string;
  related: string;
  handoffFailed: string;
  /** Past the limits of requests for a person (per visitor and per connection, up to an hour; 1.0.55). */
  handoffLimited: string;
  /** `{name}` is replaced with the person's name. */
  agentJoined: string;
  backToAssistant: string;
  /** The team closed the request for a person (also when nobody had written yet). */
  handoffClosed: string;
  /** The input's placeholder while a person answers (1.0.54: no name, which the header shows; no preposition before it). */
  messagePerson: string;
  /** Tool chip when the assistant saves or deletes a memory. */
  memoryUpdated: string;
  /** Built-in steps shown while an answer is prepared. */
  stepSearch: string;
  stepHandoff: string;
  stepPlaybook: string;
  /** While the assistant reads a whole page of the site (read_source_page). */
  stepPage: string;
  /** While it searches official websites (search_official_sources). */
  stepOfficial: string;
  /** While it reads a law's article (read_law_article). */
  stepLaw: string;
  memoryTitle: string;
  memoryHint: string;
  memoryEmpty: string;
  forget: string;
  forgetAll: string;
  voiceStart: string;
  voiceStop: string;
  listening: string;
  /** While listening (1.0.50): discard the dictated words, keep them, the last words on their way. */
  voiceDiscard: string;
  voiceKeep: string;
  voiceFinishing: string;
  /** Why dictation stopped: nothing heard, no microphone, permission refused (with how to allow it), no speech service, no connection to it. */
  voiceNoSpeech: string;
  voiceNoMic: string;
  voiceDenied: string;
  voiceUnavailable: string;
  voiceNetwork: string;
  /**
   * Files picked are uploaded at once (1.0.50): "Uploading {name}", an upload that may pass when tried again (the retry
   * beside it says what to do), Send pressed while one is refused, an image that cannot be read.
   */
  uploading: string;
  uploadFailed: string;
  filesNotReady: string;
  imageUnreadable: string;
  /** The server refused a picture whose file is damaged (1.0.50): nothing drawable is left once it is cut where it breaks. */
  imageDamaged: string;
  /** The picture viewer of the chat: its name, and closing it. */
  imageViewer: string;
  closeImage: string;
  attachImage: string;
  removeImage: string;
  attachedImage: string;
  imageUnsupported: string;
  tooManyImages: string;
  /** "+" button when files can be attached too. */
  removeFile: string;
  fileUnsupported: string;
  fileTooLarge: string;
  tooManyFiles: string;
  /** Bottom tabs (help center layout). */
  tabHome: string;
  tabMessages: string;
  tabHelp: string;
  searchHelp: string;
  askQuestion: string;
  continueChat: string;
  /** `{n}` is replaced with the number of articles. */
  articleCount: string;
  oneArticle: string;
  noArticles: string;
  showMore: string;
  openOriginal: string;
  stillNeedHelp: string;
  /** Speaker label of the visitor's messages ("Tu · 11:39"). */
  you: string;
  /** Header menu with new conversation and history. */
  moreActions: string;
  /** Heading of the language choices in the header menu (widgets with texts in more than one language). */
  language: string;
  /** Heading of the text sizes in the header menu (features.largerText), and the three sizes. */
  textSize: string;
  textNormal: string;
  textLarge: string;
  textLarger: string;
  /** The speaker button under an answer (features.readAloud), and the same button while it reads. */
  readAloud: string;
  stopReading: string;
  /** Handoff button after the request. */
  handoffRequested: string;
  /** Header subtitle while waiting for a person. */
  handoffWaiting: string;
  /** `{name}`: the person answering; the header's title, the name seen and the sentence read out. */
  handoffWith: string;
  /** Under that name in the header, where there is room (1.0.59): a person of the team, in the words of `personFooter`. */
  personTeam: string;
  /** Start-screen section titles. */
  faqTitle: string;
  /** The links' title for a public administration (config `sector`). */
  servicesTitle: string;
  /** The links' title in neutral words (1.0.55), for every other organization. */
  usefulLinks: string;
  /** Text feedback: question, thanks, buttons. */
  feedbackQuestion: string;
  feedbackThanks: string;
  yes: string;
  no: string;
  /** Hidden text on links that open in a new tab. */
  newTab: string;
  /** Privacy link in the footer. */
  privacy: string;
  /** Built-in acknowledgement of the privacy notice (same as the protocol's PRIVACY_ACK_TEXTS): `[words]` link the notice. */
  privacyAckText: string;
  /** Its button. */
  privacyAckButton: string;
  /** Said when a question is sent before the acknowledgement. */
  privacyAckRequired: string;
  /** Shown above the notice and said when a search waits for the acknowledgement. */
  privacyAckSearch: string;
  /** Names of scrollable tables and code blocks in answers. */
  tableLabel: string;
  codeLabel: string;
  /** Name of the bottom tab bar. */
  tabsLabel: string;
  /** Button that shows the footer notes on very small screens. */
  notes: string;
  /** Closes an error banner. */
  dismiss: string;
  errorConflict: string;
  /** Before the start-screen links, after an error. */
  errorAlternatives: string;
  /** Attach button: files only, or images and files. */
  attachDocument: string;
  attachAny: string;
  /** `{types}`: "PDF, DOCX, …". */
  attachTypes: string;
  /** `{size}`: "10 MB". */
  attachLimit: string;
  /** Shown instead of the chat when the assistant is for signed-in users only. */
  signInRequired: string;
  /** Button to the site's sign-in page. */
  signIn: string;
  /** Shown instead of the chat while the widget is paused (1.0.45), with the widget's notice and links. */
  paused: string;
  /** Under a question the server did not take because the widget is paused (1.0.46): its text waits in the box. */
  notSent: string;
  /** An answer still being written that the widget cannot follow (e.g. after a reload, on an older server). */
  stillWriting: string;
  /** A question waiting for the answer being written before it. */
  waitingPrevious: string;
  /** In place of "searching" or "thinking" once a question has waited a while for its first words (1.0.58); true also where every answer takes that long. */
  stillWaiting: string;
  /** A stored file that cannot be downloaded. */
  fileUnavailable: string;
  /** In place of a stored image that cannot be shown. */
  imageUnavailable: string;
  /** Why an upload was refused (with fileUnsupported, fileTooLarge). */
  fileEmpty: string;
  fileUnreadable: string;
  storageFull: string;
  filesUnavailable: string;
  /** Under an answer while its stream is down. */
  reconnecting: string;
  /** `{n}`: the longest text a question can have. */
  textCut: string;
  /** The AI notice when the assistant has none of its own; shown as `disclaimerShort` until pressed. */
  disclaimerDefault: string;
  /** The footer notice while a person from the team answers (1.0.54), in place of the assistant's. */
  personFooter: string;
  /** Under an answer made of passages only (daily budget used up, or no model available). */
  quotesOnly: string;
  /** Read out with the badge on the button: a person wrote while the chat was closed. */
  personUnread: string;
  /** Handed back to the assistant: the team may still pick it up, the visitor can ask again (1.0.47: no wait, no limit). */
  handoffReleased: string;
  /** The paused text while a request for a person waits (servers before 1.0.47: also once handed back): the assistant does not answer, a person still can. */
  handoffReleasedPaused: string;
  /** A request a person had taken, moved by them to another group (1.0.55): `{team}`, the group's name; `handoffMovedQueue` without one. */
  handoffMoved: string;
  handoffMovedQueue: string;
  /** On the card again: the group chosen on it is no longer offered (1.0.55); the groups of now follow. */
  teamGone: string;
  /** Handed back while the widget is paused: only what happened (the paused text under it says the rest). */
  handoffLeft: string;
  /** The same for a request closed while the widget is paused (handoffClosed invites questions the widget would refuse). */
  handoffClosedPaused: string;
  /** Under the minutes waited for a person (1.0.47), while the assistant answers. */
  handoffMeanwhile: string;
  /** Above the input while a request for a person waits (1.0.47): `{n}`, the whole minutes waited, by the server's time. */
  handoffWaitingFor: string;
  /** Above the input instead, while nobody from the team can answer now or the request has no limit (1.0.54): it waits for the team, nobody is waited for. */
  requestLeft: string;
  /** The same for a request to a group (1.0.56): `{team}`, its name. */
  requestLeftTo: string;
  /** The input's placeholder while a request is left for the team and the visitor has not written since (1.0.54): an invitation, no promise. */
  writeNeed: string;
  /** The strip's button that cancels a waiting request (1.0.54; the server's `handoff.cancel`, in the request's language). */
  cancelRequest: string;
  /** The visitor cancelled their request for a person (1.0.47). */
  handoffCancelled: string;
  /** What stays of an answered card (1.0.47): the visitor asked for a person, or said No. */
  offerYes: string;
  offerNo: string;
  /** What stays of the card answered while nobody from the team could answer (1.0.54): the request was left for the team. */
  offerLeft: string;
  /** The office's contacts offered when nobody joined in time (1.0.47): the contact page, a phone call, an e-mail. */
  contactPage: string;
  contactCall: string;
  contactMail: string;
  /**
   * The leave-a-contact form (1.0.49, with the widget's contactForm on): its title, the line under it, the fields' labels, the
   * privacy line (followed by the widget's privacy notice link), the button, the errors and the thanks once sent; `Taken`:
   * in its place when a person from the team joined meanwhile (nothing was left: the visitor writes to them in the chat).
   */
  contactFormTitle: string;
  contactFormIntro: string;
  contactFormEmail: string;
  contactFormPhone: string;
  contactFormMessage: string;
  contactFormPrivacy: string;
  contactFormSend: string;
  contactFormNeeded: string;
  contactFormInvalid: string;
  /** Under the field that is wrong (1.0.54). */
  contactFormEmailInvalid: string;
  contactFormPhoneInvalid: string;
  contactFormFailed: string;
  /** `{contact}`: the e-mail address, else the phone number, the visitor left. */
  contactFormSent: string;
  /** The line of thanks for a contact left before (a reload, another tab): the contact itself is never sent back. */
  contactFormLeft: string;
  contactFormTaken: string;
  /** Short fixed tag next to the assistant's name: it is an AI system. */
  aiTag: string;
  /** What the tag means, read out by screen readers and shown as a tooltip. */
  aiAssistant: string;
  /**
   * Keeping the conversation on this device (1.0.49, the header menu): the item (`{n}` days, 2 or more; `keepForOne`
   * for 1) with `keepHint` under it; once kept, `keepStop` with `keptUntil` (`{date}`: the weekday, day, month and time, as in «lunedì 21 dicembre alle ore 14:05») under it.
   */
  keepFor: string;
  keepForOne: string;
  keepHint: string;
  keepStop: string;
  keptUntil: string;
  /** Shown after keeping it (`{date}` as in keptUntil; it says that anyone using this browser can open it) or stopping, each followed by `keepServer`, which names the conversation by a pronoun. */
  kept: string;
  unkept: string;
  keepServer: string;
  /**
   * The card that asks, at the first close or New conversation (1.0.55, features.keepAsk), whether to keep the
   * conversation on this device: the question (`{n}` days, 2 or more; `keepAskOne` for 1), the line under it
   * (`keepAskWho`, `keepAskOwn` on choosing Yes only on one's own device, `keepAskReplaces` when another conversation is
   * kept here, then `keepServer`), and its two buttons. One conversation is kept at a time:
   * `keepAskReplaces` also follows `kept` from the menu then.
   */
  keepAsk: string;
  keepAskOne: string;
  keepAskWho: string;
  keepAskYes: string;
  keepAskNo: string;
  keepAskOwn: string;
  keepAskReplaces: string;
  /**
   * Last in that card's line while a request left for the team waits (1.0.56): neither answer cancels it; and, unless the
   * visitor left a contact, where its reply can be read if the conversation is not kept. Both name what they speak of, no
   * pronoun: the sentences before them speak of the conversation by one.
   */
  keepAskLeft: string;
  keepAskTab: string;
  /** A conversation opened from History or the start screen is gone on the server (deleted, or past its retention; 1.0.55). */
  conversationGone: string;
}
