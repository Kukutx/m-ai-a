/**
 * Whether the organization allows passwords next to single sign-on (views/team.js passwordsCard), for Owners. Off
 * needs single sign-on on, with an Owner who signed in with it; turning them on again lists the people who still have
 * a password from before, whose passwords are cleared unless kept. Other roles read the state.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConsoleUser, Me, SsoConfig } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { FieldDescription } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { ConfirmDialog } from "./ConfirmDialog";
import { OwnerNote } from "./SsoCard";

/** Why passwords cannot be turned off now; null when they can. */
export function whyKeptOn(t: (s: string) => string, sso: Pick<SsoConfig, "enabled" | "ownerLinked" | "updatedAt">): string | null {
  if (!sso.updatedAt || !sso.enabled) return t("To turn passwords off, enable single sign-on first.");
  if (sso.ownerLinked === false) return t("To turn passwords off, an Owner must first sign in with single sign-on.");
  return null;
}

export function PasswordsCard({ on, sso, users, me, onDone }: { on: boolean; sso: SsoConfig; users: readonly ConsoleUser[]; me: Pick<Me, "role">; onDone: (text: string) => void }) {
  const { t, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const owner = me.role === "owner";
  const old = users.filter((u) => u.password);
  const why = on ? whyKeptOn(t, sso) : null;
  const [keep, setKeep] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const refresh = () => Promise.all(["settings", "sso", "users"].map((k) => queryClient.invalidateQueries({ queryKey: key(k) })));
  const turnOn = useMutation({
    mutationFn: () => api("/v1/admin/settings", { method: "PATCH", body: { localPasswords: true, keepPasswords: keep } }),
    onSuccess: async () => {
      await refresh();
      onDone(t("Passwords are allowed."));
    },
  });
  const state = on
    ? t("People can also sign in with a password of the console's own; Owners and Admins also use two-step verification.")
    : t("Passwords are off because this organization uses single sign-on: everyone signs in with it.");

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-6">
      <div className="flex flex-col gap-2">
        <Badge variant={on ? "success" : "neutral"}>
          <BadgeDot />
          {on ? t("Allowed") : t("Off")}
        </Badge>
        <p className="text-sm text-muted-foreground">{state}</p>
      </div>
      {!owner ? (
        <OwnerNote text={t("Only an Owner can turn passwords on or off.")} />
      ) : on ? (
        <div className="flex flex-col items-start gap-2">
          {why ? <p className="text-sm">{why}</p> : null}
          <Button type="button" variant="outline" disabled={!!why} onClick={() => setAsking(true)}>
            {t("Turn passwords off")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          {old.length ? (
            <div className="flex flex-col gap-2 text-sm">
              <p>{t("These people still have a password from before:")}</p>
              <ul className="list-disc ps-5">
                {old.map((u) => (
                  <li key={u.id} dir="auto" className="wrap-anywhere">
                    {u.name ? `${u.name} (${u.email})` : u.email}
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2">
                <Checkbox id="keep-passwords" checked={keep} onCheckedChange={(c) => setKeep(c === true)} aria-describedby="keep-passwords-hint" />
                <Label variant="option" htmlFor="keep-passwords">
                  {t("Keep their passwords")}
                </Label>
              </div>
              <FieldDescription id="keep-passwords-hint">{t("Otherwise their passwords are cleared and they need a new set-password link.")}</FieldDescription>
            </div>
          ) : null}
          {turnOn.isError ? <ErrorNotice error={turnOn.error} /> : null}
          <Button type="button" disabled={turnOn.isPending} onClick={() => turnOn.mutate()}>
            {turnOn.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Allow passwords")}
          </Button>
        </div>
      )}
      {asking ? (
        <ConfirmDialog
          title={t("Turn passwords off")}
          text={t("Turn passwords off? People signed in with a password are signed out, and set-password links stop working.")}
          action={t("Turn off")}
          run={() => api("/v1/admin/settings", { method: "PATCH", body: { localPasswords: false } })}
          onDone={() => {
            void refresh();
            onDone(t("Passwords are off."));
          }}
          onClose={() => setAsking(false)}
        >
          {old.length ? (
            <p className="text-sm text-muted-foreground">
              {plural(old.length, "{0} person has a password now: from then on, they sign in with single sign-on.", "{0} people have a password now: from then on, they sign in with single sign-on.")}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
