/**
 * Team and sign-in (views/team.js): the people of the console with their role, sites, state and sign-in, and what
 * Owners and Admins do with them (invite, change role, limit to some sites, a set-password link, reset the second
 * factor, unlock, disable, remove); then the organization's single sign-on, whether passwords are allowed, and its
 * sign-in rules. Every action says what it does before it is taken, and what was done after.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthMethods, ConsoleUser, SsoConfig, TenantSettings, Widget } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { UserPlus } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { Section } from "../../shell/Section";
import { ConfirmDialog } from "./ConfirmDialog";
import { InviteDialog } from "./InviteDialog";
import { LinkDialog } from "./LinkDialog";
import { DoneLine } from "./parts";
import { PasswordsCard } from "./PasswordsCard";
import { PeopleList, type PersonAction } from "./PeopleList";
import { RoleDialog, SitesDialog } from "./PersonDialogs";
import { firstOwner, personName, withRevision } from "./people";
import { SignInPolicyCard } from "./SignInPolicy";
import { SsoCard } from "./SsoCard";

type Open = { kind: "invite" } | { kind: Exclude<PersonAction, "unlock" | "enable">; id: string } | null;

/** The page's data: the people, single sign-on, the server's mail, the organization's settings and its sites. */
function useTeamData() {
  const key = useQueryKey();
  return {
    users: useQuery({ queryKey: key("users"), queryFn: ({ signal }) => api<ConsoleUser[]>("/v1/admin/users", { signal }) }),
    sso: useQuery({ queryKey: key("sso"), queryFn: ({ signal }) => api<SsoConfig>("/v1/admin/sso", { signal }) }),
    // Whether the server sends e-mail (links go by mail, else they are copied and handed over).
    methods: useQuery({ queryKey: key("auth-methods"), queryFn: ({ signal }) => api<AuthMethods>("/auth/methods", { signal }) }),
    settings: useQuery({ queryKey: key("settings"), queryFn: ({ signal }) => api<TenantSettings>("/v1/admin/settings", { signal }) }),
    widgets: useQuery({ queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }) }),
  };
}

