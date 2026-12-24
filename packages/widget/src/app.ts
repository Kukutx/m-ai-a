/**
 * The chat UI, loaded lazily by loader.ts. Plain DOM + Shadow DOM: no framework,
 * so it works on any page and never conflicts with the host's own libraries.
 *
 * This file is the shell: the panel and its header ("more" menu, handoff button), opening and closing,
 * focus, the view on screen and the help center tabs. The rest:
 *   chat/controller.ts, chat/human.ts   the conversation, its answers, a person on the team (no DOM)
 *   chat/message-view.ts                the messages on screen
 *   composer.ts                         input, attachments, dictation, footer notice
 *   views/home.ts, help.ts, history.ts  start screen, help center, conversation list
 *   views/signin.ts                     sign-in screen (widgets for signed-in users only)
 *   views/paused.ts                     paused screen (the widget is paused)
 */
import type { PublicWidgetConfig } from "@m-ai-a/protocol";
import { last } from "./compat.js";
import { Client, errIs, notTheirs } from "./client.js";
import { ChatController, type ChatView } from "./chat/controller.js";
import { MessageView } from "./chat/message-view.js";
import { availability, handoffTexts } from "./chat/human.js";
import type { Part, ViewMessage } from "./chat/model.js";
import { downloadTranscript } from "./chat/transcript.js";
import { Composer } from "./composer.js";
import { presetName } from "./presets.js";
import { configNotice, keptNotice, PrivacyAck } from "./privacy-ack.js";
import { tabProbe, type TabProbe } from "./tab-probe.js";
import { TitleNote } from "./tab-title.js";
import { I, h, label, link, retint, themeImage, topIn, zoomOf } from "./dom.js";
import { errorText } from "./format.js";
import { webUrl } from "./links.js";
import en from "./i18n/en.js";
import { LAUNCHER_TEXTS, ships } from "./i18n/launcher.js";
import { answerShips, StringsStore, textsFile } from "./i18n/load.js";
import type { Locale } from "./i18n/index.js";
import type { Strings } from "./i18n/types.js";
import { localized } from "./i18n/versions.js";
import {
  CLOSE_ICON,
  DEFAULT_ACCENT,
  baseLanguage,
  chooseLanguage,
  languages,
  lookIcon,
  offeredLanguages,
  renderLauncher,
  resolveLook,
  safeImageUrl,
  type AppHandle,
  type Look,
  type MountContext,
  type UserTokenProvider,
  type WidgetOptions,
} from "./shared.js";
import { RTL } from "./rtl.js";
import { Nav, tabsOn, type Env, type Screen, type Tab } from "./state.js";
import { STYLES, UNREAD_STYLES } from "./styles.js";
import { applyTheme, resolveTheme, resolveVariants, setStyle } from "./theme.js";
import { fitViewport, watchRoom } from "./viewport-fit.js";
import { syncTeamRows } from "./views/availability.js";
import { endRow, lookAgainIn, overAt } from "./views/end.js";
import { HelpView } from "./views/help.js";
import { showHistory } from "./views/history.js";
import { closeImage } from "./image-viewer.js";
import { linkList, welcome, type HomeDeps } from "./views/home.js";
import { pausedScreen } from "./views/paused.js";
import { signInScreen, signInText } from "./views/signin.js";

/** When the panel fills the screen (phones, short or zoomed windows). Same media query as in styles.ts. */
const FULLSCREEN = "(max-width: 640px), (max-height: 500px)";
/** Key of the history entry added while the full-screen chat is open (Back closes the chat). */
const HISTORY_KEY = "mAiAChat";
/** How long a notice waits for the settings read again (a hand-back's, see readPaused) before it uses the last ones. */
const SETTINGS_WAIT_MS = 3000;
/**
 * The folder this file was loaded from, as the loader loads it (the language files are in its `i18n/`); null when no
 * script element loaded it. Only a real script element: a page element named "currentScript" must not choose it.
 */
const SELF = document.currentScript;
const HOME = SELF instanceof HTMLScriptElement && SELF.src ? SELF.src.replace(/[^/]*$/, "") : null;

/**
 * The texts of a language the widget ships (`lang`), with the host's own wording on top.
 * With your own wording for a language it does not ship, that language is the one used,
 * except for the AI notice (aiLang: the language of its texts), and except when the visitor chose another
 * language in the menu (`chosen`): the panel then names that one.
 */
function texts(o: WidgetOptions, base: Strings, lang: string, chosen = false): { t: Strings; lang: string; aiLang: string } {
  const own = o.strings;
  if (!own) return { t: base, lang, aiLang: lang };
  const t = { ...base };
  // The page's own AI notice shows as written: no short line before it, unless the page gives one too (ai-notice.ts).
  if (own.disclaimerDefault) t.disclaimerShort = "";
  // The AI tag stays the widget's own (it must not be renamed or blanked): aiTag, aiAssistant.
  for (const [k, v] of Object.entries(own)) if (k in t && !/^ai/.test(k) && typeof v === "string" && v.trim()) (t as unknown as Record<string, string>)[k] = v.slice(0, 500);
  const asked = o.locale?.toLowerCase().split(/[-_]/)[0];
  return { t, lang: !chosen && asked && /^[a-z]{2,3}$/.test(asked) ? asked : lang, aiLang: lang };
}

class App {
  private readonly client: Client;
  private readonly env: Env;
  private readonly nav = new Nav();
  private readonly chat: ChatController;
  private opened = false;
  /** The start screen's team row read again (teamClock). */
  private teamTimer?: ReturnType<typeof setTimeout>;
  private expanded = false;
  private built = false;
  private configPromise: Promise<void> | null = null;
  private mediaDark = window.matchMedia?.("(prefers-color-scheme: dark)");
  private mediaFull = window.matchMedia?.(FULLSCREEN);
  private mediaCoarse = window.matchMedia?.("(pointer: coarse)");
  /** While open: stops the full-screen panel following the visible part of the page (viewport-fit.ts). */
  private unfit: (() => void) | null = null;
  /** The last input was a pointer (mouse, touch), not the keyboard; `touchInput`: a finger or a pen, not a mouse. */
  private pointerInput = false;
  private touchInput = false;
  /** The next open() is the automatic one at page load: it must not move focus. */
  private autoOpen: boolean;
  /** Marker of the history entry pushed while the full-screen chat is open. */
  private historyMark: string | null = null;
  /** The reading aids' file (access.ts), once a widget offers them: see readingAids. */
  private aids?: Promise<void>;
  /** View changes when the banner was shown: it goes away on the next one. */
  private bannerMoves = -1;
  /** The banner of a request for a person that failed: it goes once the visitor waits (asked in another tab). */
  private declare failed?: HTMLElement;
  /** Counts access checks, so only the latest one decides the view. */
  private accessSeq = 0;
  /** The settings as the server sent them; env.cfg holds them in the language in use (i18n/versions.ts). */
  private raw: PublicWidgetConfig | null = null;
  /** The element in the panel that had the focus last, while the visitor did not move it out of the panel. */
  private lastFocus: HTMLElement | null = null;
  /** The pause this widget assumed when the server refused something (its cached settings did not say so yet). */
  private assumedPause: PublicWidgetConfig["paused"] = null;
  /** When the settings were read, or a question refused because the widget is paused (ms). */
  private settingsAt = 0;
  /** Interface texts by language (English here, the others fetched when first used). */
  private readonly langs: StringsStore;
  /** The language in use (shared.ts chooseLanguage), a code the widget ships. */
  private lang = "en";
  /** The form of address of the texts in use: "", or the assistant's when not the usual one (".formal", ".informal"). */
  private form = "";
  /** The visitor's choice from the menu on this page (also kept in the browser: "lang"). */
  private choice: string | null = null;
  /** Replies not seen yet, in the tab's title (1.0.55). */
  private readonly note = new TitleNote(() => this.env.t.titleReply);
  /** When «Nuova conversazione» comes at the end of an answered conversation left alone (views/end.ts). */
  private endTimer = 0;
  /** The last answer whole, and when this page first had it so (Date.now()), for the idle time of syncEnd. */
  private endSince: [string, number] = ["", 0];
  /** The visitor's last activity before this open (`active`, their own clock), for an answer the open finds there. */
  private restored = 0;

  // Built on first open
  private composer!: Composer;
  /** The privacy notice in the menu (1.0.56): its link may not be under the input box (theme.aiNotice). */
  private privacyItem!: HTMLElement;
  /** The acknowledgement of the privacy notice above the input box. */
  private ack!: PrivacyAck;
  /** What the visitor tried to do when the privacy notice was asked for (their question), done once acknowledged. */
  private afterAck: (() => void) | null = null;
  /** The same, in the Help tab, where the widget asks for it before a search too (shown when the server says so). */
  private searchAck!: PrivacyAck;
  // The messages on screen
  private list!: MessageView;
  private help!: HelpView;
  private screen!: Screen;
  private home!: HomeDeps;
  private panel!: HTMLDivElement;
  private body!: HTMLDivElement;
  /** To the newest content while it is out of view (1.0.54). */
  private toLatest!: HTMLButtonElement;
  private latestFrame = 0;
  private titleText!: HTMLHeadingElement;
  /** The title of the view on screen: the assistant's name, or the view's own. */
  private heading = "";
  /** The person who answers, while the header is theirs (1.0.59); else empty. */
  private who = "";
  private titleSub!: HTMLDivElement;
  /** The name and the line under it. */
  private titleArea!: HTMLDivElement;
  private aiDesc!: HTMLSpanElement;
  private subtitle!: HTMLParagraphElement;
  /** This open hides the conversation until it has decided whether to ask first (decide). */
  private veiled = false;
  private avatar!: HTMLDivElement;
  private backBtn!: HTMLButtonElement;
  private handoffBtn!: HTMLButtonElement;
  private menuBtn!: HTMLButtonElement;
  private menu!: HTMLDivElement;
  private newBtn!: HTMLButtonElement;
  /** Deletes the conversation from this device (1.0.50). */
  private clearBtn!: HTMLButtonElement;
  /** The card asking whether to keep the conversation on this device, while it shows (features.keepAsk, 1.0.55). */
  private keepCard: HTMLElement | null = null;
  /** Writes that card's line again, as the conversation is now (1.0.56). */
  private keepLine = () => {};
  /** This tab's id was the one of a conversation kept on this device when the page was hidden (onPageShow). */
  private heldKept = false;
  /** This tab's anonymous id and identity tag when the page was hidden (onPageShow): "-" before it ever was. */
  private heldId = "-";
  /** A close or New conversation waiting for the server's count before it asks (leave); a newer one ends it. */
  private leaving = 0;
  private leaveWaits = false;
  /**
   * Since the panel last opened, the visitor chose to continue the conversation on this device, or there was nothing to
   * ask about (theme.resumeConversation, 1.0.50): a close sets it back.
   */
  private resumed = false;
  /**
   * The conversation an open left for a new one (theme.resumeConversation `new`): the start screen leads back, also after a
   * reload or on another page of the site in this tab (Client.previous).
   */
  private get previous(): string | null {
    return this.client.previous;
  }
  private set previous(id: string | null) {
    this.client.previous = id;
  }
  /** The announcement about to be read out (announce), and its words. */
  private announcing = 0;
  private saying: (string | Node)[] = [];
  /** Other tabs of this browser: whether one has a conversation open on screen (resumeGate, 1.0.50). */
  private tabs: TabProbe | null = null;
  /** Each open's question to the other tabs; a close or a later open makes an earlier one's answer moot. */
  private gateSeq = 0;
  /** This open has not decided yet whether to ask first (resumeGate): see decide(). */
  private deciding = false;
  /** Settles once the open under way has decided: a question or a request for a person sent meanwhile waits for it. */
  private decision: Promise<void> = Promise.resolve();
  private decisionMade: () => void = () => {};
  private historyBtn!: HTMLButtonElement;
  /** Keep the conversation on this device, or stop (1.0.49): its text, and under it what that means. */
  private keepBtn!: HTMLButtonElement;
  /** The menu's item to download the conversation on screen (1.0.55). */
  private downloadBtn!: HTMLButtonElement;
  /** The language choices in the menu (two or more languages offered). */
  private langGroup!: HTMLDivElement;
  private expandBtn!: HTMLButtonElement;
  private closeBtn!: HTMLButtonElement;
  private bannerSlot!: HTMLDivElement;
  /** While a request for a person waits (1.0.47): the minutes waited and the cancel button, above the input. */
  private waitBar!: HTMLDivElement;
  private waitText!: HTMLSpanElement;
  private waitMore!: HTMLSpanElement;
  private cancelBtn!: HTMLButtonElement;
  private waitTick = 0;
  private tabBar!: HTMLElement;
  private tabBtns!: Record<Tab, HTMLButtonElement>;
  private live!: HTMLDivElement;

  constructor(private readonly ctx: MountContext) {
    const o = ctx.options;
    // A reply (the assistant's or a person's) while the visitor does not see the chat: the tab's title says so (1.0.55).
    const emit = ctx.emit;
    ctx.emit = (event, detail) => {
      if (event === "message" && (!this.opened || document.hidden)) this.note.add();
      // A reply, a vote or a new conversation: the end of the conversation is looked at again (syncEnd).
      if (event === "message" || event === "feedback" || event === "reset") queueMicrotask(() => this.syncEnd());
      emit(event, detail);
    };
    const client = (this.client = new Client(o.apiBase, o.widgetId, this.asked(), o.storage, o.preset));
    this.langs = new StringsStore(`${HOME ?? `${o.apiBase}/widget/`}i18n/`);
    // The language the loader chose with the settings, its texts fetched meanwhile; else the page's, until the settings arrive.
    // Those are in the language's usual form of address: the assistant's own form, when the settings say another, follows.
    const [first, data] = ctx.strings ?? [chooseLanguage(o.locale, undefined, null, ships)];
    this.langs.put(first, data);
    const t = this.langs.now(first);
    if (t) this.lang = first;
    this.env = { ...texts(o, t ?? en, t ? first : "en"), cfg: null, vars: null, in: (l) => this.textsIn(l) };
    if (ctx.initial.identify) client.setTokenProvider(ctx.initial.identify);
    // Any request or stream refused because the visitor must sign in shows the sign-in screen,
    // after the view that made it has handled its own error.
    client.onSignInRequired = () => setTimeout(() => this.nav.view !== "signin" && this.showSignIn());
    this.chat = new ChatController(
      { client, ctx, env: this.env, ready: (fresh) => (fresh ? this.freshSettings() : this.ready()).then(() => this.decision), deciding: () => (this.deciding ? this.decision : null), view: this.chatView(), locale: () => this.asked(), chosen: () => this.chosen() },
      ctx.initial.context,
    );
    // The browser's state was someone else's (see Client.own): nothing of it is shown, or still loading. A
    // question asked before this page knew its visitor (nothing else runs then) goes on; one asked by the
    // previous visitor does not.
    client.onIdentity = (first) => this.newVisitor(first && (!!this.chat.running || this.chat.sendWaiting));
    this.autoOpen = o.open;
    // Loaded on a page after a request for a person (see loader.ts): their replies are followed.
    setTimeout(() => this.watchHandoff());
  }

