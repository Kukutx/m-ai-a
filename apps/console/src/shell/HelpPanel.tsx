/**
 * The console's help, as the classic console's (lib/help.js): a panel between the menu and the page that answers questions
 * about using the console from the user guide of the version installed: a written answer when the organisation has a model
 * of its own, else the lines of the guide that fit. The conversation is only here: kept while the panel is closed and from
 * page to page, gone at sign-out. In a narrower window the panel is at the page's end, beside it; on a phone it covers it.
 */
import * as React from "react";
import { flushSync } from "react-dom";
import { useRouterState } from "@tanstack/react-router";
import type { HelpAnswer, HelpGuidePart, HelpNoAnswer, HelpPageLink, HelpSearchResult, HelpStarters, HelpTopics, HelpTurn } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { msg, useI18n, type I18n } from "@m-ai-a/ui/i18n";
import { menuIcon } from "@m-ai-a/ui/lib/menu-icon";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { PageLink } from "../links";
import { api } from "../session/api";
import { useSession } from "../session/session";
import { ErrorNotice } from "./ErrorNotice";
import { currentPageId, findPage } from "./nav";
import { ROLE_NAMES } from "./roles";
import { SupportLine } from "./SupportLine";

export const HelpIcon = menuIcon("help");

/** What kept a written answer from coming, when the organisation has a model for it. */
const WHY: Partial<Record<HelpNoAnswer, string>> = {
  timeout: msg("The written answer did not arrive in time."),
  limit: msg("Today's written answers are used up."),
  failed: msg("The written answer did not arrive."),
  empty: msg("The written answer did not arrive."),
};
const START = msg("What would you like to do? Write it below, or start here:");
const NOTHING = msg("Not found in the guide. You can start from here, or look through all topics:");
const NOT_ABOUT = msg("Here you find only how to use the console: there is nothing about this. You can start from here, or look through all topics:");
const NEAR = msg("The guide has no clear answer to this. You may be looking for:");

/** The guide's parts show under the question when the written answer takes longer than this: ms. */
const SLOW = 4000;
/** The turns sent along with a question. */
const TURNS = 3;
/** In a window up to this wide the lists, of the classic console's pages too, show a row by its name alone (static/admin/lib/foldRows.js), and the steps say so. */
const ROWS_FOLDED = 760;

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
      if (here && md) box.current?.replaceChildren(md.renderMarkdown(text, { citation: (n) => document.createTextNode(`[${n}]`) }));
    });
    return () => void (here = false);
  }, [text]);
  return (
    <div
      ref={box}
      dir="auto"
      className="grid gap-2 overflow-x-auto text-sm wrap-anywhere [&_a]:underline [&_li+li]:mt-1.5 [&_ol]:list-decimal [&_ol]:ps-5 [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5"
    >
      {text}
    </div>
  );
}

const nameOf = (part: HelpGuidePart) => part.path.at(-1) ?? part.guide;
const DISCLOSE = "cursor-pointer list-none rounded-lg outline-none focus-visible:ring-(length:--focus-width) focus-visible:ring-ring [&::-webkit-details-marker]:hidden";
/** What unfolds has one mark, the chevron of «Advanced settings» (form.tsx), and is as tall as a finger needs on a touch screen. Its details: group/fold. */
const FOLD = `flex items-center gap-1.5 pointer-coarse:min-h-(--target-touch) ${DISCLOSE}`;
const FoldMark = () => <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open/fold:rotate-90" />;
/** What can be pressed to go on, a question or a part of the guide: one look. */
const OFFERED = "font-medium text-primary";

/** The lines of a part that fit the question, with the rest one click away. */
function PartText({ part }: { part: HelpGuidePart }) {
  const { t } = useI18n();
  const [whole, setWhole] = React.useState(false);
  const cut = part.excerpt && part.excerpt !== part.content;
  return (
    <div className="grid justify-items-start gap-2">
      <Guide key={String(whole)} text={cut && !whole ? part.excerpt : part.content} />
      {cut && !whole ? (
        <Button type="button" variant="link" size="inline" wrap onClick={() => setWhole(true)}>
          {t("Show the whole part")}
        </Button>
      ) : null}
    </div>
  );
}

