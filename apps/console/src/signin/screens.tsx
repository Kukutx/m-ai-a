/**
 * The sign-in steps in the designer's sign-in design, the same as the classic console's (same texts, same order):
 * drawn from what they are given and saying what the person did through callbacks, with no session or server calls
 * of their own. SignIn.tsx joins them to the session; the gallery shows each state (/console/gallery/sign-in).
 */
import * as React from "react";
import type { AuthMethods } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Clock, Info, KeyRound, Lock, LockKeyhole, MailCheck, ShieldCheck, Smartphone, TriangleAlert, Unlink, UserRound } from "lucide-react";
import { AuthLayout } from "./AuthLayout";
import { CodeField } from "./CodeField";
import { AccountChip, EmailInput, FormError, OtherWays, PasswordInput, PasswordRules, passwordChecks } from "./parts";

const strong = (text: string) => <strong className="font-semibold text-heading">{text}</strong>;

/** The admin key's field and button: under "Other ways to sign in", or the page itself on a new installation. */
function KeyForm({ primary, error, busy, onSubmit }: { primary: boolean; error: string | null; busy: boolean; onSubmit: (key: string) => void }) {
  const { t } = useI18n();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(String(new FormData(e.currentTarget).get("key") ?? "").trim());
  };
  return (
    <form onSubmit={submit}>
      <FieldGroup spacing="tight">
        <FormError message={error} />
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel variant="strong" htmlFor="signin-key">{t("Admin key")}</FieldLabel>
          <PasswordInput id="signin-key" name="key" icon={<KeyRound />} showName={t("Show the key")} autoComplete="off" required autoFocus={primary} aria-invalid={error ? true : undefined} aria-describedby="signin-key-hint" />
          <FieldDescription id="signin-key-hint">{t("The key is sent to the server once and is not kept in this browser.")}</FieldDescription>
        </Field>
        <Button wrap type="submit" variant={primary ? "default" : "outline"} size="xl" className="w-full" disabled={busy}>
          {busy ? <Spinner /> : null}
          {t("Sign in with key")}
        </Button>
      </FieldGroup>
    </form>
  );
}

/**
 * "Sign in": e-mail and password where the installation allows them, single sign-on below them, the admin key folded
 * under "Other ways to sign in". On a new installation (no account has a password yet), or with no other way, the
 * key is the page and the other ways fold.
 */