  /**
   * The language asked for. With texts in more than one language, the one in use; otherwise the first of `languages`
   * that is set (the widget's default once its settings are in), also one the widget does not ship.
   */
  private asked(): string | undefined {
    if (this.offered().length > 1) return this.lang;
    return languages(this.ctx.options.locale, this.raw?.defaultLocale).find((l): l is string => !!l?.trim())?.trim();
  }

  /** The languages the visitor can choose (one or none: no choice), among the answer languages when they are set. */
  private offered(): string[] {
    return offeredLanguages(this.raw ?? {}, answerShips(this.raw?.answerLanguages, ships));
  }

  /**
   * The language for the visitor now: the settings, the visitor's choice, the page and the browser (shared.ts), among
   * the answer languages when they are set; English when none of them ships.
   */
  private language(): string {
    return chooseLanguage(this.ctx.options.locale, this.raw ?? undefined, this.choice ?? this.client.get("lang"), answerShips(this.raw?.answerLanguages, ships)) || "en";
  }

  /** The assistant's form of address when not the usual one, as the texts' files name it (".formal"); "" otherwise. */
  private addressed(): string {
    const a = this.raw?.assistant.address;
    return a ? `.${a}` : "";
  }

  /** The visitor's own choice from the menu, while it is one of the languages offered. */
  private chosen(): string | undefined {
    const offer = this.offered();
    const c = baseLanguage(this.choice ?? this.client.get("lang"));
    return offer.length > 1 && offer.includes(c) ? c : undefined;
  }

  /**
   * Uses the language for the visitor now: its texts (its file, fetched once; English when it cannot be read), the
   * settings' texts in it, the session's language. `draw`: the panel and the start screen show it at once.
   */
  private async relang(draw: boolean): Promise<void> {
    const lang = this.language();
    const form = this.addressed();
    const file = textsFile(lang, form);
    // The form's file not read (blocked, slow): the language's usual texts, which the loader has often fetched already.
    const t = (await this.langs.get(file)) ?? (file !== lang ? await this.langs.get(lang) : null);
    // Chosen again meanwhile: the later call applies its own.
    if (lang !== this.language() || form !== this.addressed()) return;
    this.lang = lang;
    this.form = form;
    // The button's name and the host's language follow (the loader set them in the language it chose).
    this.ctx.host.lang = lang;
    this.ctx.launcher?.setAttribute("data-ga-name", LAUNCHER_TEXTS[lang as Locale][0]);
    this.env.cfg = this.raw && localized(this.raw, lang);
    Object.assign(this.env, texts(this.ctx.options, t ?? en, t ? lang : "en", this.chosen() !== undefined));
    this.client.setLocale(this.asked());
    if (!draw || !this.built) return;
    this.applyConfig();
    // The view on screen in the new language, the focus left where it is. A conversation on screen stays as it is.
    const v = this.nav.view;
    if (v === "home") this.showHome();
    else if (v === "chat") {
      if (!this.chat.messages.length && !this.chat.running) this.renderChat();
      else this.syncEnd();
    } else if (v === "signin") this.showSignIn(true);
    else if (v === "paused") this.showPaused(true);
    else if (v === "history") void showHistory(this.screen, this.chat, false);
    else if (v === "help") void this.help.show();
    else if (v === "article") void this.help.article(this.help.shown, this.help.from, false);
  }

  /** See Env.in. */
  private textsIn(l?: string | null): [Strings, string] {
    const { env } = this;
    const t = l && l !== env.lang && ships(l) ? this.langs.now(l) : env.t;
    // Its file once here: what shows the request's texts is drawn again in it.
    if (!t) void this.langs.get(l!).then((x) => x && this.built && (this.keepFocus(() => this.chat.messages.forEach((m) => m.role !== "user" && this.list.update(m))), this.syncHandoff()));
    return t ? [t, t === env.t ? env.lang : l!] : [env.t, env.lang];
  }

  /** The visitor chose a language in the menu: kept (with the visitor's other data) and used. */
  private pick(lang: string) {
    this.closeMenu(true);
    this.choice = lang;
    this.client.set("lang", lang);
    void this.relang(true);
  }

  // ---------------------------------------------------------------- public handle
  readonly handle: AppHandle = {
    open: () => this.open(),
    close: () => this.close(),
    toggle: () => (this.opened ? this.leave(true) : this.open()),
    ask: (q) => {
      this.open();
      void this.ready().then(async () => {
        // Paused: the paused screen (open) says so; nothing is asked.
        if (this.pausedNow()) return;
        if (!this.client.signInOnly || (await this.allowed())) await this.chat.send(q);
      });
    },
    setContext: (ctx) => {
      this.chat.context = { ...this.chat.context, ...ctx };
    },
    identify: (p) => this.identify(p),
    search: async (q, limit) => {
      // The settings say whether an anonymous visitor may search at all.
      await this.ready();
      // With the acknowledgement of the privacy notice given here, for a widget that asks for it before a search too.
      return (await this.client.search(q, limit, this.ackVersion())).results;
    },
    showHelp: (o) => {
      this.open();
      void this.ready().then(async () => {
        // Without the help center there is nothing to show beyond the chat itself.
        if (!tabsOn(this.env) || this.pausedNow() || (this.client.signInOnly && !(await this.allowed()))) return;
        if (o?.articleId) return void this.help.article(o.articleId, "help");
        this.help.open((o?.query ?? "").trim().slice(0, 500));
      });
    },
    destroy: () => {
      this.stopWatching();
      this.note.clear();
      clearTimeout(this.endTimer);
      clearInterval(this.waitTick);
      cancelAnimationFrame(this.latestFrame);
      this.chat.destroy();
      this.tabs?.close();
      this.composer?.stopVoice();
      this.chat.human.look(false);
      this.chat.human.unfollow();
      window.removeEventListener("popstate", this.onPopState);
      window.removeEventListener("storage", this.onStorage);
      window.removeEventListener("pageshow", this.onPageShow);
      window.removeEventListener("pagehide", this.onPageHide);
      window.removeEventListener("resize", this.fitMenu);
      document.removeEventListener("visibilitychange", this.onVisibility);
      // Closed for good: a read still on its way arms no clock on the widget taken off the page (teamClock).
      this.opened = false;
      clearTimeout(this.teamTimer);
      // A widget started again (the React package) leaves none of these behind.
      this.mediaDark?.removeEventListener?.("change", this.onDark);
      this.mediaFull?.removeEventListener?.("change", this.onFull);
      this.unfit?.();
      this.panel?.remove();
    },
    isOpen: () => this.opened,
  };

  /** How the conversation reaches the panel. */
  private chatView(): ChatView {
    return {
      added: (vm, news) => {
        this.list.add(vm, news);
        this.syncPausedText();
        // A message after a request left for the team: the input's invitation to write what is needed goes (1.0.54).
        this.composer.syncPlaceholder();
        this.syncLatest();
        this.syncEnd();
      },
      removed: (vm) => {
        this.keepFocus(() => this.list.remove(vm));
        this.syncEnd();
      },
      changed: (vm) => {
        this.keepFocus(() => this.list.update(vm));
        this.syncLatest();
        this.syncEnd();
      },
      showChat: () => this.renderChat(),
      inChat: () => this.nav.view === "chat",
      place: () => this.nav.moves,
      refreshHistory: () => {
        if (this.nav.view === "history") void showHistory(this.screen, this.chat);
      },
      busy: () => this.composer.syncSendButton(),
      follow: (itself) => this.list.follow(itself),
      atEnd: () => this.built && !this.list.away,
      earlier: (n) => this.built && this.list.earlier(n),
      restore: (text) => this.composer.restore(text),
      sendDraft: () => this.composer.sendDraft(),
      putBack: (text) => this.composer.putBack(text),
      announce: (text, after) => this.announce(text, after),
      banner: (text) => this.showBanner(text),
      syncHandoff: () => this.syncHandoff(),
      asks: (id) => this.tabs?.asks(id),
      modeChanged: () => {
        if (!this.built) return;
        // What is said of it is there at once, also where nothing else changes its height (1.0.59).
        this.list.gone();
        this.composer.syncPlaceholder();
        this.composer.syncNotice();
        this.syncHandoff();
        this.composer.syncAttach();
        // A person joined while the paused screen was shown: their conversation goes on; nobody handles it any more: the
        // paused view, at once (as the settings last said; read again for the notice).
        this.syncPaused();
      },
      unheld: (continued) => {
        if (!this.built) return;
        this.composer.unhold(continued);
        this.composer.syncAttachButton();
      },
      signIn: () => this.showSignIn(),
      paused: (keep) => this.pausedByServer(keep),
      // Unreadable now: as the settings last said. The view follows what they say.
      readPaused: (read = this.freshSettings()) =>
        read.then(() => {
          this.syncPaused();
          // The paused text with the focus (moved there from the input it replaced) is read as such: not again.
          return this.raw?.paused ? (this.nav.view === "paused" && this.ctx.root.activeElement?.id !== "ga-paused-text" ? this.pausedText() : "") : null;
        }),
      pausedOnScreen: () => this.nav.view === "paused",
      taken: () => {
        if (this.raw?.paused && this.raw.paused === this.assumedPause) this.raw = { ...this.raw, paused: null };
        this.tabs?.adds(this.chat.conversationId);
      },
      ackNeeded: () => this.built && this.ack.needed(),
      ackGiven: (version, days) => this.built && this.ack.given(version, days),
      ackVersion: () => this.ackVersion(),
      askAck: (details, then) => {
        if (!this.built) return;
        this.afterAck = then ?? null;
        this.ack.require(details);
        this.announce(this.env.t.privacyAckRequired);
      },
      unread: (text) => this.addUnread(text),
      filesBack: (files, text, off) => this.composer.filesBack(files, text, off),
      free: (m, files) => this.composer.free(m, files),
      cleared: (focus) => {
        this.afterAck = null;
        this.syncHandoff();
        this.composer.filesOff = false;
        // A picture of that conversation shown large goes with it.
        if (this.built) closeImage(this.panel);
        this.composer.clearPending();
        if (this.nav.view === "chat") this.renderChat();
        this.composer.syncSendButton();
        if (focus && this.nav.view === "chat") this.composer.focus();
      },
    };
  }

  private identify(p: UserTokenProvider | null) {
    // Signing out, or in after a session in use (also after a refused token): start from a clean slate. Otherwise
    // the session decides (see Client.setTokenProvider): the same user keeps what they had.
    if (this.client.setTokenProvider(p)) {
      // An answer still waited for is stopped, as who asked it: nobody sees it here any more.
      void this.chat.stop();
      this.newVisitor(false);
    }
    // Signed-in users only: signing in opens the chat, signing out shows the sign-in screen.
    if (this.built && this.client.signInOnly) void this.checkAccess();
    // A request for a person kept for this identity can be followed now.
    if (p) this.watchHandoff();
  }

  /** Someone else uses the widget now: nothing of the previous visitor is shown or followed. `asking`: a question asked meanwhile goes on, into a new conversation. */
  private newVisitor(asking: boolean) {
    this.stopWatching();
    this.setUnread(0);
    this.note.clear();
    this.chat.human.clearNote();
    this.chat.forget();
    // The previous visitor's choice of language went with their other data (Client.own): the language follows.
    this.choice = null;
    if (this.raw && this.lang !== this.language()) void this.relang(true);
    if (this.built && !asking) {
      // An acknowledgement given on this page and not kept by the browser was the previous visitor's;
      // the next one reads the notice at once (a kept one went with the previous identity, see Client).
      this.ack.mem = this.searchAck.mem = "";
      this.afterAck = null;
      this.ack.render();
      this.searchAck.render();
      // Signed-in visitors may read more of the knowledge.
      this.help.reset();
      this.chat.reset(false); // a call from the page: focus stays where it is
      // An article or list the previous visitor could read must not stay on screen.
      if (this.nav.view === "article" || this.nav.view === "help") this.showHome();
    }
  }

  /** False when the assistant is for signed-in users only and the page identifies nobody (then nothing is requested). */
  private async allowed(): Promise<boolean> {
    if (!this.client.signInOnly) return true;
    try {
      return await this.client.canStart();
    } catch {
      return true; // another failure (network…) shows where the request is made
    }
  }

  /** The sign-in screen while the page identifies nobody, else the view it was hiding. False: not (yet) allowed. */
  private async checkAccess(atOpen = false): Promise<boolean> {
    const seq = ++this.accessSeq;
    const ok = await this.allowed();
    if (seq !== this.accessSeq) return false;
    if (!ok) this.showSignIn(atOpen);
    else if (this.nav.view === "signin") {
      // Focus on the screen's button moves into the view.
      const focused = this.body.contains(this.ctx.root.activeElement);
      if (tabsOn(this.env)) this.showHome();
      else this.renderChat();
      if (focused) this.focusView();
    }
    return ok;
  }

  /** The settings, read once (and again when needed); `fresh`: read again now, from the server. */
  private ready(fresh = false): Promise<void> {
    // Read again now, beside the settings in use: those stay until it succeeds, so nothing waits on a slow read.
    if (fresh) return this.settings(true);
    this.configPromise ??= this.settings(false).catch((err) => {
      this.configPromise = null;
      throw err;
    });
    return this.configPromise;
  }

  /** The settings read again now, beside those in use; not waited for longer than a notice waits, and never rejects. */
  private freshSettings(): Promise<unknown> {
    return Promise.race([this.ready(true).catch(() => {}), new Promise((r) => setTimeout(r, SETTINGS_WAIT_MS))]);
  }

  /** Reads the settings and applies them. */
  private settings(fresh: boolean): Promise<void> {
    return this.client
      .config(fresh)
      .then(async (cfg) => {
        this.raw = cfg;
        this.settingsAt = Date.now();
        this.env.cfg = localized(cfg, this.lang);
        // The config says how answers are written now, until the next answer says otherwise.
        delete this.env.answers;
        // The widget's storage setting (session or local) applies from here: the conversation is read again.
        this.chat.reread();
        // Its texts and the session in the language for the visitor (the settings may now decide it), in the
        // assistant's form of address; a form changed since the panel was drawn shows at once.
        const form = this.form;
        await this.relang(this.built && form !== this.addressed());
        if (this.built) this.applyConfig();
      });
  }

