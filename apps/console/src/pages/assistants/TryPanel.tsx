/**
 * «Try it»: a small chat that answers with what the form holds, also unsaved (POST /v1/admin/assistants/preview, as
 * views/assistants.js previewPane): nothing is stored, and actions, MCP tools and page tools do not run. The chat is
 * kept by the editor, so it survives moving between the column beside the form (wide screens) and the panel over the
 * page (phones and narrow windows), whose question box is never under the form's save bar.
 */
import * as React from "react";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ExternalLink, RotateCcw, Send } from "lucide-react";
import { formats } from "../../format";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { GUARDRAIL_LABELS } from "./assistantWords";

/** What the preview answers (AssistantPreview). */
export interface Preview {
  answer: string;
  citations: { index: number; documentId: string; title: string; url: string | null; verified?: boolean; official?: string }[];
  guardrail: { kind: string; detail: string } | null;
  handoff: boolean;
  refused: boolean;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
}

export interface Turn {
  id: number;
  question: string;
  state: "pending" | "done" | "failed";
  result?: Preview;
  error?: unknown;
}

type Draft = { assistantId?: string; draft: unknown };

/** The earlier turns the preview reads (at most 20), each at most 8,000 characters. */
const HISTORY = 20;
const TURN_MAX = 8000;