/** Parts of the guide, closed: each with its name and where it is. */
function Parts({ parts }: { parts: readonly HelpGuidePart[] }) {
  return (
    <div className="grid gap-1.5">
      {parts.map((p) => (
        <details key={p.id} className="rounded-lg border-(length:--control-border) border-input bg-card text-foreground">
          <summary className={`flex min-h-(--target-touch) items-center px-3 py-2 hover:bg-accent ${DISCLOSE}`}>
            <span className="grid min-w-0 wrap-anywhere">
              <span className={`text-sm ${OFFERED}`}>{nameOf(p)}</span>
              <span className="text-xs text-muted-foreground">{[p.guide, ...p.path].slice(0, -1).join(" › ")}</span>
            </span>
          </summary>
          <div className="border-t px-3 py-2">
            <PartText part={p} />
          </div>
        </details>
      ))}
    </div>
  );
}

/** One line that opens on the parts. */
function More({ label, parts, open }: { label: string; parts: readonly HelpGuidePart[]; open?: boolean }) {
  if (!parts.length) return null;
  return (
    <details open={open} className="group/fold text-xs text-muted-foreground">
      <summary className={`py-1 ${FOLD}`}>
        <FoldMark />
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </summary>
      <div className="pt-1.5">
        <Parts parts={parts} />
      </div>
    </details>
  );
}

/** The pages an answer is about: a button to each this person can open, and who can do what they cannot. */
function PageLinks({ pages, here }: { pages: readonly HelpPageLink[]; here: string }) {
  const { t } = useI18n();
  const known = pages.flatMap((p) => {
    const page = findPage(p.page)?.page;
    return page ? [{ ...p, title: page.title }] : [];
  });
  const open = known.filter((p) => p.open && p.page !== here);
  const others = known.find((p) => p.open && p.roles.length);
  if (!open.length && !others) return null;
  return (
    <div className="grid gap-2">
      {open.length ? (
        <div className="flex flex-wrap gap-2">
          {open.map((p) => (
            <Button key={p.page} asChild variant="field" wrap>
              <PageLink pageId={p.page}>
                <span className={OFFERED}>{t("Open {0}", t(p.title))}</span>
              </PageLink>
            </Button>
          ))}
        </div>
      ) : null}
      {others ? <p className="text-xs text-muted-foreground">{t("Changes there are made by: {0}.", others.roles.map((r) => t(ROLE_NAMES[r])).join(", "))}</p> : null}
    </div>
  );
}

interface Turn {
  id: number;
  question: string;
  /** One of the help's own, a question or a topic: it needs no other name over its answer. */
  pressed: boolean;
  /** The topic pressed, to go back to in its list. */
  topic: HTMLElement | null;
  /** The page open when it was asked. */
  page: string;
  /** The guide's parts, while the written answer takes long. */
  early: readonly HelpGuidePart[];
  answer?: HelpAnswer;
  /** When the answer came. */
  at?: number;
  error?: unknown;
}

/** What the help itself offers to ask; `topic`: the button pressed, of the list of all topics. */
type OnAsk = (question: string, topic: HTMLElement | null) => void;

/** Questions to start from. */
function Starters({ questions, onAsk }: { questions: readonly string[]; onAsk: OnAsk }) {
  return (
    <div className="grid gap-2">
      {questions.map((q) => (
        <Button key={q} type="button" variant="field" wrap className="min-h-(--target-touch) justify-start text-start" onClick={() => onAsk(q, null)}>
          <span className={OFFERED}>{q}</span>
        </Button>
      ))}
    </div>
  );
}