  // ---------------------------------------------------------------- open / close
  private open() {
    if (!this.built) this.build();
    if (this.opened) return;
    const { chat, nav } = this;
    const auto = this.autoOpen;
    this.autoOpen = false;
    // The chat follows the replies from here (and shows them): no badge, nor a reply in the tab's title.
    this.stopWatching();
    this.setUnread(0);
    if (!document.hidden) this.note.clear();
    // Desktop opens from the visitor take focus into the view (see focusView).
    const desktop = !this.ctx.options.inline && !auto && !this.mediaFull?.matches && !this.mediaCoarse?.matches;
    this.opened = true;
    this.teamClock();
    chat.human.look(!document.hidden);
    // The host page may have changed its colours since the last time.
    this.applyTheme();
    this.panel.classList.add("ga-open");
    this.panel.setAttribute("aria-hidden", "false");
    // Full screen, the panel follows the visible part of the page; not part of the page, it folds what it must for the
    // message box to stay in it.
    const full = () => !this.ctx.options.inline && !!this.mediaFull?.matches;
    const room = this.ctx.options.inline ? null : watchRoom(this.panel, () => this.body, full);
    // A new height: folded or not, then the footer's row measured, in the same frame (no frame with the old minimum).
    const unfit = fitViewport(this.panel, () => this.body, full, () => {
      room?.check();
      this.composer.measureRow();
    });
    this.unfit = () => {
      unfit();
      room?.stop();
    };
    this.syncLauncher();
    this.pushHistory();
    this.ctx.emit("open");
    // Paused: the settings are read again at an open a minute later (they are cached for a minute), so a resume shows the chat.
    // With operator hours (1.0.49): also once the team's opening or closing time they say has passed, and a minute later
    // (whether someone of the team is online changes at any time; the settings are cached for a minute).
    const team = this.raw?.handoff?.availability;
    if (
      ((this.raw?.paused || team) && Date.now() - this.settingsAt > 60e3) ||
      Date.parse((team?.open ? team.closesAt : team?.opensAt) ?? "") <= this.client.now()
    )
      this.configPromise = null;
    // A conversation on screen from before: out of sight until it is known whether to ask first (the settings may be
    // read again, which takes a moment), so nothing of one the visitor closed shows meanwhile (1.0.50).
    const seq = this.decide(!this.resumed && !this.ctx.options.inline && (!!chat.conversationId || chat.messages.length > 0));
    this.ready()
      .then(async () => {
        // Opened again with a conversation on this device (1.0.50), first: one the visitor closed is asked about, with
        // nothing of it on screen or read from the server, also for the paused screen (theme.resumeConversation).
        const asked = await this.resumeGate(desktop, seq);
        // Closed or opened again meanwhile: that decides.
        if (asked === null) return;
        this.decided(seq);
        // The message box was out of reach for the focus a desktop open gives it: given now if the focus is still on the
        // launcher or nowhere, not if the visitor went elsewhere (or the widget was taken off the page meanwhile).
        if (!asked && desktop && this.panel.isConnected && this.focusLost()) this.focusView();
        // Paused: the stored conversation is read first. A person may handle it (it goes on, shown now), and it is
        // followed meanwhile, so a person taking it over replaces the paused screen with it.
        if (this.pausedNow() && chat.conversationId && !chat.messages.length) await chat.load(chat.conversationId, () => !this.pausedNow() && nav.view === "chat");
        // Paused: nothing can be asked (the screen says so and links where to get help); focus moves on.
        if (this.pausedNow()) {
          this.showPaused(true);
          return this.focusIfIdle(desktop);
        }
        // Resumed since: back to the chat, the focus in it (the paused text it had is gone).
        if (nav.view === "paused") {
          this.renderChat();
          this.focusIfIdle(desktop);
        }
        // Signed-in users only: the sign-in screen hides the input, so focus moves on.
        if (this.client.signInOnly && !(await this.checkAccess(true))) return this.focusIfIdle(desktop);
        if (asked) return;
        if (tabsOn(this.env) && nav.view === "chat" && !chat.messages.length && !chat.running) {
          // Help center tabs: open on Home, with the last conversation ready to continue. If the
          // visitor goes somewhere else meanwhile, they stay there (and see it, if they went to the chat).
          const moves = nav.moves;
          if (chat.conversationId) await chat.load(chat.conversationId, () => nav.moves !== moves && nav.view === "chat");
          if (nav.moves === moves && nav.view === "chat") {
            // An answer still being written (e.g. after a reload) is shown where it is written.
            if (chat.running) this.renderChat();
            else {
              this.showHome();
              // Home hides the input: focus moves on, unless the visitor already went elsewhere.
              this.focusIfIdle(desktop);
            }
          }
        } else if (chat.conversationId && chat.messages.length === 0) {
          // With the tabs, the visitor may be in Help or Messages: restore the conversation without leaving them.
          await chat.load(chat.conversationId, () => !tabsOn(this.env) || nav.view === "chat");
        }
        else if (!chat.messages.length && nav.view === "chat") this.renderChat();
        // On screen from before: what another tab added while the chat was closed.
        else void chat.catchUp();
      })
      .catch((err) => {
        this.decided(seq);
        this.showBanner(errorText(this.env.t, err));
      });
    // Inline and automatic opens never take focus from the page. On touch screens, focusing the
    // input would pop the keyboard over the greeting: the close button takes focus instead.
    if (this.ctx.options.inline || auto) return;
    if (desktop) requestAnimationFrame(() => this.focusView());
    else requestAnimationFrame(() => this.closeBtn.focus({ preventScroll: true }));
  }

  /** The element with the focus inside the widget; null when none, or when the one that had it is gone. */
  private rootActive(): Element | null {
    try {
      return this.ctx.root.activeElement;
    } catch {
      return null;
    }
  }

  /** Nothing has the focus, or the launcher has it (inside the widget: what it holds; else the page's). */
  private focusLost(): boolean {
    const inside = this.rootActive();
    if (inside) return inside === this.ctx.launcher;
    const page = document.activeElement;
    return !page || page === document.body;
  }

  /** After a view without the input replaced the chat at open: focus moves on, unless the visitor went elsewhere. */
  private focusIfIdle(desktop: boolean) {
    const active = this.ctx.root.activeElement;
    if (desktop && this.opened && (!active || active === this.composer.input || active === this.ctx.launcher)) this.focusView();
  }

  /**
   * Focus on a desktop open: the input if shown, else the paused screen's text (read first, before its links), the view's
   * search box or first control, else the close button. `view`: the view itself, so no on-screen keyboard opens.
   */
  private focusView(view?: boolean) {
    const el = view
      ? this.body
      : this.composer.footer.hidden
        ? (this.body.querySelector<HTMLElement>("#ga-paused-text") ??
          this.body.querySelector<HTMLElement>(".ga-search-input") ??
          this.body.querySelector<HTMLElement>("button:not([hidden]),a[href],input,textarea") ??
          this.closeBtn)
        : this.composer.input;
    el.focus({ preventScroll: true });
  }

  private close() {
    if (!this.opened || this.ctx.options.inline) return;
    this.opened = false;
    clearTimeout(this.teamTimer);
    this.resumed = false;
    this.gateSeq++;
    this.decided();
    this.markActive(true);
    this.chat.human.look(false);
    this.composer.stopVoice();
    this.closeMenu(false);
    // A picture open in the chat closes with it: reopened, the chat shows the conversation.
    this.panel.querySelector(".ga-viewer")?.remove();
    this.panel.classList.remove("ga-open");
    this.panel.setAttribute("aria-hidden", "true");
    this.unfit?.();
    this.unfit = null;
    this.syncLauncher();
    this.popHistory();
    this.ctx.emit("close");
    const active = this.ctx.root.activeElement as HTMLElement | null;
    if (active && (this.panel.contains(active) || active === this.ctx.launcher)) {
      // Keyboard: back to the launcher. Pointer: no focus ring left on the launcher.
      if (this.pointerInput) active.blur();
      else this.ctx.launcher?.focus({ preventScroll: true });
    }
    // After the focus moved: the card's button had it.
    this.dropKeepCard();
  }

  /** The question at the close goes, and a Yes still waiting for the server with it (askKeep). */
  private dropKeepCard() {
    this.keepCard?.remove();
    this.keepCard = null;
  }

  /**
   * A person is waited for (also a request still on its way) or answers in the conversation on screen. Not a request left
   * while nobody could answer (1.0.56): nobody is waited for then.
   */
  private helped(): boolean {
    const { human } = this.chat;
    return human.mode === "human" || human.requesting > 0 || (human.pending && !human.left);
  }

  /** A request for a person is open in this tab's conversation, also one left or on its way, or a person answers. */
  private personHere(): boolean {
    const { human, conversationId } = this.chat;
    return human.mode === "human" || human.pending || human.requesting > 0 || (!!conversationId && human.note()?.c === conversationId);
  }

  /** The question removed with the banners of a view the visitor left: a Yes still waiting writes nothing. */
  private keepCardGone() {
    if (!this.keepCard?.isConnected) this.keepCard = null;
  }

  /** Full screen: a history entry, so the phone's Back button closes the chat instead of leaving the page. */
  private pushHistory() {
    if (this.ctx.options.inline || !this.mediaFull?.matches || this.historyMark) return;
    const state: unknown = history.state;
    if (state !== null && typeof state !== "object") return; // a router's own value: leave it alone
    const mark = `${Date.now()}`;
    try {
      history.pushState({ ...(state as Record<string, unknown> | null), [HISTORY_KEY]: mark }, "");
      this.historyMark = mark;
    } catch {
      /* history not available (sandboxed frame) */
    }
  }

  /** After a close from the UI: drop the entry, if it is still the current one. */
  private popHistory() {
    const mark = this.historyMark;
    this.historyMark = null;
    if (mark && (history.state as Record<string, unknown> | null)?.[HISTORY_KEY] === mark) history.back();
  }

  private readonly onDark = () => this.applyTheme();
  private readonly onFull = () => this.syncLauncher();
  /** A hidden page does not look at the chat (see Human.look). */
  private readonly onVisibility = () => {
    if (!this.opened) return;
    if (!document.hidden) {
      this.note.clear();
      void this.chat.catchUp();
    }
    this.chat.human.look(!document.hidden);
    // Back on the page: the start screen's team row read again at once; hidden, it is not read.
    this.teamClock(true);
    // The page hidden or left with the chat open (another page of the site): the visitor was here until now.
    if (document.hidden) this.markActive(false);
  };
  /** The privacy notice acknowledged (or the record dropped) in another tab: the block follows; so do offers answered there. */
  private readonly onStorage = (e: StorageEvent) => {
    if (e.key === this.client.key("offers")) this.chat.human.answersKept();
    // Gone from this device in another tab, or someone else's now: the way back to it goes too.
    if (e.key === null || ["hidden", "kept", "who"].some((k) => e.key === this.client.key(k))) this.syncPrevious();
    // This tab's conversation deleted from this device, or kept no more, in another tab: its id has ended, so nothing of it
    // stays here either. Another conversation kept instead ends nothing: this one goes on.
    if (e.key === this.client.key("kept") && !e.newValue && e.oldValue?.includes(`"${this.client.get("anon")}"`)) this.dropHere();
    const id = this.chat.conversationId;
    if (e.key === this.client.key("hidden") && id && !this.client.listed(id)) this.dropHere(false);
    if (e.key !== this.client.key("privacyAck")) return;
    this.ack.render();
    this.searchAck.render();
    // A search held for it here goes on (1.0.55).
    this.help.resume();
  };

  /**
   * The conversation on screen went from this device in another tab: it goes here too, with its words not sent, what
   * follows it and, where it had its own (`id`), this tab's visitor id and session. Not while a person is asked for or
   * answers here (1.0.56): the server ends no id then, and the reply comes to this tab.
   */
  private dropHere(id = true) {
    if (id && this.personHere()) return;
    if (id) this.client.dropIdentity();
    if (this.built) this.composer.discard();
    this.newChat();
  }

