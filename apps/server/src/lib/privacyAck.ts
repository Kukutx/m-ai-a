/**
 * Acknowledgement of a widget's privacy notice before the first question (1.0.43). Not a consent: the
 * visitor confirms having read the notice. The server refuses questions until the conversation holds an
 * acknowledgement of the current version; a text-only client gets everything it must show in the refusal.
 */
import { createHash } from "node:crypto";
import { ackParts, ErrorCode, PRIVACY_ACK_TEXTS, type PrivacyAckAlsoBefore, type PrivacyAckNotice, textInLanguage } from "@m-ai-a/protocol";
import { widgetTextsOf, type ConversationRow, type WidgetRow } from "../db/store.js";
import { ApiError } from "./errors.js";
import { defaultLanguage } from "../i18n/messages.js";
import { offersLanguage, widgetLanguage } from "../i18n/versions.js";

export interface PrivacyAck {
  /**
   * The version of the main notice (1.0.50): the one a visitor in the widget's main language, or in a language without a
   * text or an address of its own, acknowledges. Each visitor acknowledges the version of what they are shown
   * (ackVersion): their language's text and their notice address, nothing of the other languages.
   */
  version: string;
  /** The version of each other language whose visitors are shown another notice than the main one (1.0.50). */
  versions: Record<string, string>;
  /**
   * To be removed in 1.1.0: the one version 1.0.49 gave these settings (from every text of every language), and the
   * languages whose visitors are still shown the notice it covered, so an acknowledgement given then still counts for
   * them (ackAccepts).
   */
  earlier: { version: string; languages: string[] } | null;
  url: string;
  /** The notice's address in other languages, where a version of the widget's texts has its own (1.0.43). */
  urls: Record<string, string>;
  texts: Record<string, string>;
  reaskDays: number | null;
  /** Also asked before these (1.0.46; questions, requests for a person, messages to them and uploads always wait for it). */
  alsoBefore: readonly PrivacyAckAlsoBefore[];
  /** The widget's default locale: the language of the texts shown where a visitor's language has none. */
  defaultLocale: string | null;
  /** The addresses per language 1.0.49 showed: only in the languages its chat had (see earlier). */
  earlierUrls: Record<string, string>;
}

/**
 * The built-in texts of 1.0.49, as it shipped them, and the languages its chat had: only to recognise an acknowledgement
 * given before 1.0.50 (see PrivacyAck.earlier). To be removed in 1.1.0 with it.
 */
const BUILT_IN_1049: Readonly<Record<string, string>> = {
  it: "Ho letto l'[informativa privacy]",
  en: "I have read the [privacy notice]",
  zh: "我已阅读[隐私声明]",
  es: "He leído la [política de privacidad]",
  fr: "J'ai lu la [politique de confidentialité]",
  de: "Ich habe die [Datenschutzhinweise] gelesen",
  ja: "[プライバシーポリシー]を読みました",
  pt: "Li o [aviso de privacidade]",
};

/**
 * The notice's address in other languages, where a version of the widget's texts has its own (1.0.43): only in the
 * languages the public config offers (i18n/versions.ts), so never one in the widget's own language or one the chat
 * has no interface for.
 */
export function languagePrivacyUrls(widget: Pick<WidgetRow, "id" | "theme" | "texts" | "default_locale">): Record<string, string> {
  const url = widget.theme.privacyUrl;
  const W = widgetLanguage(widget.default_locale);
  return Object.fromEntries(Object.entries(widgetTextsOf(widget)).flatMap(([l, v]) => (offersLanguage(l, W) && v.privacyUrl && v.privacyUrl !== url ? [[l, v.privacyUrl]] : [])));
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);
const sorted = (r: Readonly<Record<string, string>>) => Object.keys(r).sort().map((k) => [k, r[k]]);

/** The version of one notice: the text shown (with its links) and the address its `[words]` link (1.0.50). */
const noticeVersion = (text: string, url: string) => hash(["notice", text, url]);

/** The widget's acknowledgement, or null when it asks for none. */
export function privacyAckOf(widget: Pick<WidgetRow, "id" | "theme" | "texts" | "default_locale">): PrivacyAck | null {
  const a = widget.theme.privacyAck;
  const url = widget.theme.privacyUrl;
  if (!a?.enabled || !url) return null;
  const texts = a.texts ?? {};
  const urls = languagePrivacyUrls(widget);
  const defaultLocale = widget.default_locale ?? null;
  const earlierUrls = Object.fromEntries(Object.entries(urls).filter(([l]) => Object.hasOwn(BUILT_IN_1049, l)));
  const ack: PrivacyAck = { version: "", versions: {}, earlier: null, url, urls, texts, reaskDays: a.reaskDays ?? null, alsoBefore: a.alsoBefore ?? [], defaultLocale, earlierUrls };
  ack.version = ackVersion(ack, null);
  // Every language with a text or an address of its own; any other one is shown the main notice.
  const W = widgetLanguage(defaultLocale);
  const languages = [...new Set([W, ...Object.keys(texts), ...Object.keys(PRIVACY_ACK_TEXTS), ...Object.keys(urls)])].sort();
  for (const l of languages) {
    const v = ackVersion(ack, l);
    if (v !== ack.version) ack.versions[l] = v;
  }
  // 1.0.49's version, as it was computed (the addresses per language counted only when there were some).
  const earlier = hash([url, sorted(texts), sorted(BUILT_IN_1049), ...(Object.keys(earlierUrls).length ? [sorted(earlierUrls)] : [])]);
  const still = languages.filter((l) => earlierShown(ack, l));
  ack.earlier = still.length ? { version: earlier, languages: still } : null;
  return ack;
}

