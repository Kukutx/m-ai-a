/**
 * Changing one person (views/team.js): their role, chosen with what each role may do (they sign in again after it),
 * and the sites they work on (every site, or some). Both say what follows before it is saved.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConsoleUser, Me, Role } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { RoleChoice, SitesChoice } from "./parts";
import { personName, ROLE_NAMES, rolesToGive, SCOPED_ROLES, withRevision } from "./people";

interface Common {
  user: ConsoleUser;
  onClose: () => void;
  onDone: (text: string) => void;
  onCloseAutoFocus?: (e: Event) => void;
}

/**
 * A change to a person, sent with the revision their row was read at; the team's list is read again whatever the
 * answer, so after a colleague's save (409 `changed`) the dialog holds the person as they are now, with the choice
 * made here kept, and the next save goes over theirs.
 */
function usePatch(user: ConsoleUser, onSaved: () => void) {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api<ConsoleUser>(`/v1/admin/users/${user.id}`, { method: "PATCH", body: withRevision(user, body) }),
    onSuccess: onSaved,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("users") }),
  });
}

/** The refusal of a save; after a colleague's save meanwhile, a line saying the dialog now holds their version. */
function SaveRefused({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!changedMeanwhile(error)) return <ErrorNotice error={error} />;
  return (
    <Alert variant="warning" role="alert">
      <Info aria-hidden="true" />
      <AlertDescription>
        <p>{t("Someone else changed this person meanwhile, so this was not saved. The window now shows them as they are, with your choice kept: check it, then save again.")}</p>
      </AlertDescription>
    </Alert>
  );
}

export function RoleDialog({ user, me, onClose, onDone, onCloseAutoFocus }: Common & { me: Pick<Me, "role"> }) {
  const { t } = useI18n();
  const [role, setRole] = React.useState<Role>(user.role);
  const who = personName(user);
  const save = usePatch(user, () => {
    onDone(t("{0} is now {1}. They sign in again to go on.", who, t(ROLE_NAMES[role])));
    onClose();
  });
  const guard = useUnsavedGuard(role !== user.role && !save.isSuccess);
  const close = () => guard.leave(onClose);
  return (
    <>
      <Dialog open onOpenChange={(o) => o || save.isPending || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Role of {0}", who)}</DialogTitle>
            <DialogDescription>{t("After a change of role, {0} is signed out and signs in again.", who)}</DialogDescription>
          </DialogHeader>
          <form
            id="role-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (role !== user.role && !save.isPending) save.mutate({ role });
            }}
          >
            <RoleChoice id="role" legend={t("Role")} roles={rolesToGive(me)} value={role} onChange={setRole} />
          </form>
          {user.widgetScope && !SCOPED_ROLES.has(role) ? (
            <Alert variant="info">
              <Info aria-hidden="true" />
              <AlertDescription>
                <p>{t("This role sees every site. The sites chosen for {0} are kept for a later change back.", who)}</p>
              </AlertDescription>
            </Alert>
          ) : null}
          {save.isError ? <SaveRefused error={save.error} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="role-form" disabled={save.isPending || role === user.role}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Change role")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

export function SitesDialog({ user, sites, onClose, onDone, onCloseAutoFocus }: Common & { sites: readonly { id: string; name: string }[] }) {
  const { t } = useI18n();
  const who = personName(user);
  const [scope, setScope] = React.useState<string[] | null>(user.widgetScope ? [...user.widgetScope] : null);
  const [empty, setEmpty] = React.useState(false);
  const same = JSON.stringify(scope) === JSON.stringify(user.widgetScope ?? null);
  const save = usePatch(user, () => {
    onDone(t("Sites of {0} saved.", who));
    onClose();
  });
  const guard = useUnsavedGuard(!same && !save.isSuccess);
  const close = () => guard.leave(onClose);
  return (
    <>
      <Dialog open onOpenChange={(o) => o || save.isPending || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Sites of {0}", who)}</DialogTitle>
            <DialogDescription>
              {t(
                "They see only the requests, conversations, insights and figures of these sites, without the question topics, which cover every site. Erasing a visitor's data across every site is not available to them.",
              )}
            </DialogDescription>
          </DialogHeader>
          <form
            id="sites-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (save.isPending) return;
              if (scope !== null && scope.length === 0) return setEmpty(true);
              save.mutate({ widgetScope: scope });
            }}
          >
            <SitesChoice
              id="sites"
              sites={sites}
              value={scope}
              onChange={(v) => {
                setEmpty(false);
                setScope(v);
              }}
              invalid={empty ? t("Choose at least one site, or every site.") : null}
            />
          </form>
          {save.isError ? <SaveRefused error={save.error} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="sites-form" disabled={save.isPending || same}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
