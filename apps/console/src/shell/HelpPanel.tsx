/**
 * The console's help, as the classic console's (lib/help.js): a panel beside the page that answers questions about using
 * the console from the user guide of the version installed. A written answer when the organisation has a model of its own,
 * else the guide's parts that fit. It stays open from page to page with its question; on a phone it covers the page.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import type { HelpAnswer, HelpGuidePart, HelpNoAnswer, HelpSearchResult } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { menuIcon } from "@m-ai-a/ui/lib/menu-icon";
import { X } from "lucide-react";
import { api } from "../session/api";
import { ErrorNotice } from "./ErrorNotice";

export const HelpIcon = menuIcon("help");

/** Why there is no written answer, in words. */
const WHY: Record<HelpNoAnswer, string> = {
  no_match: msg("The guide has nothing on this. Try other words, or the name of the page."),
  no_model: msg("No AI model of your organization answers here, so there is no written answer: these are the parts of the guide that fit."),
  timeout: msg("The AI model did not answer in time: these are the parts of the guide that fit."),
  not_in_guide: msg("Not found in the guide. These are the parts closest to your question."),
  limit: msg("Your organization's written answers for today are used up: these are the parts of the guide that fit."),
  failed: msg("The AI model did not answer: these are the parts of the guide that fit."),
  empty: msg("The AI model did not answer: these are the parts of the guide that fit."),
};

/** The widget's Markdown renderer, which builds elements and never reads the text as HTML; loaded once, by its address. */
type Renderer = { renderMarkdown: (text: string, opts: { citation: (n: number) => Node }) => Node };
const RENDERER = "/widget/markdown.js";
let renderer: Promise<Renderer | null> | undefined;
const loadRenderer = () => (renderer ??= import(/* @vite-ignore */ RENDERER).then((m: Renderer) => m, () => null));

/** A text of the guide or of the model, laid out; plain while the renderer is not there. */
function Guide({ text }: { text: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    let here = true;
    void loadRenderer().then((md) => {
      if (here && md) box.current?.replaceChildren(md.renderMarkdown(text, { citation: (n) => Object.assign(document.createElement("sup"), { textContent: `[${n}]` }) }));
    });
    return () => void (here = false);
  }, [text]);
  return (
    <div
      ref={box}
      dir="auto"
      className="grid gap-2 overflow-x-auto text-sm wrap-anywhere [&_a]:underline [&_ol]:list-decimal [&_ol]:ps-5 [&_sup]:text-muted-foreground [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5"
    >
      {text}
    </div>
  );
}

/** Parts of the guide, closed: where each is as its name, its text inside; numbered as the answer cites them. */
function Parts({ title, parts, numbered = false }: { title: string; parts: readonly HelpGuidePart[]; numbered?: boolean }) {
  if (!parts.length) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {parts.map((p, i) => (
        <details key={p.id} className="rounded-lg border bg-card">
          <summary className="flex min-h-(--target-touch) cursor-pointer items-start gap-2 rounded-lg px-3 py-2 outline-none hover:bg-accent focus-visible:ring-(length:--focus-width) focus-visible:ring-ring">
            {numbered ? <span className="text-sm text-muted-foreground">{`[${i + 1}]`}</span> : null}
            <span className="grid min-w-0 wrap-anywhere">
              <span className="text-sm font-semibold">{p.path.at(-1) ?? p.guide}</span>
              <span className="text-xs text-muted-foreground">{[p.guide, ...p.path].join(" › ")}</span>
            </span>
          </summary>
          <div className="border-t px-3 py-2">
            <Guide text={p.content} />
          </div>
        </details>
      ))}
    </section>
  );
}

interface Asked {
  question: string;
  /** The guide's parts, which come before the written answer. */
  early: readonly HelpGuidePart[];
  answer?: HelpAnswer;
  error?: unknown;
}

