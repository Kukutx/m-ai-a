/**
 * A set-password link for a person (views/team.js passwordLink): to set their first password (an invitation) or a new
 * one. The classic page's «Copia link» made a new link at once and so ended, without a word, the one already sent;
 * here the dialog first says that a new link ends any earlier one, then makes it only when asked: by e-mail where the
 * server can send mail, or to copy and hand over. A link made shows once, with until when it works.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConsoleUser, PasswordLinkResult } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check, Copy, Info, MailCheck } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { dateTime } from "../../words";
import { personName } from "./people";

/** Copies a text; says so for two seconds (button and screen reader). */
export function useCopied(): [boolean, (text: string) => void] {
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(id);
  }, [done]);
  return [
    done,
    (text) =>
      void navigator.clipboard?.writeText(text).then(
        () => setDone(true),
        () => undefined,
      ),
  ];
}

/** A text to copy, whole and breakable, with its Copy button. */
export function CopyLine({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const [copied, copy] = useCopied();
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <code className="min-w-0 flex-1 rounded-lg bg-muted px-3 py-2 font-mono text-sm break-all" aria-label={label}>
        {text}
      </code>
      <Button type="button" variant="outline" className="shrink-0 self-start" onClick={() => copy(text)} aria-label={copied ? t("Copied") : `${t("Copy")}: ${label}`}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copied ? t("Copied") : t("Copy")}
      </Button>
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </div>
  );
}

/** What a link made shows: sent by e-mail, or the address to copy and hand over, with until when it works. */
export function LinkMade({ user, result, mailTried }: { user: Pick<ConsoleUser, "name" | "email">; result: PasswordLinkResult; mailTried: boolean }) {
  const { t, lang } = useI18n();
  const until = dateTime(lang, result.expiresAt);
  if (result.sent)
    return (
      <Alert variant="info">
        <MailCheck aria-hidden="true" />
        <AlertDescription>
          <p>{t("Sent to {0}. The link works once, until {1}.", user.email, until)}</p>
        </AlertDescription>
      </Alert>
    );
  return (
    <div className="flex flex-col gap-3">
      <Alert variant={mailTried ? "warning" : "default"}>
        <Info aria-hidden="true" />
        <AlertDescription>
          <p>
            {mailTried
              ? t("The e-mail could not be sent: copy the link and give it to the person yourself.")
              : t("Copy the link and give it to the person yourself, in a way only they can read.")}
          </p>
        </AlertDescription>
      </Alert>
      {result.url ? <CopyLine text={result.url} label={t("Set-password link for {0}", personName(user))} /> : null}
      <p className="text-sm text-muted-foreground">{t("For {0}. It works once, until {1}. A new link ends this one.", personName(user), until)}</p>
    </div>
  );
}

export function LinkDialog({
  user,
  mail,
  onClose,
  onCloseAutoFocus,
}: {
  user: ConsoleUser;
  /** The server can send e-mail. */
  mail: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const who = personName(user);
  const purpose = user.password ? "reset" : "invite";
  const make = useMutation({
    mutationFn: (send: boolean) => api<PasswordLinkResult>(`/v1/admin/users/${user.id}/password-link`, { method: "POST", body: { purpose, send } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("users") }),
  });
  const made = make.data ?? null;
  const done = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (made) done.current?.focus();
  }, [made]);
  return (
    <Dialog open onOpenChange={(o) => o || make.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{purpose === "invite" ? t("Invitation link for {0}", who) : t("New password link for {0}", who)}</DialogTitle>
          <DialogDescription>
            {purpose === "invite"
              ? t("{0} has no password yet: the link lets them set one and sign in.", who)
              : t("{0} already has a password: the link lets them set a new one. Their current password keeps working until then.", who)}
          </DialogDescription>
        </DialogHeader>
        {made ? (
          <LinkMade user={user} result={made} mailTried={make.variables === true} />
        ) : user.passwordLink === null ? null : (
          // What a new link ends: the open one, when the server says there is one (else, any sent before).
          <Alert variant="warning" role="none">
            <Info aria-hidden="true" />
            <AlertDescription>
              <p>
                {user.passwordLink
                  ? t("{0} has a link that works until {1}. A new link ends it: the earlier e-mail or the link you copied stops working.", who, dateTime(lang, user.passwordLink.expiresAt))
                  : t("A new link ends any link sent to {0} before: an earlier e-mail or a link you copied stops working.", who)}
              </p>
            </AlertDescription>
          </Alert>
        )}
        {make.isError ? <ErrorNotice error={make.error} /> : null}
        <DialogFooter>
          {made ? (
            <Button ref={done} onClick={onClose}>
              {t("Done")}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} autoFocus>
                {t("Cancel")}
              </Button>
              {mail ? (
                <Button variant="outline" disabled={make.isPending} onClick={() => make.mutate(false)}>
                  {make.isPending && make.variables === false ? <Spinner aria-hidden="true" /> : null}
                  {t("Make a link to copy")}
                </Button>
              ) : null}
              <Button disabled={make.isPending} onClick={() => make.mutate(mail)}>
                {make.isPending && make.variables === mail ? <Spinner aria-hidden="true" /> : null}
                {mail ? t("Send by e-mail") : t("Make the link")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
