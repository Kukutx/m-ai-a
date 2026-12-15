/**
 * What a refused or failed call says to the person, as the classic console's errorNotice (lib/ui.js): one plain
 * sentence in the console's language from the server's stable code, never its raw text; that text, for whoever runs
 * the server, folded under "Technical details".
 */
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import type { I18n } from "@m-ai-a/ui/i18n";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { ApiError } from "../session/api";

export interface ErrorWords {
  text: string;
  /** For whoever runs the server; null when the sentence says it all. */
  technical: string | null;
}

/** A save refused because someone else saved meanwhile (the revision check, 409 `changed`). */
export const changedMeanwhile = (err: unknown): boolean => err instanceof ApiError && err.status === 409 && err.reason === "changed";

export function errorWords(t: I18n["t"], err: unknown): ErrorWords {
  if (!(err instanceof ApiError)) return { text: t("Something went wrong. Try again."), technical: err instanceof Error ? err.message : null };
  const raw = [err.message, err.details ? JSON.stringify(err.details) : null].filter(Boolean).join("\n") || null;
  if (err.status === 0) return { text: t("The server cannot be reached. Check the connection and try again."), technical: null };
  if (changedMeanwhile(err)) return { text: t("Someone else changed this meanwhile. Reload to see it as it is now; what you typed is kept."), technical: null };
  if (err.status === 403 && err.code === "forbidden") return { text: t("Your role does not allow this. Ask an administrator."), technical: raw };
  if (err.status === 404) return { text: t("It no longer exists: someone may have deleted it meanwhile."), technical: raw };
  if (err.status === 400) return { text: t("Some values are not valid. Check them and try again."), technical: raw };
  if (err.status === 429) return { text: t("Too many attempts. Wait a few minutes and try again."), technical: null };
  if (err.status === 503) return { text: t("The server is busy. Try again in a moment."), technical: null };
  return { text: t("The server could not do this (error {0}). Try again; if it keeps happening, tell whoever runs the server.", err.status), technical: [err.code, raw].filter(Boolean).join("\n") || null };
}

/** The server's own words, folded away. */
export function TechnicalDetails({ text }: { text: string | null | undefined }) {
  const { t } = useI18n();
  if (!text) return null;
  return (
    <details className="mt-1 text-sm">
      <summary className="cursor-pointer text-muted-foreground">{t("Technical details")}</summary>
      <code className="mt-1 block font-mono text-xs break-words whitespace-pre-wrap">{text}</code>
    </details>
  );
}

/** A refused call where it happened: the sentence, the details folded, and a way to try again when there is one. */
export function ErrorNotice({ error, title, retry }: { error: unknown; title?: string; retry?: () => void }) {
  const { t } = useI18n();
  const w = errorWords(t, error);
  return (
    <Alert variant="destructive">
      <AlertCircle />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>
        <p>{w.text}</p>
        <TechnicalDetails text={w.technical} />
        {retry ? (
          <Button variant="outline" size="sm" className="mt-2" onClick={retry}>
            {t("Try again")}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** A section that could not be loaded: what it is, and Try again. */
export function LoadError({ title, error, retry }: { title: string; error: unknown; retry: () => void }) {
  return <ErrorNotice title={title} error={error} retry={retry} />;
}