function Answer({ asked }: { asked: Asked }) {
  const { t } = useI18n();
  const { question, early, answer, error } = asked;
  return (
    <>
      <p className="grid gap-0.5 wrap-anywhere" dir="auto">
        <span className="text-xs text-muted-foreground">{t("Your question")}</span>
        <span className="text-sm font-semibold">{question}</span>
      </p>
      <div role="status" className="empty:hidden">
        {error || (answer && answer.answer === null && answer.reason) ? null : answer ? (
          <span className="sr-only">{t("Answer ready")}</span>
        ) : (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden="true" role="presentation" />
            {early.length ? t("Writing the answer…") : t("Looking in the guide…")}
          </span>
        )}
        {answer && answer.answer === null ? <span className="text-sm text-muted-foreground">{t(WHY[answer.reason ?? "failed"])}</span> : null}
      </div>
      {error ? <ErrorNotice error={error} /> : null}
      {answer?.answer ? (
        <div className="rounded-lg border bg-card p-3">
          <Guide text={answer.answer} />
        </div>
      ) : null}
      {answer?.answer ? <Parts title={t("Sources in the guide")} parts={answer.sources} numbered /> : null}
      <Parts title={answer?.answer ? t("Also in the guide") : t("In the guide")} parts={answer ? answer.more : early} />
    </>
  );
}

/** The phone bar's button (AppShell.tsx). */
export const HELP_BUTTON = "help-button";

/** Below this the panel covers the page (Tailwind's sm). */
const COVERS = "(width < 40rem)";

export function HelpPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const id = React.useId();
  const [text, setText] = React.useState("");
  const [asked, setAsked] = React.useState<Asked | null>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const call = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => call.current?.abort(), []);

  // The keyboard starts at the question, and goes back to what opened the panel, or to the phone bar's button when that was
  // in the drawer. Where the panel covers the page, nothing under it is in reach meanwhile.
  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const app = document.getElementById("root");
    const narrow = window.matchMedia(COVERS);
    const cover = () => app?.toggleAttribute("inert", narrow.matches);
    cover();
    narrow.addEventListener("change", cover);
    field.current?.focus();
    return () => {
      narrow.removeEventListener("change", cover);
      app?.removeAttribute("inert");
      const back = opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : document.getElementById(HELP_BUTTON);
      back?.focus();
    };
  }, [open]);

  async function ask() {
    const question = text.trim();
    if (!question) return field.current?.focus();
    call.current?.abort();
    const { signal } = (call.current = new AbortController());
    setAsked({ question, early: [] });
    // Both in the body, never in the address: proxies keep addresses in their logs.
    const page = document.querySelector("main h1")?.textContent?.trim().slice(0, 120) || null;
    void api<HelpSearchResult>("/v1/admin/help/search", { method: "POST", body: { q: question, lang, page }, signal }).then(
      ({ parts }) => signal.aborted || setAsked((now) => now && { ...now, early: parts }),
      () => {},
    );
    try {
      const answer = await api<HelpAnswer>("/v1/admin/help/ask", { method: "POST", body: { question, lang, page }, signal });
      if (!signal.aborted) setAsked((now) => now && { ...now, answer });
    } catch (error) {
      if (!signal.aborted) setAsked((now) => now && { ...now, error });
    }
  }

  return createPortal(
    <aside
      id="help-panel"
      hidden={!open}
      aria-labelledby={`${id}-title`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-y-3 end-3 z-40 flex w-110 max-w-[calc(100vw-(--spacing(6)))] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl max-sm:inset-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-none max-sm:border-0 [&[hidden]]:hidden"
    >
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 id={`${id}-title`} className="flex items-center gap-2 font-heading text-lg font-semibold text-heading">
          <HelpIcon className="size-4.5 text-primary" aria-hidden="true" />
          {t("Help")}
        </h2>
        <IconButton name={t("Close")} className="pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch)" onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <form
        className="grid gap-2 border-b px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <Label htmlFor={`${id}-q`}>{t("Your question")}</Label>
        {/* The button beside the question, on a phone below it, as in the classic console. */}
        <div className="flex items-end gap-2 max-sm:flex-col max-sm:items-start">
          <Textarea
            ref={field}
            id={`${id}-q`}
            rows={2}
            maxLength={1000}
            dir="auto"
            value={text}
            placeholder={t("For example: how do I add a website to the knowledge?")}
            onChange={(e) => setText(e.target.value)}
            // Enter asks, Shift+Enter starts a new line (as in a chat).
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void ask();
            }}
            className="max-h-40"
          />
          <Button type="submit" className="pointer-coarse:min-h-(--target-touch)">
            {t("Ask")}
          </Button>
        </div>
      </form>
      <div className="grid min-h-0 grow content-start gap-4 overflow-y-auto px-4 pt-3 pb-5">
        {asked ? <Answer asked={asked} /> : <p className="text-sm text-muted-foreground">{t("Ask how to do something in the console. The answer comes from the user guide of this version.")}</p>}
      </div>
    </aside>,
    document.body,
  );
}
