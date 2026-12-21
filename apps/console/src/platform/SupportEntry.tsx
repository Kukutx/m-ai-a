/**
 * The tab an operator's «Enter its console» opens (/console/assistenza): it tells the page that opened it that it is
 * ready, takes the support session's token from that page only (same origin, that window), and signs in with it. The
 * token never passes through the address or the browser's storage. Opened any other way, it says where to start.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { useSession } from "../session/session";
import { SUPPORT_READY, SUPPORT_TOKEN } from "./management";

/** The support session's token in a message, when it comes from `opener` on this console's origin; otherwise null. */
export function tokenFrom(e: Pick<MessageEvent, "source" | "origin" | "data">, opener: unknown, origin: string): string | null {
  const data = e.data as { type?: unknown; token?: unknown } | null;
  if (!opener || e.source !== opener || e.origin !== origin || data?.type !== SUPPORT_TOKEN || typeof data.token !== "string" || !data.token) return null;
  return data.token;
}

export function SupportEntry() {
  const { t } = useI18n();
  const { signedIn } = useSession();
  const [state, setState] = React.useState<"waiting" | "failed" | "alone">(() => (window.opener ? "waiting" : "alone"));
  React.useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) return;
    const origin = window.location.origin;
    const onMessage = (e: MessageEvent) => {
      const token = tokenFrom(e, opener, origin);
      if (!token) return;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      signedIn(token).catch(() => setState("failed"));
    };
    window.addEventListener("message", onMessage);
    opener.postMessage({ type: SUPPORT_READY }, origin);
    const timer = setTimeout(() => setState("failed"), 30_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
  }, [signedIn]);

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center" role="status">
        {state === "waiting" ? (
          <>
            <Spinner aria-hidden="true" />
            <p>{t("Opening the customer's console…")}</p>
          </>
        ) : (
          <>
            <p className="font-heading text-lg font-bold text-heading">
              {state === "failed" ? t("The customer's console could not be opened") : t("This page opens from the provider console")}
            </p>
            <p className="text-muted-foreground">
              {state === "failed"
                ? t("Close this tab and use «Enter its console» again on the customer's page.")
                : t("Open the customer's page in the provider console and choose «Enter its console».")}
            </p>
            <Button variant="outline" asChild>
              <a href="/console/">{t("Go to the console")}</a>
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