/** All that this person's role can do, by the guide's headings, closed: for whoever would rather look for one than ask. */
function Topics({ groups, heading: Heading, onAsk }: { groups: readonly HelpTopics[]; heading: "h3" | "h4"; onAsk: OnAsk }) {
  const { t } = useI18n();
  if (!groups.length) return null;
  return (
    <details className="group/fold">
      <summary className={`min-h-(--target-touch) text-sm font-semibold ${FOLD}`}>
        <FoldMark />
        {t("All topics")}
      </summary>
      {groups.map((g) => (
        <React.Fragment key={g.name}>
          <Heading className="mt-3 mb-1 text-xs font-semibold text-muted-foreground">{g.name}</Heading>
          <ul className="grid">
            {g.topics.map((name) => (
              <li key={name}>
                <Button type="button" variant="ghost" size="sm" wrap className="w-full justify-start text-start" onClick={(e) => onAsk(name, e.currentTarget)}>
                  <span className="font-normal text-primary">{name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </React.Fragment>
      ))}
    </details>
  );
}

const Said = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
const nothing = ({ reason }: HelpAnswer) => (reason === "no_question" ? START : reason === "not_about" ? NOT_ABOUT : NOTHING);

/** Something another role does: who does it, and where this person can see it when they open its page, which comes first when only that was asked. */
function otherRole({ other, pages }: HelpAnswer, here: string, { t, lang }: Pick<I18n, "t" | "lang">) {
  if (!other) return null;
  const roles = new Intl.ListFormat(lang, { type: "disjunction" }).format(other.roles.map((r) => t(ROLE_NAMES[r])));
  const its = pages.find((p) => p.open);
  const title = its && findPage(its.page)?.page.title;
  if (!title) return { its: null, see: "", who: t("Your role cannot do this. Ask someone with the role {0}.", roles) };
  const see = its.page === here ? t("You can see how it is now on this page.") : t("You can see how it is now in {0}.", t(title));
  return { its, see, who: other.how ? t("Your role cannot do this. Ask someone with the role {0}.", roles) : t("To change something, ask someone with the role {0}.", roles) };
}

/** What a screen reader hears when it is there: its sentence, or the name of the answer, which waits to be read. */
function heard(answer: HelpAnswer, here: string, i18n: Pick<I18n, "t" | "lang">): string {
  const { t } = i18n;
  const other = otherRole(answer, here, i18n);
  const [first] = answer.more;
  if (other) return (answer.other!.how ? [other.who, other.see] : [other.see, other.who]).join(" ").trim();
  if (answer.answer) return answer.sources.length ? t("Answer ready") : answer.answer;
  if (answer.found === "near") return t(NEAR);
  return answer.found === "nothing" || !first ? t(nothing(answer)) : t("{0}: answer ready", nameOf(first));
}

/** What is under a question: the written answer with its pages and its source, or what the guide says, as sure as it is. */
function Answer({ turn: { pressed, answer, early, error, page }, topics, onAsk }: { turn: Turn; topics: readonly HelpTopics[]; onAsk: OnAsk }) {
  const { t, lang } = useI18n();
  const { state } = useSession();
  if (error) return <ErrorNotice error={error} />;
  if (!answer)
    return (
      <>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-hidden="true" role="presentation" />
          {early.length ? t("Still writing the answer. Meanwhile, in the guide:") : t("Looking in the guide…")}
        </p>
        <Parts parts={early.slice(0, 3)} />
      </>
    );
  const links = <PageLinks pages={answer.pages} here={page} />;
  if (answer.answer)
    return (
      <>
        <Guide text={answer.answer} />
        {links}
        <More label={t("From the guide: {0}", answer.sources.map(nameOf).join(", "))} parts={answer.sources} />
      </>
    );
  const other = otherRole(answer, page, { t, lang });
  if (other) {
    const there = other.its ? (
      <>
        <p className="text-sm">{other.see}</p>
        <PageLinks pages={[{ ...other.its, roles: [] }]} here={page} />
      </>
    ) : null;
    if (there && !answer.other!.how)
      return (
        <>
          {there}
          <Said>{other.who}</Said>
        </>
      );
    return (
      <>
        <div className="grid gap-2">
          {pressed ? null : <h4 className="text-sm font-semibold">{answer.other!.name}</h4>}
          <p className="text-sm">{other.who}</p>
        </div>
        {there}
      </>
    );
  }
  const why = answer.reason && WHY[answer.reason] ? <Said>{t(WHY[answer.reason]!)}</Said> : null;
  const support = <SupportLine contact={state.status === "signed-in" ? state.me.brand.supportContact : null} />;
  const [first, ...rest] = answer.more;
  if (answer.found === "nothing" || !first)
    return (
      <>
        {why}
        <Said>{t(nothing(answer))}</Said>
        <Starters questions={answer.starters} onAsk={onAsk} />
        <Topics groups={topics} heading="h4" onAsk={onAsk} />
        {support}
      </>
    );
  if (answer.found === "near")
    return (
      <>
        {why}
        <Said>{t(NEAR)}</Said>
        <Parts parts={answer.more} />
        <Topics groups={topics} heading="h4" onAsk={onAsk} />
        {support}
      </>
    );
  return (
    <>
      {why}
      <div className="grid gap-2">
        {pressed ? null : <h4 className="text-sm font-semibold">{nameOf(first)}</h4>}
        {first.lead ? <Guide text={first.lead} /> : null}
      </div>
      {links}
      <More label={t("Read in the guide")} parts={(first.lead === first.content ? rest : answer.more).slice(0, 3)} open={!first.lead} />
    </>
  );
}

/** The panel stands between the menu and the page from here on (Tailwind's side-menu); narrower it may be closed to go on. */
const BESIDE = "(width >= 64rem)";
/** Where the panel was closed to go on, a dialog offers the steps this long: ms. */
const FOLLOWED = 15 * 60_000;

/** The steps of an answer about the page open, if it gives any, and their name. */
function stepsOf({ question, answer }: Turn, here: string): { name: string; text: string } | null {
  if (!answer?.pages.some((p) => p.open && p.page === here)) return null;
  const first = answer.found === "answer" ? answer.more[0] : undefined;
  const text = answer.answer ?? first?.lead ?? "";
  return /^\s*1\.\s/m.test(text) ? { name: answer.answer || !first ? question : nameOf(first), text } : null;
}

/** The dialog's top where it is with the steps open, folded too: a dialog in the middle of the screen would move under the pointer. */
function keepTop(box: HTMLDetailsElement) {
  const dialog = box.closest<HTMLElement>("[data-slot=dialog-content]");
  if (!dialog || typeof ResizeObserver === "undefined") return;
  // (The dialog's own duration-200 would make it glide there.)
  dialog.style.transitionProperty = "none";
  // Told of a new size before it is painted, at the start and when what is in the dialog changes.
  const sizes = new ResizeObserver(() => {
    const { open } = box;
    dialog.style.removeProperty("top");
    if (open) return;
    const at = dialog.offsetHeight;
    box.open = true;
    const more = dialog.offsetHeight - at;
    box.open = false;
    if (more) dialog.style.top = `calc(50% - ${more / 2}px)`;
  });
  sizes.observe(box);
  sizes.observe(dialog);
  return () => sizes.disconnect();
}

/** Under the title of a dialog opened from that page, which hides the panel: open where the panel stands beside the page, else one line. */
function DialogSteps({ name, text, at, panel, kept, onToggle }: { name: string; text: string; at: number; panel: boolean; kept: boolean | null; onToggle: (open: boolean) => void }) {
  const { t } = useI18n();
  const [shown] = React.useState(() => panel || (!window.matchMedia(BESIDE).matches && Date.now() - at < FOLLOWED));
  const box = React.useRef<HTMLDetailsElement>(null);
  React.useLayoutEffect(() => (box.current ? keepTop(box.current) : undefined), []);
  if (!shown) return null;
  const open = kept ?? panel;
  return (
    <details ref={box} open={open} className="group/fold rounded-lg border bg-accent/40 text-sm font-normal">
      <summary
        dir="auto"
        className={`px-3 py-2 font-semibold wrap-anywhere ${FOLD}`}
        onClick={(e) => {
          e.preventDefault();
          onToggle(!open);
        }}
      >
        <FoldMark />
        {t("Help: {0}", name)}
      </summary>
      {/* The steps alone: what the panel says before them was read there. In a wide dialog they stand side by side. */}
      <div className="max-h-[min(30dvh,--spacing(60))] overflow-y-auto px-3 pb-3 [&_li]:break-inside-avoid [&_ol]:columns-xs [&_ol]:gap-6 [&_:has(~ol):not(ol,ol~*)]:hidden">
        <Guide text={text} />
      </div>
    </details>
  );
}

/** The phone bar's button (AppShell.tsx). */
export const HELP_BUTTON = "help-button";

/** Below this the panel covers the page (app.css: help-covers), which beside it would have less room than on a phone. */
const COVERS = "(width < 45rem)";

/** Everything beside the panel, up to the app's own element: what it covers on a phone. */
function besides(panel: HTMLElement): Element[] {
  const out: Element[] = [];
  for (let el: HTMLElement | null = panel; el && el.id !== "root" && el !== document.body; el = el.parentElement) out.push(...[...(el.parentElement?.children ?? [])].filter((x) => x !== el));
  return out;
}

function endTalk(talk: React.RefObject<AbortController | null>) {
  talk.current?.abort();
  talk.current = null;
}

export function HelpPanel({ open, onClose, onSteps }: { open: boolean; onClose: () => void; onSteps: (steps: React.ReactNode) => void }) {
  const { t, lang } = useI18n();
  const id = React.useId();
  const [text, setText] = React.useState("");
  const [turns, setTurns] = React.useState<readonly Turn[]>([]);
  const [said, setSaid] = React.useState("");
  const panel = React.useRef<HTMLElement>(null);
  const title = React.useRef<HTMLHeadingElement>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const out = React.useRef<HTMLDivElement>(null);
  const start = React.useRef<HTMLDivElement>(null);
  // The conversation open: ended by «New question» and at sign-out, which drop the answers still on their way.
  const talk = React.useRef<AbortController | null>(null);
  const here = currentPageId(useRouterState({ select: (s) => s.location.pathname }));
  React.useEffect(() => () => endTalk(talk), []);

  // The keyboard starts at the question (a finger's would cover the questions to start from: there it opens when the field is
  // touched), and goes back to what opened the panel, or to the phone bar's button when that was in the drawer. Where the
  // panel covers the page, nothing under it is in reach meanwhile.
  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const narrow = window.matchMedia(COVERS);
    let covered: Element[] = [];
    const cover = () => {
      for (const el of covered) el.removeAttribute("inert");
      covered = narrow.matches && panel.current ? besides(panel.current) : [];
      for (const el of covered) el.setAttribute("inert", "");
    };
    cover();
    narrow.addEventListener("change", cover);
    (window.matchMedia("(pointer: coarse)").matches ? title : field).current?.focus({ preventScroll: true });
    return () => {
      narrow.removeEventListener("change", cover);
      for (const el of covered) el.removeAttribute("inert");
      const back = opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : document.getElementById(HELP_BUTTON);
      back?.focus({ preventScroll: true });
    };
  }, [open]);

  // The questions to start from on the page open (help/starters.ts on the server).
  const [{ questions: starters, topics }, setStarters] = React.useState<HelpStarters>({ questions: [], topics: [] });
  const fresh = turns.length === 0;
  React.useEffect(() => {
    if (!open || !fresh) return;
    const stop = new AbortController();
    api<HelpStarters>(`/v1/admin/help/starters?${new URLSearchParams({ lang, page: here })}`, { signal: stop.signal }).then(
      setStarters,
      () => stop.signal.aborted || setStarters((had) => ({ ...had, questions: [] })),
    );
    return () => stop.abort();
  }, [open, fresh, lang, here]);

  // What the dialogs of the page open say of the last answer.
  const latest = turns.at(-1);
  // Whether the person opened or closed them in a dialog: so they are in the next one, until another answer.
  const [kept, setKept] = React.useState<{ turn: number; open: boolean } | null>(null);
  React.useEffect(() => {
    const steps = latest && stepsOf(latest, here);
    if (!steps) return;
    onSteps(<DialogSteps {...steps} at={latest.at ?? 0} panel={open} kept={kept?.turn === latest.id ? kept.open : null} onToggle={(now) => setKept({ turn: latest.id, open: now })} />);
    return () => onSteps(null);
  }, [latest, here, open, kept, onSteps]);

  // A question goes to the top of the conversation, so its answer grows under it and nothing moves while it is read. When the
  // button pressed went away with the others, the keyboard goes on from the question.
  const last = turns.at(-1)?.id;
  React.useLayoutEffect(() => {
    const box = out.current;
    const turn = box?.querySelector("[data-turn]:last-child");
    if (!box || !turn) return;
    if (document.activeElement === document.body || start.current?.contains(document.activeElement)) turn.querySelector("h3")?.focus({ preventScroll: true });
    box.scrollTop += turn.getBoundingClientRect().top - box.getBoundingClientRect().top - 16;
  }, [last]);

  async function ask(question: string, pressed = false, topic: HTMLElement | null = null) {
    const { signal } = (talk.current ??= new AbortController());
    const turnId = (last ?? 0) + 1;
    const change = (more: Partial<Turn>) => signal.aborted || setTurns((all) => all.map((x) => (x.id === turnId ? { ...x, ...more } : x)));
    const history: HelpTurn[] = turns
      .filter((x) => x.answer)
      .slice(-TURNS)
      .map((x) => ({ question: x.question, answer: (x.answer!.answer ?? (x.answer!.found === "answer" ? x.answer!.more[0]?.lead : null) ?? "").slice(0, 4000) }));
    setTurns((all) => [...all, { id: turnId, question, pressed, topic, page: here, early: [] }]);
    setSaid(t("Looking in the guide…"));
    // All in the body, never in the address: proxies keep addresses in their logs.
    const where = { lang, page: document.querySelector("main h1")?.textContent?.trim().slice(0, 120) || null, pageId: here || null, folded: window.innerWidth <= ROWS_FOLDED };
    const slow = setTimeout(() => {
      api<HelpSearchResult>("/v1/admin/help/search", { method: "POST", body: { q: question, before: history.at(-1)?.question ?? null, ...where }, signal }).then(
        ({ parts }) => change({ early: parts }),
        () => {},
      );
    }, SLOW);
    signal.addEventListener("abort", () => clearTimeout(slow));
    try {
      const answer = await api<HelpAnswer>("/v1/admin/help/ask", { method: "POST", body: { question, history, ...where }, signal });
      change({ answer, at: Date.now() });
      if (!signal.aborted) setSaid(heard(answer, here, { t, lang }));
    } catch (error) {
      change({ error });
    } finally {
      clearTimeout(slow);
    }
  }

  const submit = () => {
    const question = text.trim();
    if (!question) return field.current?.focus();
    setText("");
    void ask(question);
  };
  const again = () => {
    endTalk(talk);
    setTurns([]);
    setSaid("");
  };
  const onAsk: OnAsk = (question, topic) => void ask(question, true, topic);
  /** To the topic chosen, where it is in its list: at the start, or in the answer above. */
  const backTo = (topic: HTMLElement) => {
    if (start.current?.contains(topic)) flushSync(again);
    const box = out.current;
    if (box) box.scrollTop += topic.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    topic.focus({ preventScroll: true });
  };

  return (
    <aside
      ref={panel}
      id="help-panel"
      hidden={!open}
      aria-labelledby={`${id}-title`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      // At the page's end under the phone's bar (the page keeps the rest: AppShell), all of a phone's screen, and with the side
      // menu a column of its own.
      className="fixed end-0 top-14 bottom-0 z-20 flex w-85 max-w-full flex-col overflow-hidden border-s bg-popover text-popover-foreground help-covers:inset-0 help-covers:z-40 help-covers:w-full help-covers:border-0 side-menu:sticky side-menu:end-auto side-menu:top-0 side-menu:bottom-auto side-menu:z-0 side-menu:h-[calc(100svh-var(--cf-top,0svh))] side-menu:w-[clamp(--spacing(85),26vw,--spacing(100))] side-menu:shrink-0 side-menu:self-start side-menu:border-s-0 side-menu:border-e [&[hidden]]:hidden"
    >
      <div className="flex min-h-13 items-center gap-1 border-b ps-4 pe-2">
        <h2 ref={title} tabIndex={-1} id={`${id}-title`} className="me-auto flex items-center gap-2 font-heading text-lg font-semibold text-heading outline-none">
          <HelpIcon className="size-4.5 text-primary" aria-hidden="true" />
          {t("Help")}
        </h2>
        {fresh ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              again();
              field.current?.focus({ preventScroll: true });
            }}
          >
            {t("New question")}
          </Button>
        )}
        <IconButton name={t("Close")} className="pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch)" onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div ref={out} className="[container-type:size] min-h-0 grow overflow-y-auto overscroll-contain p-4">
        {/* Kept while a conversation goes on: its list of topics is open where it was on the way back. */}
        <div ref={start} hidden={!fresh} className="grid gap-3 [&[hidden]]:hidden">
          <p className="text-sm text-muted-foreground">{t(START)}</p>
          <Starters questions={starters} onAsk={onAsk} />
          <Topics groups={topics} heading="h3" onAsk={onAsk} />
        </div>
        <div role="log" aria-live="off" aria-label={t("Questions and answers")} className="grid gap-5 empty:hidden">
          {turns.map((turn, i) => (
            // The last one takes the height there is, so its question can stand at the top while the answer comes.
            <section key={turn.id} data-turn="" className="grid content-start gap-3 not-first:border-t not-first:pt-4 last:min-h-[100cqh]">
              {turn.topic && i === turns.length - 1 ? (
                <Button type="button" variant="ghost" size="sm" className="-ms-2 justify-self-start" onClick={() => backTo(turn.topic!)}>
                  <span className="flex items-center gap-1 text-primary">
                    <ChevronLeft aria-hidden="true" />
                    {t("Back to the topics")}
                  </span>
                </Button>
              ) : null}
              {/* A quiet line: what stands out is the answer's name. */}
              <h3 tabIndex={-1} className="text-sm font-normal wrap-anywhere text-muted-foreground outline-none" dir="auto">
                {turn.question}
              </h3>
              <Answer turn={turn} topics={topics} onAsk={onAsk} />
            </section>
          ))}
        </div>
        <p role="status" className="sr-only">
          {said}
        </p>
      </div>
      <form
        // One line stands in the middle of the field, as tall as a finger needs.
        className="flex items-end gap-2 border-t px-4 py-3 [&_textarea]:resize-none [&_textarea]:py-[calc((var(--target-touch)-1lh)/2-var(--control-border))]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Textarea
          ref={field}
          rows={1}
          maxLength={1000}
          dir="auto"
          value={text}
          aria-label={t("Your question")}
          placeholder={t("Your question")}
          onChange={(e) => setText(e.target.value)}
          // Enter asks, Shift+Enter starts a new line (as in a chat).
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
          className="max-h-38 min-h-(--target-touch)"
        />
        <Button type="submit" className="min-h-(--target-touch)">
          {t("Ask")}
        </Button>
      </form>
    </aside>
  );
}
