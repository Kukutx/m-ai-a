/**
 * The sign-in steps, the same as the classic console's (same texts, order, places and sizes: signin.css holds the
 * measures, e2e/console-next-signin-parity.spec.js compares the two): drawn from what they are given and saying what
 * the person did through callbacks, with no session or server calls of their own. SignIn.tsx joins them to the
 * session; the gallery shows each state (/console/gallery/sign-in).
 */
import * as React from "react";
import type { AuthMethods } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Clock, Info } from "lucide-react";
import { UpdateLine } from "../shell/UpdateLine";
import { AuthLayout } from "./AuthLayout";
import { CodeField } from "./CodeField";
import { KeyIcon } from "./icons";
import { AccountChip, EmailInput, FormError, OrganizationInput, OtherWays, PasswordInput, PasswordRules, SignInForm, StartAgain, passwordChecks } from "./parts";

/** An organization the e-mail and password open. */
export interface SignInOrganization {
  id: string;
  name: string;
}

const strong = (text: string) => <strong className="font-semibold text-heading">{text}</strong>;
/** An organization's name stays whole on a line where it fits in one («M-AI-A» does not break at its hyphens). */
const strongName = (name: string) => <strong className="inline-block max-w-full font-semibold wrap-anywhere text-heading">{name}</strong>;

/**
 * The admin key's field and button: under "Other ways to sign in", or the page itself on a new installation, whose notice
 * says where the key is (`given` false: no administrator to ask). What is wrong is said under the field, by the button.
 */
