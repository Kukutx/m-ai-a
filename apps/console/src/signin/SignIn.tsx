/**
 * Signing in, on today's routes (row 45, design §7.2): e-mail and password, the second factor (authenticator code
 * or recovery code), setting up the authenticator app with its QR code, recovery codes shown once, the admin key,
 * forgotten password, and a set-password link (`#/set-password?token=…`, from "Forgot password?" asked here). Each step
 * is a state here, never an address: a pending sign-in stays out of the URL, and a link's token leaves the address
 * bar as soon as the page opens.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuthMethods, ConsoleSessionInfo, PasswordLinkInfo, SignInStep, TotpSetup } from "@m-ai-a/protocol";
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
import { AccountChip } from "./parts";
import { RecoveryCodesView } from "./RecoveryCodes";
import { LinkInvalidStep, SetPasswordStep } from "./screens";
import { TotpEnrolment } from "./TotpEnrolment";
import { mustRestart, signInMessage } from "./errors";

type Step =
  | { kind: "password"; notice?: string }
  | { kind: "key" }
  | { kind: "forgot" }
  | { kind: "forgot-sent" }
  | { kind: "second-factor"; pending: string; methods: string[]; mode: "totp" | "recovery"; email: string | null }
  | { kind: "set-password"; token: string }
  | { kind: "setup"; pending: string; postponable: boolean; dueAt: string | null; afterReset: boolean }
  | { kind: "totp"; pending: string; setup: TotpSetup; postponable: boolean }
  | { kind: "codes"; codes: string[]; session: ConsoleSessionInfo }
  | { kind: "codes-left"; left: number; session: ConsoleSessionInfo };

/** Where a set-password link's token is kept in this tab once it is out of the address bar (as the classic console). */
const LINK_KEY = "m-ai-a-set-password";
/** The same token in this page's memory: the link works also where the browser refuses storage (kept there best-effort). */
let heldToken: string | null = null;

/**
 * The token of a set-password link this tab opened: taken from the address (`#/set-password?token=…`), which then
 * loses it, and kept in this tab until the link is used or left; null without one.
 */
export function takeLinkToken(): string | null {
  if (location.hash.startsWith("#/set-password")) {
    const token = new URLSearchParams(location.hash.slice(location.hash.indexOf("?") + 1)).get("token");
    // Out of the address bar first, whatever storage does.
    try {
      history.replaceState(history.state, "", location.pathname + location.search);
    } catch {
      // A browser that refuses: the token stays in the address, the link still works.
    }
    heldToken = token;
    try {
      if (token) sessionStorage.setItem(LINK_KEY, token);
      else sessionStorage.removeItem(LINK_KEY);
    } catch {
      // Storage off: the page's memory holds it (a reload then shows the sign-in).
    }
    return token;
  }
  try {
    return sessionStorage.getItem(LINK_KEY) ?? heldToken;
  } catch {
    return heldToken;
  }
}

/** The link is used or left: this tab forgets it. */
function forgetLinkToken() {
  heldToken = null;
  try {
    sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Storage off: nothing was kept there.
  }
}

