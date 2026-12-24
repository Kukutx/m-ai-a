/**
 * A refused or failed call where it happened: one plain sentence in the console's language (errorWords), the
 * server's own text folded under "Technical details", and a way to try again when there is one.
 */
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";
import { ApiError } from "../session/api";
import { useSessionIfAny } from "../session/session";
import { errorWords } from "./errorWords";

export { changedMeanwhile, errorWords, type ErrorWords } from "./errorWords";

/** The server's own words, folded away. The line that opens them answers a finger over 44 px round its middle (touch-icon). */
export function TechnicalDetails({ text }: { text: string | null | undefined }) {
  const { t } = useI18n();
  if (!text) return null;
  return (
    <details className="mt-1 text-sm">
      <summary className="relative touch-target touch-icon cursor-pointer text-muted-foreground">{t("Technical details")}</summary>
      <code className="mt-1 block font-mono text-xs break-words whitespace-pre-wrap">{text}</code>
    </details>
  );
}

/**
 * A refused call where it happened: the sentence, the details folded, and a way to try again when there is one.
 * `labels`: a form's own names for its fields (by the path the server names), so a refused value is named as the form shows it.
 */
export function ErrorNotice({ error, title, retry, labels }: { error: unknown; title?: string; retry?: () => void; labels?: Readonly<Record<string, string>> }) {
  const { t, lang } = useI18n();
  const session = useSessionIfAny()?.state;
  const w = errorWords({ t, lang }, error, labels);
  // Its sentence sends to Assistants, which the provider's support access does not open.
  const theirs = session?.status === "signed-in" && session.me.type === "support" && error instanceof ApiError && error.reason === "suggestions_full";
  const lines = (theirs ? t("For the customer's own people: {0}", w.text) : w.text).split("\n");
  return (
    <Alert variant="destructive">
      <AlertCircle />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>
        {/* One sentence a line: each refused field has its own. */}
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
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

