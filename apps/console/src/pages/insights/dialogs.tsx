/**
 * What Insights does with a visitor's question: add it to a test set (the classic console's addToSuite, views/evals.js)
 * or to an assistant's suggested questions (addSuggestionDialog, views/insights.js). Both start from the question as
 * shown (masked), ask before typed text is dropped, and stay open with the reason when the server refuses. Neither
 * resource carries a revision: a case is added to the set, and a suggestion is added to the list as it is when saved
 * (the server leaves a question already there as it is), so nothing someone saved meanwhile is written over.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { useI18n } from "@m-ai-a/ui/i18n";
import { intoView } from "../../inView";
import { languageName, useInstallation } from "../../languages/installation";
import { PageLink, useClosedPage } from "../../links";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { FORM_STACK, FormField, FormRow } from "../../shell/form";
import { useUnsavedGuard } from "../../shell/unsaved";
import { VisitorWords } from "../../knowledge/VisitorWords";
import { useTestSets } from "../../testSets";
import { phrases, suggestionBody } from "./insightsText";

/**
 * A text field that must not be empty, said under the field as the console's other forms do (not the browser's own
 * bubble): `check` before saving marks it and moves the focus there.
 */
function useRequired() {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [missing, setMissing] = React.useState(false);
  return {
    ref,
    missing,
    clear: () => setMissing(false),
    check: (text: string) => {
      const ok = text.trim() !== "";
      setMissing(!ok);
      if (!ok) ref.current?.focus();
      return ok;
    },
  };
}

/** Saving, the refusal, and closing: the dialog stays while a save is on its way, and asks before typed text goes. */
function useSave(dirty: boolean, onClose: () => void) {
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const guard = useUnsavedGuard(dirty);
  const close = () => (busy ? undefined : guard.leave(onClose));
  const save = async (call: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await call();
      onClose();
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, guard, close, save };
}

/**
 * A question as a case of a test set, with the phrases its answer must hold; `onAdded` once it is saved. `assistant`:
 * the assistant Insights is filtered by, whose test set is chosen first (the questions shown are its own).
 */