export function TeamPage() {
  const { t } = useI18n();
  const { state } = useSession();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const data = useTeamData();
  const [open, setOpen] = React.useState<Open>(null);
  const [done, setDone] = React.useState<string | null>(null);
  /** The control a dialog was opened from, which gets the focus back when it closes. */
  const opener = React.useRef<HTMLElement | null>(null);
  const me = state.status === "signed-in" ? state.me : null;

  const show = (next: Open, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
    setDone(null);
    setOpen(next);
  };
  const close = () => setOpen(null);
  /** The team as it is now, after any change or refusal. */
  const reread = () => void queryClient.invalidateQueries({ queryKey: key("users") });
  const returnFocus = (e: Event) => {
    e.preventDefault();
    const el = opener.current;
    // A person removed took their row's menu with them: the page's title takes the focus.
    if (el?.isConnected) el.focus();
    else document.querySelector<HTMLElement>("main h1")?.focus();
  };

  // Unlock and Enable need no question: they act at once, and say what they did.
  const quick = useMutation({
    mutationFn: ({ action, user }: { action: "unlock" | "enable"; user: ConsoleUser }) =>
      action === "unlock" ? api(`/v1/admin/users/${user.id}/unlock`, { method: "POST" }) : api(`/v1/admin/users/${user.id}`, { method: "PATCH", body: withRevision(user, { disabled: false }) }),
    onSuccess: (_, { action, user }) =>
      setDone(action === "unlock" ? t("Sign-in attempts of {0} are let through again.", personName(user)) : t("{0} can sign in again.", personName(user))),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("users") }),
  });

  const onAction = (action: PersonAction, user: ConsoleUser, from: HTMLElement | null) => {
    if (action === "unlock" || action === "enable") {
      setDone(null);
      opener.current = from;
      quick.mutate({ action, user });
      return;
    }
    show({ kind: action, id: user.id }, from);
  };

  const sites = React.useMemo(() => [...(data.widgets.data ?? [])].map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), [data.widgets.data]);
  const users = data.users.data ?? [];
  const mail = data.methods.data?.password.forgotPassword === true;
  const passwords = data.settings.data?.localPasswords === true;
  // The person a dialog is for, as the list reads them now (a save meanwhile changes them).
  const person = open && open.kind !== "invite" ? (users.find((u) => u.id === open.id) ?? null) : null;
  const loading = data.users.isPending || data.sso.isPending || data.settings.isPending;
  const sso = data.sso.data;
  // A server before 1.0.44 has no switch; without single sign-on there is nothing to switch.
  const passwordsCard = !!sso && data.settings.data?.localPasswords !== undefined && (!!sso.updatedAt || !passwords);

  if (!me) return null;
  return (
    <>
      <PageHeading
        title={t("Team and sign-in")}
        description={t("Who works in this console, with which role, and how people sign in.")}
        actions={
          <Button onClick={(e) => show({ kind: "invite" }, e.currentTarget)} disabled={loading || data.users.isError}>
            <UserPlus aria-hidden="true" />
            {t("Invite")}
          </Button>
        }
      />
      <div className="flex flex-col gap-8">
        <DoneLine text={done} />
        {quick.isError ? <ErrorNotice error={quick.error} /> : null}
        <Section title={t("People")} description={t("Each person signs in with their own account. Changing a role or the sites signs the person out.")}>
          {data.users.isPending ? (
            <div className="flex flex-col gap-3" role="status" aria-label={t("Loading…")}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : data.users.isError ? (
            <LoadError title={t("The team could not be loaded")} error={data.users.error} retry={() => void data.users.refetch()} />
          ) : (
            <PeopleList users={users} me={me} passwords={passwords} sites={sites.length} busy={quick.isPending ? (quick.variables?.user.id ?? null) : null} onAction={onAction} />
          )}
        </Section>
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
          <Section title={t("Single sign-on (OpenID Connect)")} description={t("People sign in with their work account.")}>
            {data.sso.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : data.sso.isError ? (
              <LoadError title={t("Single sign-on could not be loaded")} error={data.sso.error} retry={() => void data.sso.refetch()} />
            ) : (
              <SsoCard key={sso!.updatedAt ?? "new"} sso={sso!} me={me} passwords={passwords} onDone={setDone} />
            )}
          </Section>
          <div className="flex flex-col gap-8">
            {passwordsCard ? (
              <Section title={t("Passwords")} description={t("Whether people may also sign in with a password of the console's own.")}>
                <PasswordsCard on={passwords} sso={sso!} users={users} me={me} onDone={setDone} />
              </Section>
            ) : null}
            <SignInPolicyCard me={me} />
          </div>
        </div>
      </div>

      {open?.kind === "invite" ? (
        <InviteDialog
          me={me}
          mail={mail}
          passwords={passwords}
          sso={!!sso?.enabled && !!sso.updatedAt}
          sites={sites}
          firstOwner={firstOwner(me, users)}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {person && open?.kind === "role" ? <RoleDialog user={person} me={me} onClose={close} onDone={setDone} onCloseAutoFocus={returnFocus} /> : null}
      {person && open?.kind === "sites" ? <SitesDialog user={person} sites={sites} onClose={close} onDone={setDone} onCloseAutoFocus={returnFocus} /> : null}
      {person && open?.kind === "link" ? <LinkDialog user={person} mail={mail} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {person && open?.kind === "reset" ? (
        <ConfirmDialog
          title={t("Reset two-step verification")}
          text={t(
            "Reset the two-step verification of {0}? Their authenticator app, passkeys and recovery codes are removed and they are signed out. They set it up again at their next sign-in.",
            personName(person),
          )}
          action={t("Reset")}
          run={() => api(`/v1/admin/users/${person.id}/second-factors`, { method: "DELETE" }).finally(reread)}
          onDone={() => setDone(t("Two-step verification of {0} reset.", personName(person)))}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {person && open?.kind === "disable" ? (
        <ConfirmDialog
          title={t("Disable {0}", personName(person))}
          text={t("Disable {0}? They are signed out and cannot sign in until someone enables them again. They get no notice: tell them yourself.", personName(person))}
          action={t("Disable")}
          run={() => api(`/v1/admin/users/${person.id}`, { method: "PATCH", body: withRevision(person, { disabled: true }) }).finally(reread)}
          onDone={() => setDone(t("{0} is disabled.", personName(person)))}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {person && open?.kind === "remove" ? (
        <ConfirmDialog
          title={t("Remove {0}", personName(person))}
          text={t("Remove {0} from the team? They are signed out and can no longer sign in. What they did stays in the audit log.", personName(person))}
          action={t("Remove")}
          run={() => api(`/v1/admin/users/${person.id}`, { method: "DELETE" }).finally(reread)}
          onDone={() => setDone(t("{0} was removed from the team.", personName(person)))}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}
