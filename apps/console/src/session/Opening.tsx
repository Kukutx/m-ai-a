/**
 * Between opening the console and knowing who is signed in on this browser (session.tsx, `loading`): a spinner, and
 * when it cannot be known, why, with a way to try again. The same for a sign-out that did not reach the server: the
 * browser is still signed in then, which the page says instead of looking signed out.
 */
import { CloudOff } from "lucide-react";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { useSession, type SessionState } from "./session";

type Failed = NonNullable<Extract<SessionState, { status: "loading" }>["failed"]>;

const WORDS: Record<Failed, readonly [title: string, text: string]> = {
  open: [msg("The console could not be opened"), msg("Check the connection and try again.")],
  busy: [msg("The console could not be opened"), msg("The server is busy. Try again in a moment.")],
  "two-sessions": [
    msg("The console could not be opened"),
    msg("This browser holds two console sessions, and the server cannot tell which one is yours. Clear this site's cookies, then try again."),
  ],
  "sign-out": [
    msg("You are still signed in on this browser"),
    msg("The sign-out did not reach the server. Check the connection and try again before you leave this device."),
  ],
};

export function Opening({ failed }: { failed?: Failed }) {
  const { t } = useI18n();
  const { retry } = useSession();
  if (!failed)
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label={t("Loading")}>
        <Spinner aria-hidden="true" className="size-6" />
      </div>
    );
  const [title, text] = WORDS[failed];
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Empty role="alert">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CloudOff aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t(title)}</EmptyTitle>
          <EmptyDescription>{t(text)}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => void retry()}>{t("Try again")}</Button>
        </EmptyContent>
      </Empty>
    </main>
  );
}