export function SignInStep({
  methods,
  ended = false,
  error = null,
  keyError = null,
  busy = null,
  askTenant = false,
  email = "",
  otherOpen = false,
  onSubmit,
  onForgot,
  onSso,
  onKey,
}: {
  /** The ways this installation offers (GET /auth/methods). */
  methods: AuthMethods;
  /** The session ended (inactivity, signed out elsewhere): a warning above the form, not an error. */
  ended?: boolean;
  error?: string | null;
  keyError?: string | null;
  /** Which form waits for the server: only its button spins. */
  busy?: "password" | "key" | null;
  /** The account is in more than one organisation: which one. */
  askTenant?: boolean;
  /** The address typed before ("Change account" brings it back). */
  email?: string;
  otherOpen?: boolean;
  onSubmit: (v: { email: string; password: string; tenant: string }) => void;
  onForgot: () => void;
  onSso: (tenant: string) => void;
  onKey: (key: string) => void;
}) {
  const { t } = useI18n();
  const ways = { password: methods.password.enabled, forgotPassword: methods.password.forgotPassword, sso: methods.sso.enabled, ssoTenant: methods.sso.tenantRequired };
  const keyFirst = methods.keyFirst;
  const keyPage = keyFirst || (!ways.password && !ways.sso);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    onSubmit({ email: String(f.get("email") ?? ""), password: String(f.get("password") ?? ""), tenant: String(f.get("tenant") ?? "").trim() });
  };
  const ssoSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSso(String(new FormData(e.currentTarget).get("tenant") ?? "").trim());
  };
  const password = ways.password ? (
    <form key="password" onSubmit={submit}>
      <FieldGroup spacing="tight">
        <FormError message={error} />
        <Field>
          <FieldLabel variant="strong" htmlFor="signin-email">{t("E-mail")}</FieldLabel>
          <EmailInput id="signin-email" name="email" required autoFocus={!keyPage && !email} defaultValue={email} />
        </Field>
        <Field>
          <FieldLabel variant="strong" htmlFor="signin-password">{t("Password")}</FieldLabel>
          <PasswordInput id="signin-password" name="password" showName={t("Show password")} autoComplete="current-password" required autoFocus={!keyPage && !!email} />
          {ways.forgotPassword ? (
            <div className="flex justify-end">
              <Button wrap type="button" variant="link" size="inline" onClick={onForgot}>
                {t("Forgot password?")}
              </Button>
            </div>
          ) : null}
        </Field>
        {askTenant ? (
          <Field>
            <FieldLabel variant="strong" htmlFor="signin-tenant">{t("Organization")}</FieldLabel>
            <Input id="signin-tenant" name="tenant" autoComplete="organization" inputSize="lg" required aria-describedby="signin-tenant-hint" />
            <FieldDescription id="signin-tenant-hint">{t("Your account is in more than one organization: write the one to sign in to.")}</FieldDescription>
          </Field>
        ) : null}
        <Button wrap type="submit" size="xl" className="w-full" disabled={busy === "password"}>
          {busy === "password" ? <Spinner /> : null}
          {t("Sign in")}
        </Button>
      </FieldGroup>
    </form>
  ) : null;
  const sso = ways.sso ? (
    <form key="sso" onSubmit={ssoSubmit}>
      <FieldGroup spacing="tight">
        {ways.ssoTenant ? (
          <Field>
            <FieldLabel variant="strong" htmlFor="signin-sso-tenant">{t("Organization")}</FieldLabel>
            <Input id="signin-sso-tenant" name="tenant" autoComplete="organization" inputSize="lg" />
          </Field>
        ) : null}
        <Button wrap type="submit" variant={ways.password || keyPage ? "outline" : "default"} size="xl" className="w-full">
          {t("Sign in with single sign-on")}
        </Button>
      </FieldGroup>
    </form>
  ) : null;
  const both = password && sso ? <FieldSeparator key="or">{t("or")}</FieldSeparator> : null;
  return (
    <AuthLayout title={t("Sign in")} description={ways.password && !keyPage ? t("Enter the details of your account.") : undefined}>
      <div className="flex flex-col gap-5">
        {ended ? (
          <Alert variant="warning" role="status">
            <Clock aria-hidden="true" />
            <AlertDescription>{t("Your session ended. Sign in again to go on.")}</AlertDescription>
          </Alert>
        ) : null}
        {keyPage ? (
          <>
            {keyFirst ? (
              <Alert variant="info" role="status">
                <Info aria-hidden="true" />
                <AlertDescription>{t("No account has a password yet: sign in with the admin key. The installation guide says where to find it.")}</AlertDescription>
              </Alert>
            ) : null}
            <KeyForm primary error={keyError} busy={busy === "key"} onSubmit={onKey} />
          </>
        ) : (
          <>
            {password}
            {both}
            {password ? sso : (
              <>
                <FormError message={error} />
                {sso}
              </>
            )}
          </>
        )}
      </div>
      {keyPage ? (
        <OtherWays open={otherOpen}>
          {password}
          {both}
          {sso}
        </OtherWays>
      ) : (
        <OtherWays open={otherOpen}>
          <KeyForm key="key" primary={false} error={keyError} busy={busy === "key"} onSubmit={onKey} />
        </OtherWays>
      )}
    </AuthLayout>
  );
}

/** The second factor after a right password: the authenticator app's code, or a recovery code. */
export function SecondFactorStep({
  email,
  methods,
  mode,
  error = null,
  busy = false,
  code = "",
  onSubmit,
  onMode,
  onRestart,
}: {
  email?: string;
  methods: string[];
  mode: "totp" | "recovery";
  error?: string | null;
  busy?: boolean;
  /** A code already typed (the gallery). */
  code?: string;
  onSubmit: (code: string) => void;
  onMode: (mode: "totp" | "recovery") => void;
  onRestart: () => void;
}) {
  const { t } = useI18n();
  const recovery = mode === "recovery";
  const both = methods.includes("totp") && methods.includes("recovery");
  return (
    <AuthLayout
      title={t("Two-step verification")}
      description={recovery ? t("Enter one of the recovery codes you saved.") : t("Open the authenticator app on your phone and enter the 6-digit code it shows.")}
      back={{ onClick: onRestart }}
      icon={recovery ? <ShieldCheck /> : <Smartphone />}
      bubble={t("One more step")}
    >
      {email ? <AccountChip email={email} onChange={onRestart} /> : null}
      <CodeField key={mode} kind={recovery ? "recovery" : "totp"} busy={busy} error={error} onSubmit={onSubmit} submitLabel={t("Verify and sign in")} initial={code} />
      {both ? (
        <p className="mt-4.5 text-center">
          <Button wrap type="button" variant="link" size="inline" onClick={() => onMode(recovery ? "totp" : "recovery")}>
            {recovery ? t("Use the authenticator app") : t("Use a recovery code")}
          </Button>
        </p>
      ) : null}
    </AuthLayout>
  );
}

