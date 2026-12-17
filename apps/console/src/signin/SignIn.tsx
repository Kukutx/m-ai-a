/**
 * Signing in, on today's routes (row 45, design §7.2): e-mail and password, the second factor (authenticator code
 * or recovery code), setting up the authenticator app with its QR code, recovery codes shown once, the admin key,
 * forgotten password. Each step is a state here, never an address: a pending sign-in stays out of the URL.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuthMethods, SignInStep, TotpSetup } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { hasUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, KeyRound } from "lucide-react";
import { ApiError, api } from "../session/api";
import { useSession } from "../session/session";
import { AuthLayout } from "./AuthLayout";
import { CodeField } from "./CodeField";
import { RecoveryCodesView } from "./RecoveryCodes";
import { TotpEnrolment } from "./TotpEnrolment";
import { mustRestart, signInMessage } from "./errors";

type Step =
  | { kind: "password"; notice?: string }
  | { kind: "key" }
  | { kind: "forgot" }
  | { kind: "forgot-sent" }
  | { kind: "second-factor"; pending: string; methods: string[]; mode: "totp" | "recovery" }
  | { kind: "setup"; pending: string; postponable: boolean; dueAt: string | null; afterReset: boolean }
  | { kind: "totp"; pending: string; setup: TotpSetup; postponable: boolean }
  | { kind: "codes"; codes: string[]; token: string }
  | { kind: "codes-left"; left: number; token: string };

/** `ended`: the session ended (it says so); `kept`: over the pages, which keep what was typed (SignInAgain). */
export function SignIn({ ended = false, kept = false }: { ended?: boolean; kept?: boolean }) {
  const { t } = useI18n();
  const session = useSession();
  const methods = useQuery({ queryKey: ["auth", "methods"], queryFn: () => api<AuthMethods>("/auth/methods") });
  const [step, setStep] = React.useState<Step | null>(null);
  const current: Step = step ?? (methods.data?.keyFirst ? { kind: "key" } : { kind: "password" });

  const restart = (notice?: string) => setStep({ kind: "password", notice });

  // The admin key and forgotten-password screens get an entry in the browser's history, so Back (also Android's)
  // returns to the sign-in instead of leaving the console. Not over the pages (kept): the history is theirs, and it
  // stays as it is while the sign-in covers them (their Back does nothing then).
  const pushed = React.useRef(false);
  const openSub = (next: Step) => {
    if (!kept && !pushed.current) {
      history.pushState(history.state, "");
      pushed.current = true;
    }
    setStep(next);
  };
  const backFromSub = () => {
    if (pushed.current) history.back();
    else restart();
  };
  React.useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      setStep({ kind: "password" });
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  /** Where a sign-in answer leads. */
  const follow = async (answer: SignInStep) => {
    if (answer.next === "second-factor") {
      setStep({ kind: "second-factor", pending: answer.pending, methods: answer.methods, mode: answer.methods.includes("totp") ? "totp" : "recovery" });
    } else if (answer.next === "setup") {
      setStep({ kind: "setup", pending: answer.pending, postponable: answer.postponable, dueAt: answer.dueAt, afterReset: answer.afterReset ?? false });
    } else if (answer.recoveryCodes?.length) {
      setStep({ kind: "codes", codes: answer.recoveryCodes, token: answer.token });
    } else if (answer.recoveryCodesLeft !== undefined) {
      setStep({ kind: "codes-left", left: answer.recoveryCodesLeft, token: answer.token });
    } else {
      await session.signedIn(answer.token);
    }
  };

  if (methods.isPending) {
    return (
      <AuthLayout title={t("Sign in")}>
        <div className="flex justify-center py-6" role="status" aria-label={t("Loading")}>
          <Spinner className="size-6" />
        </div>
      </AuthLayout>
    );
  }
  if (methods.isError || !methods.data) {
    return (
      <AuthLayout title={t("Sign in")}>
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{t("The ways to sign in could not be loaded. Check the connection and try again.")}</AlertDescription>
        </Alert>
        <Button wrap className="mt-4 w-full" variant="outline" onClick={() => void methods.refetch()}>
          {t("Try again")}
        </Button>
      </AuthLayout>
    );
  }

  switch (current.kind) {
    case "password":
      return (
        <PasswordStep
          methods={methods.data}
          notice={
            current.notice ??
            (kept ? t("Your session ended. Sign in again to go on: what you typed is kept.") : ended ? t("Your session ended. Sign in again to go on.") : undefined)
          }
          onAnswer={follow}
          losesTyped={kept && hasUnsavedChanges()}
          onKey={() => openSub({ kind: "key" })}
          onForgot={() => openSub({ kind: "forgot" })}
        />
      );
    case "key":
      return <KeyStep methods={methods.data} onBack={methods.data.keyFirst && !methods.data.password.enabled ? undefined : backFromSub} />;
    case "forgot":
      return <ForgotStep onSent={() => setStep({ kind: "forgot-sent" })} onBack={backFromSub} />;
    case "forgot-sent":
      return (
        <AuthLayout title={t("Check your e-mail")} description={t("If the address belongs to an account that signs in with a password, a link to set a new one is on its way. It works for 30 minutes.")}>
          <Button wrap className="w-full" variant="outline" onClick={backFromSub}>
            {t("Back to sign-in")}
          </Button>
        </AuthLayout>
      );
    case "second-factor":
      return <SecondFactorStep step={current} onAnswer={follow} onRestart={restart} onMode={(mode) => setStep({ ...current, mode })} />;
    case "setup":
      return (
        <SetupStep
          step={current}
          onTotp={(setup) => setStep({ kind: "totp", pending: current.pending, setup, postponable: current.postponable })}
          onAnswer={follow}
          onRestart={restart}
        />
      );
    case "totp":
      return <TotpEnrolment pending={current.pending} setup={current.setup} onAnswer={follow} onRestart={restart} onBack={() => restart()} />;
    case "codes":
      return <RecoveryCodesView codes={current.codes} onDone={() => session.signedIn(current.token)} />;
    case "codes-left":
      return (
        <AuthLayout title={t("You used a recovery code")}>
          <div className="flex flex-col gap-4">
            <p className="text-sm">{t("You signed in with a recovery code, which no longer works now. Recovery codes left: {0}.", current.left)}</p>
            <p className="text-sm text-muted-foreground">{t("Make new recovery codes in My account before they run out.")}</p>
            <Button wrap className="w-full" onClick={() => void session.signedIn(current.token)}>
              {t("Continue")}
            </Button>
          </div>
        </AuthLayout>
      );
  }
}

