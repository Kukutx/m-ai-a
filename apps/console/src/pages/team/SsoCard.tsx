/**
 * Single sign-on with the organization's identity provider (views/team.js ssoCard): the address to register there,
 * then the provider's issuer, client and secret, the e-mail domains that may sign in, whether accounts are made at a
 * first sign-in, and the switch. A wrong value locks everyone out of signing in with it, and whoever controls the
 * provider can sign in as any invited person: only an Owner changes anything; other roles read it. While the
 * organization's passwords are off it is the only way in, so its provider cannot be changed, switched off or removed.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Me, Role, SsoConfig } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { FieldDescription } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { CircleCheck, Info, TriangleAlert } from "lucide-react";
import { api, ApiError } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice, errorWords, TechnicalDetails } from "../../shell/ErrorNotice";
import { FactList } from "../../shell/FactList";
import { useUnsavedGuard } from "../../shell/unsaved";
import { focusRefused, labelsIn, refusedOf, SelectField, TextField } from "../knowledge/fields";
import { ConfirmDialog } from "./ConfirmDialog";
import { CopyLine } from "./LinkDialog";
import { ROLE_NAMES, ROLE_ORDER } from "./people";

const FORM = "sso";

interface SsoForm {
  issuer: string;
  clientId: string;
  clientSecret: string;
  domains: string;
  auto: Role | "";
  enabled: boolean;
}

const formOf = (sso: SsoConfig): SsoForm => ({
  issuer: sso.issuer,
  clientId: sso.clientId,
  clientSecret: "",
  domains: sso.allowedDomains.join(", "),
  auto: sso.autoProvisionRole ?? "",
  // A provider not set up yet is switched on when it is saved.
  enabled: sso.updatedAt ? sso.enabled : true,
});

/** Domains written with commas, spaces or one per line. */
export const domainList = (text: string): string[] => text.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean);

const sameForm = (a: SsoForm, b: SsoForm) => JSON.stringify({ ...a, domains: domainList(a.domains) }) === JSON.stringify({ ...b, domains: domainList(b.domains) });

/** The issuer did not answer as an OpenID Connect provider (the server checks it before saving). */
const issuerRefused = (err: unknown) => err instanceof ApiError && err.code === "bad_request" && !Array.isArray(err.details) && /issuer/i.test(err.message);