/** Owners and admins set up two-step verification before going on (postponable until a date). */
export function SetupStep({
  afterReset = false,
  postponable = false,
  due = null,
  error = null,
  busy = false,
  onTotp,
  onLater,
  onRestart,
}: {
  afterReset?: boolean;
  postponable?: boolean;
  /** Until when it can be postponed, written out. */
  due?: string | null;
  error?: string | null;
  busy?: boolean;
  onTotp: () => void;
  onLater: () => void;
  onRestart: () => void;
}) {
  const { t } = useI18n();
  return (
    <AuthLayout
      title={t("Set up two-step verification")}
      description={t("Owners and admins must use two-step verification when they sign in with a password.")}
      back={{ onClick: onRestart }}
      icon={<ShieldCheck />}
      bubble={t("One more step")}
    >
      <div className="flex flex-col gap-4">
        {afterReset ? (
          <Alert variant="warning" role="status">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription>{t("An owner or an administrator reset your two-step verification: set it up again.")}</AlertDescription>
          </Alert>
        ) : null}
        <p className="text-sm">{t("You need an app on your phone that shows a new 6-digit code every 30 seconds.")}</p>
        <FormError message={error} />
        <Button wrap size="xl" className="w-full" disabled={busy} onClick={onTotp}>
          {busy ? <Spinner /> : null}
          {t("Set up the authenticator app")}
        </Button>
        {postponable ? (
          <>
            <Button wrap variant="outline" size="xl" className="w-full" disabled={busy} onClick={onLater}>
              {t("Later")}
            </Button>
            {due ? <FieldDescription className="text-center">{t("You can postpone it until {0}.", due)}</FieldDescription> : null}
          </>
        ) : null}
      </div>
    </AuthLayout>
  );
}

/** "Forgot password?": the account's e-mail, for a link to choose a new password. */
export function ForgotStep({ email = "", error = null, busy = false, onSubmit, onBack }: { email?: string; error?: string | null; busy?: boolean; onSubmit: (email: string) => void; onBack: () => void }) {
  const { t } = useI18n();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(String(new FormData(e.currentTarget).get("email") ?? ""));
  };
  return (
    <AuthLayout
      title={t("Forgot password?")}
      description={t("Enter your account's e-mail: we send you a link to choose a new password.")}
      back={{ onClick: onBack }}
      icon={<Lock />}
      bubble={t("Let me help")}
    >
      <form onSubmit={submit}>
        <FieldGroup spacing="tight">
          <FormError message={error} />
          <Field>
            <FieldLabel variant="strong" htmlFor="forgot-email">{t("E-mail")}</FieldLabel>
            <EmailInput id="forgot-email" name="email" required autoFocus defaultValue={email} />
          </Field>
          <Button wrap type="submit" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t("Send the link")}
          </Button>
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}

/** The link is on its way: the same words whether the address has an account or not. */
export function ForgotSentStep({ email, onResend, onBack }: { email: string; onResend?: () => void; onBack: () => void }) {
  const { t } = useI18n();
  const [before, after = ""] = t("If {0} belongs to an account with a password, we sent a link there to choose a new password. It works for 30 minutes.").split("{0}");
  return (
    <AuthLayout
      title={t("Check your e-mail")}
      description={
        <>
          {before}
          {strong(email)}
          {after}
        </>
      }
      back={{ onClick: onBack }}
      icon={<MailCheck />}
      bubble={t("Let me help")}
    >
      <div className="flex flex-col gap-4">
        <Alert variant="info" role="status">
          <Info aria-hidden="true" />
          <AlertDescription>{t("Can't find the e-mail? Check the spam folder, or ask for a new link.")}</AlertDescription>
        </Alert>
        {onResend ? (
          <Button wrap type="button" variant="outline" size="xl" className="w-full" onClick={onResend}>
            {t("Send the link again")}
          </Button>
        ) : null}
      </div>
    </AuthLayout>
  );
}

/**
 * A set-password link: an invitation's first password (the e-mail shown, read only) or a new one after "Forgot
 * password?". The rules follow the typing; the server checks them again.
 */
