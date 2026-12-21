/**
 * The assistant editor (views/assistants.js assistantForm), in the page instead of over it: the settings by category
 * across the top, «Try it» beside them on a wide screen and in a panel over the page on a narrow one, a save bar that
 * stays in view and says how many changes are not saved. Saving an existing assistant shows first what changes (it
 * goes live for visitors at once), checks the revision read, and when someone else saved meanwhile reads their version
 * and puts this person's changes back on it, showing what each of them changed: nothing is overwritten unseen.
 */
import * as React from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Action, AdminDefaults, Assistant, AssistantTemplate, KnowledgeSource, McpServer, ModelAliasInfo, Playbook, Widget } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@m-ai-a/ui/components/sheet";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, ArrowLeft, History, MessageCircleQuestion, TriangleAlert } from "lucide-react";
import { useInstallation } from "../../languages/installation";
import { SaveNotes, useLanguageTabs } from "../../languages/LanguageTabs";
import { versionNotes } from "../../languages/versions";
import { api, ApiError } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { changedMeanwhile, ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { useUnsavedGuard } from "../../shell/unsaved";
import { languageInSentence } from "../../words";
import { fieldId, SelectField, TextField, type Refused } from "../../shell/formFields";
import { AfterSave } from "./AfterSave";
import {
  configOf,
  createBody,
  EMPTY_VERSION,
  formChanged,
  formOf,
  keepMyChanges,
  languageNotes,
  missingTexts,
  newForm,
  onScreen,
  patchBody,
  previewDraft,
  revisionOf,
  withoutTemplate,
  withTemplate,
  type AssistantForm,
  type FormContext,
} from "./assistantForm";
import { builtInShown, isSection, SECTIONS, type SectionKey } from "./assistantWords";
import { configDiff, type DiffRefs, type DiffRow } from "./configDiff";
import { FORM } from "./controls";
import { DiffTable } from "./DiffTable";
import { HistoryDialog, type Restored } from "./HistoryDialog";
import { refusalWords, type Refusal } from "./refusal";
import { RestoredNotice } from "./RestoredNotice";
import {
  AdvancedSection,
  AnswersSection,
  GeneralSection,
  HandoffSection,
  KnowledgeSection,
  OfficialSection,
  SafetySection,
  sectionOf,
  TextsSection,
  type EditorData,
  type SectionProps,
} from "./sections";
import { TryPanel, useTryChat } from "./TryPanel";

/** The width from which «Try it» sits beside the form instead of in a panel over the page (60rem). */
const WIDE_REM = 60;

/** Template texts exist in these languages; another main language reads them in English (views/quickstart.js templateLocale). */
const TEMPLATE_LOCALES = ["en", "it", "zh"];
const templateLocale = (code: string | null | undefined) => (code && TEMPLATE_LOCALES.includes(code) ? code : "en");

/** What the form offers, read again each time it opens: another administrator may have added items since. */
function useEditorData(): { data: EditorData | null; error: unknown; retry: () => void } {
  const key = useQueryKey();
  const installation = useInstallation();
  const lists = useQueries({
    queries: [
      { queryKey: key("sources"), queryFn: ({ signal }: { signal: AbortSignal }) => api<KnowledgeSource[]>("/v1/admin/sources", { signal }) },
      { queryKey: key("models"), queryFn: ({ signal }: { signal: AbortSignal }) => api<ModelAliasInfo[]>("/v1/admin/models", { signal }) },
      { queryKey: key("actions"), queryFn: ({ signal }: { signal: AbortSignal }) => api<Action[]>("/v1/admin/actions", { signal }) },
      { queryKey: key("mcp-servers"), queryFn: ({ signal }: { signal: AbortSignal }) => api<McpServer[]>("/v1/admin/mcp-servers", { signal }) },
      { queryKey: key("playbooks"), queryFn: ({ signal }: { signal: AbortSignal }) => api<{ items: Playbook[] }>("/v1/admin/playbooks", { signal }) },
      { queryKey: key("widgets"), queryFn: ({ signal }: { signal: AbortSignal }) => api<Widget[]>("/v1/admin/widgets", { signal }) },
    ],
  });
  const [sources, models, actions, mcp, playbooks, widgets] = lists;
  const failed = lists.find((q) => q.isError);
  const retry = () => lists.forEach((q) => q.isError && void q.refetch());
  if (failed) return { data: null, error: failed.error, retry };
  // The installation's defaults only add words: the form opens without them when they cannot be read.
  if (!sources?.data || !models?.data || !actions?.data || !mcp?.data || !playbooks?.data || !widgets?.data || installation.isPending) return { data: null, error: null, retry };
  return {
    data: { sources: sources.data, models: models.data, actions: actions.data, mcpServers: mcp.data, playbooks: playbooks.data.items, widgets: widgets.data, installation: installation.data },
    error: null,
    retry,
  };
}

/** The names of what an assistant lists, for the changes it shows. */
const refsOf = (d: EditorData): DiffRefs => ({ sources: d.sources, actions: d.actions, mcpServers: d.mcpServers, playbooks: d.playbooks });

export function AssistantEditor({
  assistantId,
  section,
  onClose,
  onCreated,
}: {
  /** null: a new assistant. */
  assistantId: string | null;
  section: SectionKey | null;
  onClose: () => void;
  onCreated: (a: Assistant) => void;
}) {
  const { t } = useI18n();
  const key = useQueryKey();
  const lists = useEditorData();
  const fresh = useQuery({
    queryKey: key("assistant", assistantId),
    queryFn: ({ signal }) => api<Assistant>(`/v1/admin/assistants/${assistantId}`, { signal }),
    enabled: assistantId !== null,
    // The form opens with the assistant as saved now: another administrator may have saved it since the list loaded.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const back = (
    <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onClose}>
      <ArrowLeft aria-hidden="true" />
      {t("All assistants")}
    </Button>
  );
  if (fresh.isError || lists.error) {
    const gone = fresh.error instanceof ApiError && fresh.error.status === 404;
    return (
      <div className="flex flex-col gap-4">
        {back}
        {gone ? (
          <Alert variant="warning">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription>{t("This assistant was deleted meanwhile.")}</AlertDescription>
          </Alert>
        ) : (
          <LoadError
            title={t("The assistant could not be loaded")}
            error={fresh.error ?? lists.error}
            retry={() => {
              void fresh.refetch();
              lists.retry();
            }}
          />
        )}
      </div>
    );
  }
  if (!lists.data || (assistantId !== null && !fresh.data)) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label={t("Loading…")}>
        {back}
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  return <EditorForm assistant={fresh.data ?? null} data={lists.data} section={section} onClose={onClose} onCreated={onCreated} />;
}

/** The refused values by the field that shows them: a line of a list belongs to its list. */
export function refusedFields(r: Pick<Refusal, "fields"> | null): Refused {
  const out = new Map<string, string>();
  for (const f of r?.fields ?? []) {
    if (!f.path) continue;
    const list = /^(suggestions|guardrails\.blocked(?:Terms|Topics)|officialSources\.domains|texts\.[\w-]+\.suggestions)\.\d+$/.exec(f.path);
    const path = list ? list[1]! : f.path;
    out.set(path, out.has(path) ? `${out.get(path)}\n${f.text}` : f.text);
  }
  return out;
}

/** Each control's name for the sentences about refused values: its own accessible name (a version's says its language). */
function labelsOf(container: HTMLElement | null): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const el of container?.querySelectorAll<HTMLInputElement>("input[name], textarea[name], select[name]") ?? []) {
    const text = el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent?.trim();
    if (text && !labels[el.name]) labels[el.name] = text;
  }
  return labels;
}