/** `ended`: the session ended (it says so); `kept`: over the pages, which keep what was typed (SignInAgain). */
export function SignIn({ ended = false, kept = false }: { ended?: boolean; kept?: boolean }) {
  const { t } = useI18n();
  const session = useSession();
  const methods = useQuery({ queryKey: ["auth", "methods"], queryFn: () => api<AuthMethods>("/auth/methods") });
  // A set-password link opens its own step; not over the pages (kept), which only sign the same person in again.
  const [step, setStep] = React.useState<Step | null>(() => {
    const token = kept ? null : takeLinkToken();
    return token ? { kind: "set-password", token } : null;
  });
  const current: Step = step ?? (methods.data?.keyFirst ? { kind: "key" } : { kind: "password" });

  // A link opened in a tab that already shows the sign-in (pasted in its address bar) changes only the fragment.
  React.useEffect(() => {
    if (kept) return;
    const onHash = () => {
      const token = location.hash.startsWith("#/set-password") ? takeLinkToken() : null;
      if (token) setStep({ kind: "set-password", token });
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [kept]);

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

  /** Where a sign-in answer leads; `email`: the account's, shown on the code step. */
  const follow = async (answer: SignInStep, email: string | null = null) => {
    if (answer.next === "second-factor") {
      setStep({ kind: "second-factor", pending: answer.pending, methods: answer.methods, mode: answer.methods.includes("totp") ? "totp" : "recovery", email });
    } else if (answer.next === "setup") {
      setStep({ kind: "setup", pending: answer.pending, postponable: answer.postponable, dueAt: answer.dueAt, afterReset: answer.afterReset ?? false });
    } else if (answer.recoveryCodes?.length) {
      setStep({ kind: "codes", codes: answer.recoveryCodes, session: answer.session! });
    } else if (answer.recoveryCodesLeft !== undefined) {
      setStep({ kind: "codes-left", left: answer.recoveryCodesLeft, session: answer.session! });
    } else {
      await session.signedIn(answer.session!);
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
    case "set-password":
      return (
        <SetPasswordLink
          // A new link pasted in this tab starts clean: nothing of the previous one (refused, its pending save) carries over.
          key={current.token}
          token={current.token}
          forgotPassword={methods.data.password.forgotPassword}
          onAnswer={follow}
          onLeave={(next) => {
            forgetLinkToken();
            setStep(next === "forgot" ? { kind: "forgot" } : { kind: "password" });
          }}
        />
      );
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
      return <RecoveryCodesView codes={current.codes} onDone={() => session.signedIn(current.session)} />;
    case "codes-left":
      return (
        <AuthLayout title={t("You used a recovery code")}>
          <div className="flex flex-col gap-4">
            <p className="text-sm">{t("You signed in with a recovery code, which no longer works now. Recovery codes left: {0}.", current.left)}</p>
            <p className="text-sm text-muted-foreground">{t("Make new recovery codes in My account before they run out.")}</p>
            <Button wrap className="w-full" onClick={() => void session.signedIn(current.session)}>
              {t("Continue")}
            </Button>
          </div>
        </AuthLayout>
      );
  }
}

/**
 * Runs one request at a time for a form: busy state, the error message, and no double submit. An answer that comes
 * after the form left the screen (another account, back to the sign-in, another link) is dropped: `fn` gets `live()`
 * and applies its answer only while it is true. `quiet()`: the form shows another way now (a recovery code in place of
 * the app's), so the call under way may still succeed, but its error is not shown there.
 */
function useSubmit() {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const generation = React.useRef(0);
  const errors = React.useRef(0);
  React.useEffect(() => () => void generation.current++, []);
  /** Runs a sign-in call; false when it failed (its message is shown). */
  const run = async (fn: (live: () => boolean) => Promise<void>, onError?: (err: unknown) => boolean): Promise<boolean> => {
    if (busy) return false;
    const mine = generation.current;
    const mineErrors = errors.current;
    const live = () => mine === generation.current;
    setBusy(true);
    setError(null);
    try {
      await fn(live);
      return true;
    } catch (err) {
      if (live() && mineErrors === errors.current && !onError?.(err)) setError(signInMessage(err, t));
      return false;
    } finally {
      if (live()) setBusy(false);
    }
  };
  const quiet = () => {
    errors.current++;
    setError(null);
  };
  return { busy, error, setError, run, quiet };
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
  onAnswer: (a: SignInStep, email: string) => Promise<void>;
  /** Over pages holding typed text: single sign-on leaves the page, so it says that text is lost. */
  losesTyped?: boolean;
  onKey: () => void;
  onForgot: () => void;
}) {
  const { t } = useI18n();
  const { busy, error, setError, run } = useSubmit();
  const [askTenant, setAskTenant] = React.useState(methods.sso.tenantRequired);
  const [showPassword, setShowPassword] = React.useState(false);
  const passwordOn = methods.password.enabled;

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tenant = String(f.get("tenant") ?? "").trim();
    const email = String(f.get("email") ?? "");
    void run(
      async () => onAnswer(await api<SignInStep>("/auth/password", { method: "POST", body: { email, password: String(f.get("password") ?? ""), ...(tenant ? { tenant } : {}) } }), email.trim()),
      (err) => {
        if (err instanceof ApiError && err.reason === "tenant_required") {
          setAskTenant(true);
          setError(t("Your account is in more than one organization: write the one to sign in to."));
          return true;
        }
        return false;
      },
    ).then((ok) => {
      // Back to the field to correct, its text selected, instead of the top of the page.
      if (!ok) requestAnimationFrame(() => refocus(tenant || !askTenant ? "signin-password" : "signin-tenant"));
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
                  <Input id="signin-tenant" name="tenant" autoComplete="organization" required />
                  <FieldDescription>{t("Your account is in more than one organization: write the one to sign in to.")}</FieldDescription>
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
      () => session.signInWithKey(key),
      (err) => {
        if (err instanceof ApiError && err.status === 401) {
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
            <Input id="signin-key" name="key" type="password" autoComplete="off" spellCheck={false} required autoFocus aria-invalid={error ? true : undefined} />
            <FieldDescription>{t("The key is sent to the server once and is not kept in this browser.")}</FieldDescription>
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
      // The link in the e-mail opens this console (the server sends the classic one's while this one is a preview off).
      await api("/auth/forgot-password", { method: "POST", body: { email, console: "new" } });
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
  const { busy, error, setError, run, quiet } = useSubmit();
  const recovery = step.mode === "recovery";
  const submit = (code: string) =>
    run(
      async (live) => {
        const answer = await api<SignInStep>("/auth/second-factor", { method: "POST", body: { pending: step.pending, code } });
        // "Change account" or "Back to sign-in" meanwhile: this sign-in is over, its answer goes nowhere.
        if (live()) await onAnswer(answer);
      },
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
  // The other way starts clean: an app code's error says nothing about a recovery code, and the other way round, also
  // when it comes late. A code under way that the server accepts still signs in: the same sign-in, now done.
  const switchTo = (mode: "totp" | "recovery") => {
    quiet();
    onMode(mode);
  };
  return (
    <AuthLayout
      title={t("Two-step verification")}
      description={recovery ? t("Enter one of the recovery codes you saved when you set up two-step verification.") : t("Open your authenticator app and enter the 6-digit code it shows.")}
    >
      {/* Whose sign-in this is, with the way back to another account (as the classic console). */}
      {step.email ? <AccountChip email={step.email} onChange={() => onRestart()} /> : null}
      <div className="flex flex-col gap-4">
        <CodeField key={step.mode} kind={recovery ? "recovery" : "totp"} busy={busy} error={error} onSubmit={submit} submitLabel={t("Verify")} />
        {recovery && step.methods.includes("totp") ? (
          <Button wrap type="button" variant="ghost" onClick={() => switchTo("totp")}>
            {t("Use the authenticator app")}
          </Button>
        ) : null}
        {!recovery && step.methods.includes("recovery") ? (
          <Button wrap type="button" variant="ghost" onClick={() => switchTo("recovery")}>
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

/**
 * A set-password link: what it is for (checked without using it up), then the new password, then the rest of the
 * sign-in as after a password (two-step verification, its setup). A link that no longer works says so, with a new one
 * through "Forgot password?" where the installation offers it.
 */
function SetPasswordLink({
  token,
  forgotPassword,
  onAnswer,
  onLeave,
}: {
  token: string;
  forgotPassword: boolean;
  onAnswer: (a: SignInStep, email: string) => Promise<void>;
  /** Away from the link: to the sign-in, or to "Forgot password?" for a new link. */
  onLeave: (to?: "forgot") => void;
}) {
  const { t } = useI18n();
  const info = useQuery({
    queryKey: ["auth", "password-link", token],
    queryFn: () => api<PasswordLinkInfo>("/auth/password-link/check", { method: "POST", body: { token } }),
    retry: false,
    staleTime: Infinity,
  });
  const { busy, error, setError, run } = useSubmit();
  const [invalid, setInvalid] = React.useState(false);
  const linkInvalid = (err: unknown) => err instanceof ApiError && err.reason === "link_invalid";

  if (invalid || linkInvalid(info.error)) {
    return <LinkInvalidStep forgotPassword={forgotPassword} onNew={() => onLeave(forgotPassword ? "forgot" : undefined)} onBack={() => onLeave()} />;
  }
  if (info.isPending) {
    return (
      <AuthLayout title={t("Set your password")}>
        <div className="flex justify-center py-6" role="status" aria-label={t("Loading")}>
          <Spinner className="size-6" />
        </div>
      </AuthLayout>
    );
  }
  if (info.isError || !info.data) {
    return (
      <AuthLayout title={t("Set your password")} back={{ onClick: () => onLeave() }}>
        <FormError message={signInMessage(info.error, t)} />
        <Button wrap className="mt-4 w-full" variant="outline" onClick={() => void info.refetch()}>
          {t("Try again")}
        </Button>
      </AuthLayout>
    );
  }
  const link = info.data;
  const submit = (password: string) =>
    void run(
      async (live) => {
        const answer = await api<SignInStep>("/auth/password-link", { method: "POST", body: { token, password } });
        // Left meanwhile (another link, back to the sign-in): this answer is not for the screen now.
        if (!live()) return;
        forgetLinkToken();
        // The code step names this link's account, not one typed earlier in this tab.
        await onAnswer(answer, link.email);
      },
      (err) => {
        if (linkInvalid(err)) {
          forgetLinkToken();
          setInvalid(true);
          return true;
        }
        return false;
      },
    ).then((ok) => {
      if (!ok) requestAnimationFrame(() => refocus("set-password-new"));
    });
  return (
    <SetPasswordStep
      purpose={link.purpose}
      email={link.email}
      organisation={link.organisation}
      named={link.sharedInstallation !== false}
      error={error}
      busy={busy}
      onSubmit={(password) => {
        setError(null);
        submit(password);
      }}
      onBack={() => onLeave()}
    />
  );
}
