/**
 * Accept the much shorter list a sync refused (views/knowledge.js acceptShorterList): it asks with the numbers the
 * refused sync saw, then syncs once with that list accepted, by its id, which removes exactly the documents counted
 * here, or none (the server checks it). When another sync refused another list meanwhile, or one is under way, the
 * acceptance is not sent: the dialog says so calmly and shows the list as it is now. A sync under way may be someone
 * else's accepted one, which removes these documents: it never says none were.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { intoView } from "../../inView";
import { listWords } from "../../knowledge/syncWords";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { LongText } from "../../shell/LongText";
import { isOne } from "../../words";

type List = NonNullable<KnowledgeSource["shorterList"]>;
type Ended = { title: string; text: string };

export function AcceptListDialog({ source: s, onClose, onCloseAutoFocus }: { source: KnowledgeSource; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [shown, setShown] = React.useState<List>(s.shorterList!);
  const [ended, setEnded] = React.useState<Ended | null>(null);
  const [changedNote, setChangedNote] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [sending, setSending] = React.useState(false);
  /** The list behind shows what happened (a sync queued, or the list as it is now). */
  const reload = React.useRef(false);
  const cancel = React.useRef<HTMLButtonElement>(null);
  const close = React.useRef<HTMLButtonElement>(null);
  const w = listWords({ t, lang }, shown);
  const num = (n: number) => n.toLocaleString(lang);

  const finish = () => {
    if (reload.current) void queryClient.invalidateQueries({ queryKey: key("sources") });
    onClose();
  };

  const accept = async () => {
    setSending(true);
    setError(null);
    try {
      // The list shown, by its id: when another sync refused another list since, or is under way, nothing is accepted (409).
      await api(`/v1/admin/sources/${s.id}/sync`, { method: "POST", body: { acceptShorterList: { id: shown.id } } });
      reload.current = true;
      finish();
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) return setError(err);
      reload.current = true;
      const now = await api<KnowledgeSource>(`/v1/admin/sources/${s.id}`).catch(() => null);
      // Unread: the conflict itself, and the list is shown as it is now when this closes.
      if (!now) return setError(err);
      const running = err.reason === "already_running" || now.status === "queued" || now.status === "running";
      if (!running && now.shorterList) {
        // Another list now: shown instead, to read before accepting it.
        setShown(now.shorterList);
        setChangedNote(true);
        cancel.current?.focus();
        return;
      }
      // Nothing to accept now: a sync under way decides again (it may carry someone else's acceptance), or no list is
      // refused any more (someone else's accepted sync may have removed it). A message now: its own title, one Close.
      setEnded(
        running
          ? {
              title: t("A sync is already under way"),
              text: t("Your acceptance was not sent. If someone else accepted this list, the sync under way may remove the documents shown. Check the source when it has ended."),
            }
          : { title: t("No list to accept"), text: t("The list changed meanwhile: your acceptance was not sent. Close this window to see the source as it is now.") },
      );
    } finally {
      setSending(false);
    }
  };

  React.useEffect(() => {
    if (ended) close.current?.focus();
  }, [ended]);

  return (
    <Dialog open onOpenChange={(o) => o || sending || finish()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        // Focus lands on Cancel, which reads the headline with the dialog's name (Enter does not accept).
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancel.current?.focus();
        }}
        className="sm:max-w-lg"
      >
        {ended ? (
          <>
            <DialogHeader>
              <DialogTitle>{ended.title}</DialogTitle>
              <DialogDescription role="status">{ended.text}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button ref={close} onClick={finish}>
                {t("Close")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("Please confirm")}</DialogTitle>
              <DialogDescription>{shown.items ? w.now() : w.nowNone()}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3 text-sm">
              <p>{isOne(lang, shown.toRemove) ? t("1 document will be removed.") : t("{0} documents will be removed.", num(shown.toRemove))}</p>
              {shown.titles.length ? (
                <ul className="flex list-disc flex-col gap-1 ps-5" aria-label={t("Documents to remove")}>
                  {shown.titles.map((title) => (
                    <li key={title} dir="auto" className="wrap-anywhere">
                      <LongText>{title}</LongText>
                    </li>
                  ))}
                  {shown.toRemove > shown.titles.length ? (
                    <li className="list-none text-muted-foreground">
                      {isOne(lang, shown.toRemove - shown.titles.length) ? t("and 1 more") : t("and {0} more", num(shown.toRemove - shown.titles.length))}
                    </li>
                  ) : null}
                </ul>
              ) : null}
              <p>{w.why()}</p>
              <p className="text-muted-foreground">{w.exactly()}</p>
              {changedNote ? (
                <p ref={intoView} role="status" className="font-medium">
                  {t("The list changed meanwhile: your acceptance was not sent. Check the new one.")}
                </p>
              ) : null}
              {error ? (
                <div ref={intoView}>
                  <ErrorNotice error={error} />
                </div>
              ) : null}
            </div>
            <DialogFooter>
              {/* Sent already, it cannot be taken back: Cancel waits for the answer, as Esc does (and keeps the focus). */}
              <Button ref={cancel} variant="outline" aria-disabled={sending || undefined} onClick={() => sending || finish()}>
                {t("Cancel")}
              </Button>
              <Button variant="destructive" disabled={sending} onClick={() => void accept()}>
                {sending ? <Spinner aria-hidden="true" /> : null}
                {t("Accept and sync")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