/** Runs one request at a time for a form: busy state, the error message, and no double submit. */
function useSubmit() {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Runs a sign-in call; false when it failed (its message is shown). */
  const run = async (fn: () => Promise<void>, onError?: (err: unknown) => boolean): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      if (!onError?.(err)) setError(signInMessage(err, t));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** Puts focus back in a field after a refused try, its text selected for retyping. */
function refocus(id: string) {
  const el = document.getElementById(id);
  if (el instanceof HTMLInputElement) {
    el.focus();
    el.select();
  }
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircle />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function PasswordStep({
  methods,
  notice,
  onAnswer,
  losesTyped = false,
  onKey,
  onForgot,
}: {
  methods: AuthMethods;
  notice?: string;
  onAnswer: (a: SignInStep) => Promise<void>;
  /** Over pages holding typed text: single sign-on leaves the page, so it says that text is lost. */
  losesTyped?: boolean;
  onKey: () => void;
  onForgot: () => void;
}) {
  const { t } = useI18n();
  const { busy, error, setError, run } = useSubmit();
  const [askTenant, setAskTenant] = React.useState(methods.sso.tenantRequired);
  // The server asked which organization: the field that appears says why, and gets the focus (not the password's).
  const toTenant = React.useRef(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const passwordOn = methods.password.enabled;

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tenant = String(f.get("tenant") ?? "").trim();
    void run(
      async () => onAnswer(await api<SignInStep>("/auth/password", { method: "POST", body: { email: String(f.get("email") ?? ""), password: String(f.get("password") ?? ""), ...(tenant ? { tenant } : {}) } })),
      (err) => {
        if (err instanceof ApiError && err.reason === "tenant_required") {
          // Said once, by the field's own line: no message above the form repeating it.
          setAskTenant(true);
          toTenant.current = true;
          return true;
        }
        return false;
      },
    ).then((ok) => {
      // Back to the field to correct, its text selected, instead of the top of the page.
      const tenantNext = toTenant.current || (askTenant && !tenant);
      toTenant.current = false;
      if (!ok) requestAnimationFrame(() => refocus(tenantNext ? "signin-tenant" : "signin-password"));
    });
  };

  const sso = () => {
    const tenant = (document.getElementById("signin-tenant") as HTMLInputElement | null)?.value.trim() ?? "";
    location.href = `/auth/oidc/start${methods.sso.tenantRequired && tenant ? `?tenant=${encodeURIComponent(tenant)}` : ""}`;
  };

  return (
    <AuthLayout title={t("Sign in")} description={passwordOn ? t("Use the e-mail address and password of your account.") : undefined}>
      <div className="flex flex-col gap-6">
        {notice ? (
          <Alert>
            <AlertCircle />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}
        {passwordOn ? (
          <form onSubmit={submit} noValidate={false}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="signin-email">{t("E-mail")}</FieldLabel>
                <Input id="signin-email" name="email" type="email" autoComplete="username" required autoFocus inputMode="email" />
              </Field>
              <Field>
                <FieldLabel htmlFor="signin-password">{t("Password")}</FieldLabel>
                <Input id="signin-password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required />
                {/* After the field, so Tab goes e-mail, password, then these. */}
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="flex items-center gap-3">
                    <Checkbox id="signin-show-password" checked={showPassword} onCheckedChange={(v) => setShowPassword(v === true)} />
                    <Label htmlFor="signin-show-password" variant="option">
                      {t("Show password")}
                    </Label>
                  </div>
                  {methods.password.forgotPassword ? (
                    <Button wrap type="button" variant="link" size="inline" onClick={onForgot}>
                      {t("Forgot password?")}
                    </Button>
                  ) : null}
                </div>
              </Field>
              {askTenant ? (
                <Field>
                  <FieldLabel htmlFor="signin-tenant">{t("Organization")}</FieldLabel>
                  <Input id="signin-tenant" name="tenant" autoComplete="organization" required aria-describedby="signin-tenant-hint" />
                  <FieldDescription id="signin-tenant-hint">{t("Your account is in more than one organization: write the one to sign in to.")}</FieldDescription>
                </Field>
              ) : null}
              <FormError message={error} />
              <Button wrap type="submit" className="w-full" disabled={busy}>
                {busy ? <Spinner /> : null}
                {t("Sign in")}
              </Button>
            </FieldGroup>
          </form>
        ) : null}
        {methods.sso.enabled ? (
          <>
            {passwordOn ? <FieldSeparator>{t("or")}</FieldSeparator> : null}
            {!passwordOn && methods.sso.tenantRequired ? (
              <Field>
                <FieldLabel htmlFor="signin-tenant">{t("Organization")}</FieldLabel>
                <Input id="signin-tenant" name="tenant" autoComplete="organization" />
              </Field>
            ) : null}
            <div className="flex flex-col gap-2">
              <Button wrap type="button" variant="outline" className="w-full" onClick={sso} aria-describedby={losesTyped ? "signin-sso-loses" : undefined}>
                {t("Sign in with single sign-on")}
              </Button>
              {losesTyped ? (
                <p id="signin-sso-loses" className="text-sm text-muted-foreground">
                  {t("Single sign-on reloads the page: what you typed is lost.")}
                </p>
              ) : null}
            </div>
          </>
        ) : null}
        {/* A flex box, not a line of text: the button's top meets the padding instead of following the text's baseline. */}
        <div className="flex flex-col items-center border-t pt-4">
          <Button wrap type="button" variant="quiet" size="sm" onClick={onKey}>
            <KeyRound aria-hidden="true" />
            {t("Sign in with the admin key")}
          </Button>
        </div>
      </div>
    </AuthLayout>
  );
}

function KeyStep({ methods, onBack }: { methods: AuthMethods; onBack?: () => void }) {
  const { t } = useI18n();
  const session = useSession();
  const { busy, error, setError, run } = useSubmit();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const key = String(new FormData(e.currentTarget).get("key") ?? "").trim();
    void run(
      () => session.signedIn(key),
      (err) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setError(t("This key is not valid, or it was revoked."));
          return true;
        }
        return false;
      },
    ).then((ok) => {
      if (!ok) requestAnimationFrame(() => refocus("signin-key"));
    });
  };
  return (
    <AuthLayout
      title={t("Sign in with the admin key")}
      description={methods.keyFirst ? t("No account has a password yet: sign in with the admin key. The installation guide says where to find it.") : t("For administrators of this installation.")}
    >
      <form onSubmit={submit}>
        <FieldGroup>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="signin-key">{t("Admin key")}</FieldLabel>
            <Input id="signin-key" name="key" type="password" autoComplete="off" spellCheck={false} required autoFocus aria-invalid={error ? true : undefined} aria-describedby="signin-key-hint" />
            <FieldDescription id="signin-key-hint">{t("The key is sent to the server once and is not kept in this browser.")}</FieldDescription>
          </Field>
          <FormError message={error} />
          <Button wrap type="submit" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t("Sign in")}
          </Button>
          {onBack ? (
            <Button wrap type="button" variant="ghost" className="w-full" onClick={onBack}>
              {t("Back to sign-in")}
            </Button>
          ) : null}
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}