export function SsoCard({ sso, me, passwords, onDone }: { sso: SsoConfig; me: Pick<Me, "role">; passwords: boolean; onDone: (text: string) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const owner = me.role === "owner";
  /** Passwords are off: single sign-on is the only way in and keeps its provider. */
  const kept = !!sso.updatedAt && !passwords;
  const [opened, setOpened] = React.useState(() => formOf(sso));
  const [form, setForm] = React.useState(opened);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [saved, setSaved] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const content = React.useRef<HTMLFormElement>(null);
  const set = (patch: Partial<SsoForm>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const dirty = !sameForm(opened, form);
  const guard = useUnsavedGuard(owner && dirty);

  const save = useMutation({
    mutationFn: (f: SsoForm) =>
      api<SsoConfig>("/v1/admin/sso", {
        method: "PUT",
        body: {
          enabled: f.enabled,
          issuer: f.issuer.trim(),
          clientId: f.clientId.trim(),
          ...(f.clientSecret ? { clientSecret: f.clientSecret } : {}),
          allowedDomains: domainList(f.domains),
          autoProvisionRole: f.auto || null,
        },
      }),
    onSuccess: (next) => {
      // The secret field shows empty once saved (stored, never shown): that is how the form starts now.
      const now = formOf(next);
      setOpened(now);
      setForm(now);
      setSaved(true);
      queryClient.setQueryData(key("sso"), next);
      void queryClient.invalidateQueries({ queryKey: key("sso") });
    },
    onError: () => setLabels(labelsIn(content.current)),
  });
  const words = save.error && !issuerRefused(save.error) ? errorWords({ t, lang }, save.error, labels) : null;
  const refused = refusedOf(words);
  React.useEffect(() => {
    if (save.error) focusRefused(content.current, FORM, issuerRefused(save.error) ? new Map([["issuer", ""]]) : refused);
    // Only when a save ends refused.
  }, [save.error]);

  const autoOptions: (readonly [Role | "", string])[] = [
    ["", t("Off: invited people only (recommended)")],
    ...ROLE_ORDER.filter((r) => r !== "owner").map((r) => [r, t("On, as {0}", t(ROLE_NAMES[r]))] as const),
  ];

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-6">
      <SsoState sso={sso} />
      <div className="flex flex-col gap-2 text-sm">
        <p>{t("Redirect address to register with your provider:")}</p>
        <CopyLine text={sso.redirectUri} label={t("Redirect address")} />
        <p className="text-muted-foreground">{t("Works with any OpenID Connect provider: create a web application there with this address.")}</p>
      </div>
      {owner ? (
        <>
          <form
            ref={content}
            id="sso-form"
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!save.isPending) save.mutate(form);
            }}
          >
            <TextField
              form={FORM}
              path="issuer"
              label={t("Issuer URL")}
              type="url"
              required
              maxLength={2048}
              readOnly={kept}
              autoComplete="off"
              spellCheck={false}
              placeholder="https://login.example.org/realms/example"
              value={form.issuer}
              onChange={(issuer) => set({ issuer })}
              hint={kept ? t("Passwords are off, so the provider cannot be changed, switched off or removed: turn passwords on first.") : undefined}
              refused={refused}
            />
            <div className="grid gap-5 lg:grid-cols-2">
              <TextField form={FORM} path="clientId" label={t("Client id")} required maxLength={500} autoComplete="off" spellCheck={false} value={form.clientId} onChange={(clientId) => set({ clientId })} refused={refused} />
              <TextField
                form={FORM}
                path="clientSecret"
                label={t("Client secret")}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                maxLength={2000}
                required={!sso.hasClientSecret}
                placeholder={sso.hasClientSecret ? t("Stored. Leave empty to keep it.") : undefined}
                value={form.clientSecret}
                onChange={(clientSecret) => set({ clientSecret })}
                hint={sso.clientSecretUnreadable && !form.clientSecret ? t("Client secret not readable: enter it again.") : undefined}
                refused={refused}
                data-1p-ignore=""
                data-lpignore="true"
                data-bwignore=""
              />
            </div>
            <div className="grid gap-5 lg:grid-cols-2">
              <TextField
                form={FORM}
                path="allowedDomains"
                label={t("Allowed e-mail domains")}
                autoComplete="off"
                spellCheck={false}
                placeholder="example.org, example.net"
                value={form.domains}
                onChange={(domains) => set({ domains })}
                hint={t("Comma-separated. Empty: any domain.")}
                refused={refused}
              />
              <SelectField
                form={FORM}
                path="autoProvisionRole"
                label={t("Create accounts on first sign-in")}
                value={form.auto}
                onChange={(auto) => set({ auto })}
                options={autoOptions}
                refused={refused}
              />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Checkbox id="sso-enabled" checked={form.enabled} disabled={kept} onCheckedChange={(c) => set({ enabled: c === true })} aria-describedby={kept ? "sso-kept" : undefined} />
                <Label variant="option" htmlFor="sso-enabled">
                  {t("Single sign-on enabled")}
                </Label>
              </div>
              {kept ? <FieldDescription id="sso-kept">{t("While passwords are off, single sign-on stays on.")}</FieldDescription> : null}
            </div>
          </form>
          {save.isError ? (
            issuerRefused(save.error) ? (
              <Alert variant="destructive">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>
                  <p>{t("The issuer URL does not answer as an OpenID Connect provider: check the address, as your provider gives it.")}</p>
                  <TechnicalDetails text={(save.error as Error).message} />
                </AlertDescription>
              </Alert>
            ) : (
              <ErrorNotice error={save.error} labels={labels} />
            )
          ) : null}
          {saved ? (
            <Alert variant="info" role="status">
              <CircleCheck aria-hidden="true" />
              <AlertDescription>
                <p>
                  {kept
                    ? t("Saved. Try it in a private window before you sign out: passwords are off, so single sign-on is the way in.")
                    : t("Saved. To try it, open the console in a private window and sign in with single sign-on.")}
                </p>
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" form="sso-form" disabled={save.isPending}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {t("Save")}
            </Button>
            {dirty ? (
              <Button type="button" variant="outline" onClick={() => setForm(opened)}>
                {t("Undo changes")}
              </Button>
            ) : null}
            {sso.updatedAt && !kept ? (
              <Button type="button" variant="outline" className="sm:ms-auto" onClick={() => setRemoving(true)}>
                {t("Remove single sign-on")}
              </Button>
            ) : null}
          </div>
        </>
      ) : sso.updatedAt ? (
        <>
          <FactList
            label={t("Single sign-on (OpenID Connect)")}
            facts={[
              { name: t("Issuer URL"), value: <span className="wrap-anywhere">{sso.issuer}</span> },
              { name: t("Client id"), value: <span className="wrap-anywhere">{sso.clientId}</span> },
              { name: t("Client secret"), value: sso.clientSecretUnreadable ? t("Client secret not readable: an Owner must enter it again.") : sso.hasClientSecret ? t("Stored") : "—" },
              { name: t("Allowed e-mail domains"), value: sso.allowedDomains.length ? sso.allowedDomains.join(", ") : t("Any domain") },
              { name: t("Create accounts on first sign-in"), value: autoOptions.find(([r]) => r === (sso.autoProvisionRole ?? ""))?.[1] ?? "—" },
            ]}
          />
          <OwnerNote text={t("Only an Owner can change single sign-on: a wrong setting can lock everyone out of signing in with it.")} />
        </>
      ) : (
        <OwnerNote text={t("Only an Owner can set up single sign-on.")} />
      )}
      {removing ? (
        <ConfirmDialog
          title={t("Remove single sign-on")}
          text={t("Remove single sign-on? People who signed in with it are signed out; passwords and API keys keep working.")}
          action={t("Remove single sign-on")}
          run={() => api("/v1/admin/sso", { method: "DELETE" })}
          onDone={() => {
            void queryClient.invalidateQueries({ queryKey: key("sso") });
            void queryClient.invalidateQueries({ queryKey: key("users") });
            onDone(t("Single sign-on removed."));
          }}
          onClose={() => setRemoving(false)}
        />
      ) : null}
      {guard.prompt}
    </div>
  );
}

/** Whether it is set up and on, and whether an Owner has signed in with it since it last changed. */
function SsoState({ sso }: { sso: SsoConfig }) {
  const { t, lang } = useI18n();
  const [text, tone] = !sso.updatedAt ? [t("Not set up"), "neutral" as const] : sso.enabled ? [t("On"), "success" as const] : [t("Off"), "neutral" as const];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={tone}>
          <BadgeDot />
          {text}
        </Badge>
        {sso.passwordsOffAt ? <span className="text-sm text-muted-foreground">{t("Everyone signs in with it: passwords are off since {0}.", new Date(sso.passwordsOffAt).toLocaleDateString(lang))}</span> : null}
      </div>
      {sso.updatedAt && sso.enabled && sso.ownerLinked === false ? (
        <p className="text-sm text-muted-foreground">{t("No Owner has signed in with it since it was last changed.")}</p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {t("Ask your identity provider's administrators to require multi-factor authentication: after single sign-on the console does not ask for two-step verification.")}
      </p>
    </div>
  );
}

export function OwnerNote({ text }: { text: string }) {
  return (
    <Alert>
      <Info aria-hidden="true" />
      <AlertDescription>
        <p>{text}</p>
      </AlertDescription>
    </Alert>
  );
}