export function SetPasswordStep({
  purpose,
  email,
  organisation,
  error = null,
  busy = false,
  initial = "",
  onSubmit,
  onBack,
}: {
  purpose: "invite" | "reset";
  email: string;
  organisation: string;
  error?: string | null;
  busy?: boolean;
  /** A password already typed (the gallery shows the rules being met). */
  initial?: string;
  onSubmit: (password: string) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const invite = purpose === "invite";
  const [password, setPassword] = React.useState(initial);
  const [again, setAgain] = React.useState("");
  const [mismatch, setMismatch] = React.useState(false);
  const rulesId = React.useId();
  const checks = passwordChecks(password, again, { email, organisation });
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (password !== again) {
      setMismatch(true);
      document.getElementById("set-password-again")?.focus();
      return;
    }
    setMismatch(false);
    onSubmit(password);
  };
  const [lead1, lead2 = ""] = (invite ? t("You have access to the console of {0}. Choose the password for your first sign-in.") : t("For the account {0} of {1}.")).split("{0}");
  const [mid, end = ""] = lead2.split("{1}");
  return (
    <AuthLayout
      title={invite ? t("Activate your account") : t("Choose a new password")}
      description={
        invite ? (
          <>
            {lead1}
            {strong(organisation)}
            {lead2}
          </>
        ) : (
          <>
            {lead1}
            {strong(email)}
            {mid}
            {strong(organisation)}
            {end}
          </>
        )
      }
      back={{ onClick: onBack }}
      icon={invite ? <UserRound /> : <LockKeyhole />}
      bubble={invite ? t("Hello!") : t("Almost done")}
    >
      <form onSubmit={submit} noValidate>
        <FieldGroup spacing="tight">
          <FormError message={mismatch ? t("The two passwords are not the same.") : error} />
          {/* The browser's password manager saves the new password under this address. */}
          {invite ? (
            <Field>
              <FieldLabel variant="strong" htmlFor="set-password-email">{t("E-mail")}</FieldLabel>
              <EmailInput id="set-password-email" name="email" value={email} readOnly />
            </Field>
          ) : (
            <input type="email" name="email" autoComplete="username" value={email} readOnly hidden aria-hidden="true" tabIndex={-1} />
          )}
          <Field>
            <FieldLabel variant="strong" htmlFor="set-password-new">{invite ? t("Password") : t("New password")}</FieldLabel>
            <PasswordInput
              id="set-password-new"
              name="password"
              showName={t("Show password")}
              autoComplete="new-password"
              autoFocus
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setMismatch(false);
              }}
              aria-describedby={`${rulesId}-hint ${rulesId}`}
            />
            <FieldDescription id={`${rulesId}-hint`}>{t("A sentence you remember works well.")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel variant="strong" htmlFor="set-password-again">{t("Repeat the password")}</FieldLabel>
            <PasswordInput
              id="set-password-again"
              name="again"
              showName={t("Show the repeated password")}
              autoComplete="new-password"
              required
              value={again}
              onChange={(e) => {
                setAgain(e.target.value);
                setMismatch(false);
              }}
            />
          </Field>
          <PasswordRules id={rulesId} checks={checks} />
          <Button wrap type="submit" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {invite ? t("Activate the account") : t("Save the password")}
          </Button>
        </FieldGroup>
      </form>
    </AuthLayout>
  );
}

/** A set-password link that cannot be used: a new one through "Forgot password?", or from whoever invited. */
export function LinkInvalidStep({ forgotPassword, onNew, onBack }: { forgotPassword: boolean; onNew: () => void; onBack: () => void }) {
  const { t } = useI18n();
  return (
    <AuthLayout
      title={t("This link no longer works")}
      description={t("It has expired, was already used or was replaced by a newer one.")}
      back={{ onClick: onBack }}
      icon={<Unlink />}
      tone="warning"
      bubble={t("No problem")}
    >
      <Button wrap type="button" size="xl" className="w-full" onClick={onNew}>
        {forgotPassword ? t("Ask for a new link") : t("Go to the sign-in page")}
      </Button>
      <p className="mt-4.5 text-center text-sm text-muted-foreground">{t("If it was an invitation, ask whoever invited you to send a new one.")}</p>
    </AuthLayout>
  );
}

/** After a recovery code: how many are left, and where to make new ones. */
export function CodesLeftStep({ left, onContinue }: { left: number; onContinue: () => void }) {
  const { t } = useI18n();
  return (
    <AuthLayout title={t("You used a recovery code")} icon={<ShieldCheck />} tone="warning" bubble={t("Almost done")}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">{t("You signed in with a recovery code, which no longer works now. Recovery codes left: {0}.", left)}</p>
        <p className="text-sm text-muted-foreground">{t("Make new recovery codes in My account before they run out.")}</p>
        <Button wrap size="xl" className="w-full" onClick={onContinue}>
          {t("Continue")}
        </Button>
      </div>
    </AuthLayout>
  );
}
