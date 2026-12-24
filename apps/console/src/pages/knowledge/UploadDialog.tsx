/**
 * Upload files to a source filled by hand (views/knowledge.js uploadDialog): one request with every file chosen, and
 * the result of each, saved, unchanged or why it was not added, in words.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KNOWLEDGE_FILE_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_FILES, type FileUploadResult, type KnowledgeSource } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { intoView } from "../../inView";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { FORM_STACK, FormField } from "../../shell/form";
import { LongText } from "../../shell/LongText";
import { isOne } from "../../words";
import { filesProblem, uploadProblem } from "./sourceWords";

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json";

export function UploadDialog({ source: s, onClose, onCloseAutoFocus }: { source: KnowledgeSource; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const bytes = formats(lang).bytes;
  const [files, setFiles] = React.useState<File[]>([]);
  /** Upload pressed with no file chosen, or with files it does not send (counted): said on the field, which then takes focus (GOV.UK: no disabled button). */
  const [missing, setMissing] = React.useState(0);
  React.useEffect(() => {
    if (missing) document.getElementById("upload-files")?.focus();
  }, [missing]);
  const upload = useMutation({
    mutationFn: (chosen: File[]) => {
      const body = new FormData();
      for (const file of chosen) body.append("file", file);
      return api<FileUploadResult>(`/v1/admin/sources/${s.id}/files`, { method: "POST", body });
    },
  });
  const finish = () => {
    // The list of sources counts the documents again.
    if (upload.isSuccess) void queryClient.invalidateQueries({ queryKey: key("sources") });
    onClose();
  };
  const n = files.length;
  /** Too many or too large: said as soon as they are chosen, before anything is sent. */
  const wrong = filesProblem(t, files, bytes);

  return (
    <Dialog open onOpenChange={(o) => o || upload.isPending || finish()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <LongText>{t("Upload to {0}", s.name)}</LongText>
          </DialogTitle>
          <DialogDescription>{t("A file with the same name replaces the earlier version.")}</DialogDescription>
        </DialogHeader>
        <form
          id="upload-form"
          noValidate
          className={FORM_STACK}
          onSubmit={(e) => {
            e.preventDefault();
            if (upload.isPending) return;
            if (!n || wrong) {
              setMissing((m) => m + 1);
              return;
            }
            upload.mutate(files);
          }}
        >
          <FormField id="upload-files" label={t("Files")} error={wrong ?? (missing ? t("Choose one or more files.") : undefined)} hint={t("PDF, Word, Markdown, HTML, text, CSV or JSON: at most {0} files and {1} at a time, up to {2} each.", KNOWLEDGE_UPLOAD_MAX_FILES, bytes(KNOWLEDGE_UPLOAD_MAX_BYTES), bytes(KNOWLEDGE_FILE_MAX_BYTES))} more={t("Word files as .docx. A scanned PDF needs text recognition (OCR) first.")}>
            {(p) => (
              <Input
                {...p}
                type="file"
                required
                multiple
                accept={ACCEPT}
                onChange={(e) => {
                  setFiles([...(e.target.files ?? [])]);
                  setMissing(0);
                  upload.reset();
                }}
              />
            )}
          </FormField>
        </form>
        <div aria-live="polite" className="flex flex-col gap-3">
          {upload.isPending ? <p className="text-sm text-muted-foreground">{isOne(lang, n) ? t("Reading {0} file…", n) : t("Reading {0} files…", n)}</p> : null}
          {upload.isError ? (
            <div ref={intoView}>
              <ErrorNotice error={upload.error} />
            </div>
          ) : null}
          {upload.isSuccess ? (
            <ul ref={intoView} className="flex flex-col divide-y rounded-lg border" aria-label={t("Result")}>
              {upload.data.results.map((r, i) => {
                const why = r.error ? uploadProblem(t, r, bytes) : null;
                return (
                  <li key={`${r.name}-${i}`} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 font-medium wrap-anywhere" dir="auto">
                        <LongText>{r.name}</LongText>
                      </span>
                      {r.error ? (
                        <Badge variant="attention">
                          <BadgeDot />
                          {t("not added")}
                        </Badge>
                      ) : (
                        <Badge variant={r.changed ? "success" : "neutral"}>
                          <BadgeDot />
                          {r.changed ? t("saved") : t("unchanged")}
                        </Badge>
                      )}
                    </div>
                    {r.error ? (
                      <div>
                        <p>{why ?? t("This file could not be added.")}</p>
                        {/* The limits of a page too large to read whole are in the server's words. */}
                        {why && !r.pageLimits ? null : <TechnicalDetails text={r.error} />}
                      </div>
                    ) : r.title ? (
                      <span className="wrap-anywhere text-muted-foreground" dir="auto">
                        <LongText>{r.title}</LongText>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={upload.isPending} onClick={finish}>
            {t("Close")}
          </Button>
          <Button type="submit" form="upload-form" disabled={upload.isPending}>
            {upload.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Upload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