export function AddToTestSetDialog({ question, assistant, onAdded, onClose }: { question: string; assistant?: string; onAdded?: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const id = React.useId();
  const closed = useClosedPage("evals");
  const suites = useTestSets();
  // A test set made meanwhile in another tab or window (the link of "no test set yet") is here on the way back. The
  // console reads nothing again on focus; this list does, while the dialog is open.
  const { refetch } = suites;
  React.useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void refetch({ cancelRefetch: false });
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [refetch]);
  const list = suites.data ?? [];
  const [suite, setSuite] = React.useState("");
  const chosen = suite || list.find((s) => s.assistantId === assistant)?.id || list[0]?.id || "";
  const [text, setText] = React.useState(question);
  const [must, setMust] = React.useState("");
  const { busy, failed, guard, close, save } = useSave(Boolean(suite) || text !== question || must !== "", onClose);
  const asked = useRequired();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!asked.check(text)) return;
    void save(async () => {
      await api(`/v1/admin/evals/${encodeURIComponent(chosen)}/cases`, { method: "POST", body: { cases: [{ question: text.trim(), mustInclude: phrases(must), fromVisitor: true }] } });
      onAdded?.();
      await queryClient.invalidateQueries({ queryKey: key("evals") });
    });
  };
  return (
    <Dialog open onOpenChange={(open) => open || close()}>
      {/* The whole screen on a phone, as the window that writes the answer beside it: at large text every field and hint
          is in sight above the footer as it opens. */}
      <DialogContent size="reader" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Add to a test set")}</DialogTitle>
          <DialogDescription>{t("Each run of the test set asks the question again and checks the answer.")}</DialogDescription>
        </DialogHeader>
        {suites.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : suites.isError && !suites.data ? (
          <LoadError title={t("The test sets could not be loaded")} error={suites.error} retry={() => void suites.refetch()} />
        ) : !list.length ? (
          <p>
            {t("There is no test set yet.")}{" "}
            {closed ? (
              t("The customer's own people see to it.")
            ) : (
              <PageLink pageId="evals" className="font-medium text-primary underline underline-offset-4">
                {t("Create one in Quality tests")}
              </PageLink>
            )}
          </p>
        ) : (
          <form id={`${id}-form`} onSubmit={submit} noValidate className={FORM_STACK}>
            <FormField id={`${id}-suite`} label={t("Test set")}>
              {(p) => (
                <NativeSelect {...p} value={chosen} onChange={(e) => setSuite(e.target.value)} className="w-full">
                  {list.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField id={`${id}-question`} label={t("Question")} error={asked.missing ? t("Write the question.") : undefined}>
              {(p) => (
                <Textarea
                  {...p}
                  ref={asked.ref}
                  rows={2}
                  maxLength={4000}
                  dir="auto"
                  required
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    asked.clear();
                  }}
                />
              )}
            </FormField>
            {/* On a phone, where a longer question already takes the height, the field starts one line high and grows
                with each phrase, as the textarea does everywhere. */}
            <FormField id={`${id}-must`} label={t("Expected phrases in the answer (optional)")} hint={t("One phrase per line.")}>
              {(p) => <Textarea {...p} rows={2} dir="auto" value={must} onChange={(e) => setMust(e.target.value)} className="max-sm:min-h-0" />}
            </FormField>
            {/* The server names a case's fields under cases.0. */}
            <div aria-live="polite" className="empty:hidden">
              {failed ? (
                <div ref={intoView}>
                  <ErrorNotice error={failed} labels={{ "cases.0.question": t("Question"), "cases.0.mustInclude": t("Expected phrases in the answer") }} />
                </div>
              ) : null}
            </div>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          {list.length ? (
            <Button type="submit" form={`${id}-form`} disabled={busy}>
              {busy ? <Spinner aria-hidden="true" /> : null}
              {t("Add")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}

/**
 * A visitor's question as a suggested question of an assistant, in the list of one of its languages. The server masks
 * personal data; while the text stays as the visitor wrote it, the console marks where it came from. `assistant`: the
 * assistant Insights is filtered by, chosen first (the questions shown are its own).
 */
export function AddSuggestionDialog({ question, assistant, onAdded, onClose }: { question: string; assistant?: string; onAdded?: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const installation = useInstallation().data;
  const id = React.useId();
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  const list = assistants.data ?? [];
  const [picked, setPicked] = React.useState("");
  const a = list.find((x) => x.id === picked) ?? list.find((x) => x.id === assistant) ?? list[0];
  const [language, setLanguage] = React.useState("");
  const asked = question.trim();
  const [text, setText] = React.useState(asked);
  const { busy, failed, guard, close, save } = useSave(Boolean(picked) || Boolean(language) || text !== asked, onClose);
  const closed = useClosedPage("assistants");
  const versions = a ? Object.keys(a.texts ?? {}).filter((code) => code !== a.mainLanguage) : [];
  const lang = versions.includes(language) ? language : "";
  const current = a ? ((lang ? a.texts?.[lang]?.suggestions : a.suggestions) ?? []) : [];
  const visitors = text.trim() === asked;
  const written = useRequired();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!a || !written.check(text)) return;
    void save(async () => {
      await api(`/v1/admin/assistants/${encodeURIComponent(a.id)}/suggestions`, { method: "POST", body: suggestionBody(text, asked, lang) });
      onAdded?.();
      await queryClient.invalidateQueries({ queryKey: key("assistants") });
    });
  };
  return (
    <Dialog open onOpenChange={(open) => open || close()}>
      <DialogContent size="reader" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Add to suggested questions")}</DialogTitle>
          {/* Where the question goes; the language only when there is one to choose. What saving does to the text is
              said under the field, where it is read while writing. */}
          <DialogDescription>
            {versions.length ? t("The question shows on the chat's start screen, in the language chosen.") : t("The question shows on the chat's start screen.")}
          </DialogDescription>
        </DialogHeader>
        {assistants.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : assistants.isError && !assistants.data ? (
          <LoadError title={t("The assistants could not be loaded")} error={assistants.error} retry={() => void assistants.refetch()} />
        ) : !a ? (
          <p>
            {t("There is no assistant yet.")}{" "}
            {closed ? (
              t("The customer's own people see to it.")
            ) : (
              <PageLink pageId="assistants" className="font-medium text-primary underline underline-offset-4">
                {t("Create one in Assistants")}
              </PageLink>
            )}
          </p>
        ) : (
          <form id={`${id}-form`} onSubmit={submit} noValidate className={FORM_STACK}>
            {/* Side by side, as the classic console's; the assistant takes the row when there is no other language, and
                each its own row when a name would be cut at half the width. */}
            <FormRow whole={list.map((x) => x.name)}>
              <FormField id={`${id}-assistant`} label={t("Assistant")}>
                {(p) => (
                  <NativeSelect
                    {...p}
                    className="w-full"
                    value={a.id}
                    onChange={(e) => {
                      setPicked(e.target.value);
                      setLanguage("");
                    }}
                  >
                    {list.map((x) => (
                      <NativeSelectOption key={x.id} value={x.id}>
                        {x.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              {versions.length ? (
                <FormField id={`${id}-language`} label={t("Language")}>
                  {(p) => (
                    <NativeSelect {...p} value={lang} onChange={(e) => setLanguage(e.target.value)} className="w-full">
                      <NativeSelectOption value="">{a.mainLanguage ? languageName(a.mainLanguage, installation) : t("Main texts")}</NativeSelectOption>
                      {versions.map((code) => (
                        <NativeSelectOption key={code} value={code}>
                          {languageName(code, installation)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              ) : null}
            </FormRow>
            <div>
              <FormField
                id={`${id}-text`}
                label={t("Suggested question")}
                error={written.missing ? t("Write the question.") : undefined}
                hint={t("Email addresses and phone numbers are masked when saved.")}
                describedBy={`${id}-current`}
              >
                {(p) => (
                  <Textarea
                    {...p}
                    ref={written.ref}
                    rows={2}
                    maxLength={120}
                    dir="auto"
                    required
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      written.clear();
                    }}
                  />
                )}
              </FormField>
              <VisitorWords shown={visitors} />
            </div>
            <p id={`${id}-current`} dir="auto" className="text-sm text-muted-foreground">
              {current.length ? t("Already suggested: {0}", current.join(" · ")) : versions.length ? t("No suggested questions in this language yet.") : t("No suggested questions yet.")}
            </p>
            <div aria-live="polite" className="empty:hidden">
              {failed ? (
                <div ref={intoView}>
                  <ErrorNotice error={failed} labels={{ text: t("Suggested question") }} />
                </div>
              ) : null}
            </div>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          {a ? (
            <Button type="submit" form={`${id}-form`} disabled={busy}>
              {busy ? <Spinner aria-hidden="true" /> : null}
              {t("Add")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
      {guard.prompt}
    </Dialog>
  );
}
