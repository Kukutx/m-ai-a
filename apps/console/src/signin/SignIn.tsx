/**
 * Signing in, joined to the server: e-mail and password, single sign-on, the admin key under "Other ways to sign in",
 * the second factor (authenticator code, recovery code or passkey), setting up the authenticator app with its QR code,
 * recovery codes shown once, forgotten password, and a set-password link (`#/set-password?token=…`, from "Forgot password?"
 * asked here). The steps are drawn in screens.tsx, as the classic console's. Each step is a state here, never an
 * address: a pending sign-in stays out of the URL, and a link's token leaves the address bar as soon as the page opens.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuthMethods, ConsoleSessionInfo, ConsoleSessionStarted, PasswordLinkInfo, SignInStep as SignInAnswer, TotpSetup } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { dateWithTime } from "@m-ai-a/ui/lib/moment";
import { AlertCircle } from "lucide-react";
import { ApiError, api, endSession, saidByServer, signInCall } from "../session/api";
import { useSession } from "../session/session";
import { typedHere, watchTyping } from "../session/typed";
import { codeUsed } from "../shell/codes";
import { AuthLayout } from "./AuthLayout";
import { FormError, refusal } from "./parts";
import { passkeySignIn, passkeysAvailable, passkeyWords } from "./passkey";
import { RecoveryCodesView } from "./RecoveryCodes";
import { CodesLeftStep, ForgotSentStep, ForgotStep, LinkInvalidStep, SecondFactorStep, SetPasswordStep, SetupStep, SignInStep, type SecondFactorMode, type SignInOrganization } from "./screens";
import { TotpEnrolment } from "./TotpEnrolment";
import { useSubmit } from "./useSubmit";

/** The answer that ends a sign-in, with its session. */
type Done = Extract<SignInAnswer, { next: "done" }>;

