/**
 * Try a search (views/knowledge.js searchTester): the passages an assistant would read for a question, from public
 * knowledge and the access groups written, the same search a website's developers run through the API.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import type { Assistant } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { intoView } from "../../inView";
import { api } from "../../session/api";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { FORM_STACK } from "../../shell/form";
import { SelectField, TextField } from "../../shell/formFields";

interface Found {
  /** `glossary`: added by the organization's search glossary (1.0.55), as answers get it. */
  results: { title: string; url: string | null; snippet: string; glossary?: boolean }[];
}

const FORM = "search";

export function SearchDialog({ assistants, onClose, onCloseAutoFocus }: { assistants: Assistant[]; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const [assistant, setAssistant] = React.useState(assistants[0]!.id);
  const [question, setQuestion] = React.useState("");
  const [groups, setGroups] = React.useState("");
  const chosen = assistants.find((a) => a.id === assistant);
  // Without sources the assistant searches nothing: said instead of "nothing found".
  const noSources = Boolean(chosen && chosen.sourceIds.length === 0);
  const search = useMutation({
    mutationFn: (p: { assistant: string; q: string; access: string }) => {
      const params = new URLSearchParams({ q: p.q, ...(p.access ? { access: p.access } : {}) });
      return api<Found>(`/v1/admin/assistants/${p.assistant}/search?${params}`);
    },
  });
  const run = (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || noSources || search.isPending) return;
    search.mutate({ assistant, q, access: groups.trim() });
  };

  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      {/* The whole screen on a phone, as the source window: the question's example whole at large text, and the
          passages found below it with the width they need. */}
      <DialogContent size="reader" onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Test search")}</DialogTitle>
          <DialogDescription>
            {t("The passages the assistant would read for this question.")}
          </DialogDescription>
        </DialogHeader>
        <form id="search-form" className={FORM_STACK} onSubmit={run}>
          <SelectField
            form={FORM}
            path="assistant"
            label={t("Assistant")}
            value={assistant}
            onChange={(v) => {
              setAssistant(v);
              search.reset();
            }}
            options={assistants.map((a) => [a.id, a.name] as const)}
          />
          <TextField form={FORM} path="q" label={t("Question")} type="search" required autoFocus placeholder={t("e.g. {0}", t("When are you open?"))} value={question} onChange={setQuestion} />
          <TextField
            form={FORM}
            path="access"
            label={t("Access groups (optional)")}
            placeholder={t("e.g. {0}", "staff, hr")}
            value={groups}
            onChange={setGroups}
            hint={t("Comma-separated. Empty: only what everyone may read.")}
          />
        </form>
        <div aria-live="polite" className="flex flex-col gap-3">
          {noSources && chosen ? (
            <Alert variant="warning" id="search-no-sources">
              <AlertTriangle aria-hidden="true" />
              <AlertDescription>{t("“{0}” has no knowledge sources, so it finds nothing. Choose its sources in Assistants (Knowledge).", chosen.name)}</AlertDescription>
            </Alert>
          ) : null}
          {search.isPending ? <p className="text-sm text-muted-foreground">{t("Searching…")}</p> : null}
          {search.isError ? (
            <div ref={intoView}>
              <ErrorNotice error={search.error} />
            </div>
          ) : null}
          {search.isSuccess ? (
            search.data.results.length ? (
              <ol ref={intoView} className="flex flex-col divide-y rounded-lg border" aria-label={t("Results")}>
                {search.data.results.map((x, i) => (
                  <li key={i} className="flex flex-col gap-1 px-3 py-2.5 text-sm" dir="auto">
                    {/^https?:\/\//i.test(x.url ?? "") ? (
                      <a href={x.url!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium break-words text-primary underline-offset-4 hover:underline">
                        {x.title}
                        <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
                        <span className="sr-only">{t("(opens in a new tab)")}</span>
                      </a>
                    ) : (
                      <span className="font-medium break-words">{x.title}</span>
                    )}
                    {x.glossary ? <p className="text-xs text-muted-foreground">{t("Found through the search glossary")}</p> : null}
                    <p className="break-words text-muted-foreground">{x.snippet}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p ref={intoView} className="text-sm text-muted-foreground">{t("Nothing found. Visitors asking this get no grounded answer: add or fix a document.")}</p>
            )
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
          <Button type="submit" form="search-form" disabled={search.isPending || noSources} aria-describedby={noSources ? "search-no-sources" : undefined}>
            {search.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Search")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