/**
 * The text a visitor reads, by the language of their locale as every text per language (`pt-BR` reads `pt`): the
 * widget's text in their language, else the built-in one in their language, else the widget's text in its default
 * language (the installation's when the widget has none), else the built-in one in it, else the English one. Not the
 * language of what they write, as the handoff message: the browser shows this text before anything is written, and
 * a refusal shows the same one.
 */
export function ackText(
  ack: Pick<PrivacyAck, "texts">,
  locale: string | null | undefined,
  widgetLocale: string | null | undefined,
  builtIn: Readonly<Record<string, string>> = PRIVACY_ACK_TEXTS,
): string {
  const defaultLocale = widgetLocale || defaultLanguage();
  return (
    textInLanguage(ack.texts, locale) ??
    textInLanguage(builtIn, locale) ??
    textInLanguage(ack.texts, defaultLocale) ??
    textInLanguage(builtIn, defaultLocale) ??
    PRIVACY_ACK_TEXTS.en!
  );
}

/** The notice's address for a visitor: their language's own, where the chat offers it, else the main one. */
const ackUrl = (ack: Pick<PrivacyAck, "url" | "urls">, locale: string | null | undefined) => textInLanguage(ack.urls, locale) ?? ack.url;

/** The version a visitor acknowledges (1.0.50): of the text and the address they are shown, nothing else. */
export function ackVersion(ack: Pick<PrivacyAck, "texts" | "url" | "urls" | "defaultLocale">, locale: string | null | undefined): string {
  return noticeVersion(ackText(ack, locale, ack.defaultLocale), ackUrl(ack, locale));
}

/** 1.0.49 showed this visitor the same text at the same address (its eight built-in texts, its addresses per language). */
function earlierShown(ack: PrivacyAck, locale: string | null | undefined): boolean {
  return (
    ackText(ack, locale, ack.defaultLocale, BUILT_IN_1049) === ackText(ack, locale, ack.defaultLocale) &&
    (textInLanguage(ack.earlierUrls, locale) ?? ack.url) === ackUrl(ack, locale)
  );
}

/**
 * A version the visitor may hold: the one of what they are shown, or the one 1.0.49 gave the same settings, where 1.0.49
 * showed them the same notice (an acknowledgement given then, kept by the browser or on a conversation; to be removed in
 * 1.1.0).
 */
export function ackAccepts(ack: PrivacyAck, locale: string | null | undefined, version: string | null | undefined): boolean {
  if (!version) return false;
  if (version === ackVersion(ack, locale)) return true;
  return !!ack.earlier && version === ack.earlier.version && earlierShown(ack, locale);
}

/** What a client shows before the first question, in the visitor's language (see PrivacyAckNotice). */
export function ackNotice(ack: PrivacyAck, locale: string | null | undefined, defaultLocale: string | null | undefined): PrivacyAckNotice {
  const parts = ackParts(ackText(ack, locale, defaultLocale));
  // The notice in the visitor's language when a version of the widget's texts has its own address.
  const url = ackUrl(ack, locale);
  return {
    version: ackVersion(ack, locale),
    text: parts.map((p) => p.text).join(""),
    markdown: parts.map((p) => (p.link ? `[${p.text}](${p.url ?? url})` : p.text)).join(""),
    links: parts.filter((p) => p.link).map((p) => ({ label: p.text, url: p.url ?? url })),
    url,
    reaskDays: ack.reaskDays,
  };
}

/**
 * The conversation holds an acknowledgement of the notice this visitor is shown (ackAccepts), recent enough when the
 * widget asks again after some days.
 */
export function ackGiven(
  conv: Pick<ConversationRow, "privacy_ack_at" | "privacy_ack_version">,
  ack: PrivacyAck,
  locale: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!conv.privacy_ack_at || !ackAccepts(ack, locale, conv.privacy_ack_version)) return false;
  return ack.reaskDays === null || now - conv.privacy_ack_at.getTime() < ack.reaskDays * 86_400_000;
}

/** 428 `privacy_ack_required`, with what to show. */
export const privacyAckRequired = (notice: PrivacyAckNotice) =>
  new ApiError(ErrorCode.PrivacyAckRequired, "acknowledge the privacy notice first: POST /v1/conversations/{id}/privacy-ack with details.version", notice);

/**
 * Where the widget asks for the acknowledgement before `what` too (alsoBefore, 1.0.46), a request without the
 * version of the notice the visitor is shown (sent by the client, as for POST /privacy-ack) gets 428 `privacy_ack_required`. There
 * is no conversation to hold it, so nothing is recorded; a client asks again after a change, as for questions.
 */
export function requireAckBefore(
  widget: Pick<WidgetRow, "id" | "theme" | "texts" | "default_locale">,
  what: PrivacyAckAlsoBefore,
  version: string | undefined,
  locale: string | null | undefined,
): void {
  const ack = privacyAckOf(widget);
  if (ack?.alsoBefore.includes(what) && !ackAccepts(ack, locale, version)) throw privacyAckRequired(ackNotice(ack, locale, widget.default_locale));
}