type Step =
  | { kind: "sign-in"; email?: string }
  | { kind: "forgot"; email: string }
  | { kind: "forgot-sent"; email: string }
  | { kind: "second-factor"; pending: string; methods: string[]; mode: SecondFactorMode; email: string }
  | { kind: "set-password"; token: string }
  | { kind: "setup"; pending: string; postponable: boolean; dueAt: string | null; afterReset: boolean; email: string }
  | { kind: "totp"; pending: string; setup: TotpSetup; email: string }
  | { kind: "codes"; answer: Done; codes: string[] }
  | { kind: "codes-left"; answer: Done; left: number };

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
  const { t, lang } = useI18n();
  const session = useSession();

  // A sign-in the person leaves ("Change account", back to the sign-in, "Forgot password?", a link) signs nobody in and
  // shows nothing of theirs any more. Its request stops with its step (useSubmit), so an answer still on its way sets no
  // cookie over that of whoever signs in next; and the session of an answer already here ends, or it would stay in this
  // browser under a page that asks who is signing in. Not once this page is gone: the browser's session then is another
  // tab's.
  const here = React.useRef(false);
  React.useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const end = (started: ConsoleSessionInfo) => {
    if (here.current) endSession(started.id);
  };
  const drop = (answer: SignInAnswer) => {
    if (answer.next === "done" && answer.session) end(answer.session);
  };
  /** Each sign-in left takes the next number. */
  const left = React.useRef(0);
  /** The session of an answer already here, until the pages go on with it: whoever leaves then ends it. */
  const waiting = React.useRef<ConsoleSessionInfo | null>(null);
  const leaveFor = (next: React.SetStateAction<Step>) => {
    left.current++;
    if (waiting.current) end(waiting.current);
    waiting.current = null;
    setStep(next);
  };

  /** Every sign-in ends here, wherever it went through. Left while the server is asked who this is, nobody goes on. */
  const enter = async (started: ConsoleSessionInfo) => {
    const mine = left.current;
    waiting.current = started;
    await session.signedIn(started, () => mine === left.current);
  };
  /**
   * After a page that waits for the person (the recovery codes, or how many are left): the session it came with may be
   * over by then (someone signed in or out in another tab), and whoever is signed in now goes on, else the sign-in
   * starts again.
   */
  const enterAfterCodes = (answer: Done) =>
    enter(answer.session!).catch(async (err: unknown) => {
      if (!(err instanceof ApiError && (err.status === 401 || err.status === 409) && saidByServer(err))) throw err;
      waiting.current = null; // it is over already
      restart();
      if (!kept) await session.retry();
    });

  const methods = useQuery({ queryKey: ["auth", "methods"], queryFn: () => api<AuthMethods>("/auth/methods") });
  // A set-password link opens its own step; not over the pages (kept), which only sign the same person in again.
  const [step, setStep] = React.useState<Step>(() => {
    const token = kept ? null : takeLinkToken();
    return token ? { kind: "set-password", token } : { kind: "sign-in" };
  });

  const typed = React.useRef<ReturnType<typeof watchTyping> | null>(null);
  React.useEffect(() => {
    // What must not go on into the page that would take its place; an address or an organization alone may.
    const watch = (typed.current = watchTyping((field) => field.type !== "email" && field.name !== "tenant"));
    return watch.stop;
  }, []);
  const { hold } = session;
  React.useEffect(() => {
    hold(step.kind === "codes" || (() => typed.current?.any() === true));
    return () => hold(false);
  }, [hold, step.kind]);

  // A link opened in a tab that already shows the sign-in (pasted in its address bar) changes only the fragment.
  React.useEffect(() => {
    if (kept) return;
    const onHash = () => {
      const token = location.hash.startsWith("#/set-password") ? takeLinkToken() : null;
      if (token) leaveFor({ kind: "set-password", token });
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [kept]);

  /** Back to the first step: with the address typed before, unless the person asked for another account. */
  const restart = (email = "") => leaveFor({ kind: "sign-in", email });

  // "Forgot password?" gets an entry in the browser's history, so Back (also Android's) returns to the sign-in instead
  // of leaving the console. Not over the pages (kept): the history is theirs, and it stays as it is while the sign-in
  // covers them (their Back does nothing then).
  const pushed = React.useRef(false);
  const openForgot = (email: string) => {
    if (!kept && !pushed.current) {
      history.pushState(history.state, "");
      pushed.current = true;
    }
    leaveFor({ kind: "forgot", email });
  };
  const closeForgot = () => leaveFor((s) => ({ kind: "sign-in", email: s.kind === "forgot" || s.kind === "forgot-sent" ? s.email : "" }));
  const leaveForgot = () => {
    if (pushed.current) history.back();
    else closeForgot();
  };
  React.useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      closeForgot();
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  /** Where the server's answer leads; `email`: the account's, shown on the code step. */
  const follow = async (answer: SignInAnswer, email: string) => {
    if (answer.next === "done") waiting.current = answer.session ?? null;
    if (answer.next === "second-factor") {
      // The app's code first; without the app, the passkey where this browser has them.
      const mode = answer.methods.includes("totp") ? "totp" : answer.methods.includes("passkey") && passkeysAvailable() ? "passkey" : "recovery";
      setStep({ kind: "second-factor", pending: answer.pending, methods: answer.methods, mode, email });
    } else if (answer.next === "setup") {
      setStep({ kind: "setup", pending: answer.pending, postponable: answer.postponable, dueAt: answer.dueAt, afterReset: answer.afterReset ?? false, email });
    } else if (answer.recoveryCodes?.length) {
      setStep({ kind: "codes", answer, codes: answer.recoveryCodes });
    } else if (answer.recoveryCodesLeft !== undefined) {
      setStep({ kind: "codes-left", answer, left: answer.recoveryCodesLeft });
    } else {
      await enter(answer.session!);
    }
  };

  const keptNotice =
    session.keptUntil === null
      ? t("Your session ended. Sign in again to go on: what you typed is kept.")
      : t("Your session ended. Sign in again by {0} to go on: what you typed is kept until then.", dateWithTime(lang, new Date(session.keptUntil).toISOString(), { hour: "2-digit", minute: "2-digit" }));

  if (methods.isPending) {
    return (
      <AuthLayout title={t("Sign in")}>
        <div className="flex justify-center py-6" role="status" aria-label={t("Loading")}>
          <Spinner className="size-6" />
        </div>
      </AuthLayout>
    );
  }
  // Asked again when the connection is back: without an answer then, the step shown stays.
  if (!methods.data) {
    return (
      <AuthLayout title={t("Sign in")}>
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{t("The ways to sign in could not be loaded. Check the connection and try again.")}</AlertDescription>
        </Alert>
        <Button wrap variant="flat" size="xl" className="mt-4 w-full" onClick={() => void methods.refetch()}>
          {t("Try again")}
        </Button>
      </AuthLayout>
    );
  }

  switch (step.kind) {
    case "sign-in":
      return (
        <FirstStep
          methods={methods.data}
          email={step.email}
          notice={kept ? keptNotice : ended ? t("Your session ended. Sign in again to go on.") : null}
          losesTyped={kept && typedHere()}
          onAnswer={follow}
          onLeft={drop}
          onKey={enter}
          onKeyLeft={end}
          onForgot={openForgot}
        />
      );
    case "forgot":
      return <Forgot email={step.email} onSent={(email) => setStep({ kind: "forgot-sent", email })} onBack={leaveForgot} />;
    case "forgot-sent":
      return <ForgotSentStep email={step.email} onResend={() => setStep({ kind: "forgot", email: step.email })} onBack={leaveForgot} />;
    case "second-factor":
      return <SecondFactor step={step} onAnswer={(answer) => follow(answer, step.email)} onLeft={drop} onRestart={restart} onMode={(mode) => setStep({ ...step, mode })} />;
    case "set-password":
      return (
        <SetPasswordLink
          // A new link pasted in this tab starts clean: nothing of the previous one (refused, its pending save) carries over.
          key={step.token}
          token={step.token}
          forgotPassword={methods.data.password.forgotPassword}
          onAnswer={follow}
          onLeft={drop}
          onLeave={(next) => {
            forgetLinkToken();
            leaveFor(next === "forgot" ? { kind: "forgot", email: "" } : { kind: "sign-in" });
          }}
        />
      );
    case "setup":
      return (
        <Setup
          step={step}
          due={step.dueAt ? dateWithTime(lang, step.dueAt) : null}
          onTotp={(setup) => setStep({ kind: "totp", pending: step.pending, setup, email: step.email })}
          onAnswer={(answer) => follow(answer, step.email)}
          onLeft={drop}
          onRestart={restart}
        />
      );
    case "totp":
      return (
        <TotpEnrolment
          pending={step.pending}
          setup={step.setup}
          onAnswer={(answer) => follow(answer, step.email)}
          onLeft={drop}
          onRestart={() => restart(step.email)}
        />
      );
    case "codes":
      return <RecoveryCodesView codes={step.codes} onDone={() => enterAfterCodes(step.answer)} />;
    case "codes-left":
      return <CodesLeftStep left={step.left} onContinue={() => void enterAfterCodes(step.answer)} />;
  }
}

/** Puts focus back in a field after a refused try, its text selected for retyping, or on the first choice of a list. */
function refocus(id: string) {
  const el = document.getElementById(id);
  el?.focus();
  if (el instanceof HTMLInputElement) el.select();
}

/** The first step's two forms, each with its own request: e-mail and password, and the admin key. */
function FirstStep({
  methods,
  email,
  notice,
  losesTyped,
  onAnswer,
  onLeft,
  onKey,
  onKeyLeft,
  onForgot,
}: {
  methods: AuthMethods;
  email?: string;
  notice: string | null;
  /** Over pages holding typed text: single sign-on leaves the page, so it says that text is lost. */
  losesTyped: boolean;
  onAnswer: (a: SignInAnswer, email: string) => Promise<void>;
  /** The answer of a step that is no longer on the page. */
  onLeft: (a: SignInAnswer) => void;
  /** The session of an admin key. */
  onKey: (started: ConsoleSessionInfo) => Promise<void>;
  /** The same, once this step is no longer on the page. */
  onKeyLeft: (started: ConsoleSessionInfo) => void;
  onForgot: (email: string) => void;
}) {
  const { t } = useI18n();
  const password = useSubmit();
  const key = useSubmit();
  // The organizations this e-mail and password open, to choose by name; an older server only asks which one.
  const [organizations, setOrganizations] = React.useState<SignInOrganization[] | null>(null);
  const [askTenant, setAskTenant] = React.useState(false);
  const [wrongPassword, setWrongPassword] = React.useState(false);
  // To choose is what is left to do: the focus goes there once the choice is drawn, which may be after the next frame.
  React.useEffect(() => {
    if (organizations || askTenant) refocus("signin-tenant");
  }, [organizations, askTenant]);

  const submit = (v: { email: string; password: string; tenant: string }) => {
    // Back to the field to correct, its text selected, instead of the top of the page.
    let correct = "signin-password";
    setWrongPassword(false);
    void password
      .run(
        async (live, signal) => {
          const answer = await signInCall<SignInAnswer>("/auth/password", { email: v.email, password: v.password, ...(v.tenant ? { tenant: v.tenant } : {}) }, signal);
          if (!live()) return onLeft(answer);
          await onAnswer(answer, v.email.trim());
        },
        (err) => {
          if (err instanceof ApiError && err.reason === "sign_in_failed") setWrongPassword(true);
          if (!(err instanceof ApiError && err.reason === "tenant_required")) return false;
          const offered = organizationsOf(err);
          if (offered.length) setOrganizations(offered);
          else setAskTenant(true);
          correct = "signin-tenant";
          return true;
        },
      )
      .then((ok) => {
        if (!ok) requestAnimationFrame(() => refocus(correct));
      });
  };
  const submitKey = (value: string) => {
    void key
      .run(
        async (live, signal) => {
          const { session } = await signInCall<ConsoleSessionStarted>("/auth/console-session/key", { key: value }, signal);
          await (live() ? onKey : onKeyLeft)(session);
        },
        (err) => {
          if (!(err instanceof ApiError && err.status === 401 && saidByServer(err))) return false;
          key.setError(t("This key is wrong or has been revoked. Check it, or ask your administrator for a new one."));
          return true;
        },
      )
      .then((ok) => {
        if (!ok) requestAnimationFrame(() => refocus("signin-key"));
      });
  };

  return (
    <SignInStep
      methods={methods}
      notice={notice}
      email={email}
      error={password.error}
      wrongPassword={wrongPassword}
      onPasswordTyped={() => setWrongPassword(false)}
      keyError={key.error}
      busy={password.busy ? "password" : key.busy ? "key" : null}
      askTenant={askTenant}
      organizations={organizations}
      ssoLosesTyped={losesTyped}
      // It ends in the classic console's page until this one takes it: no way into the provider's console, whose menu
      // entry there leads back here.
      ssoElsewhere={!methods.consolePreview || location.pathname.startsWith("/console/platform")}
      onSubmit={submit}
      onForgot={onForgot}
      onSso={(tenant) => {
        location.href = `/auth/oidc/start${methods.sso.tenantRequired && tenant ? `?tenant=${encodeURIComponent(tenant)}` : ""}`;
      }}
      onKey={submitKey}
    />
  );
}

/** The organizations in a `tenant_required` answer, by id and name; none from a server that does not say. */
function organizationsOf(err: ApiError): SignInOrganization[] {
  const list = err.details?.organizations;
  if (!Array.isArray(list)) return [];
  return list.flatMap((o: { id?: unknown; name?: unknown }) => (typeof o?.id === "string" ? [{ id: o.id, name: typeof o.name === "string" && o.name ? o.name : o.id }] : []));
}

function Forgot({ email, onSent, onBack }: { email: string; onSent: (email: string) => void; onBack: () => void }) {
  const { busy, error, run } = useSubmit();
  return (
    <ForgotStep
      email={email}
      error={error}
      busy={busy}
      onSubmit={(address) =>
        void run(async (live) => {
          // The link in the e-mail opens this console (the server sends the classic one's while this one is a preview off).
          await api("/auth/forgot-password", { method: "POST", body: { email: address, console: "new" } });
          if (live()) onSent(address.trim());
        })
      }
      onBack={onBack}
    />
  );
}

function SecondFactor({
  step,
  onAnswer,
  onLeft,
  onRestart,
  onMode,
}: {
  step: Extract<Step, { kind: "second-factor" }>;
  onAnswer: (a: SignInAnswer) => Promise<void>;
  /** The answer of a step that is no longer on the page. */
  onLeft: (a: SignInAnswer) => void;
  onRestart: (email?: string) => void;
  onMode: (mode: SecondFactorMode) => void;
}) {
  const { t } = useI18n();
  const { busy, error, ended, setError, run, quiet } = useSubmit();
  const [way, setWay] = React.useState<"code" | "passkey">("code");
  // The browser's prompt goes with this step, and when the person takes another way.
  const prompt = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => prompt.current?.abort(), []);
  const submitPasskey = () => {
    const { signal } = (prompt.current = new AbortController());
    setWay("passkey");
    void run(
      async (live, left) => {
        const answer = await passkeySignIn(step.pending, signal, left);
        if (!live()) return onLeft(answer);
        await onAnswer(answer);
      },
      (err) => {
        const own = passkeyWords(err, t);
        if (own) setError(refusal(err, t, own));
        return !!own;
      },
    );
  };
  const submit = (code: string) => {
    setWay("code");
    return run(
      async (live, signal) => {
        const answer = await signInCall<SignInAnswer>("/auth/second-factor", { pending: step.pending, code }, signal);
        codeUsed(code);
        // "Change account" or "Back to sign-in" meanwhile: this sign-in is over, its answer goes nowhere.
        if (!live()) return onLeft(answer);
        await onAnswer(answer);
      },
      (err) => {
        if (!(step.mode === "recovery" && err instanceof ApiError && err.reason === "code_wrong")) return false;
        setError(refusal(err, t, t("This recovery code is wrong or was already used.")));
        return true;
      },
    );
  };
  return (
    <SecondFactorStep
      // Whose sign-in this is, with the way back to another account.
      email={step.email}
      methods={step.methods}
      mode={step.mode}
      passkey={step.methods.includes("passkey") && passkeysAvailable()}
      busy={busy && way}
      ended={ended}
      error={way === "code" ? error : null}
      passkeyError={way === "passkey" ? error : null}
      onSubmit={(code) => void submit(code)}
      onPasskey={submitPasskey}
      // The other way starts clean: an app code's error says nothing about a recovery code, and the other way round,
      // also when it comes late. A code under way that the server accepts still signs in: the same sign-in, now done.
      onMode={(mode) => {
        quiet();
        prompt.current?.abort();
        onMode(mode);
      }}
      onRestart={() => onRestart(step.email)}
      onChangeAccount={() => onRestart()}
    />
  );
}