/** The first control the browser does not accept, in the order of the form. */
const firstInvalid = (form: HTMLFormElement | null): HTMLInputElement | null =>
  [...(form?.querySelectorAll<HTMLInputElement>("input, textarea, select") ?? [])].find((el) => !el.disabled && !el.checkValidity()) ?? null;

/** Whether the element is wide enough for «Try it» beside the form. */
function useWide(ref: React.RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setWide(el.getBoundingClientRect().width >= WIDE_REM * rem);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return wide;
}

function EditorForm({
  assistant,
  data,
  section,
  onClose,
  onCreated,
}: {
  assistant: Assistant | null;
  data: EditorData;
  section: SectionKey | null;
  onClose: () => void;
  onCreated: (a: Assistant) => void;
}) {
  const { t, lang, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const readOnly = !can("config:write");
  const installation: AdminDefaults | null | undefined = data.installation;
  // The console's words when the form opened: a built-in text it shows stays recognised as one.
  const [ctx] = React.useState<FormContext>(() => ({ shown: builtInShown(t), selfTranslating: installation?.selfTranslating ?? null }));
  const [start] = React.useState<AssistantForm>(() => {
    if (assistant) return formOf(assistant, ctx);
    const aliases = data.models.map((m) => m.alias);
    return newForm(ctx, {
      language: installation?.language ?? null,
      // A new assistant's texts are in the installation's language, whatever the console's.
      greeting: installation?.assistant.greeting ?? t("Hi! How can I help you today?"),
      disclaimer: installation?.assistant.disclaimer ?? t("You are talking to an AI assistant. It can make mistakes: check important information."),
      modelAlias: aliases.includes("standard") || !aliases.length ? "standard" : aliases[0]!,
    });
  });
  /** The saved assistant the form is over (null until a new one is created). */
  const [saved, setSaved] = React.useState<Assistant | null>(assistant);
  const [opened, setOpened] = React.useState<AssistantForm>(start);
  const [form, setForm] = React.useState<AssistantForm>(start);
  const [revision, setRevision] = React.useState<number | undefined>(assistant ? revisionOf(assistant) : undefined);
  const [category, setCategory] = React.useState<SectionKey>(section ?? "general");
  const languageTab = useLanguageTabs();
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const [status, setStatus] = React.useState<string | null>(null);
  const [reviewing, setReviewing] = React.useState(false);
  const [after, setAfter] = React.useState<{ id: string; modelAlias: string | null } | null>(null);
  const [history, setHistory] = React.useState(false);
  const [restored, setRestored] = React.useState<Restored | null>(null);
  const [trying, setTrying] = React.useState(false);
  const formEl = React.useRef<HTMLFormElement>(null);
  const layout = React.useRef<HTMLDivElement>(null);
  const wide = useWide(layout) && !readOnly;
  const set = React.useCallback((patch: Partial<AssistantForm>) => setForm((f) => ({ ...f, ...patch })), []);
  const dirty = formChanged(opened, form);
  const guard = useUnsavedGuard(dirty && !readOnly);
  const refs = React.useMemo(() => refsOf(data), [data]);
  const words = React.useMemo(() => ({ t, lang, installation }), [t, lang, installation]);
  const afterDone = React.useCallback(() => setAfter(null), []);

  // What the save would change, setting by setting, and the categories they are in.
  const changes: DiffRow[] = React.useMemo(
    () => (saved ? configDiff(configOf(opened, opened, saved, ctx), configOf(form, opened, saved, ctx), refs, words) : []),
    [saved, opened, form, ctx, refs, words],
  );
  const changedSections = new Set<SectionKey>(changes.map((r) => sectionOf(r.key)));
  const refused = refusedFields(refusal);
  const refusedSections = new Set([...refused.keys()].map(sectionOf));

  // What to check before saving (views/assistants.js languageNotes), in words.
  const notes = React.useMemo(() => {
    const own = saved ? data.widgets.filter((w) => w.assistantId === saved.id) : [];
    const out: string[] = [];
    for (const n of languageNotes(form, own.map((w) => ({ name: w.name, language: w.defaultLocale ?? installation?.language ?? null })))) {
      if (n.kind === "choose-main") out.push(t("Choose the language of the main texts: widgets need it to show the texts in their language."));
      else if (n.kind === "main-has-version") out.push(t("{0} is the language of the main texts, so its own texts are not used.", languageInSentence(lang, n.code)));
      else out.push(t("Widget “{0}” is in {1} and these texts have none in {1}: it shows them in {2}.", n.widget, languageInSentence(lang, n.widgetLanguage), languageInSentence(lang, n.mainLanguage)));
    }
    const codes = form.codes.filter((c) => c !== form.mainLanguage);
    out.push(...versionNotes({ t, lang }, installation, codes.map((code) => ({ code, missing: missingTexts(form, code, ctx), onScreen: onScreen(form.versions[code] ?? EMPTY_VERSION) }))));
    return out;
  }, [form, saved, data.widgets, installation, t, lang, ctx]);

  // «Try it»: what the form holds now, also unsaved.
  const chat = useTryChat(() => previewDraft(form, saved ? opened : null, saved, ctx, t("New assistant")));

  /** Shows the category and the language a control is in, then `then` (focus, or the browser's message on it). */
  const reveal = (el: HTMLElement, then: () => void) => {
    const panel = el.closest<HTMLElement>("[data-category]")?.dataset.category;
    if (isSection(panel)) setCategory(panel);
    const tab = el.closest<HTMLElement>("[data-language-tab]")?.dataset.languageTab;
    if (tab) languageTab.onTab(tab);
    requestAnimationFrame(() => requestAnimationFrame(then));
  };

  const showRefusal = (err: unknown) => {
    const r = refusalWords({ t, lang }, err, labelsOf(formEl.current), (path, id) => {
      const list: readonly { id: string; name?: string; title?: string }[] =
        path === "sourceIds" ? data.sources : path === "actionIds" ? data.actions : path === "mcpServerIds" ? data.mcpServers : path === "playbookIds" ? data.playbooks : [];
      const x = list.find((i) => i.id === id);
      return x ? (x.title ?? x.name ?? null) : null;
    });
    // Items deleted meanwhile are unticked: the next save goes on without them.
    if (Object.keys(r.gone).length)
      setForm((f) => {
        const next = { ...f };
        for (const [path, ids] of Object.entries(r.gone)) {
          const k = path as "sourceIds" | "actionIds" | "mcpServerIds" | "playbookIds";
          if (Array.isArray(next[k])) next[k] = next[k].filter((id) => !ids.includes(id));
        }
        return next;
      });
    setRefusal(r);
    // The first refused value, in the order of the form, shows its category and takes the focus.
    const ids = [...refusedFields(r).keys()].map((p) => fieldId(FORM, p));
    requestAnimationFrame(() => {
      const first = [...(formEl.current?.querySelectorAll<HTMLElement>("input, textarea, select, button[role=checkbox]") ?? [])].find((el) =>
        ids.some((id) => el.id === id || el.id.startsWith(`${id}-`)),
      );
      if (first) reveal(first, () => first.focus());
      else document.getElementById("assistant-refusal")?.focus();
    });
  };

  /** The form as saved now: what is shown, what changes are counted from, the revision sent next. */
  const takeSaved = (out: Assistant) => {
    const now = formOf(out, ctx);
    setSaved(out);
    setOpened(now);
    setForm(now);
    setRevision(revisionOf(out));
    queryClient.setQueryData(key("assistant", out.id), out);
    void queryClient.invalidateQueries({ queryKey: key("assistants") });
    void queryClient.invalidateQueries({ queryKey: key("assistant-versions", out.id) });
  };

  const create = useMutation({
    mutationFn: () => api<Assistant>("/v1/admin/assistants", { method: "POST", body: createBody(form, ctx) }),
    onSuccess: (out) => {
      takeSaved(out);
      setStatus(t("Created. It answers visitors once a widget uses it."));
      onCreated(out);
    },
    onError: showRefusal,
  });

  const [note, setNote] = React.useState("");
  /** After someone else's save: what they changed, shown with this person's own changes before saving again. */
  const [theirs, setTheirs] = React.useState<DiffRow[] | null>(null);
  const save = useMutation({
    mutationFn: () => api<Assistant>(`/v1/admin/assistants/${saved!.id}`, { method: "PATCH", body: patchBody(form, opened, saved!, ctx, { revision, changeNote: note }) }),
    onSuccess: (out) => {
      const before = saved!;
      takeSaved(out);
      setReviewing(false);
      setNote("");
      setTheirs(null);
      setStatus(t("Saved as v{0}: visitors see it now.", out.version));
      // Another model type: offer its quality tests; then what its widgets still need.
      setAfter({ id: out.id, modelAlias: out.modelAlias !== before.modelAlias ? out.modelAlias : null });
    },
    onError: (err) => {
      // Saved meanwhile: the review says so and offers to reload.
      if (changedMeanwhile(err)) return;
      setReviewing(false);
      showRefusal(err);
    },
  });

  // Someone else saved meanwhile: their version, with this person's changes put back on it.
  const reload = useMutation({
    mutationFn: () => api<Assistant>(`/v1/admin/assistants/${saved!.id}`),
    onSuccess: (now) => {
      const theirForm = formOf(now, ctx);
      setTheirs(configDiff(configOf(opened, opened, saved, ctx), configOf(theirForm, theirForm, now, ctx), refs, words));
      setForm((mine) => keepMyChanges(opened, mine, theirForm));
      setOpened(theirForm);
      setSaved(now);
      setRevision(revisionOf(now));
      save.reset();
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || create.isPending || save.isPending) return;
    setRefusal(null);
    setStatus(null);
    const bad = firstInvalid(formEl.current);
    if (bad) {
      reveal(bad, () => bad.reportValidity());
      return;
    }
    if (!saved) {
      create.mutate();
      return;
    }
    if (!changes.length) {
      setStatus(t("Nothing to save: no setting changed."));
      return;
    }
    save.reset();
    reload.reset();
    setTheirs(null);
    setReviewing(true);
  };

  const close = () => guard.leave(onClose);
  const title = saved ? (readOnly ? saved.name : t("Edit {0}", saved.name)) : t("New assistant");
  const sectionProps: SectionProps = {
    form,
    set,
    setForm,
    data,
    refused,
    readOnly,
    assistant: saved,
    ctx,
    languageTab,
    templates: saved || readOnly ? undefined : <TemplatePicker form={form} setForm={setForm} blank={start} ctx={ctx} installation={installation} />,
  };
  const panels: Record<SectionKey, React.ReactNode> = {
    general: <GeneralSection {...sectionProps} />,
    texts: <TextsSection {...sectionProps} />,
    knowledge: <KnowledgeSection {...sectionProps} />,
    official: <OfficialSection {...sectionProps} />,
    answers: <AnswersSection {...sectionProps} />,
    handoff: <HandoffSection {...sectionProps} />,
    safety: <SafetySection {...sectionProps} />,
    advanced: <AdvancedSection {...sectionProps} />,
  };
  const unsaved = saved ? (changes.length ? plural(changes.length, "1 change not saved", "{0} changes not saved") : t("No changes to save.")) : t("Not created yet.");
  const busy = create.isPending || save.isPending;

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="mb-2" onClick={close}>
        <ArrowLeft aria-hidden="true" />
        {t("All assistants")}
      </Button>
      <PageHeading
        title={title}
        description={saved ? t("Changes go live for visitors as soon as they are saved.") : t("Name it, choose what it answers from, then create it.")}
        actions={
          <>
            {readOnly || wide ? null : (
              <Button type="button" variant="outline" onClick={() => setTrying(true)}>
                <MessageCircleQuestion aria-hidden="true" />
                {t("Try it")}
              </Button>
            )}
            {saved ? (
              <Button type="button" variant="outline" onClick={() => setHistory(true)}>
                <History aria-hidden="true" />
                {t("History")}
              </Button>
            ) : null}
          </>
        }
      />
      {restored && saved ? (
        <RestoredNotice
          assistantId={saved.id}
          restored={restored}
          blocked={dirty ? t("Save or discard your changes to undo the restore.") : null}
          onUndone={(out) => takeSaved(out)}
          onDismiss={() => setRestored(null)}
        />
      ) : null}
      <div ref={layout} className={wide ? "grid grid-cols-3 items-start gap-6" : ""}>
        <form
          id="assistant-form"
          ref={formEl}
          noValidate
          onSubmit={submit}
          aria-label={title}
          // A focused field is never under the save bar at the bottom, nor under the phone's bar at the top.
          className={`flex min-w-0 flex-col gap-5 [&_:is(input,textarea,select,button)]:scroll-mt-20 [&_:is(input,textarea,select,button)]:scroll-mb-28 ${wide ? "col-span-2" : ""}`}
        >
          {readOnly ? <p className="text-sm text-muted-foreground">{t("Your role can see these settings but not change them.")}</p> : null}
          <Tabs value={category} onValueChange={(v) => isSection(v) && setCategory(v)}>
            {/* Phones: the categories as one choice, so the fields start near the top of the screen (as on Settings). */}
            <div className="md:hidden">
              <label htmlFor="assistant-category" className="mb-1.5 block text-sm font-medium">
                {t("Category")}
              </label>
              <NativeSelect id="assistant-category" className="w-full" value={category} onChange={(e) => isSection(e.target.value) && setCategory(e.target.value)}>
                {SECTIONS.map((s) => (
                  <NativeSelectOption key={s.key} value={s.key}>
                    {refusedSections.has(s.key) ? `${t(s.label)} · ${t("a value to correct")}` : changedSections.has(s.key) ? `${t(s.label)} · ${t("changed")}` : t(s.label)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <TabsList aria-label={t("Settings")} className="max-md:hidden">
              {SECTIONS.map((s) => (
                <TabsTrigger key={s.key} value={s.key}>
                  {t(s.label)}
                  {refusedSections.has(s.key) ? (
                    <>
                      <AlertCircle aria-hidden="true" className="text-destructive" />
                      <span className="sr-only">, {t("a value to correct")}</span>
                    </>
                  ) : changedSections.has(s.key) ? (
                    <>
                      <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
                      <span className="sr-only">, {t("changed")}</span>
                    </>
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
            {SECTIONS.map((s) => (
              <TabsContent key={s.key} value={s.key} forceMount hidden={category !== s.key} data-category={s.key}>
                <p className="text-sm text-muted-foreground">{t(s.intro)}</p>
                {panels[s.key]}
              </TabsContent>
            ))}
          </Tabs>
          {refusal ? (
            <Alert variant="destructive" id="assistant-refusal" tabIndex={-1}>
              <AlertCircle aria-hidden="true" />
              <AlertDescription>
                {refusal.text.split("\n").map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
                <TechnicalDetails text={refusal.technical} />
              </AlertDescription>
            </Alert>
          ) : null}
          {!saved && notes.length ? <SaveNotes id="assistant-notes" lines={notes} /> : null}
          {readOnly ? null : (
            <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background px-4 py-3 sm:mx-0 sm:rounded-lg sm:border">
              <p role="status" className="text-sm text-muted-foreground">
                {status ?? unsaved}
              </p>
              <Button type="submit" disabled={busy} aria-describedby={!saved && notes.length ? "assistant-notes" : undefined}>
                {busy ? <Spinner aria-hidden="true" /> : null}
                {saved ? t("Save") : t("Create")}
              </Button>
            </div>
          )}
        </form>
        {wide ? (
          <aside aria-labelledby="assistant-try-title" className="sticky top-6 flex max-h-[calc(100dvh-(--spacing(12)))] min-h-96 flex-col gap-3 rounded-xl border bg-card p-4">
            <h2 id="assistant-try-title" className="font-heading text-lg font-semibold text-heading">
              {t("Try it")}
            </h2>
            <TryPanel chat={chat} idPrefix="assistant-try" />
          </aside>
        ) : null}
      </div>

      {!wide && !readOnly ? (
        <Sheet open={trying} onOpenChange={setTrying}>
          <SheetContent side="right" className="w-full sm:max-w-lg">
            <SheetHeader>
              <SheetTitle>{t("Try it")}</SheetTitle>
              <SheetDescription>{saved ? saved.name : t("New assistant")}</SheetDescription>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
              <TryPanel chat={chat} idPrefix="assistant-try-sheet" />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}

      {reviewing && saved ? (
        <ReviewDialog
          changes={changes}
          theirs={theirs}
          notes={notes}
          note={note}
          setNote={setNote}
          saving={save.isPending}
          conflict={changedMeanwhile(save.error)}
          reloading={reload.isPending}
          reloadError={reload.error}
          onReload={() => reload.mutate()}
          onSave={() => save.mutate()}
          onCancel={() => setReviewing(false)}
        />
      ) : null}
      {history && saved ? (
        <HistoryDialog
          assistant={saved}
          refs={refs}
          canWrite={!readOnly}
          restoreBlocked={dirty ? t("Save or discard your changes before restoring a version.") : null}
          onClose={() => setHistory(false)}
          onRestored={(r) => {
            takeSaved(r.assistant);
            setRestored(r);
          }}
        />
      ) : null}
      {after ? <AfterSave assistantId={after.id} modelAlias={after.modelAlias} onDone={afterDone} /> : null}
      {guard.prompt}
    </>
  );
}

/** What a save changes, before it is made: it goes live for visitors at once. */
function ReviewDialog({
  changes,
  theirs,
  notes,
  note,
  setNote,
  saving,
  conflict,
  reloading,
  reloadError,
  onReload,
  onSave,
  onCancel,
}: {
  changes: DiffRow[];
  theirs: DiffRow[] | null;
  notes: string[];
  note: string;
  setNote: (v: string) => void;
  saving: boolean;
  conflict: boolean;
  reloading: boolean;
  reloadError: unknown;
  onReload: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open onOpenChange={(o) => o || saving || onCancel()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("Save these changes?")}</DialogTitle>
          <DialogDescription>{t("Visitors see them as soon as they are saved.")}</DialogDescription>
        </DialogHeader>
        {conflict ? (
          <Alert variant="warning">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription>
              <p>{t("Someone else saved this assistant meanwhile, so your changes were not saved.")}</p>
              <p>{t("Reload their version: your changes are kept on it, and you see what each of you changed before saving again.")}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        {reloadError ? <ErrorNotice error={reloadError} /> : null}
        {theirs ? (
          <section className="flex flex-col gap-2" aria-labelledby="review-theirs">
            <h3 id="review-theirs" className="font-semibold text-heading">
              {t("Changed by the other person")}
            </h3>
            <p role="status" className="text-sm">
              {t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}
            </p>
            <DiffTable rows={theirs} label={t("Changed by the other person")} before={t("When you opened it")} after={t("Their version")} />
          </section>
        ) : null}
        <section className="flex flex-col gap-2" aria-labelledby="review-mine">
          <h3 id="review-mine" className="font-semibold text-heading">
            {t("Your changes")}
          </h3>
          <DiffTable rows={changes} label={t("Your changes")} before={t("Live now")} after={t("After saving")} />
        </section>
        <SaveNotes id="review-notes" lines={notes} />
        <TextField
          form={FORM}
          path="changeNote"
          label={t("Change note (optional)")}
          maxLength={300}
          placeholder={t("e.g. New opening hours for the summer")}
          value={note}
          onChange={setNote}
          hint={t("Kept in the version history.")}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            {t("Cancel")}
          </Button>
          {conflict ? (
            <Button type="button" onClick={onReload} disabled={reloading}>
              {reloading ? <Spinner aria-hidden="true" /> : null}
              {t("Reload and keep my changes")}
            </Button>
          ) : (
            <Button type="button" onClick={onSave} disabled={saving || !changes.length} aria-describedby={notes.length ? "review-notes" : undefined}>
              {saving ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** «Start from» a template, for a new assistant (views/assistants.js templatePick): fills its texts and settings. */
function TemplatePicker({
  form,
  setForm,
  blank,
  ctx,
  installation,
}: {
  form: AssistantForm;
  setForm: React.Dispatch<React.SetStateAction<AssistantForm>>;
  blank: AssistantForm;
  ctx: FormContext;
  installation: AdminDefaults | null | undefined;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const listed = (locale: string) => ({
    queryKey: key("assistant-templates", locale),
    queryFn: ({ signal }: { signal: AbortSignal }) => api<AssistantTemplate[]>(`/v1/admin/assistant-templates?locale=${locale}`, { signal }),
    staleTime: Infinity,
  });
  // Listed in the console's language.
  const templates = useQuery(listed(templateLocale(lang)));
  /** Every template's name in every language read: a name a template gave is replaced by the next one picked. */
  const names = React.useRef(new Set<string>());
  for (const x of templates.data ?? []) names.current.add(x.name);
  const picking = React.useRef("");
  const [failed, setFailed] = React.useState(false);
  // A list that cannot load leaves the blank form, as the classic page does.
  if (templates.isError || !templates.data?.length) return null;
  const all = templates.data;
  const chosen = all.find((x) => x.id === form.templateId);
  const pick = async (id: string) => {
    picking.current = id;
    setFailed(false);
    if (!id) {
      setForm((f) => withoutTemplate(f, blank, names.current));
      return;
    }
    // The texts fill the form in the main texts' language (English when templates have none in it).
    const locale = templateLocale(form.mainLanguage || installation?.language || lang);
    const inLocale = await queryClient.fetchQuery({ ...listed(locale) }).catch(() => null);
    if (picking.current !== id) return;
    for (const x of inLocale ?? []) names.current.add(x.name);
    const own = inLocale?.find((x) => x.id === id) ?? all.find((x) => x.id === id);
    if (!own) {
      setFailed(true);
      return;
    }
    setForm((f) => withTemplate(f, blank, own, inLocale ? locale : templateLocale(lang), names.current, ctx));
  };
  return (
    <SelectField
      form={FORM}
      path="templateId"
      label={t("Start from")}
      className="sm:max-w-sm"
      value={form.templateId}
      onChange={(id) => void pick(id)}
      options={[["", t("Blank assistant")] as const, ...all.map((x) => [x.id, x.name] as const)]}
      hint={
        failed
          ? t("This template could not be read. Try again.")
          : chosen
            ? `${chosen.description} ${t("Fits: {0}.", chosen.fitsFor)}`
            : t("Fills instructions, texts and settings for a common use. You can change everything afterwards.")
      }
    />
  );
}