/** The chat of «Try it»: its turns, a question asked with the form as it is at that moment, and Start over. */
export function useTryChat(draft: () => Draft) {
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const history = React.useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  // Bumped by Start over, so an answer still on its way does not bring the cleared turns back.
  const generation = React.useRef(0);
  const next = React.useRef(0);
  const latest = React.useRef(draft);
  latest.current = draft;
  const pending = turns.some((x) => x.state === "pending");

  const ask = React.useCallback((question: string) => {
    const id = ++next.current;
    const started = generation.current;
    setTurns((all) => [...all, { id, question, state: "pending" }]);
    const settle = (patch: Partial<Turn>) => {
      if (started !== generation.current) return;
      setTurns((all) => all.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    };
    api<Preview>("/v1/admin/assistants/preview", { method: "POST", body: { ...latest.current(), question, history: history.current } }).then(
      (r) => {
        if (started !== generation.current) return;
        // Refused questions never reach the model, so they stay out of the context of the next one; a longer answer
        // keeps its beginning as context.
        if (!r.guardrail) history.current = [...history.current, { role: "user" as const, content: question }, { role: "assistant" as const, content: (r.answer || "…").slice(0, TURN_MAX) }].slice(-HISTORY);
        settle({ state: "done", result: r });
      },
      (error: unknown) => settle({ state: "failed", error }),
    );
  }, []);

  const startOver = React.useCallback(() => {
    generation.current += 1;
    history.current = [];
    setTurns([]);
  }, []);

  return { turns, pending, ask, startOver };
}

export type TryChat = ReturnType<typeof useTryChat>;

/** The widget's Markdown renderer (built with the widget), loaded once; plain text when it cannot load. */
type Markdown = { renderMarkdown: (text: string, opts: { citation?: (n: number) => Node | null; headingLevel?: number; labels?: { table?: string; code?: string } }) => DocumentFragment };
let markdown: Promise<Markdown | null> | null = null;
const MARKDOWN_URL = "/widget/markdown.js";
const loadMarkdown = (): Promise<Markdown | null> => (markdown ??= import(/* @vite-ignore */ MARKDOWN_URL).then((m: Markdown) => m, () => null));

/** An answer as the widget shows it: Markdown, with the citation marks [n]. */
function Answer({ text }: { text: string }) {
  const { t } = useI18n();
  const rich = React.useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void loadMarkdown().then((md) => {
      if (!live || !md || !rich.current) return;
      const citation = (n: number) => {
        const sup = document.createElement("sup");
        sup.textContent = `[${n}]`;
        return sup;
      };
      try {
        rich.current.replaceChildren(md.renderMarkdown(text, { citation, headingLevel: 4, labels: { table: t("Table"), code: t("Code") } }));
        setDrawn(true);
      } catch {}
    });
    return () => {
      live = false;
    };
  }, [text, t]);
  const look = "flex flex-col gap-2 break-words [&_a]:text-primary [&_a]:underline [&_ol]:list-decimal [&_ol]:ps-5 [&_pre]:overflow-x-auto [&_table]:text-sm [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5";
  return (
    <>
      {/* The renderer's own elements: React never draws inside this one. */}
      <div ref={rich} dir="auto" className={look} hidden={!drawn} />
      {drawn ? null : (
        <div dir="auto" className="break-words whitespace-pre-wrap">
          {text}
        </div>
      )}
    </>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  const { t, lang } = useI18n();
  const r = turn.result;
  const f = formats(lang);
  const used = r ? r.usage.inputTokens + r.usage.outputTokens : 0;
  return (
    <li className="flex flex-col gap-2">
      <div className="ms-8 flex flex-col gap-1 self-end rounded-lg bg-accent px-3 py-2 text-accent-foreground">
        <span className="text-xs font-semibold">{t("You")}</span>
        <span dir="auto" className="break-words whitespace-pre-wrap">
          {turn.question}
        </span>
      </div>
      <div className="me-4 flex flex-col gap-2 rounded-lg border bg-card px-3 py-2">
        <span className="text-xs font-semibold text-muted-foreground">{t("Assistant")}</span>
        {turn.state === "pending" ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Spinner aria-hidden="true" />
            {t("Thinking…")}
          </span>
        ) : turn.state === "failed" ? (
          <ErrorNotice error={turn.error} />
        ) : r ? (
          <>
            <Answer text={r.answer || "…"} />
            {r.citations.length ? (
              <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm">
                {r.citations.map((c) => (
                  <li key={`${c.index}-${c.documentId}`} value={c.index}>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {c.url ? (
                        <a href={c.url} target="_blank" rel="noopener noreferrer" className="break-words text-primary underline">
                          {c.title}
                          <ExternalLink aria-hidden="true" className="ms-1 inline-block size-3.5 align-baseline" />
                          <span className="sr-only"> {t("(opens in a new tab)")}</span>
                        </a>
                      ) : (
                        <span className="break-words">{c.title}</span>
                      )}
                      {c.verified ? <Badge variant="success">{t("verified")}</Badge> : null}
                      {c.official ? <Badge variant="neutral">{t("Official site: {0}", c.official)}</Badge> : null}
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {r.guardrail ? (
                <Badge variant="warning">{t("Refused by a guardrail: {0}", GUARDRAIL_LABELS[r.guardrail.kind] ? t(GUARDRAIL_LABELS[r.guardrail.kind]!) : r.guardrail.kind)}</Badge>
              ) : r.refused ? (
                <Badge variant="warning">{t("Refused")}</Badge>
              ) : null}
              {r.handoff ? <Badge variant="neutral">{t("Asked for a person")}</Badge> : null}
              <span>{used ? t("{0} tokens · {1}", f.num(used), f.duration(r.latencyMs)) : f.duration(r.latencyMs)}</span>
            </span>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** The chat: what it is, the turns, the question box with Ask and Start over; it takes the height it is given. */
export function TryPanel({ chat, idPrefix }: { chat: TryChat; idPrefix: string }) {
  const { t } = useI18n();
  const [question, setQuestion] = React.useState("");
  const log = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const last = chat.turns.at(-1);
  // The newest turn in view, as it arrives and as its answer does.
  React.useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.turns.length, last?.state]);
  const send = () => {
    const q = question.trim();
    if (!q || chat.pending) return;
    setQuestion("");
    chat.ask(q);
  };
  const id = `${idPrefix}-question`;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p id={`${idPrefix}-intro`} className="text-sm text-muted-foreground">
        {t("A test: nothing is saved and no action runs.")} {t("Uses the settings in the form, also unsaved ones.")}
      </p>
      <div ref={log} role="log" aria-live="polite" aria-label={t("Test conversation")} tabIndex={0} className="min-h-40 flex-1 overflow-y-auto rounded-lg border bg-background p-3">
        {chat.turns.length ? (
          <ol className="flex flex-col gap-4">
            {chat.turns.map((turn) => (
              <TurnView key={turn.id} turn={turn} />
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">{t("Ask a question as a visitor would.")}</p>
        )}
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={id} className="sr-only">
          {t("Question")}
        </label>
        <Textarea
          ref={box}
          id={id}
          rows={2}
          maxLength={4000}
          dir="auto"
          placeholder={t("Ask a question…")}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            // Enter asks; Shift+Enter starts a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          aria-describedby={`${idPrefix}-keys`}
        />
        <p id={`${idPrefix}-keys`} className="sr-only">
          {t("Enter asks; Shift+Enter starts a new line.")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={chat.pending}>
            {chat.pending ? <Spinner aria-hidden="true" /> : <Send aria-hidden="true" />}
            {t("Ask")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!chat.turns.length}
            onClick={() => {
              chat.startOver();
              box.current?.focus();
            }}
          >
            <RotateCcw aria-hidden="true" />
            {t("Start over")}
          </Button>
        </div>
      </form>
    </div>
  );
}
