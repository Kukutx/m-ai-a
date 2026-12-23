/**
 * The tab an operator's «Enter its console» opens (/console/assistenza): it tells the page that opened it that it is
 * ready, takes the support session's name from that page only (same origin, that window), and goes on with it. The name
 * never passes through the address, and opens nothing without the operator's own session in this browser. Opened any
 * other way, it says where to start.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { isSupportId } from "../session/api";
import { useSession } from "../session/session";
import { inertOthers } from "../signin/SignInAgain";
import { SUPPORT_READY, SUPPORT_SESSION } from "./management";

/** The support session's name in a message, when it comes from `opener` on this console's origin; otherwise null. */
export function sessionFrom(e: Pick<MessageEvent, "source" | "origin" | "data">, opener: unknown, origin: string): string | null {
  const data = e.data as { type?: unknown; session?: unknown } | null;
  if (!opener || e.source !== opener || e.origin !== origin || data?.type !== SUPPORT_SESSION || !isSupportId(data.session)) return null;
  return data.session;
}

/** The tab itself (the window; a stand-in in the tests). */
export type EntryHost = Pick<Window, "addEventListener" | "removeEventListener"> & { location: { origin: string }; opener: unknown };

/**
 * Says «ready» to the page that opened this tab, now and every half second until that page names the session (so a
 * message it was not yet listening for is said again), then lets go of that page: from then on nothing in this tab
 * (the customer's console) can reach the provider console's tab. Returns how to stop, or null without an opener.
 */
export function awaitSession(host: EntryHost, onSession: (name: string) => void): (() => void) | null {
  const opener = host.opener as Pick<Window, "postMessage"> | null;
  if (!opener) return null;
  const origin = host.location.origin;
  const say = () => opener.postMessage({ type: SUPPORT_READY }, origin);
  const onMessage = (e: MessageEvent) => {
    const name = sessionFrom(e, opener, origin);
    if (!name) return;
    stop();
    host.opener = null;
    onSession(name);
  };
  const timer = setInterval(say, 500);
  const stop = () => {
    host.removeEventListener("message", onMessage);
    clearInterval(timer);
  };
  host.addEventListener("message", onMessage);
  say();
  return stop;
}

export function SupportEntry() {
  const { t } = useI18n();
  const { enterSupport } = useSession();
  const [state, setState] = React.useState<"waiting" | "failed" | "alone">(() => (window.opener ? "waiting" : "alone"));
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = awaitSession(window, (name) => {
      clearTimeout(timer);
      enterSupport(name).catch(() => setState("failed"));
    });
    if (!stop) return;
    timer = setTimeout(() => {
      stop();
      setState("failed");
    }, 30_000);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [enterSupport]);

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

/**
 * A support session that ended while its tab was open (unused for a while, revoked, closed by the operator): signing in
 * again here would be someone else's sign-in, so the tab says so and offers to close.
 */
export function SupportEnded() {
  const { t } = useI18n();
  const { state } = useSession();
  return (
    <Dialog open>
      <DialogContent ref={inertOthers} showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("The support session has ended")}</DialogTitle>
          <DialogDescription>
            {state.status !== "loading" && state.replaced
              ? t("Someone signed in again in this browser, and it ended with the sign-in it was opened from. To go on, choose «Enter its console» again on the customer's page.")
              : t("It ended after a while without use, or the customer or we closed it. To go on, choose «Enter its console» again on the customer's page.")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => window.close()}>{t("Close this tab")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