function KeyForm({ primary, given = true, error, busy, onSubmit }: { primary: boolean; given?: boolean; error: React.ReactNode; busy: boolean; onSubmit: (key: string) => void }) {
  const { t } = useI18n();
  const field = React.useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = React.useState(false);
  const message = empty ? t("Enter the admin key.") : error;
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const key = field.current!.value.trim();
    setEmpty(!key);
    if (key) onSubmit(key);
    else field.current!.focus();
  };
  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup spacing="tight">
        <Field>
          <FieldLabel variant="strong" htmlFor="signin-key">{t("Admin key")}</FieldLabel>
          <InputGroup icon={<KeyIcon />}>
            <Input
              ref={field}
              id="signin-key"
              name="key"
              type="password"
              placeholder="ga_admin_…"
              autoComplete="off"
              spellCheck={false}
              inputSize="lg"
              autoFocus={primary}
              onChange={() => setEmpty(false)}
              aria-invalid={message ? true : undefined}
              aria-describedby={given ? "signin-key-hint" : undefined}
            />
          </InputGroup>
          {given ? <FieldDescription id="signin-key-hint">{t("Your administrator gives you the key. It is not kept in this browser.")}</FieldDescription> : null}
        </Field>
        <FormError message={message} />
        <Button wrap type="submit" variant={primary ? "flat" : "outline"} size="xl" className="w-full" disabled={busy}>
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
  notice = null,
  error = null,
  wrongPassword = false,
  onPasswordTyped,
  keyError = null,
  busy = null,
  askTenant = false,
  organizations = null,
  ssoLosesTyped = false,
  ssoElsewhere = false,
  email = "",
  otherOpen = false,
  onSubmit,
  onForgot,
  onSso,
  onKey,
}: {
  /** The ways this installation offers (GET /auth/methods). */
  methods: AuthMethods;
  /** Why the sign-in shows again (the session ended, the code expired): a warning above the form, not an error. */
  notice?: string | null;
  error?: React.ReactNode;
  /** The password was refused: its field is marked until it is typed in again (`onPasswordTyped`). */
  wrongPassword?: boolean;
  onPasswordTyped?: () => void;
  keyError?: React.ReactNode;
  /** Which form waits for the server: only its button spins. */
  busy?: "password" | "key" | null;
  /** The account is in more than one organisation: which one, chosen from `organizations` or written. */
  askTenant?: boolean;
  organizations?: readonly SignInOrganization[] | null;
  /** Over pages holding typed text: single sign-on leaves the page, so its button says that text is lost. */
  ssoLosesTyped?: boolean;
  /** Single sign-on does not open this console (the provider's): the page says so in the button's place. */
  ssoElsewhere?: boolean;
  /** The address typed before ("Change account" brings it back). */
  email?: string;
  otherOpen?: boolean;
  onSubmit: (v: { email: string; password: string; tenant: string }) => void;
  /** With the address typed so far. */
  onForgot: (email: string) => void;
  onSso: (tenant: string) => void;
  onKey: (key: string) => void;
}) {
  const { t } = useI18n();
  const ways = { password: methods.password.enabled, forgotPassword: methods.password.forgotPassword, sso: methods.sso.enabled, ssoTenant: methods.sso.tenantRequired };
  const keyFirst = methods.keyFirst;
  const keyPage = keyFirst || (!ways.password && !ways.sso);
  const [organization, setOrganization] = React.useState("");
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    const f = new FormData(e.currentTarget);
    onSubmit({ email: String(f.get("email") ?? ""), password: String(f.get("password") ?? ""), tenant: organizations ? organization : String(f.get("tenant") ?? "").trim() });
  };
  const ssoSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    onSso(String(new FormData(e.currentTarget).get("tenant") ?? "").trim());
  };
  const password = ways.password ? (
    <SignInForm key="password" onSubmit={submit}>
      <FieldGroup spacing="tight">
        <FormError message={error} />
        {/* Choosing is the next step, not a mistake. */}
        {(organizations || askTenant) && !error ? (
          <Alert variant="info" role="status">
            <Info aria-hidden="true" />
            <AlertDescription>
              {organizations
                ? t("This e-mail and password work in more than one organization: choose one, then sign in.")
                : t("This e-mail and password work in more than one organization: enter the organization id.")}
            </AlertDescription>
          </Alert>
        ) : null}
        <Field>
          <FieldLabel variant="strong" htmlFor="signin-email">{t("E-mail")}</FieldLabel>
          <EmailInput id="signin-email" name="email" required autoFocus={!keyPage && !email} defaultValue={email} />
        </Field>
        <Field data-invalid={wrongPassword || undefined}>
          <FieldLabel variant="strong" htmlFor="signin-password">{t("Password")}</FieldLabel>
          <PasswordInput
            id="signin-password"
            name="password"
            showName={t("Show password")}
            autoComplete="current-password"
            required
            autoFocus={!keyPage && !!email}
            aria-invalid={wrongPassword || undefined}
            onChange={onPasswordTyped}
          />
        </Field>
        {ways.forgotPassword ? (
          <div className="signin-forgot">
            <Button wrap type="button" variant="link" size="inline" onClick={(e) => onForgot(String(new FormData(e.currentTarget.form!).get("email") ?? "").trim())}>
              {t("Forgot password?")}
            </Button>
          </div>
        ) : null}
        {organizations ? (
          <div className="signin-organizations flex flex-col gap-1.75">
            <Label variant="strong" id="signin-tenant-name">
              {t("Organization")}
            </Label>
            <RadioGroup value={organization} onValueChange={setOrganization} aria-labelledby="signin-tenant-name">
              {organizations.map((o, i) => (
                <div key={o.id} className="flex min-h-(--target-touch) items-center gap-3 rounded-lg border border-input px-3.5 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent">
                  <RadioGroupItem id={i ? `signin-tenant-${i}` : "signin-tenant"} value={o.id} />
                  <Label variant="option" htmlFor={i ? `signin-tenant-${i}` : "signin-tenant"} className="min-w-0 grow">
                    <span dir="auto">{o.name}</span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>
        ) : askTenant ? (
          <Field>
            <FieldLabel variant="strong" htmlFor="signin-tenant">{t("Organization id")}</FieldLabel>
            <OrganizationInput id="signin-tenant" name="tenant" required aria-describedby="signin-tenant-hint" />
            <FieldDescription id="signin-tenant-hint">{t("Ask your administrator.")}</FieldDescription>
          </Field>
        ) : null}
        <Button wrap type="submit" variant="flat" size="xl" className="w-full" disabled={busy === "password"}>
          {busy === "password" ? <Spinner /> : null}
          {t("Sign in")}
        </Button>
      </FieldGroup>
    </SignInForm>
  ) : null;
  const sso = ways.sso && !ssoElsewhere ? (
    <SignInForm key="sso" onSubmit={ssoSubmit}>
      <FieldGroup spacing="tight">
        {ways.ssoTenant ? (
          <Field>
            <FieldLabel variant="strong" htmlFor="signin-sso-tenant">{t("Organization id")}</FieldLabel>
            <OrganizationInput id="signin-sso-tenant" name="tenant" required aria-describedby="signin-sso-tenant-hint" />
            <FieldDescription id="signin-sso-tenant-hint">{t("Ask your administrator.")}</FieldDescription>
          </Field>
        ) : null}
        <Button wrap type="submit" variant={ways.password || keyPage ? "outline" : "flat"} size="xl" className="w-full" aria-describedby={ssoLosesTyped ? "signin-sso-loses" : undefined}>
          {t("Sign in with single sign-on")}
        </Button>
        {ssoLosesTyped ? <FieldDescription id="signin-sso-loses">{t("Single sign-on reloads the page: what you typed is lost.")}</FieldDescription> : null}
      </FieldGroup>
    </SignInForm>
  ) : null;
  const elsewhere =
    ways.sso && ssoElsewhere ? (
      <div className={`flex flex-col items-start gap-2 ${password ? "mt-5" : ""}`}>
        <FieldDescription>{t("Single sign-on does not open the provider console. Sign in with e-mail and password: if your account has no password, ask a provider administrator for one.")}</FieldDescription>
        <Button wrap asChild variant="link" size="inline">
          <a href="/admin/" target="_blank" rel="noopener">
            {t("Open the classic console")}
          </a>
        </Button>
      </div>
    ) : null;
  /** The ways besides the key, one after the other. */
  const all =
    password || sso || elsewhere ? (
      <div>
        {password}
        {password && sso ? <p className="signin-or text-muted-foreground before:flex-1 before:border-t before:border-border after:flex-1 after:border-t after:border-border">{t("or")}</p> : null}
        {password ? null : <FormError message={error} />}
        {sso}
        {elsewhere}
      </div>
    ) : null;
  return (
    <AuthLayout title={t("Sign in")} description={ways.password && !keyPage ? t("Enter the details of your account.") : undefined}>
      <UpdateLine className="mb-5" />
      <div className="flex flex-col gap-5">
        {notice ? (
          <Alert variant="warning" role="alert">
            <Clock aria-hidden="true" />
            <AlertDescription>{notice}</AlertDescription>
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
            <KeyForm primary given={!keyFirst} error={keyError} busy={busy === "key"} onSubmit={onKey} />
          </>
        ) : (
          all
        )}
      </div>
      {keyPage ? (
        <OtherWays open={otherOpen}>{all}</OtherWays>
      ) : (
        <OtherWays open={otherOpen}>
          <KeyForm key="key" primary={false} error={keyError} busy={busy === "key"} onSubmit={onKey} />
        </OtherWays>
      )}
    </AuthLayout>
  );
}

/** The ways through the second factor. */
export type SecondFactorMode = "totp" | "recovery" | "passkey";

/**
 * The second factor after a right password: the authenticator app's code, a recovery code or a passkey. A passkey stands
 * under the code; without an authenticator app it is the first way offered.
 */
export function SecondFactorStep({
  email,
  methods,
  mode,
  passkey = false,
  error = null,
  passkeyError = null,
  busy = false,
  ended = false,
  code = "",
  onSubmit,
  onPasskey,
  onMode,
  onRestart,
  onChangeAccount = onRestart,
}: {
  email?: string;
  methods: string[];
  mode: SecondFactorMode;
  /** The account has a passkey and this browser can use it. */
  passkey?: boolean;
  /** What is wrong with the code. */
  error?: React.ReactNode;
  /** What went wrong with the passkey. */
  passkeyError?: React.ReactNode;
  /** The way that waits for the server: only its button spins. */
  busy?: "code" | "passkey" | false;
  /** This sign-in is over (too many wrong codes, too late): the step says why, and only the way back is left. */
  ended?: boolean;
  /** A code already typed (the gallery). */
  code?: string;
  onSubmit: (code: string) => void;
  onPasskey?: () => void;
  onMode: (mode: SecondFactorMode) => void;
  /** Back to the first step, the same address in it. */
  onRestart: () => void;
  /** Back to the first step for someone else. */
  onChangeAccount?: () => void;
}) {
  const { t } = useI18n();
  const recovery = mode === "recovery";
  const first = mode === "passkey";
  // From the passkey a recovery code is the other way; between the two codes, each from the other.
  const other = !ended && methods.includes("recovery") && (first || methods.includes("totp"));
  // Back where the person was: the browser's prompt took the focus, and the button was off until the answer.
  const passkeyRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (passkeyError && !busy) passkeyRef.current?.focus();
  }, [passkeyError, busy]);
  return (
    <AuthLayout
      title={t("Two-step verification")}
      description={
        first
          ? t("Confirm with your passkey to finish signing in.")
          : recovery
            ? t("Enter one of the recovery codes you saved.")
            : t("Open the authenticator app on your phone and enter the 6-digit code it shows.")
      }
      back={ended ? undefined : { onClick: onRestart }}
    >
      {email ? <AccountChip email={email} onChange={ended ? undefined : onChangeAccount} /> : null}
      {first ? (
        <FormError message={passkeyError} />
      ) : (
        <CodeField
          key={mode}
          kind={recovery ? "recovery" : "totp"}
          busy={busy === "code"}
          blocked={busy === "passkey"}
          ended={ended}
          error={error}
          notice={passkeyError}
          onSubmit={onSubmit}
          submitLabel={t("Verify and sign in")}
          initial={code}
        />
      )}
      {passkey && !ended ? (
        <Button
          wrap
          type="button"
          id="signin-passkey"
          ref={passkeyRef}
          variant={first ? "flat" : "outline"}
          size="xl"
          className={first ? "w-full [[role=alert]+&]:mt-4" : "mt-4 w-full"}
          autoFocus={first}
          disabled={!!busy}
          onClick={onPasskey}
        >
          {busy === "passkey" ? <Spinner /> : null}
          {t("Use a passkey")}
        </Button>
      ) : null}
      {ended ? <StartAgain onClick={onRestart} /> : null}
      {other ? (
        <p data-other-code="" className="mt-4.5 text-center">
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
  ended = false,
  onTotp,
  onLater,
  onRestart,
}: {
  afterReset?: boolean;
  postponable?: boolean;
  /** From when it can no longer be postponed, written out. */
  due?: string | null;
  error?: React.ReactNode;
  /** The button that waits for the server: only it spins. */
  busy?: "app" | "later" | false;
  /** This sign-in is over: only the way back is left. */
  ended?: boolean;
  onTotp: () => void;
  onLater: () => void;
  onRestart: () => void;
}) {
  const { t } = useI18n();
  return (
    <AuthLayout
      title={t("Set up two-step verification")}
      description={t("Owners and admins must use two-step verification when they sign in with a password.")}
      back={ended ? undefined : { onClick: onRestart }}
    >
      {afterReset || error ? (
        <div className="signin-notices">
          {afterReset ? (
            <Alert variant="info" role="status">
              <Info aria-hidden="true" />
              <AlertDescription>{t("Your two-step verification was reset: set it up again.")}</AlertDescription>
            </Alert>
          ) : null}
          <FormError message={error} />
        </div>
      ) : null}
      {ended ? (
        <StartAgain onClick={onRestart} />
      ) : (
        <>
          <Button wrap variant="flat" size="xl" className="mt-2 w-full" disabled={!!busy} onClick={onTotp}>
            {busy === "app" ? <Spinner /> : null}
            {t("Authenticator app")}
          </Button>
          <p className="signin-hint text-muted-foreground">{t("An app on your phone that shows a new 6-digit code every 30 seconds.")}</p>
          {postponable ? (
            // As tall on a touch screen as in the classic sign-in; a finger reaches it 44 px tall all the same (touch-target).
            <Button wrap variant="ghost" size="lg" className="mt-2 w-full pointer-coarse:min-h-10" disabled={!!busy} onClick={onLater}>
              {busy === "later" ? <Spinner /> : null}
              {t("Later (due by {0})", due ?? "")}
            </Button>
          ) : null}
        </>
      )}
    </AuthLayout>
  );
}

/** "Forgot password?": the account's e-mail, for a link to choose a new password. */
export function ForgotStep({ email = "", error = null, busy = false, onSubmit, onBack }: { email?: string; error?: React.ReactNode; busy?: boolean; onSubmit: (email: string) => void; onBack: () => void }) {
  const { t } = useI18n();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    onSubmit(String(new FormData(e.currentTarget).get("email") ?? ""));
  };
  return (
    <AuthLayout
      title={t("Forgot password?")}
      description={t("Enter your account's e-mail: we send you a link to choose a new password.")}
      back={{ onClick: onBack }}
    >
      <SignInForm onSubmit={submit}>
        <FieldGroup spacing="tight">
          <FormError message={error} />
          <Field>
            <FieldLabel variant="strong" htmlFor="forgot-email">{t("E-mail")}</FieldLabel>
            <EmailInput id="forgot-email" name="email" required autoFocus defaultValue={email} />
          </Field>
          <Button wrap type="submit" variant="flat" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {t("Send the link")}
          </Button>
        </FieldGroup>
      </SignInForm>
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
    >
      <div className="signin-notices">
        <Alert variant="info" role="status">
          <Info aria-hidden="true" />
          <AlertDescription>{t("Can't find the e-mail? Check the spam folder, or ask for a new link.")}</AlertDescription>
        </Alert>
      </div>
      {onResend ? (
        <Button wrap type="button" variant="outline" size="xl" className="mt-2 w-full" onClick={onResend}>
          {t("Send the link again")}
        </Button>
      ) : null}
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
  named = true,
  error = null,
  busy = false,
  initial = "",
  onSubmit,
  onBack,
}: {
  purpose: "invite" | "reset";
  email: string;
  organisation: string;
  /** False on an installation with one organization: the texts do not name it (its name still counts for the rules). */
  named?: boolean;
  error?: React.ReactNode;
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
    if (password !== again) {
      setMismatch(true);
      document.getElementById("set-password-again")?.focus();
      return;
    }
    setMismatch(false);
    onSubmit(password);
  };
  const lead = invite
    ? named
      ? t("You have access to the console of {0}. Choose the password for your first sign-in.")
      : t("You have access to the console. Choose the password for your first sign-in.")
    : named
      ? t("For the account {0} of {1}.")
      : t("For the account {0}.");
  const [lead1, lead2 = ""] = lead.split("{0}");
  const [mid, end = ""] = lead2.split("{1}");
  return (
    <AuthLayout
      title={invite ? t("Activate your account") : t("Choose a new password")}
      description={
        invite ? (
          named ? (
            <>
              {lead1}
              {strongName(organisation)}
              {lead2}
            </>
          ) : (
            lead
          )
        ) : (
          <>
            {lead1}
            {strong(email)}
            {mid}
            {named ? strongName(organisation) : null}
            {end}
          </>
        )
      }
      back={{ onClick: onBack }}
    >
      <SignInForm onSubmit={submit}>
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
          <Button wrap type="submit" variant="flat" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {invite ? t("Activate the account") : t("Save the password")}
          </Button>
        </FieldGroup>
      </SignInForm>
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
    >
      <Button wrap type="button" variant="flat" size="xl" className="w-full" onClick={onNew}>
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
    <AuthLayout title={t("You used a recovery code")}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">{t("You signed in with a recovery code, which no longer works now. Recovery codes left: {0}.", left)}</p>
        <p className="text-sm text-muted-foreground">{t("Make new recovery codes in My account before they run out.")}</p>
        <Button wrap variant="flat" size="xl" className="w-full" onClick={onContinue}>
          {t("Continue")}
        </Button>
      </div>
    </AuthLayout>
  );
}