function ForgotStep({ onSent, onBack }: { onSent: () => void; onBack: () => void }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    void run(async () => {
      await api("/auth/forgot-password", { method: "POST", body: { email } });
      onSent();
    });
  };
  return (
    <AuthLayout title={t("Set a new password")} description={t("We send a link to your e-mail address. It works for 30 minutes.")}>
      <form onSubmit={submit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="forgot-email">{t("E-mail")}</FieldLabel>
            <Input id="forgot-email" name="email" type="email" autoComplete="username" required autoFocus />
          </Field>
          <FormError message={error} />
          <Button wrap type="submit" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t("Send the link")}
          </Button>
          <Button wrap type="button" variant="ghost" className="w-full" onClick={onBack}>
            {t("Back to sign-in")}
          </Button>
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}

function SecondFactorStep({
  step,
  onAnswer,
  onRestart,
  onMode,
}: {
  step: Extract<Step, { kind: "second-factor" }>;
  onAnswer: (a: SignInStep) => Promise<void>;
  onRestart: (notice?: string) => void;
  onMode: (mode: "totp" | "recovery") => void;
}) {
  const { t } = useI18n();
  const { busy, error, setError, run } = useSubmit();
  const recovery = step.mode === "recovery";
  const submit = (code: string) =>
    run(
      async () => onAnswer(await api<SignInStep>("/auth/second-factor", { method: "POST", body: { pending: step.pending, code } })),
      (err) => {
        if (mustRestart(err)) {
          onRestart(signInMessage(err, t));
          return true;
        }
        if (recovery && err instanceof ApiError && err.reason === "code_wrong") {
          setError(t("This recovery code is wrong or was already used."));
          return true;
        }
        return false;
      },
    );
  return (
    <AuthLayout
      title={t("Two-step verification")}
      description={recovery ? t("Enter one of the recovery codes you saved when you set up two-step verification.") : t("Open your authenticator app and enter the 6-digit code it shows.")}
    >
      <div className="flex flex-col gap-4">
        <CodeField key={step.mode} kind={recovery ? "recovery" : "totp"} busy={busy} error={error} onSubmit={submit} submitLabel={t("Verify")} />
        {recovery && step.methods.includes("totp") ? (
          <Button wrap type="button" variant="ghost" onClick={() => onMode("totp")}>
            {t("Use the authenticator app")}
          </Button>
        ) : null}
        {!recovery && step.methods.includes("recovery") ? (
          <Button wrap type="button" variant="ghost" onClick={() => onMode("recovery")}>
            {t("Use a recovery code")}
          </Button>
        ) : null}
        <Button wrap type="button" variant="ghost" onClick={() => onRestart()}>
          {t("Back to sign-in")}
        </Button>
      </div>
    </AuthLayout>
  );
}