function Setup({
  step,
  due,
  onTotp,
  onAnswer,
  onLeft,
  onRestart,
}: {
  step: Extract<Step, { kind: "setup" }>;
  due: string | null;
  onTotp: (setup: TotpSetup) => void;
  onAnswer: (a: SignInAnswer) => Promise<void>;
  /** The answer of a step that is no longer on the page. */
  onLeft: (a: SignInAnswer) => void;
  onRestart: (email?: string) => void;
}) {
  const { busy, error, ended, run } = useSubmit();
  const [pressed, setPressed] = React.useState<"app" | "later">("app");
  const body = { pending: step.pending };
  return (
    <SetupStep
      afterReset={step.afterReset}
      postponable={step.postponable}
      due={due}
      error={error}
      busy={busy && pressed}
      ended={ended}
      onTotp={() => {
        setPressed("app");
        void run(async (live, signal) => {
          const setup = await signInCall<TotpSetup>("/auth/setup/totp", body, signal);
          if (live()) onTotp(setup);
        });
      }}
      onLater={() => {
        setPressed("later");
        void run(async (live, signal) => {
          const answer = await signInCall<SignInAnswer>("/auth/setup/postpone", body, signal);
          return live() ? onAnswer(answer) : onLeft(answer);
        });
      }}
      onRestart={() => onRestart(step.email)}
    />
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
  onLeft,
  onLeave,
}: {
  token: string;
  forgotPassword: boolean;
  onAnswer: (a: SignInAnswer, email: string) => Promise<void>;
  /** The answer of a step that is no longer on the page. */
  onLeft: (a: SignInAnswer) => void;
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
        <FormError message={refusal(info.error, t)} />
        <Button wrap size="xl" className="mt-4 w-full" variant="outline" onClick={() => void info.refetch()}>
          {t("Try again")}
        </Button>
      </AuthLayout>
    );
  }
  const link = info.data;
  const submit = (password: string) =>
    void run(
      async (live, signal) => {
        const answer = await signInCall<SignInAnswer>("/auth/password-link", { token, password }, signal);
        // Left meanwhile (another link, back to the sign-in): this answer is not for the screen now.
        if (!live()) return onLeft(answer);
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
