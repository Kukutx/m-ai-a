/**
 * Upload files to a source filled by hand (views/knowledge.js uploadDialog): one request with every file chosen, and
 * the result of each, saved, unchanged or why it was not added, in words.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FileUploadResult, KnowledgeSource } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, TechnicalDetails } from "../../shell/ErrorNotice";
import { isOne } from "../../words";
import { uploadProblem } from "./sourceWords";

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json";

export function UploadDialog({ source: s, onClose, onCloseAutoFocus }: { source: KnowledgeSource; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const bytes = formats(lang).bytes;
  const [files, setFiles] = React.useState<File[]>([]);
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

  return (
    <Dialog open onOpenChange={(o) => o || upload.isPending || finish()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Upload to {0}", s.name)}</DialogTitle>
          <DialogDescription>{t("A file with the same name replaces the earlier version.")}</DialogDescription>
        </DialogHeader>
        <form
          id="upload-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (n && !upload.isPending) upload.mutate(files);
          }}
        >
          <Field>
            <FieldLabel htmlFor="upload-files">{t("Files")}</FieldLabel>
            <Input
              id="upload-files"
              type="file"
              multiple
              accept={ACCEPT}
              aria-describedby="upload-files-hint"
              onChange={(e) => {
                setFiles([...(e.target.files ?? [])]);
                upload.reset();
              }}
            />
            <FieldDescription id="upload-files-hint">
              {t("PDF, Word (.docx), Markdown, HTML, text, CSV or JSON, up to 20 MB each. Scanned PDFs need OCR first.")}
            </FieldDescription>
          </Field>
        </form>
        <div aria-live="polite" className="flex flex-col gap-3">
          {upload.isPending ? <p className="text-sm text-muted-foreground">{isOne(lang, n) ? t("Reading {0} file…", n) : t("Reading {0} files…", n)}</p> : null}
          {upload.isError ? <ErrorNotice error={upload.error} /> : null}
          {upload.isSuccess ? (
            <ul className="flex flex-col divide-y rounded-lg border" aria-label={t("Result")}>
              {upload.data.results.map((r, i) => {
                const why = r.error ? uploadProblem(t, r, bytes) : null;
                return (
                  <li key={`${r.name}-${i}`} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 font-medium break-words" dir="auto">
                        {r.name}
                      </span>
                      {r.error ? (
                        <Badge variant="destructive">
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
                      <span className="break-words text-muted-foreground" dir="auto">
                        {r.title}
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
          <Button type="submit" form="upload-form" disabled={!n || upload.isPending}>
            {upload.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Upload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
