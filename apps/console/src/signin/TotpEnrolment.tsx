/** Setting up the authenticator app at sign-in: QR code or the key typed by hand, then a code to confirm. */
import * as React from "react";
import type { SignInStep, TotpSetup } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../session/api";
import { codeUsed } from "../shell/codes";
import { AuthLayout } from "./AuthLayout";
import { CodeField } from "./CodeField";
import { hasEnded } from "./errors";
import { StartAgain, refusal } from "./parts";

export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(id);
  }, [done]);
  return [
    done,
    (text) => {
      void navigator.clipboard?.writeText(text).then(
        () => setDone(true),
        () => undefined,
      );
    },
  ];
}

export function TotpEnrolment({
  pending,
  setup,
  onAnswer,
  onRestart,
}: {
  pending: string;
  setup: TotpSetup;
  onAnswer: (a: SignInStep) => Promise<void>;
  /** Back to the sign-in. */
  onRestart: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [ended, setEnded] = React.useState(false);

  const confirm = async (code: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await api<SignInStep>("/auth/setup/totp/confirm", { method: "POST", body: { pending, code } });
      codeUsed(code);
      await onAnswer(answer);
    } catch (err) {
      setError(refusal(err, t));
      setEnded(hasEnded(err));
    } finally {
      setBusy(false);
    }
  };

  return <TotpEnrolmentView setup={setup} busy={busy} ended={ended} error={error} onConfirm={(code) => void confirm(code)} onBack={onRestart} />;
}

/** The step itself, drawn from what it is given (the gallery shows it without a sign-in). */
export function TotpEnrolmentView({
  setup,
  busy,
  ended = false,
  error,
  code = "",
  backLabel,
  onConfirm,
  onBack,
}: {
  setup: TotpSetup;
  busy: boolean;
  /** This sign-in is over, and its key is of no use any more: only the message and the way back are left. */
  ended?: boolean;
  error: React.ReactNode;
  code?: string;
  /** In place of "Back to sign-in". */
  backLabel?: string;
  onConfirm: (code: string) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [copied, copy] = useCopy();
  const field = { kind: "totp", label: t("Enter the 6-digit code it shows"), hint: false, busy, error, onSubmit: onConfirm, submitLabel: t("Confirm"), initial: code } as const;
  if (ended)
    return (
      <AuthLayout title={t("Authenticator app")}>
        <CodeField {...field} ended />
        <StartAgain onClick={onBack} />
      </AuthLayout>
    );
  return (
    <AuthLayout
      title={t("Authenticator app")}
      description={t("Scan the QR code with your authenticator app, or type this key:")}
      back={{ label: backLabel, onClick: onBack }}
    >
      {/* A white tile in both themes: phones read dark-on-light codes best. */}
      <img src={setup.qrSvg} alt={t("QR code for the authenticator app")} className="signin-qr bg-white" />
      <div className="signin-row">
        <code className="signin-key bg-muted">{setup.secret}</code>
        <Button type="button" variant="outline" onClick={() => copy(setup.secret.replace(/\s/g, ""))}>
          {copied ? t("Copied") : t("Copy")}
        </Button>
        <span className="sr-only" role="status">
          {copied ? t("Copied") : ""}
        </span>
      </div>
      {/* The focus stays on the heading: in the field, a phone's keyboard would cover the QR code. */}
      <CodeField {...field} autoFocus={false} />
    </AuthLayout>
  );
}