function SetupStep({
  step,
  onTotp,
  onAnswer,
  onRestart,
}: {
  step: Extract<Step, { kind: "setup" }>;
  onTotp: (setup: TotpSetup) => void;
  onAnswer: (a: SignInStep) => Promise<void>;
  onRestart: (notice?: string) => void;
}) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useSubmit();
  const restartOn = (err: unknown) => {
    if (mustRestart(err)) {
      onRestart(signInMessage(err, t));
      return true;
    }
    return false;
  };
  const due = step.dueAt ? new Intl.DateTimeFormat(lang, { dateStyle: "long" }).format(new Date(step.dueAt)) : null;
  return (
    <AuthLayout title={t("Set up two-step verification")} description={t("Owners and admins must use two-step verification when they sign in with a password.")}>
      <div className="flex flex-col gap-4">
        {step.afterReset ? (
          <Alert>
            <AlertCircle />
            <AlertDescription>{t("An owner or an administrator reset your two-step verification: set it up again.")}</AlertDescription>
          </Alert>
        ) : null}
        <p className="text-sm">{t("You need an app on your phone that shows a new 6-digit code every 30 seconds.")}</p>
        <FormError message={error} />
        <Button wrap
          className="w-full"
          disabled={busy}
          onClick={() => void run(async () => onTotp(await api<TotpSetup>("/auth/setup/totp", { method: "POST", body: { pending: step.pending } })), restartOn)}
        >
          {busy ? <Spinner /> : null}
          {t("Set up the authenticator app")}
        </Button>
        {step.postponable ? (
          <>
            <Button wrap
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => void run(async () => onAnswer(await api<SignInStep>("/auth/setup/postpone", { method: "POST", body: { pending: step.pending } })), restartOn)}
            >
              {t("Later")}
            </Button>
            {due ? <FieldDescription className="text-center">{t("You can postpone it until {0}.", due)}</FieldDescription> : null}
          </>
        ) : null}
        <Button wrap type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => onRestart()}>
          {t("Back to sign-in")}
        </Button>
      </div>
    </AuthLayout>
  );
}
