/**
 * Invite a person (views/team.js inviteForm): their address, a name, a role chosen with what each may do and, for the
 * roles that can be limited, the sites they work on. The form says beforehand how they will sign in. Once invited,
 * where passwords are allowed, their set-password link goes as the form said: by e-mail, or shown here to copy; an
 * Admin who invites an Owner or an Admin leaves the link to an Owner, and the dialog says so.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConsoleUser, Me, PasswordLinkResult, Role } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info, UserCheck } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { focusRefused, labelsIn, refusedOf, TextField } from "../knowledge/fields";
import { LinkMade } from "./LinkDialog";
import { RoleChoice, SitesChoice } from "./parts";
import { personName, rolesToGive, SCOPED_ROLES } from "./people";

const FORM = "invite";

/** How the invited person will sign in, said before they are invited. */
function howTheySignIn(t: (s: string) => string, passwords: boolean, sso: boolean, mail: boolean): string {
  if (passwords && sso) return t("They sign in with single sign-on using this address, or with a password they set through a link.");
  if (passwords) return mail ? t("They get an e-mail with a link to set their password.") : t("You get a link to give them.");
  return t("They sign in with single sign-on using this address.");
}

type Outcome = { user: ConsoleUser; link: PasswordLinkResult | null; linkError: unknown; byOwner: boolean };

export function InviteDialog({
  me,
  mail,
  passwords,
  sso,
  sites,
  firstOwner,
  onClose,
  onCloseAutoFocus,
}: {
  me: Pick<Me, "role">;
  mail: boolean;
  passwords: boolean;
  sso: boolean;
  sites: readonly { id: string; name: string }[];
  firstOwner: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const start = { email: "", name: "", role: (firstOwner ? "owner" : "editor") as Role, scope: null as string[] | null };
  const [form, setForm] = React.useState(start);
  const [scopeEmpty, setScopeEmpty] = React.useState(false);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  const done = React.useRef<HTMLButtonElement>(null);
  const scoped = sites.length > 1 && SCOPED_ROLES.has(form.role);
  const dirty = form.email.trim() !== "" || form.name.trim() !== "" || form.role !== start.role || form.scope !== null;

  const invite = useMutation({
    mutationFn: async (): Promise<Outcome> => {
      const user = await api<ConsoleUser>("/v1/admin/users", {
        method: "POST",
        body: { email: form.email.trim(), name: form.name.trim() || null, role: form.role, widgetScope: scoped ? form.scope : null },
      });
      // A link for an Owner or an Admin comes from an Owner (the server refuses anyone else).
      const byOwner = passwords && me.role !== "owner" && (user.role === "owner" || user.role === "admin");
      if (!passwords || byOwner) return { user, link: null, linkError: null, byOwner };
      try {
        const link = await api<PasswordLinkResult>(`/v1/admin/users/${user.id}/password-link`, { method: "POST", body: { purpose: "invite", send: mail } });
        return { user, link, linkError: null, byOwner };
      } catch (err) {
        // The person is in the team: the link can be made again from their row.
        return { user, link: null, linkError: err, byOwner };
      }
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key("users") }),
    onError: () => setLabels(labelsIn(content.current)),
  });
  const outcome = invite.data ?? null;
  const guard = useUnsavedGuard(dirty && !outcome);
  const words = invite.error ? errorWords({ t, lang }, invite.error, labels) : null;
  const refused = refusedOf(words);

  React.useEffect(() => {
    if (invite.error) focusRefused(content.current, FORM, refused);
    // Only when an invitation ends refused.
  }, [invite.error]);
  React.useEffect(() => {
    if (outcome) done.current?.focus();
  }, [outcome]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (invite.isPending) return;
    if (scoped && form.scope !== null && form.scope.length === 0) {
      setScopeEmpty(true);
      return;
    }
    invite.mutate();
  };
  const close = () => (outcome ? onClose() : guard.leave(onClose));

  return (
    <>
      <Dialog open onOpenChange={(o) => o || invite.isPending || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{outcome ? t("{0} is in the team", personName(outcome.user)) : t("Invite a person")}</DialogTitle>
            <DialogDescription>
              {outcome ? t("They can sign in once they have their way in.") : howTheySignIn(t, passwords, sso, mail)}
            </DialogDescription>
          </DialogHeader>
          {outcome ? (
            <div className="flex flex-col gap-3" role="status">
              {outcome.link ? <LinkMade user={outcome.user} result={outcome.link} mailTried={mail} /> : null}
              {outcome.byOwner ? (
                <Alert variant="info">
                  <Info aria-hidden="true" />
                  <AlertDescription>
                    <p>{t("The set-password link will be sent to {0} by an Owner.", outcome.user.email)}</p>
                  </AlertDescription>
                </Alert>
              ) : null}
              {!passwords ? (
                <Alert variant="info">
                  <UserCheck aria-hidden="true" />
                  <AlertDescription>
                    <p>{t("They sign in with single sign-on using {0}.", outcome.user.email)}</p>
                  </AlertDescription>
                </Alert>
              ) : null}
              {outcome.linkError ? <ErrorNotice error={outcome.linkError} title={t("The set-password link was not made: make it from their row.")} /> : null}
            </div>
          ) : (
            <div ref={content}>
              <form id="invite-form" className="flex flex-col gap-5" onSubmit={submit}>
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="email"
                    label={t("E-mail")}
                    type="email"
                    required
                    maxLength={320}
                    autoComplete="off"
                    autoFocus
                    placeholder={t("name@example.com")}
                    value={form.email}
                    onChange={(email) => setForm((f) => ({ ...f, email }))}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="name"
                    label={t("Name")}
                    maxLength={200}
                    autoComplete="off"
                    hint={t("Optional. Shown in the team and the audit log.")}
                    value={form.name}
                    onChange={(name) => setForm((f) => ({ ...f, name }))}
                    refused={refused}
                  />
                </div>
                <RoleChoice id="invite-role" legend={t("Role")} roles={rolesToGive(me)} value={form.role} onChange={(role) => setForm((f) => ({ ...f, role }))} />
                {scoped ? (
                  <SitesChoice
                    id="invite-sites"
                    sites={sites}
                    value={form.scope}
                    onChange={(scope) => {
                      setScopeEmpty(false);
                      setForm((f) => ({ ...f, scope }));
                    }}
                    invalid={scopeEmpty ? t("Choose at least one site, or every site.") : null}
                  />
                ) : null}
              </form>
            </div>
          )}
          {invite.isError ? <ErrorNotice error={invite.error} labels={labels} /> : null}
          <DialogFooter>
            {outcome ? (
              <Button ref={done} onClick={onClose}>
                {t("Done")}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={close}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" form="invite-form" disabled={invite.isPending}>
                  {invite.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Invite")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
