/**
 * An operator without an authenticator app: the platform API opens nothing until there is one, so signing in leads
 * here first and from here to the customers, without leaving this console. The same calls as My account in the classic
 * console: POST /v1/admin/me/totp with the password (the server asks for it again before adding a way in), then
 * /me/totp/confirm with the app's code; the recovery codes come back once. An account that cannot confirm with a
 * password is told what to do instead.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Me, MySecurity, TotpSetup } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ExternalLink } from "lucide-react";
import { ApiError, api } from "../session/api";
import { useQueryKey, useSession } from "../session/session";
import { codeUsed } from "../shell/codes";
import { AuthLayout } from "../signin/AuthLayout";
import { FormError, PasswordInput, SignInForm, refusal } from "../signin/parts";
import { RecoveryCodesView } from "../signin/RecoveryCodes";
import { TotpEnrolmentView } from "../signin/TotpEnrolment";
import { ACCOUNT_IN_CLASSIC } from "./account";

type Step =
  | { kind: "password" }
  | { kind: "app"; setup: TotpSetup }
  | { kind: "codes"; codes: string[] }
  /** The password cannot confirm it: the account has none, or its only second factor is a passkey. */
  | { kind: "elsewhere"; why: "no-password" | "passkey" };

/**
 * `onDone`: the app is set up, ask the platform API again. `letIn`: it lets this person in already (they set the app up in
 * another tab), so nothing is left to do here (`onLetIn`), unless a key or codes are shown.
 */
export function SecondFactorSetup({ me, letIn, onLetIn, onDone }: { me: Me; letIn: boolean; onLetIn: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const { signOut } = useSession();
  const key = useQueryKey();
  const security = useQuery({ queryKey: key("me", "security"), queryFn: ({ signal }) => api<MySecurity>("/v1/admin/me/security", { signal }) });
  const [step, setStep] = React.useState<Step>({ kind: "password" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const over = letIn && (step.kind === "password" || step.kind === "elsewhere");
  React.useEffect(() => {
    if (over) onLetIn();
    // Once it is over, whatever function this render was given.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  const run = async (work: () => Promise<void>, refused: (err: unknown) => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      await refused(err);
    } finally {
      setBusy(false);
    }
  };

  const start = (current: string) =>
    run(
      async () => setStep({ kind: "app", setup: await api<TotpSetup>("/v1/admin/me/totp", { method: "POST", body: { current } }) }),
      async (err) => {
        const reason = err instanceof ApiError ? err.reason : undefined;
        const proofs = err instanceof ApiError ? err.details?.methods : undefined;
        // The server asks for a code, not for the password: the app was set up meanwhile, in another tab.
        if (reason === "step_up" && Array.isArray(proofs) && !proofs.includes("password")) await onDone();
        else if (reason === "no_password" || reason === "passwords_off") setStep({ kind: "elsewhere", why: "no-password" });
        else if (reason === "confirm_unavailable") setStep({ kind: "elsewhere", why: "passkey" });
        else setError(reason === "step_up" ? t("The password is wrong.") : refusal(err, t));
      },
    );
  const confirm = (code: string) =>
    run(
      async () => {
        const { recoveryCodes } = await api<{ recoveryCodes?: string[] }>("/v1/admin/me/totp/confirm", { method: "POST", body: { code } });
        codeUsed(code);
        if (recoveryCodes?.length) setStep({ kind: "codes", codes: recoveryCodes });
        else await onDone();
      },
      async (err) => {
        // Finished in another tab: this key no longer counts, and there may be nothing left to do.
        if (err instanceof ApiError && err.reason === "setup_missing") return void (await onDone());
        setError(refusal(err, t));
      },
    );

  if (step.kind === "codes") return <RecoveryCodesView codes={step.codes} onDone={async () => void (await onDone())} />;
  if (step.kind === "app")
    return (
      <TotpEnrolmentView
        setup={step.setup}
        busy={busy}
        error={error}
        backLabel={t("Back")}
        onConfirm={(code) => void confirm(code)}
        onBack={() => {
          setError(null);
          setStep({ kind: "password" });
        }}
      />
    );
  // Asked again after it failed: the password form drawn without it stays.
  if (security.isPending && !security.errorUpdatedAt)
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label={t("Loading")}>
        <Spinner aria-hidden="true" />
      </div>
    );
  const back = { onClick: () => void signOut() };
  const known = security.data;
  const elsewhere = step.kind === "elsewhere" ? step.why : known && !(known.password && known.localPasswords) ? "no-password" : null;
  if (elsewhere)
    return (
      <AuthLayout
        title={t("Set up two-step verification")}
        description={
          elsewhere === "passkey"
            ? t("The provider console asks for the code of an authenticator app. With your passkey you can add the app only in the classic console: open My account, sign in there again if it asks you to, then come back.")
            : t("The provider console asks for the code of an authenticator app, which goes with a password, and your account signs in without one. Ask a provider administrator for an account with a password.")
        }
        back={back}
      >
        <div className="flex flex-col gap-3">
          {elsewhere === "passkey" ? (
            <Button wrap asChild variant="flat" size="xl" className="w-full">
              <a {...ACCOUNT_IN_CLASSIC}>
                {t("My account")}
                <ExternalLink aria-hidden="true" />
              </a>
            </Button>
          ) : null}
          <Button wrap type="button" variant="outline" size="xl" className="w-full" onClick={() => void onDone()}>
            {t("Try again")}
          </Button>
        </div>
      </AuthLayout>
    );
  return (
    <AuthLayout
      title={t("Set up two-step verification")}
      description={t("The provider console asks for the code of an authenticator app besides your password. Set it up now: you do it only once.")}
      back={back}
    >
      <SignInForm onSubmit={(e) => void start(String(new FormData(e.currentTarget).get("current") ?? ""))}>
        {/* Whose password it is, for the browser's password manager. */}
        <input type="text" name="username" autoComplete="username" value={me.email ?? ""} readOnly hidden />
        <FieldGroup spacing="tight">
          <FormError message={error} />
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel variant="strong" htmlFor="second-factor-password">
              {t("Password")}
            </FieldLabel>
            <PasswordInput
              id="second-factor-password"
              name="current"
              autoComplete="current-password"
              required
              autoFocus
              showName={t("Show password")}
              aria-invalid={error ? true : undefined}
              aria-describedby="second-factor-password-hint"
            />
            <FieldDescription id="second-factor-password-hint">{t("The one you just signed in with, to confirm it is you.")}</FieldDescription>
          </Field>
          <Button wrap type="submit" variant="flat" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t("Continue")}
          </Button>
        </FieldGroup>
      </SignInForm>
    </AuthLayout>
  );
}