  /**
   * Back from the browser's back/forward cache: what another tab deleted from this device meanwhile goes here too. So
   * does what this page holds when the tab's id or identity changed while it was away (No, Delete conversation, a new
   * conversation or a sign-in on another page of the site in this tab): its conversation, words not sent and session in
   * memory go; the tab's own stay as they are.
   */
  private readonly onPageShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    const id = this.chat.conversationId;
    if (this.heldId !== "-" && this.heldId !== this.idNow()) {
      this.client.reread();
      this.dropHere(false);
    } else if (this.heldKept && !this.client.holdsKept()) this.dropHere();
    else if (id && !this.client.listed(id)) this.dropHere(false);
    this.syncPrevious();
  };
  private readonly onPageHide = () => {
    this.heldKept = this.client.holdsKept();
    this.heldId = this.idNow();
  };
  /** This tab's anonymous id and identity tag, as stored now. */
  private idNow(): string {
    return `${this.client.get("anon") ?? ""} ${this.client.get("who") ?? ""}`;
  }

  /** The start screen's way back (views/home.ts), gone once it leads nowhere it may. */
  private syncPrevious() {
    const back = this.built ? this.body.querySelector<HTMLElement>(".ga-previous") : null;
    if (!back || this.home.previous()) return;
    const had = this.ctx.root.activeElement === back;
    back.remove();
    if (had) this.composer.focus();
  }

  /**
   * The version of the privacy notice the visitor acknowledged here, while the widget asks for one, else null: the one
   * given in the Help tab first (it may be newer than the settings read at load), also before the chat was built.
   */
  private ackVersion(): string | null {
    if (this.built) return this.searchAck.acknowledged() ?? this.ack.acknowledged();
    const n = configNotice(this.env, this.asked() ?? this.env.lang);
    return n && keptNotice(this.client.get("privacyAck"), n) ? n.version : null;
  }

  private readonly onPopState = () => {
    if (!this.historyMark || (history.state as Record<string, unknown> | null)?.[HISTORY_KEY] === this.historyMark) return;
    this.historyMark = null; // the entry is already gone
    this.leave(true);
  };

  private syncLauncher() {
    const full = !this.ctx.options.inline && !!this.mediaFull?.matches;
    if (this.built) {
      // A modal dialog only while it covers the page.
      if (full) this.panel.setAttribute("aria-modal", "true");
      else this.panel.removeAttribute("aria-modal");
    }
    const l = this.ctx.launcher;
    if (!l) return;
    // Also sets aria-expanded and the button's name (which never changes).
    renderLauncher(l, resolveLook(this.ctx.options, this.env.cfg?.theme), this.opened, CLOSE_ICON);
    // Replies from a person not seen yet: a badge on the launcher.
    if (this.unread && !this.opened) l.appendChild(h("span", { class: "ga-badge", "aria-hidden": "true", text: this.unread > 9 ? "9+" : String(this.unread) }));
    if (this.unread && !this.opened) l.setAttribute("aria-describedby", "ga-unread");
    else l.removeAttribute("aria-describedby");
    // Full screen: the panel has its own close button.
    l.style.display = this.opened && full ? "none" : "";
  }

  // ---------------------------------------------------------------- replies from a person, panel closed
  /** Replies from a person the visitor has not seen (the panel was closed). */
  private unread = 0;
  /** Following the conversation before the panel is built (a request for a person open on an earlier page). */
  private watching: AbortController | null = null;

  /** The badge, kept for the next pages too. */
  private setUnread(n: number) {
    if (n === this.unread) return;
    this.unread = n;
    this.chat.human.keep({ u: n || undefined });
    if (n) {
      setStyle(this.ctx.root, "unread", UNREAD_STYLES);
      if (!this.ctx.root.getElementById("ga-unread")) this.ctx.root.appendChild(h("div", { class: "ga-unread-sr", id: "ga-unread", "aria-live": "polite" }));
    }
    this.syncLauncher();
  }

  /** A person wrote, or nobody joined in time (`text`): a badge while the panel is closed, read out by screen readers. */
  private addUnread(text = this.env.t.personUnread) {
    if (this.opened || this.ctx.options.inline) return;
    this.setUnread(this.unread + 1);
    const live = this.ctx.root.getElementById("ga-unread");
    if (!live) return;
    live.textContent = "";
    setTimeout(() => (live.textContent = text), 50);
  }

  /** A request for a person kept from an earlier page: their replies are followed until the panel opens. */
  private watchHandoff() {
    const { chat } = this;
    const note = chat.human.note();
    if (!note || this.built || this.watching) return;
    // Another conversation (or none) is the current one now: the request is not this visitor's to follow.
    if (note.c !== chat.conversationId) return chat.human.clearNote();
    const abort = (this.watching = new AbortController());
    const seen = new Set<string>();
    let shown = false;
    void this.ready()
      .then(() => {
        // Paused with the chat hidden (loader.ts): the button stays for the visitor's request, so the replies can be read.
        if (this.ctx.launcher) this.ctx.launcher.hidden = false;
        // Not before the page says who the visitor is, where the request needs it (identify() may come later).
        if (this.client.awaitsIdentity) return void (this.watching === abort && (this.watching = null));
        return this.client.followConversation(
          note.c,
          (e) => {
            // A message or a change: the request is active (kept for another day).
            chat.human.keep({}, true);
            if (e.type === "message.created" && e.data.message.author && !seen.has(e.data.message.id)) {
              seen.add(e.data.message.id);
              this.addUnread();
              this.note.add();
            }
            // Closed by the team, at its limit or by the visitor (1.0.47): nothing more to wait for. At its limit, the busy
            // text waits in the chat: a badge, like a reply.
            else if (e.type === "conversation.updated" && ["resolved", "expired", "cancelled"].includes(e.data.conversation.handoffEnded ?? "")) {
              if (e.data.conversation.handoffEnded === "expired") this.addUnread(handoffTexts(this.env)?.busy);
              chat.human.clearNote();
              abort.abort();
            }
          },
          abort.signal,
          note.e ?? null,
          (e) => {
            chat.human.keep({ e });
            // The badge once the stream is open: its session says the request is this visitor's (another
            // visitor's is dropped first, see onIdentity). The stream retries its session after errors.
            if (!shown) this.setUnread(this.unread + (note.u ?? 0));
            shown = true;
          },
        );
      })
      .catch((err: unknown) => {
        // Nothing shown. The server says the conversation is gone or not this visitor's: it is not followed on the next pages.
        if (notTheirs(err) && chat.human.note()?.c === note.c) chat.human.clearNote();
      });
  }

  private stopWatching() {
    this.watching?.abort();
    this.watching = null;
  }

  // ---------------------------------------------------------------- DOM construction
  private build() {
    this.built = true;
    const { ctx, env, nav, chat, client } = this;
    // Answers the other tabs: this conversation is on screen here while the panel is open on the chat with its messages:
    // not while this open decides, nor on Home, History, Help, the paused or sign-in screen, nor held behind the question.
    this.tabs = tabProbe(
      client.key("tabs"),
      () => (this.opened && !this.deciding && nav.view === "chat" && chat.messages.length > 0 && !chat.isHeld ? chat.conversationId : null),
      (id) => chat.human.heard(id),
      // Side by side with this one; hidden, it reads once it is shown (onVisibility).
      () => document.hidden || void chat.catchUp(),
    );
    // First, so the theme's sheets override its defaults. Constructed stylesheets also work under a strict CSP.
    setStyle(ctx.root, "base", STYLES, true);

    const title = (this.titleText = h("h2", { text: "" }));
    this.subtitle = h("p", { class: "ga-subtitle", hidden: true });
    // Read out when the chat opens: an AI assistant. Every AI answer carries the visible tag (EU AI Act, art. 50); with
    // the AI notice off, the name in the header too, before the first answer (syncSubtitle).
    this.aiDesc = h("span", { class: "ga-sr", id: "ga-ai" });
    this.titleSub = h("div", { class: "ga-title-sub" }, this.subtitle);
    this.avatar = h("div", { class: "ga-avatar" });
    this.backBtn = h("button", { class: "ga-icon-btn", type: "button", html: I.back, hidden: true, "data-role": "back" });
    // A headset: a lone figure reads as a personal area or a sign-in on many sites.
    this.handoffBtn = h("button", { class: "ga-icon-btn", type: "button", html: I.headset, hidden: true });
    // "More" menu: new conversation, history and the language, so the title keeps its room.
    const item = (html: string, hidden?: boolean) => h("button", { class: "ga-menu-item", type: "button", role: "menuitem", tabindex: "-1", html, hidden }, h("span"));
    this.newBtn = item(I.compose);
    this.historyBtn = item(I.history);
    this.keepBtn = h(
      "button",
      // Named by its first line only: the line under it is its description (else read twice).
      { class: "ga-menu-item", type: "button", role: "menuitem", tabindex: "-1", html: I.keep, hidden: true, "aria-labelledby": "ga-keep-text", "aria-describedby": "ga-keep-hint" },
      h("span", { class: "ga-menu-text" }, h("span", { id: "ga-keep-text" }), h("span", { class: "ga-menu-hint", id: "ga-keep-hint" })),
    );
    this.langGroup = h("div", { class: "ga-menu-group", role: "group", hidden: true });
    this.downloadBtn = item(I.download, true);
    this.clearBtn = item(I.trash, true);
    this.privacyItem = h("div");
    this.menu = h("div", { class: "ga-menu", role: "menu", id: "ga-menu", hidden: true }, this.newBtn, this.historyBtn, this.downloadBtn, this.keepBtn, this.clearBtn, this.privacyItem, this.langGroup);
    this.menuBtn = h("button", { class: "ga-icon-btn", type: "button", html: I.more, "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "ga-menu" });
    this.expandBtn = h("button", { class: "ga-icon-btn ga-expand", type: "button", html: I.expand });
    const closeBtn = (this.closeBtn = h("button", { class: "ga-icon-btn", type: "button", html: I.close }));
    closeBtn.dataset.role = "close";

    const body = (this.body = h("div", { class: "ga-body", role: "log", "aria-live": "off", tabindex: "-1" }));
    // While the newest content is below the fold: a small round button to it (1.0.54); smooth unless the visitor asks
    // for less motion (the body's scroll-behavior). A keyboard user goes on in the input, as the button leaves.
    this.toLatest = h("button", { class: "ga-to-latest", type: "button", hidden: true });
    this.toLatest.addEventListener("click", () => {
      const keyboard = this.toLatest.matches(":focus-visible");
      this.list.toNewest();
      if (keyboard && !this.composer.footer.hidden) this.composer.input.focus({ preventScroll: true });
    });
    body.addEventListener("scroll", () => this.syncLatest(), { passive: true });
    // What is below the fold changes with content added (a view drawn, an answer written), a picture loaded, a new size.
    new MutationObserver(() => this.syncLatest()).observe(body, { childList: true, subtree: true, characterData: true });
    body.addEventListener("load", () => this.syncLatest(), true);
    if (typeof ResizeObserver === "function") new ResizeObserver(() => this.syncLatest()).observe(body);
    this.bannerSlot = h("div", { class: "ga-banner-slot" });
    // Not read out as it changes: the minutes go on; the request and its end are read out when they happen. Under them,
    // what the visitor can do meanwhile (not while paused).
    this.waitText = h("span", { class: "ga-wait-text" });
    this.waitMore = h("span", { class: "ga-wait-more" });
    this.cancelBtn = h("button", { class: "ga-link-btn", type: "button" });
    this.waitBar = h(
      "div",
      { class: "ga-wait", hidden: true },
      h("span", { class: "ga-wait-dot", "aria-hidden": "true" }),
      h("span", { class: "ga-wait-body" }, this.waitText, this.waitMore),
      this.cancelBtn,
    );
    // Acknowledged: the input box takes over, and the question that waited for it is sent.
    this.ack = new PrivacyAck(env, client, () => this.asked(), () => {
      const then = this.afterAck;
      this.afterAck = null;
      if (this.nav.view !== "chat") return;
      this.composer.input.focus();
      // After the click that acknowledged has finished (the block hidden, the acknowledgement kept).
      if (then) setTimeout(then);
    });
    // Given in the Help tab: the search it held back goes on. Its button goes with the notice: the focus moves to the
    // search box, or after a tap or a click to the view, so no on-screen keyboard opens over the results.
    this.searchAck = new PrivacyAck(env, client, () => this.asked(), () => {
      if (this.nav.view !== "help") return;
      void this.help.show();
      this.focusView(this.pointerInput);
    });
    const composer = (this.composer = new Composer({
      env,
      nav,
      chat,
      ack: this.ack,
      locale: () => this.asked(),
      banner: (text) => this.showBanner(text),
      clearBanner: () => this.clearBanner(),
      labels: () => this.applyLabels(),
      isOpen: () => this.opened || !!ctx.options.inline,
      chooseFirst: () => {
        if (!this.body.querySelector(".ga-resume")) return false;
        const t = this.env.t;
        // Guidance, not an error.
        this.showBanner(t.resumeFirst.replace("{continue}", t.resumeContinue).replace("{new}", t.newChat), true);
        return true;
      },
    }));
    this.live = h("div", { class: "ga-sr", "aria-live": "polite", "aria-atomic": "true" });
    const tabBtn = (icon: string) => h("button", { class: "ga-tab", type: "button", html: icon }, h("span"));
    this.tabBtns = { home: tabBtn(I.home), messages: tabBtn(I.chat), help: tabBtn(I.help) };
    this.tabBar = h("nav", { class: "ga-tabs", hidden: true }, this.tabBtns.home, this.tabBtns.messages, this.tabBtns.help);

    this.panel = h(
      "div",
      { class: "ga-panel", role: "dialog", "aria-hidden": "true", "aria-describedby": "ga-ai" },
      h(
        "div",
        { class: "ga-header" },
        this.backBtn,
        h("div", { class: "ga-title" }, this.avatar, h("div", { class: "ga-title-box" }, (this.titleArea = h("div", { class: "ga-title-text" }, title, this.titleSub, this.aiDesc)))),
        this.handoffBtn,
        h("div", { class: "ga-menu-wrap" }, this.menuBtn, this.menu),
        this.expandBtn,
        closeBtn,
      ),
      body,
      h("div", { class: "ga-latest-wrap" }, this.toLatest),
      this.waitBar,
      this.bannerSlot,
      composer.footer,
      this.tabBar,
      this.live,
    );
    // A name cut by CSS (title, subtitle, a person's name under a reply) is shown whole on hover; nothing more is read
    // out. The assistant's name under an answer is never cut: whole or not shown (styles/messages.ts). No title when whole:
    // an empty one would hide the tag's (syncSubtitle), set around the name.
    this.panel.addEventListener("pointerover", (ev) => {
      const e = ev.target as HTMLElement;
      if (!e.matches("h2,.ga-subtitle,.ga-meta-person b")) return;
      if (e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight) e.title = e.textContent!;
      else e.removeAttribute("title");
    });
    // What has the focus in the panel; none once the visitor moves it out (what had it is still there, see showPaused).
    // Checked once the change is over: Chromium tells the removal of what had it as a focusout too.
    this.panel.addEventListener("focusin", (e) => (this.lastFocus = e.target as HTMLElement));
    this.panel.addEventListener("focusout", (e) => {
      const t = e.target as HTMLElement;
      if (!this.panel.contains(e.relatedTarget as Node | null)) queueMicrotask(() => t.isConnected && this.lastFocus === t && (this.lastFocus = null));
    });
    ctx.root.appendChild(this.panel);
    if (ctx.options.inline) {
      // Part of the page: no dialog semantics, no close or expand.
      this.panel.classList.add("ga-inline");
      this.panel.setAttribute("role", "region");
      closeBtn.hidden = true;
      this.expandBtn.hidden = true;
    }

    // The views
    const screen = (this.screen = {
      env,
      nav,
      client,
      body,
      chrome: () => this.chrome(),
      banner: (text) => this.showBanner(text),
      ask: (text, yes, run, back) => this.askFirst(text, yes, run, back),
      newChat: () => this.leave(false),
      announce: (text) => this.announce(text),
      ackVersion: () => this.ackVersion(),
      searchAck: this.searchAck,
    });
    const help = (this.help = new HelpView(screen));
    const home = (this.home = {
      env,
      chat,
      apiBase: ctx.options.apiBase,
      showChat: () => this.showChat(),
      search: (q) => help.open(q),
      // Only while History would list it, on an empty chat; one with a person asked for also with History off (1.0.58).
      previous: () => {
        const id = this.previous;
        return id && (env.cfg?.features.history || client.previousAsked) && !chat.conversationId && !chat.isHeld && client.listed(id) ? id : null;
      },
      openPrevious: (id) => {
        // Checked again now: gone from this device meanwhile (here, in History, in another tab), or someone else's.
        const still = this.home.previous() === id;
        // One with a person asked for: until it is open or gone, so a load that fails can be tried again.
        if (!still || !client.previousAsked) this.previous = null;
        if (still) void chat.load(id);
        else this.syncPrevious();
      },
      askPerson: () => void this.requestHandoff(),
      personAsked: () => chat.human.open,
    });
    this.list = new MessageView(body, {
      env,
      nav,
      chat,
      client,
      ctx,
      announce: (text) => this.announce(text),
      banner: (text) => this.showBanner(text),
      openArticle: (id) => void help.article(id, "chat"),
      start: () => welcome(home),
      links: () => linkList(env),
      focusInput: () => composer.focus(),
      answer: (vm, yes, team) => void this.answerOffer(vm, yes, team),
    });

    // events
    // Pointer or keyboard: decides where focus goes when the panel closes.
    ctx.root.addEventListener(
      "pointerdown",
      (e) => {
        this.pointerInput = true;
        this.touchInput = (e as PointerEvent).pointerType !== "mouse";
      },
      true,
    );
    ctx.root.addEventListener("keydown", () => (this.pointerInput = this.touchInput = false), true);
    window.addEventListener("popstate", this.onPopState);
    window.addEventListener("storage", this.onStorage);
    window.addEventListener("pageshow", this.onPageShow);
    window.addEventListener("pagehide", this.onPageHide);
    document.addEventListener("visibilitychange", this.onVisibility);
    closeBtn.addEventListener("click", () => this.leave(true));
    this.newBtn.addEventListener("click", () => {
      this.closeMenu(false);
      this.leave(false);
    });
    this.historyBtn.addEventListener("click", () => {
      this.closeMenu(false);
      void showHistory(screen, chat);
    });
    this.keepBtn.addEventListener("click", () => {
      this.closeMenu(true);
      void this.keepChat();
    });
    this.downloadBtn.addEventListener("click", () => {
      this.closeMenu(true);
      this.downloadChat();
    });
    this.clearBtn.addEventListener("click", () => {
      this.closeMenu(false);
      this.confirmClear();
    });
    this.privacyItem.addEventListener("click", () => this.closeMenu(true));
    this.menuBtn.addEventListener("click", () => (this.menu.hidden ? this.openMenu() : this.closeMenu(true)));
    this.menuBtn.addEventListener("keydown", (e) => {
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && this.menu.hidden) {
        e.preventDefault();
        this.openMenu(e.key === "ArrowUp");
      }
    });
    this.menu.addEventListener("keydown", (e) => this.menuKey(e));
    this.menu.addEventListener("focusout", (e) => {
      if (!this.menu.contains(e.relatedTarget as Node | null) && e.relatedTarget !== this.menuBtn) this.closeMenu(false);
    });
    ctx.root.addEventListener("pointerdown", (e) => {
      if (!this.menu.hidden && !e.composedPath().some((n) => n === this.menu || n === this.menuBtn)) this.closeMenu(false);
    });
    this.handoffBtn.addEventListener("click", () => void this.requestHandoff());
    this.cancelBtn.addEventListener("click", () => void this.cancelHandoff());
    this.backBtn.addEventListener("click", () => this.back());
    for (const [tab, b] of Object.entries(this.tabBtns)) b.addEventListener("click", () => this.showTab(tab as Tab));
    this.expandBtn.addEventListener("click", () => {
      this.expanded = !this.expanded;
      this.panel.classList.toggle("ga-expanded", this.expanded);
      this.applyLabels();
    });
    composer.dropZone(this.panel);
    this.panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !ctx.options.inline) {
        e.stopPropagation();
        this.leave(true);
      } else if (e.key === "Tab" && this.mediaFull?.matches && !ctx.options.inline) this.trapFocus(e);
    });
    this.mediaDark?.addEventListener?.("change", this.onDark);
    this.mediaFull?.addEventListener?.("change", this.onFull);

    this.applyConfig();
    this.renderChat();
  }

  // ---------------------------------------------------------------- "more" menu (menu button pattern)
  /**
   * The menu's item to keep the conversation on screen on this device, or to stop keeping it (1.0.49): with a
   * conversation in the chat, on widgets that offer it (see Client.keepDays).
   */
  private syncKeep() {
    const t = this.env.t;
    const id = this.chat.conversationId;
    const days = this.client.keepDays;
    const until = id && days ? this.client.keptUntil(id) : null;
    // Offered once the server said this tab's id owns the conversation alone.
    this.keepBtn.hidden = !id || !days || this.nav.view !== "chat" || (!until && !this.client.isSole(id));
    this.clearBtn.hidden = !id || this.nav.view !== "chat";
    // Download: once the conversation on screen has words to put in the file.
    this.downloadBtn.hidden = this.nav.view !== "chat" || !this.chat.messages.some((m) => m.role !== "notice" && !m.error && !!(m.content.trim() || m.images?.length));
    const [text, hint] = this.keepBtn.querySelectorAll<HTMLElement>(".ga-menu-text > span");
    text!.textContent = until ? t.keepStop : days === 1 ? t.keepForOne : t.keepFor.replace("{n}", String(days));
    hint!.textContent = until ? t.keptUntil.replace("{date}", this.untilText(until)) : t.keepHint;
  }

  /** Keeps the conversation on this device, or stops keeping it; a notice says what that means, the server's keeping too. */
  private async keepChat() {
    const { client } = this;
    const id = this.chat.conversationId;
    if (!id) return;
    const t = this.env.t;
    let said: string;
    let kept = false;
    if (client.keptUntil(id) !== null) {
      client.asked(id); // chosen: not asked at the close
      // The conversation goes on in this tab, under another id (Client.stopKeeping).
      void client.stopKeeping(id).catch(() => {});
      // Gone from this device only: the server's own keeping is said here, where it could be taken for a deletion.
      said = `${t.unkept} ${t.keepServer}`;
    } else {
      // The server closes this tab's id to it first (Client.keep); one kept on this device.
      const replaces = client.replacesKept(id);
      client.asked(id); // chosen: not asked at the close, also while the server answers
      // Written only while the visitor is still on it when the server answers, and no request for a person began meanwhile
      // (also one still on its way, or one that failed or ended since).
      const was = this.helped();
      const began = this.chat.human.began;
      const current = () => this.chat.conversationId === id && this.helped() === was && this.chat.human.began === began;
      const until = await client.keep(id, current);
      if (!current()) return;
      if (until === null) return void (this.syncKeep(), this.showBanner(t.errorTryAgain)); // or storage full or blocked meanwhile
      said = t.kept.replace("{date}", this.untilText(until, true)) + (replaces ? ` ${this.replacesText()}` : "");
      kept = true;
    }
    this.syncKeep();
    // Short (XC-17): the date in figures, and the way back as a button in the notice itself.
    this.showBanner(said, true, kept ? [{ label: t.cancel, run: () => void this.keepChat() }] : []);
  }

  /** That keeping this conversation replaces the one kept before on this device: the site's text, else the built-in one. */
  private replacesText(): string {
    return this.env.cfg?.theme?.keepAskReplaces?.trim() || this.env.t.keepAskReplaces;
  }

  /**
   * When keeping ends, in the visitor's language and time zone: the day and the time, the year when it is not this one;
   * `short`: the date in figures («28/12, 21:05»), else with the weekday and the month in words.
   */
  private untilText(ms: number, short = false): string {
    const d = new Date(ms);
    const year = d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined;
    return d.toLocaleString(
      this.env.lang,
      short ? { day: "numeric", month: "numeric", year, hour: "numeric", minute: "2-digit" } : { weekday: "long", day: "numeric", month: "long", year, hour: "numeric", minute: "2-digit" },
    );
  }

  private menuItems(): HTMLButtonElement[] {
    return [...this.menu.querySelectorAll<HTMLButtonElement>("[role=menuitem],[role=menuitemradio]")].filter((b) => !b.hidden);
  }

  /**
   * The languages in the menu, by their own names, with two or more offered (shared.ts offeredLanguages); none
   * otherwise, so switching never mixes languages. Drawn again only when the list changes (the focus stays on an item).
   */
  private syncLanguages() {
    const offer = this.offered();
    const many = offer.length > 1;
    const group = this.langGroup;
    const items = () => [...group.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")];
    if ((many ? offer.join() : "") !== items().map((b) => b.lang).join()) {
      group.replaceChildren(
        ...(many
          ? [
              h("div", { class: "ga-menu-label", "aria-hidden": "true" }),
              ...offer.map((l) => {
                const b = h("button", { class: "ga-menu-item", type: "button", role: "menuitemradio", tabindex: "-1", lang: l, html: I.selected }, h("span"));
                b.addEventListener("click", () => this.pick(l));
                return b;
              }),
            ]
          : []),
      );
    }
    group.hidden = !many;
    group.setAttribute("aria-label", this.env.t.language);
    const head = group.firstElementChild;
    if (head) head.textContent = this.env.t.language;
    for (const b of items()) {
      b.setAttribute("aria-checked", String(b.lang === this.lang));
      b.lastElementChild!.textContent = this.raw?.languages?.[b.lang]?.name ?? b.lang;
    }
  }

  private openMenu(last = false) {
    // Kept or not may have changed in another tab; keeping waits for the server's count.
    this.syncKeep();
    const id = this.chat.conversationId;
    if (id && this.client.keepDays && !this.client.isSole(id) && this.client.keptUntil(id) === null)
      void this.client.soleConversation(id).then(() => this.built && this.syncKeep());
    const items = this.menuItems();
    if (!items.length) return;
    this.menu.hidden = false;
    this.fitMenu();
    // Again when the window changes size (rotated, zoomed, resized) while it is open.
    window.addEventListener("resize", this.fitMenu);
    this.menuBtn.setAttribute("aria-expanded", "true");
    this.syncLatest();
    items[last ? items.length - 1 : 0]!.focus();
  }

  /** Within the panel: what does not fit under the header scrolls (the panel cuts off what overflows it). */
  private fitMenu = () => {
    if (this.menu.hidden) return;
    this.menu.style.maxHeight = "";
    const room = (this.panel.getBoundingClientRect().bottom - this.menu.getBoundingClientRect().top) / zoomOf(this.panel) - 8;
    this.menu.style.maxHeight = room > 0 ? `${room}px` : "";
  };

  private closeMenu(focusButton: boolean) {
    if (!this.built || this.menu.hidden) return;
    window.removeEventListener("resize", this.fitMenu);
    this.menu.hidden = true;
    this.menuBtn.setAttribute("aria-expanded", "false");
    this.syncLatest();
    if (focusButton) this.menuBtn.focus();
  }

  /** Arrow keys, Home and End move between items; Escape closes; Tab leaves the menu. */
  private menuKey(e: KeyboardEvent) {
    const items = this.menuItems();
    const at = items.indexOf(this.ctx.root.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // closes the menu, not the panel
      this.closeMenu(true);
    } else if (e.key === "Tab") this.closeMenu(false);
  }

  private trapFocus(e: KeyboardEvent) {
    const focusables = [...this.panel.querySelectorAll<HTMLElement>("button:not([disabled]):not([hidden]),textarea,input:not([type=file]),a[href]")].filter(
      (el) => el.offsetParent !== null,
    );
    if (!focusables.length) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const active = this.ctx.root.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ---------------------------------------------------------------- settings, theme, labels
  private applyConfig() {
    const { env } = this;
    const cfg = env.cfg;
    const o = this.ctx.options;
    const position = o.position ?? cfg?.theme.position ?? "bottom-right";
    this.panel.classList.toggle("ga-left", position === "bottom-left");
    this.drawAvatar();
    this.syncLauncher();
    this.composer.configure();
    this.panel.lang = env.lang;
    // The language asked for decides the direction, even when its texts fall back to another language;
    // when neither the embed nor the page names one, the page's own direction.
    const asked = (this.asked() ?? env.lang).toLowerCase().split(/[-_]/)[0] ?? "";
    const page = document.documentElement;
    this.panel.dir = RTL.has(env.lang) || RTL.has(asked) || (!o.locale && !page.lang && page.dir.toLowerCase() === "rtl") ? "rtl" : "ltr";
    this.applyTheme();
    this.applyLabels();
    this.chrome();
    this.readingAids();
  }

  /**
   * Larger text and answers read aloud (access.ts, 1.0.55): their file is fetched beside this one once the settings offer
   * one of them, and started again after each change of settings or language (it names its parts in the language in use).
   */
  private readingAids() {
    const cfg = this.env.cfg;
    if (!cfg) return;
    const o = this.ctx.options;
    // Not saved: offered with the institutional style in use (the embed's data-preset, else the saved style).
    const institutional = presetName(o.preset ?? cfg.theme.preset) === "institutional";
    const on = { largerText: cfg.features.largerText ?? institutional, readAloud: cfg.features.readAloud ?? institutional };
    if (!on.largerText && !on.readAloud && !this.aids) return;
    this.aids ??=
      window.__mAiAAccess
        ? Promise.resolve()
        : new Promise<void>((done) => {
            const s = h("script", { src: `${HOME ?? `${o.apiBase}/widget/`}${__ACCESS_FILE__}`, crossorigin: "anonymous", nonce: o.nonce });
            s.onload = s.onerror = () => done();
            document.head.appendChild(s);
          });
    void this.aids.then(() => window.__mAiAAccess?.start(this.ctx.root, this.env, this.client, on));
  }

  /**
   * The header's picture: its own image (`headerIconUrl`, 1.0.49) when set, else the button's (`look`). An image that
   * cannot be loaded leaves the next one: the button's image, then its built-in icon on the coloured tile. While a person
   * answers (1.0.59) a person's icon on that tile, whatever the picture: it may be the assistant's face or a mascot, and
   * nothing says which, so none stands beside a person's name.
   */
  private drawAvatar(look = resolveLook(this.ctx.options, this.env.cfg?.theme), header = this.env.cfg?.theme.headerIconUrl) {
    const { who } = this;
    const own = who ? null : themeImage(header, this.ctx.options.apiBase, "ga-look-img", 34, () => this.drawAvatar(look, null));
    const image = !!own || (!who && safeImageUrl(look.iconUrl, look.apiBase) !== null);
    this.avatar.classList.toggle("ga-avatar-img", image);
    this.avatar.classList.toggle("ga-avatar-own", !!own);
    // An image that cannot be loaded: the built-in icon on the coloured tile instead.
    const builtIn = () => {
      this.avatar.classList.remove("ga-avatar-img");
      this.avatar.replaceChildren(lookIcon({ icon: look.icon }, 18));
    };
    this.avatar.replaceChildren(own ?? (who ? h("span", { class: "ga-look-icon", html: I.person }) : lookIcon(look, image ? 28 : 18, builtIn)));
  }

  private applyTheme() {
    const state = resolveTheme(this.ctx.options, this.env.cfg?.theme, Boolean(this.mediaDark?.matches), DEFAULT_ACCENT);
    this.panel.classList.toggle("ga-dark", state.dark);
    // Before the settings arrive (a click right after the page loads), the loader's theme in the site's colours stays:
    // written now, the defaults would show for a frame (a flash of blue before the site's green).
    if (!this.env.cfg) return void (this.env.vars ??= resolveVariants(state));
    const before = this.env.vars;
    const v = (this.env.vars = applyTheme(this.ctx.root, state));
    // Pictures drawn in the site's colour follow a new one.
    retint(this.ctx.root);
    // Variants that change what is drawn (not only how): draw the view again.
    if (before && (before.feedback !== v.feedback || before.meta !== v.meta || before.sections !== v.sections)) this.redraw();
  }

  /** Draws the chat or Home again, e.g. after the theme's variants changed. */
  private redraw() {
    if (this.nav.view === "chat") this.renderChat();
    else if (this.nav.view === "home") this.showHome();
  }

  private applyLabels() {
    const { env } = this;
    const t = env.t;
    this.panel.setAttribute("aria-label", env.cfg?.assistant.name ?? t.poweredBy);
    this.aiDesc.textContent = t.aiAssistant;
    this.aiDesc.lang = env.aiLang;
    label(this.backBtn, t.back);
    this.historyBtn.lastElementChild!.textContent = t.history;
    this.newBtn.lastElementChild!.textContent = t.newChat;
    this.clearBtn.lastElementChild!.textContent = t.clearChat;
    this.downloadBtn.lastElementChild!.textContent = t.download;
    const privacy = webUrl(env.cfg?.theme.privacyUrl);
    this.privacyItem.replaceChildren(privacy ? link(t, privacy, "plain", { class: "ga-menu-item", role: "menuitem", tabindex: "-1", html: I.info }, t.privacy) : "");
    this.syncLanguages();
    label(this.menuBtn, t.moreActions);
    this.syncHandoff();
    label(this.expandBtn, this.expanded ? t.collapse : t.expand);
    this.expandBtn.innerHTML = this.expanded ? I.collapse : I.expand;
    label(this.closeBtn, t.closeChat);
    this.composer.labels();
    this.tabBar.setAttribute("aria-label", t.tabsLabel);
    this.tabBtns.home.lastElementChild!.textContent = t.tabHome;
    this.tabBtns.messages.lastElementChild!.textContent = t.tabMessages;
    this.tabBtns.help.lastElementChild!.textContent = t.tabHelp;
    this.syncLauncher();
  }

  /**
   * While the panel is open on a visible page with operator hours and nothing asked (1.0.55): the settings read again at
   * the next whole minute (`now`: at once), whatever the view, so the start screen's row and the person button follow who
   * is online and their times and days stay right; midnight and the hours' opening and closing fall on a whole minute in
   * any time zone. Closed, hidden or asked: nothing is read.
   */
  private teamClock(now = false) {
    clearTimeout(this.teamTimer);
    const { human } = this.chat;
    const shown = () => this.opened && !document.hidden && !human.open && !!availability(this.env);
    if (shown()) this.teamTimer = setTimeout(() => void (shown() && this.freshSettings().then(() => this.syncHandoff())), now ? 0 : 60500 - (this.client.now() % 60e3));
  }

  /** The focus of a control that goes: on to the input, or on touch screens (a keyboard would open) and without one to the conversation. */
  private moveOn() {
    (this.mediaCoarse?.matches || this.composer.footer.hidden ? this.body : this.composer.input).focus({ preventScroll: true });
  }

  /** Handoff button, header title and subtitle: waiting for a person, a person answering, or the configured subtitle. */
  private syncHandoff() {
    if (!this.built) return;
    const { human } = this.chat;
    // A person answers, or one is waited for: nothing asked about keeping (leave). A request left or ended, also in
    // another tab: the card says so from now on.
    if (this.keepCard && !human.requesting) this.helped() ? this.dropKeepCard() : this.keepLine();
    const requested = human.open;
    // Asked for: in the request's language (1.0.54), as the strip and the header.
    const [t, l] = requested ? this.env.in(human.lang) : [this.env.t, this.env.lang];
    this.handoffBtn.lang = l;
    // With operator hours (1.0.49): a dot on the button says whether someone answers now, its name says when (the text).
    const team = requested ? null : availability(this.env);
    const name = this.env.cfg?.handoff?.label || t.talkToHuman;
    label(this.handoffBtn, requested ? t.handoffRequested : team?.lang === l ? `${name}. ${team!.text}` : name);
    if (team) this.handoffBtn.dataset.open = String(team.open);
    else delete this.handoffBtn.dataset.open;
    if (requested) {
      this.handoffBtn.setAttribute("aria-disabled", "true");
      this.failed?.remove();
    } else this.handoffBtn.removeAttribute("aria-disabled");
    // The start screen's row says the same (1.0.55), from the settings last read.
    syncTeamRows(this.body, this.env, requested);
    this.teamClock();
    this.syncSubtitle();
    this.syncWait();
    this.composer.syncPlaceholder();
    // Of the conversation read to its end, the end stays in view beside the strip that came.
    this.list.resized();
    this.syncEnd();
  }

  /**
   * While a request for a person waits (1.0.47; servers that say since when): the minutes waited, by the server's time
   * (the same in every tab and after a reload), and the cancel button; in the conversation's views only.
   */
  private syncWait() {
    const since = this.waitShown();
    const { human } = this.chat;
    // In the request's language (1.0.54), as its notice: the settings' cancel text says the server can cancel one.
    const [t, l] = this.env.in(human.lang);
    const cancel = handoffTexts(this.env) && t.cancelRequest;
    if (since === null) {
      clearInterval(this.waitTick);
      this.waitTick = 0;
      const had = !this.waitBar.hidden && this.ctx.root.activeElement === this.cancelBtn;
      this.waitBar.hidden = true;
      if (had) this.moveOn();
      return;
    }
    const minutes = Math.max(0, Math.floor((this.client.now() - since) / 60_000));
    // Outside operator hours (1.0.49): when the team is back, not the minutes waited. While nothing limits the wait (1.0.54):
    // the request is left for the team, nobody is waited for: one line (its notice says the team answers here once someone
    // is there), and outside the hours when the team is back.
    const { left } = human;
    const text = left ? human.leftText(t) : minutes ? t.handoffWaitingFor.replace("{n}", new Intl.NumberFormat(l).format(minutes)) : t.handoffWaiting;
    Object.assign(this.waitBar, { lang: l, dir: RTL.has(l) ? "rtl" : "ltr" });
    if (this.waitText.textContent !== text) this.waitText.textContent = text;
    // When someone is back where the request went, by its own hours and in its language (1.0.56): the server's line; no
    // other one's, and not once that time has passed with the chat open. For a request left only with an opening known: its
    // notice says the rest.
    const back = this.env.cfg?.handoff?.returns?.find((r) => r.teams.includes(human.team ?? null) && (r.at ? Date.parse(r.at) > this.client.now() : !left));
    const more = back?.texts[l] || (left ? "" : t.handoffMeanwhile);
    this.waitMore.textContent = more;
    this.waitMore.hidden = !more || this.nav.view === "paused";
    this.cancelBtn.hidden = !cancel;
    if (cancel && this.cancelBtn.textContent !== cancel) this.cancelBtn.textContent = cancel;
    this.waitBar.hidden = false;
    this.waitTick ||= setInterval(() => this.syncWait(), 10_000);
  }

  /**
   * The visitor cancels their waiting request (1.0.47). The button keeps the focus while it is sent (a disabled one would
   * lose it), so the focus moves on to the input when the strip goes.
   */
  private async cancelHandoff() {
    const b = this.cancelBtn;
    if (b.getAttribute("aria-disabled")) return;
    b.setAttribute("aria-disabled", "true");
    try {
      await this.chat.human.cancel();
    } catch (err) {
      if (!this.chat.ackRefused(err)) this.showBanner(errorText(this.env.t, err));
    } finally {
      b.removeAttribute("aria-disabled");
      this.syncHandoff();
    }
  }

  /**
   * Since when the visitor waits (ms, the server's time), while the strip above the input says it; else null. Not after
   * they left a contact (1.0.54): the team gets back to them there, so the line of thanks is the one state shown.
   */
  private waitShown(): number | null {
    const { human } = this.chat;
    const v = this.nav.view;
    return human.pending && human.mode !== "human" && !human.contactGiven && (v === "chat" || v === "paused") ? human.waitingSince : null;
  }

  /**
   * The header's title, the line under it and the handoff button. While a person answers (1.0.59) the title is that
   * person, with a line that says so where there is room, and the button, of no use then, leaves its room to the name.
   */
  private syncSubtitle() {
    const { env } = this;
    const { human } = this.chat;
    // A request's status in its language (1.0.54), as the strip.
    const [t, l] = env.in(human.lang);
    const v = this.nav.view;
    const main = v === "chat" || v === "home" || v === "signin" || v === "paused";
    // Nothing of a conversation the open may ask about (decide), as nothing of one held behind the question.
    const person = !this.veiled && human.mode === "human";
    const who = (main && person && human.agentName) || "";
    // Waiting: said once, by the strip where it shows. Short enough for the header on a phone with large text, in every
    // language (1.0.54).
    const status = main && !this.veiled && human.pending && !person && this.waitShown() === null ? (human.left ? t.handoffRequested : t.handoffWaiting) : "";
    const theme = env.cfg?.theme;
    const own = (main && theme?.subtitle?.trim()) || "";
    // The AI notice off (theme.aiNotice, 1.0.56): the AI tag in view at the assistant's name, wherever the header has that
    // name (drawn by styles/panel.ts), but not while a person answers; its meaning on hover, as on the answers' tag. What
    // is read out is that meaning (aiDesc), with the tag as without it.
    const name = this.titleText;
    const area = this.titleArea;
    name.textContent = this.heading;
    name.lang = who ? l : env.lang;
    const noticeOff = main && theme?.aiNotice === "off";
    const tag = noticeOff && human.mode !== "human";
    if (tag) name.dataset.ai = env.t.aiTag;
    else delete name.dataset.ai;
    area.title = tag ? env.t.aiAssistant : "";
    // In a right-to-left chat the name is written in its own direction, and so the gap after its tag.
    name.dir = this.panel.dir === "rtl" ? "auto" : "";
    // A name of more than one line in a narrow header: with the tag it is a step smaller, so it stays as whole as without.
    name.classList.toggle("ga-long", this.heading.length > 24);
    const sub = this.subtitle;
    const asked = !!(who || status);
    sub.lang = asked ? l : env.lang;
    sub.textContent = who ? t.personTeam : status || own;
    sub.hidden = this.titleSub.hidden = !sub.textContent;
    const offered = (v === "chat" || v === "home") && !!env.cfg?.handoff?.enabled;
    // The header is as high as without a person or a status: the assistant's name and the line it has then hold the room,
    // not seen, as wide as beside the button.
    area.nextSibling?.remove();
    area.classList.toggle("ga-by", !!who);
    if (area.classList.toggle("ga-asked", asked)) {
      const idle = name.cloneNode(true) as HTMLElement;
      if (noticeOff) idle.dataset.ai = env.t.aiTag;
      area.after(h("div", { class: `ga-title-text ga-idle${who && offered ? " ga-beside" : ""}`, "aria-hidden": "true" }, idle, own && h("div", { class: "ga-title-sub" }, h("p", { class: "ga-subtitle", text: own }))));
    }
    if (who) {
      // The name alone is seen, the whole sentence read. A last word of a letter or two stays with the one before it.
      const [before, after = ""] = t.handoffWith.split("{name}");
      name.replaceChildren(h("span", { class: "ga-sr", text: before }), who.trim().replace(/\s(?=\S{1,2}$)/, "\u00a0"), h("span", { class: "ga-sr", text: after }));
    }
    if (!who !== !this.who) {
      this.who = who;
      this.drawAvatar();
    }
    const b = this.handoffBtn;
    const had = person && !b.hidden && this.ctx.root.activeElement === b;
    b.hidden = !offered || person;
    if (had) this.moveOn();
  }

  // ---------------------------------------------------------------- views
  /** Header buttons, title, composer and tab bar for the current view. */
  /**
   * The button to the newest content: in the conversation, while what is below the fold is more than a line, not over
   * the open menu, nor where the conversation is lower than the button with its margin (54 px, styles/panel.ts): it
   * would lie under the header, and show through a transparent one behind Close. The shadow at the bottom of the body: in
   * every view, while anything is below the fold.
   */
  private syncLatest() {
    if (this.latestFrame || !this.toLatest) return;
    this.latestFrame = requestAnimationFrame(() => {
      this.latestFrame = 0;
      if (!this.toLatest.isConnected) return; // removed from the page meanwhile
      const b = this.body;
      // On its way to the end by itself, it counts as there (1.0.59): the button would flash over what just came.
      const below = b.scrollHeight - Math.max(b.scrollTop, this.list.goal) - b.clientHeight;
      this.panel.classList.toggle("ga-below", below > 2);
      // New messages while the visitor reads further up (1.0.58): how many, in words. Else the arrow alone, named.
      const n = this.list.unread;
      const show = this.nav.view === "chat" && this.chat.messages.length > 0 && (below > 80 || n > 0) && b.clientHeight >= 54 && this.menu.hidden;
      const { t } = this.env;
      const said = n ? (n > 1 ? t.newMessages.replace("{n}", `${n}`) : t.newMessage) : "";
      if (show && (this.toLatest.textContent !== said || !this.toLatest.firstChild)) {
        this.toLatest.innerHTML = I.toLatest;
        this.toLatest.prepend(said);
        this.toLatest.classList.toggle("ga-new", !!n);
      }
      if (show && !n) label(this.toLatest, t.toLatest);
      else for (const a of ["aria-label", "title"]) this.toLatest.removeAttribute(a);
      // Leaving with the focus on it: the focus goes on to the conversation, not to the page.
      if (!show && !this.toLatest.hidden && this.ctx.root.activeElement === this.toLatest) b.focus({ preventScroll: true });
      this.toLatest.hidden = !show;
    });
  }

  private chrome() {
    if (!this.built) return;
    const { env, nav, help } = this;
    const tabs = tabsOn(env);
    const v = nav.view;
    const st = help.st;
    const inCollection = help.inCollection();
    // The sign-in screen offers nothing but signing in; the paused screen, nothing to ask.
    const gate = v === "signin" || v === "paused";
    // Shown again: its text (put back while it was hidden) is sized now.
    if (this.composer.footer.hidden && v === "chat") {
      this.composer.footer.hidden = false;
      this.composer.fit();
    } else this.composer.footer.hidden = v !== "chat";
    this.syncLatest();
    this.tabBar.hidden = !tabs || gate || v === "chat" || v === "article";
    this.tabBtns.messages.hidden = !env.cfg?.features.history;
    for (const [tab, b] of Object.entries(this.tabBtns)) {
      if (tab === nav.tab && !this.tabBar.hidden) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    this.backBtn.hidden = gate || (tabs ? !(v === "chat" || v === "article" || (v === "help" && (!!st.q || inCollection))) : v === "chat");
    // With tabs, Messages has its own "new conversation" button.
    this.newBtn.hidden = gate || (tabs && v !== "chat");
    this.historyBtn.hidden = gate || !env.cfg?.features.history || tabs;
    this.syncKeep();
    // History and Help: no request for a person there (Help's articles too), and no wider panel in their lists (unless
    // it is wider: its way back, also while it has the focus), so their titles have the room.
    const list = v === "history" || v === "help";
    if (!this.ctx.options.inline) this.expandBtn.hidden = list && !this.expanded && this.ctx.root.activeElement !== this.expandBtn;
    this.menuBtn.hidden = !this.menuItems().length;
    if (this.menuBtn.hidden) this.closeMenu(false);
    const t = env.t;
    // History, help and articles have their own titles; the chat and Home show the assistant's name.
    this.heading =
      v === "history"
        ? tabs
          ? t.tabMessages
          : t.history
        : v === "help"
          ? inCollection
            ? st.collection!.name
            : t.tabHelp
          : v === "article"
            ? (st.collection?.name ?? t.tabHelp)
            : (env.cfg?.assistant.name ?? "");
    this.syncSubtitle();
    this.syncWait();
    this.composer.syncAttach();
    // A banner belongs to the view it was shown in.
    if (nav.moves !== this.bannerMoves) this.bannerSlot.replaceChildren();
    this.keepCardGone();
  }

  private back() {
    const { help, nav } = this;
    if (!tabsOn(this.env)) return this.showChat();
    if (nav.view === "help") return help.back();
    if (nav.view === "article") return void (help.from === "chat" ? this.showChat() : help.show());
    this.showTab(nav.tab);
  }

  private showTab(tab: Tab) {
    const { help } = this;
    if (tab === "help" && this.nav.view === "help") help.st = { ...help.st, collection: null, q: "" };
    this.nav.tab = tab;
    if (tab === "home") this.showHome();
    else if (tab === "messages") void showHistory(this.screen, this.chat);
    else void help.show();
  }

  /** Instead of the chat while the page identifies nobody; `atOpen`: the opening of the panel already tells. */
  private showSignIn(atOpen = false) {
    if (!this.built) return;
    const was = this.nav.view;
    const active = this.ctx.root.activeElement;
    this.nav.view = "signin";
    // The screen says why: an error banner about it would repeat it.
    this.clearBanner();
    this.body.replaceChildren(signInScreen(this.env));
    this.body.scrollTop = 0;
    this.chrome();
    // Focus on something now hidden or gone (e.g. the input) moves to the screen, not back to the page.
    if (active && this.panel.contains(active) && (!active.isConnected || active.closest("[hidden]")))
      (this.body.querySelector<HTMLElement>(".ga-signin-btn") ?? this.body.querySelector<HTMLElement>(".ga-signin-text"))?.focus({ preventScroll: true });
    if (!atOpen && was !== "signin" && this.opened) this.announce(signInText(this.env));
  }

  /**
   * Paused for this visitor: the settings say so (or the server refused a question), unless a person handles the
   * conversation (that goes on). A request for a person still in the queue (also after a person handed the conversation
   * back) is followed meanwhile: nothing can be asked of the assistant, and a person taking it over brings the chat back.
   */
  private pausedNow(): boolean {
    return !!this.raw?.paused && this.chat.human.mode !== "human";
  }

  /** After the settings were read again, or a person joined or left: the paused view while nothing can be asked of the assistant, else the chat. */
  private syncPaused() {
    if (!this.built) return;
    if (this.nav.view === "paused" && !this.pausedNow()) {
      // Focus in the paused view moves to the input, where a refused question waits; on touch screens to the
      // conversation, so no keyboard opens.
      const a = this.ctx.root.activeElement;
      const had = !!a && a !== this.body && this.body.contains(a);
      this.renderChat();
      if (had) (this.mediaCoarse?.matches ? this.body : this.composer.input).focus({ preventScroll: true });
    }
    // Read out with the notice of what changed (a person left or closed the request, see readPaused).
    else if (this.nav.view === "chat" && this.pausedNow()) this.showPaused(true);
  }

  /**
   * The server refused something because the widget is paused: the paused screen, or a banner while a person handles
   * the conversation; `keep`: an answer the pause stopped stays, with the pause's notice under it (the message view
   * draws it).
   */
  private pausedByServer(keep?: boolean) {
    // The server says so before the settings do (they are cached for a minute): kept until they are read again, or
    // until the server takes a question again.
    if (this.raw && !this.raw.paused) this.raw = { ...this.raw, paused: (this.assumedPause = { mode: "notice" }) };
    this.settingsAt = Date.now();
    // Read out as the paused screen is.
    if (keep) {
      if (this.opened) this.announce(this.env.t.paused);
    }
    else if (this.pausedNow()) this.showPaused();
    // A person handles the conversation: it stays, with the reason above the input.
    else this.showBanner(this.env.t.paused);
  }

  /**
   * The paused text in the input's place: while a request for a person waits, that it stays in the queue and a person
   * can still reply here (the usual text says to try again later).
   */
  private pausedText(): string {
    const { t } = this.env;
    const { human } = this.chat;
    return human.pending && human.mode !== "human" ? t.handoffReleasedPaused : t.paused;
  }

  /** The paused text kept true as messages are added (a notice that the request ended); not read out again. */
  private syncPausedText() {
    if (this.nav.view !== "paused") return;
    const p = this.body.querySelector(":scope > .ga-paused-under #ga-paused-text");
    const text = this.pausedText();
    if (p && p.textContent !== text) p.textContent = text;
  }

  /**
   * Instead of the chat while the widget is paused; `quiet`: something else already tells (the opening of the panel, a
   * hand-back's notice). A conversation stays readable: the paused text, notice and links take the input's place,
   * under it.
   */
  private showPaused(quiet = false) {
    if (!this.built) return;
    const was = this.nav.view;
    const active = this.ctx.root.activeElement;
    const b = this.body;
    this.nav.view = "paused";
    // The screen says why: an error banner about it would repeat it.
    this.clearBanner();
    let under: HTMLElement | null = null;
    const said = this.chat.messages.length ? this.pausedText() : this.env.t.paused;
    if (this.chat.messages.length) {
      this.list.render();
      under = b.appendChild(pausedScreen(this.env, true, true, said));
    } else b.replaceChildren(pausedScreen(this.env));
    this.chrome();
    // From the top, or with the start of what replaces the input in view (the browser stops at the end).
    b.scrollTop = under ? topIn(b, under) - 12 : 0;
    // Focus on something now hidden or gone (e.g. the input) moves to the screen, not back to the page; so does focus the
    // page got when what had it in the panel was removed (e.g. the approval card after a decision).
    const fell = !active && this.lastFocus && !this.lastFocus.isConnected;
    if (fell || (active && this.panel.contains(active) && (!active.isConnected || active.closest("[hidden]"))))
      b.querySelector<HTMLElement>("#ga-paused-text")?.focus({ preventScroll: true });
    if (!quiet && was !== "paused" && this.opened) this.announce(said);
  }

  private showHome() {
    this.nav.view = "home";
    this.nav.tab = "home";
    this.body.replaceChildren(welcome(this.home, true));
    this.body.scrollTop = 0;
    this.chrome();
  }

  /** The conversation, or the start screen when it is empty. */
  private renderChat() {
    this.nav.view = "chat";
    this.chrome();
    // Held behind the question whether to continue (1.0.50): the question, until the visitor chooses.
    if (this.chat.isHeld) this.drawResume(false);
    else this.list.render();
    this.syncEnd(true);
  }

  /**
   * «Nuova conversazione» under a conversation that is over (1.0.55, views/end.ts): not while an answer is written or
   * waited for, a person handles it or was asked for, or this open decides whether to ask first; at the time an answer
   * left alone counts as over, looked at again then. Under the notice that the team closed the request it comes into view with it
   * (1.0.59), for who is at the end; `drawn`: the conversation was drawn anew, at its end at once.
   */
  private syncEnd(drawn?: boolean) {
    clearTimeout(this.endTimer);
    if (!this.built) return;
    const { chat, body } = this;
    const { human } = chat;
    const row = body.querySelector(":scope > .ga-end");
    const busy = this.nav.view !== "chat" || this.deciding || chat.isHeld || !!chat.running || chat.sendWaiting || human.open;
    const now = Date.now();
    const last = chat.messages[chat.messages.length - 1];
    const key = last?.status === "complete" ? `${last.id}|${last.createdAt}` : "";
    // An answer this open found (a tab restored, a conversation kept): from the visitor's last activity before it.
    if (key !== this.endSince[0]) this.endSince = [key, key && this.restored ? Math.min(now, this.restored) : now];
    if (key || chat.running) this.restored = 0;
    const at = overAt(chat.messages, busy, this.endSince[1]);
    // Looked at again then, never later than IDLE_MS (a timer longer than 2^31 ms would run at once, again and again).
    if (at !== null && at > now) this.endTimer = window.setTimeout(() => this.syncEnd(), lookAgainIn(at, now));
    if (at === null || at > now) return void row?.remove();
    // The label in the language now shown (a switch keeps the conversation on screen).
    const label = row?.querySelector(".ga-end-btn > span");
    if (label) label.textContent = this.env.t.newChat;
    // Last in the conversation, also when something came under it (a notice).
    if (row !== body.lastElementChild) {
      body.appendChild(row ?? endRow(this.env.t, () => this.newChat()));
      if (last!.resolved) this.list.keepEnd(drawn);
    }
  }

  private showChat() {
    this.renderChat();
    this.composer.focus();
  }

  /**
   * The visitor closes the chat (`close`) or starts a new conversation (1.0.55, features.keepAsk). The first time for a
   * conversation with a question and its answer, a card in the panel asks whether to keep it on this device: Yes keeps it
   * (as the menu does), No is Delete conversation (this device only; the server keeps it under the site's rules); either
   * then goes on. While a request left for the team waits (nobody could answer; 1.0.56) it asks too, as the reply comes
   * into this conversation: No then only goes on, and the conversation and the request stay as they are. Never while a
   * person is waited for or answers, once kept, or asked before: closing again
   * without choosing goes on at once. Nor while the open still decides, on the paused screen, or in a widget in the page.
   * Each conversation is kept on its own: asked only once the server says this tab's id owns it alone (a moment; pressed
   * again meanwhile, it goes on). A tab or browser closed asks nothing: the storage setting decides.
   */
  private leave(close: boolean) {
    const { chat, client } = this;
    const id = chat.conversationId;
    const go = (back = true) => (close ? this.close() : this.newChat(back));
    const seq = ++this.leaving;
    // Pressed again while the server is asked: goes on, nothing asked.
    if (this.leaveWaits) {
      this.leaveWaits = false;
      return go();
    }
    if (!this.keepAskable(close, id)) return go();
    // Kept only while this tab's id owns the conversation alone, as the server counts (see Client.soleConversation).
    this.leaveWaits = true;
    void client.soleConversation(id).then((one) => {
      if (seq !== this.leaving) return; // moved on meanwhile
      this.leaveWaits = false;
      if (!this.keepAskable(close, id) || chat.conversationId !== id) return go();
      if (!one) {
        client.asked(id); // owned with others: never kept
        return go();
      }
      if (!client.keepAsk(id)) return go();
      this.askKeep(id, close, go);
    });
  }

  /** Whether leaving may ask about keeping conversation `id` now (leave). */
  private keepAskable(close: boolean, id: string | null): id is string {
    const { chat } = this;
    return (
      this.opened &&
      !this.deciding &&
      !(close && this.ctx.options.inline) &&
      this.nav.view !== "paused" &&
      !!id &&
      !chat.isHeld &&
      !this.helped() &&
      // An answer (the assistant's or a person's) means a question before it.
      (chat.human.left || chat.messages.some((v) => v.role === "assistant" && v.status === "complete" && v.content)) &&
      this.client.mayAskKeep(id)
    );
  }

  /** The card of leave(): `go` closes the chat (`close`) or starts the new conversation. */
  private askKeep(id: string, close: boolean, go: (back?: boolean) => void) {
    const { chat, client } = this;
    // Asked from another view (History's or an article's New conversation): the chat first, as drawing it drops the
    // banners of the view left, a card already made with them.
    if (this.nav.view !== "chat") this.renderChat();
    const t = this.env.t;
    const days = client.keepDays;
    const theme = this.env.cfg?.theme;
    const privacy = webUrl(theme?.privacyUrl);
    // The site's own texts in the visitor's language where it set them (theme.keepAsk…); the server's line always.
    const own = (v: string | null | undefined) => v?.trim() || null;
    const question = own(theme?.keepAskQuestion)?.replace("{n}", `${days}`) ?? (days === 1 ? t.keepAskOne : t.keepAsk.replace("{n}", `${days}`));
    const { human } = chat;
    const line = new Text();
    (this.keepLine = () => {
      const { contactGiven } = human;
      // Also while it is not known how another tab's request stands: No deletes nothing then.
      const left = human.left || human.elsewhere;
      line.data = [
        own(theme?.keepAskText) ?? `${t.keepAskWho} ${t.keepAskOwn}`,
        client.replacesKept(id) && this.replacesText(),
        t.keepServer,
        left && t.keepAskLeft,
        left && !contactGiven && t.keepAskTab,
      ]
        .filter(Boolean)
        .join(" ");
    })();
    const yes = h("button", { class: "ga-btn ga-btn-primary", type: "button", text: own(theme?.keepAskYes) ?? t.keepAskYes, "aria-describedby": "ga-keep-d" });
    const no = h("button", { class: "ga-btn", type: "button", text: own(theme?.keepAskNo) ?? t.keepAskNo });
    const card = (this.keepCard = h(
      "div",
      { class: "ga-resume ga-keep-ask", role: "group", tabindex: "-1", "aria-labelledby": "ga-keep-q", "aria-describedby": "ga-keep-d" },
      h(
        "div",
        { class: "ga-keep-text" },
        h("p", { class: "ga-resume-q", id: "ga-keep-q", text: question }),
        h("p", { class: "ga-keep-d", id: "ga-keep-d" }, line, privacy && " ", privacy && link(t, privacy, "inline", {}, t.privacy)),
      ),
      h("div", { class: "ga-confirm-row" }, yes, no),
    ));
    let saving = false;
    // Requests for a person begun so far: No deletes nothing once one began while the card asks (also one that failed or ended).
    const { began } = human;
    yes.addEventListener("click", () => {
      if (saving) return;
      saving = true;
      const { began } = human;
      // Written only while this choice stands when the server answers: the card still asks (not after No, a close, New
      // conversation, a request for a person or another view), about this conversation.
      const current = () => this.keepCard === card && chat.conversationId === id && !this.helped() && human.began === began;
      void client.keep(id, current).then((until) => {
        saving = false;
        if (!current()) return;
        // Owned with others now, or storage full or blocked meanwhile: said, and the card stays under it.
        if (until === null) {
          this.showBanner(t.errorTryAgain);
          this.bannerSlot.append(card);
          this.keepCard = card;
          return void yes.focus({ preventScroll: true });
        }
        this.syncKeep();
        go(); // removes the card, after the focus moved
      });
    });
    no.addEventListener("click", () => {
      // As it is now (1.0.56), whatever the card said when it was drawn: another tab may have asked, or cancelled. The
      // conversation ends in no tab then, as the reply comes into it: it stays here too, with its request on screen.
      // Nothing is kept, and the server ends its id after the same days.
      if (human.elsewhere || (this.personHere() && !human.requesting)) return client.endLater(id), go(false);
      // A person was asked for from here meanwhile, also in vain or still on its way: it stays, on screen after New conversation.
      if (human.began === began && chat.conversationId === id) this.clearChat();
      else client.endLater(id);
      if (close) this.close();
      // A Yes still waiting for the server writes nothing now.
      card.remove();
      this.keepCardGone();
    });
    // A banner belongs to its view (chrome): so does the card, gone when the visitor moves on.
    this.bannerMoves = this.nav.moves;
    this.bannerSlot.replaceChildren(card);
    // The phone's Back that asked: the next Back closes.
    this.pushHistory();
    // The question first (read with its line), not an answer: the buttons follow with Tab.
    card.focus({ preventScroll: true });
  }

  /** `back`: the visitor's own New conversation; from one with a person asked for or answering, the start screen leads back (1.0.58). */
  private newChat(back = false) {
    this.dropKeepCard();
    const { chat, client } = this;
    const id = chat.conversationId ?? chat.heldId;
    const asked = !!id && (chat.isHeld ? this.heldAsked : this.personHere());
    // Pressed again on the empty start: that way back stays.
    if (!back || id || !client.previousAsked) this.previous = back && asked ? `${id} p` : null;
    if (this.chat.running) void this.chat.stop();
    this.nav.view = "chat";
    this.chat.reset();
  }

  /**
   * The conversation goes from this device (1.0.50): no longer kept nor listed in History here, a new one in its place;
   * said to screen readers. The server keeps it (History's own delete removes it there).
   */
  private clearChat() {
    const id = this.chat.conversationId;
    const { gone, ended } = id ? this.client.forget(id) : { gone: true, ended: null };
    // Nothing written for it stays in the box either (the next person at this computer would see it).
    this.composer.discard();
    this.newChat();
    if (!gone) return void this.showBanner(this.env.t.errorTryAgain); // the browser took none of it, not even the id's removal
    this.announce(this.env.t.chatCleared);
    // The server did not end the conversation's id (Client.endIdentity): said, as a copy of it (another tab) may still open
    // it, while the chat is open: after No closed it nobody reads it, and it would come up at the next opening.
    void ended?.then((ok) => ok || !this.opened || this.showBanner(this.env.t.chatClearedHere));
  }

  /**
   * Asked first (XC-20): deleting cannot be undone, so the menu's item asks in a notice above the message box, its two
   * buttons in it; Cancel has the focus, and the conversation stays until the visitor confirms (no dialog over the chat).
   */
  private confirmClear() {
    const t = this.env.t;
    const id = this.chat.conversationId;
    // Only the conversation it asked about: another one opened meanwhile is not deleted by an old notice.
    this.askFirst(t.clearConfirm, t.clearChat, () => this.chat.conversationId === id && this.clearChat());
  }

  /** A question in a notice (Screen.ask): `yes` runs `run`; Cancel, focused, and the notice's close run `back`. */
  private askFirst(text: string, yes: string, run: () => void, back?: () => void) {
    const banner = this.showBanner(text, true, [
      { label: yes, run },
      { label: this.env.t.cancel, run: () => back?.() },
    ]);
    if (back) banner?.lastElementChild?.addEventListener("click", back);
    banner?.querySelectorAll<HTMLButtonElement>(".ga-banner-text button")[1]?.focus();
  }

  /** The visitor's own copy of the conversation on screen, as a text file (1.0.55, chat/transcript.ts); nothing goes to the server. */
  private downloadChat() {
    downloadTranscript(this.env, this.chat.messages, this.ctx.root);
    this.announce(this.env.t.downloaded);
  }

  /**
   * The visitor was here now: the time a conversation left alone is measured from (theme.resumeAfterMinutes, 1.0.50).
   * `closed`: they closed the chat. Otherwise this tab has it open, and keeps that for its next pages only (in
   * sessionStorage), so another tab, or another person after the tab is closed, is asked first. Nothing changes while
   * the question is on screen: a reload or another page asks again, from the same time.
   */
  private markActive(closed = false) {
    if (this.chat.isHeld) return;
    this.client.set("active", String(Date.now()));
    this.client.set("open", closed ? null : "1", "session");
  }

  /**
   * Until this open has decided whether to ask first (resumeGate, 1.0.50): the conversation out of sight (`veil`), its
   * draft too (the words in the box, the files in the tray, what was last read out: the question may put them away for
   * whoever opens the chat next), the message box out of reach, no answer to other tabs, and a question or a request for
   * a person sent meanwhile waits. The open's number.
   */
  private decide(veil: boolean): number {
    if (!this.deciding) this.decision = new Promise((r) => (this.decisionMade = r));
    this.veiled = veil || (this.deciding && this.veiled);
    this.deciding = true;
    if (this.built) this.syncSubtitle();
    if (veil) {
      this.body.style.visibility = "hidden";
      this.composer.footer.style.visibility = "hidden";
      // What was last read out goes too (one about to be read out now still is).
      this.live.textContent = "";
    }
    this.body.setAttribute("aria-busy", "true");
    this.composer.footer.inert = true;
    return ++this.gateSeq;
  }

  /** That open decided, or a close ends it (no number): all back. */
  private decided(seq?: number) {
    if (seq !== undefined && seq !== this.gateSeq) return;
    this.deciding = false;
    this.veiled = false;
    if (this.built) this.syncSubtitle();
    this.body.style.visibility = "";
    this.composer.footer.style.visibility = "";
    this.body.removeAttribute("aria-busy");
    this.composer.footer.inert = false;
    this.decisionMade();
    this.syncEnd();
  }

  /**
   * At an open, with a conversation on this device (1.0.50). Left alone longer than theme.resumeAfterMinutes (30; 0:
   * never), a new one starts, nothing asked. Otherwise, unless this tab had the chat open on its last page or another
   * tab has it open on screen now, theme.resumeConversation decides: `new` (the default since 1.0.54) starts one, the
   * last one in History; `ask` shows the question and nothing of the conversation (also when the page opens the chat,
   * without taking the focus); `continue` shows it as before. Never a new one by itself while a person handles it or a
   * request for one waits. True when the question is on screen; null when the panel was closed or opened again meanwhile.
   */
  private async resumeGate(desktop: boolean, seq: number): Promise<boolean | null> {
    // Closed (or opened again) while the settings were read: the next open decides; nothing set here.
    if (seq !== this.gateSeq || !this.opened) return null;
    const { chat } = this;
    const theme = this.env.cfg?.theme;
    const id = chat.conversationId;
    const at = parseInt(this.client.get("active") ?? "", 10) || 0;
    this.restored = at;
    // This tab had the chat open on its last page, or the visitor chose to keep this conversation on the device (1.0.49,
    // where its notice says that anyone using this browser can open it): shown as before.
    const leftOpen = this.client.get("open", "session") === "1" || (!!id && this.client.keptUntil(id) !== null);
    // Closed while it asked (or after a Continue that failed): asked again, as nothing was chosen.
    if (chat.isHeld) {
      this.resumed = true;
      this.askResume(desktop);
      return true;
    }
    if (!id || chat.running || this.resumed || this.ctx.options.inline) {
      this.resumed = true;
      this.markActive();
      return false;
    }
    this.resumed = true;
    const minutes = theme?.resumeAfterMinutes ?? 30;
    const mode = theme?.resumeConversation ?? "new";
    // Never left for a new one by itself while a person handles it or a request for one waits (it may take hours).
    const human = this.personHere();
    if (!human && minutes > 0 && at > 0 && Date.now() - at > minutes * 60_000) {
      chat.reset(false);
      this.markActive();
      return false;
    }
    if (leftOpen || mode === "continue" || (human && mode === "new")) {
      this.markActive();
      return false;
    }
    // Open on screen in another tab of this browser now: shown here too, as asking protects nothing and a new one would
    // take it from that tab (tab-probe.ts). Out of sight while the other tabs answer (PROBE_MS at most); no answer: as set.
    const elsewhere = (await this.tabs?.shownElsewhere(id)) ?? false;
    if (seq !== this.gateSeq || !this.opened) return null;
    if (elsewhere) {
      this.markActive();
      return false;
    }
    if (mode === "new") {
      this.previous = id;
      chat.reset(false);
      this.markActive();
      return false;
    }
    this.askResume(desktop);
    return true;
  }

  /** A person was asked for or answers in the conversation held: the browser's note of it goes as it is put aside. */
  private heldAsked = false;

  /** "Continue your previous conversation?" over the start screen; nothing of it shows (or is followed) until Continue. */
  private askResume(desktop: boolean) {
    const { chat, nav } = this;
    if (!chat.isHeld) {
      this.heldAsked = this.personHere();
      chat.putAside();
    }
    // The last answer read out stays in the live region's text: it goes too, also one about to be read out.
    clearTimeout(this.announcing);
    this.saying = [];
    this.live.textContent = "";
    nav.view = "chat";
    this.chrome();
    this.drawResume(desktop);
  }

  /** The question over the start screen, for the conversation held; `focus`: on Continue. */
  private drawResume(focus: boolean) {
    const { chat, nav } = this;
    const t = this.env.t;
    const id = chat.heldId;
    const go = h("button", { class: "ga-btn ga-btn-primary", type: "button", text: t.resumeContinue });
    const fresh = h("button", { class: "ga-btn", type: "button", text: t.newChat });
    const card = h(
      "div",
      { class: "ga-resume", role: "group", "aria-labelledby": "ga-resume-q" },
      h("p", { class: "ga-resume-q", id: "ga-resume-q", text: t.resumeQuestion }),
      h("div", { class: "ga-confirm-row" }, go, fresh),
    );
    go.addEventListener("click", () => {
      if (!id || go.getAttribute("aria-busy") === "true") return;
      // Busy while it loads; Send waits too (Composer.submit): the draft comes back on screen before anything is sent.
      go.setAttribute("aria-busy", "true");
      go.setAttribute("aria-disabled", "true");
      // The visitor's own choice now: its answer's idle time starts here, not at the activity before (syncEnd).
      this.restored = 0;
      const loading = chat.load(id, () => nav.view === "chat");
      this.composer.syncSendButton();
      void loading.then(() => {
        this.composer.syncSendButton();
        // Not loaded (offline, a server error: the banner says why): the question again, to try once more.
        if (chat.isHeld) return void (this.opened && nav.view === "chat" && this.drawResume(true));
        this.markActive(!this.opened);
        if (this.opened) this.composer.focus();
      });
    });
    // As the menu's New chat: a conversation kept on this device stays in History (Delete conversation removes it).
    fresh.addEventListener("click", () => {
      card.remove();
      this.newChat(true);
      this.markActive(!this.opened);
    });
    // One start at a time (1.0.54): the greeting, then the question; the lists once the visitor chose.
    this.body.replaceChildren(welcome(this.home, false, true), card);
    this.body.scrollTop = 0;
    // Nothing of the conversation shows until Continue, its draft neither (a shared computer).
    this.composer.hold();
    if (focus) requestAnimationFrame(() => this.opened && card.isConnected && go.focus({ preventScroll: true }));
  }

  private async requestHandoff() {
    // Already asked (or a person is answering): the button stays focusable and says so; while the strip shows, the focus
    // goes to its cancel button (a tap shows where the request is).
    if (this.handoffBtn.getAttribute("aria-disabled") === "true") {
      if (!this.waitBar.hidden && !this.cancelBtn.hidden) this.cancelBtn.focus();
      return;
    }
    const { human } = this.chat;
    await this.ready().catch(() => {});
    // With operator hours (1.0.54): whether someone of the team can answer, read again now (it changes at any time), for
    // what the card offers; not waited for longer than a notice waits.
    if (this.raw?.handoff?.availability) await this.freshSettings();
    // Asked first (1.0.47): the card in the conversation; nothing is sent before Yes.
    if (human.confirming()) {
      if (this.nav.view !== "chat") this.renderChat();
      return human.offer(this.pointerInput);
    }
    this.handoffBtn.setAttribute("aria-disabled", "true");
    try {
      await this.ask(undefined, undefined, this.pointerInput);
    } finally {
      this.syncHandoff();
    }
  }

  /** Asks for a person (`offer`: the card answered Yes; `quiet`: a card shown first draws no outline); a failure shows, unless the visitor waits by now. True when asked. */
  private async ask(offer?: ViewMessage, team?: string | null, quiet?: boolean): Promise<boolean> {
    try {
      return await this.chat.human.request(offer, team, quiet);
    } catch (err) {
      // Paused, and no conversation to ask in yet (the server takes a request in one already started).
      if (errIs(err, "widget_paused")) this.pausedByServer();
      // Asked in another tab meanwhile: nothing to try again.
      else if (!this.chat.ackRefused(err) && !this.chat.human.pending) {
        const t = this.env.t;
        const limited = errIs(err, "rate_limited");
        this.failed = this.showBanner(limited ? t.handoffLimited : t.handoffFailed);
        // Past the limits (up to an hour): the contact page the site set, when it set one.
        const href = limited && this.env.cfg?.handoff?.url ? webUrl(this.env.cfg.handoff.url) : null;
        if (href) this.failed?.querySelector(".ga-banner-text")?.append(" ", link(t, href, "inline", {}, t.contactPage));
      }
      return false;
    }
  }

  /**
   * The visitor's answer to an offer of a person (1.0.47). Yes asks (the assistant's offer by its id); while it is sent
   * both buttons wait; asked, the card becomes the line of the answer. No sends nothing. The focus moves on (keepFocus).
   */
  private async answerOffer(vm: ViewMessage, yes: boolean, team?: string | null) {
    const p = vm.proposal;
    if (!p?.open || p.busy) return;
    if (!yes) return this.chat.human.decline(vm);
    p.busy = true;
    this.list.update(vm);
    const asked = await this.ask(vm, team);
    // Asked: the card became its line (human.ts). Not asked: an open card has its buttons again; one closed meanwhile
    // (a question sent, a person joined) stays closed and nothing was answered: the person button asks.
    p.busy = false;
    if (!asked) this.list.update(vm);
    this.syncHandoff();
  }

  /**
   * A message drawn again or removed (`change`) that had the focus and lost it (a card answered or gone by): the focus stays
   * in the panel, on the input, or after a tap on the conversation (no keyboard opens over it). At once for a message
   * removed (keys typed right after the click go into the input), else once the message is drawn, which puts the focus
   * back where it was in a card still open.
   */
  private keepFocus(change: () => void) {
    // A widget taken off the page (destroy) keeps nothing.
    const had = !!this.panel?.isConnected && this.panel.contains(this.rootActive());
    change();
    const back = () => {
      if (this.rootActive()) return;
      if (this.touchInput || this.mediaCoarse?.matches || this.composer.footer.hidden) this.body.focus({ preventScroll: true });
      else this.composer.focus();
    };
    if (had) back(), requestAnimationFrame(back);
  }

  /**
   * An error or notice above the composer (in every view), announced at once. `info`: it confirms, nothing went wrong.
   * `actions`: buttons after its text (Cancel, a confirmation); each closes the notice, then does what it does.
   */
  private showBanner(text: string, info = false, actions: { label: string; run(): void }[] = []) {
    if (!this.built) return;
    const t = this.env.t;
    const close = h("button", { class: "ga-icon-btn", type: "button", html: I.x, "aria-label": t.dismiss, title: t.dismiss });
    const buttons = actions.map((a) => {
      const b = h("button", { class: "ga-link-btn", type: "button", text: a.label });
      b.addEventListener("click", () => {
        const had = this.panel.contains(this.rootActive());
        banner.remove();
        a.run();
        // The focus stays in the chat: on the message box, unless what the button did moved it.
        if (had && !this.rootActive() && this.nav.view === "chat" && !this.composer.footer.hidden) this.composer.input.focus();
      });
      return b;
    });
    // An error interrupts (alert); a confirmation is read out politely.
    const banner = h(
      "div",
      { class: info ? "ga-banner ga-banner-info" : "ga-banner", role: info ? undefined : "alert" },
      h("span", { class: "ga-banner-text", text }, ...buttons.flatMap((b) => [" ", b])),
      close,
    );
    if (info) this.announce(text);
    close.addEventListener("click", () => {
      banner.remove();
      // To the choice while the question whether to continue shows (the box would raise a phone's keyboard).
      const go = this.body.querySelector<HTMLElement>(".ga-resume .ga-btn-primary");
      if (go) go.focus();
      else if (this.nav.view === "chat") this.composer.input.focus();
    });
    this.bannerMoves = this.nav.moves;
    this.bannerSlot.replaceChildren(banner);
    this.keepCardGone();
    return banner;
  }

  private clearBanner() {
    if (this.built) this.bannerSlot.replaceChildren();
    this.keepCardGone();
  }

  /** In the place of what is about to be read out; `after`: after it, as a sentence of its own. */
  private announce(text: string | Part[], after?: boolean) {
    const said = typeof text === "string" ? [text] : text.map((p) => h("span", { lang: p.lang, text: `${p.text} ` }));
    const before = after ? this.saying : [];
    const tail = last(before);
    this.saying = tail ? [...before, /[.!?\u2026\u3002\uff01\uff1f\u061f]\s*$/.test(typeof tail === "string" ? tail : tail.textContent!) ? " " : ". ", ...said] : said;
    this.live.textContent = "";
    clearTimeout(this.announcing);
    this.announcing = window.setTimeout(() => {
      this.live.replaceChildren(...this.saying);
      this.saying = [];
    }, 50);
  }
}

window.__mAiAMount = (ctx) => new App(ctx).handle;
