/** Setting up the authenticator app at sign-in: QR code or the key typed by hand, then a code to confirm. */
import * as React from "react";
import type { SignInStep, TotpSetup } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check, Copy } from "lucide-react";
import { api } from "../session/api";
import { AuthLayout } from "./AuthLayout";
import { CodeField } from "./CodeField";
import { mustRestart, signInMessage } from "./errors";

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
  onBack,
}: {
  pending: string;
  setup: TotpSetup;
  onAnswer: (a: SignInStep) => Promise<void>;
  onRestart: (notice?: string) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, copy] = useCopy();

  const confirm = async (code: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAnswer(await api<SignInStep>("/auth/setup/totp/confirm", { method: "POST", body: { pending, code } }));
    } catch (err) {
      if (mustRestart(err)) onRestart(signInMessage(err, t));
      else setError(signInMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t("Set up the authenticator app")} wide>
      <ol className="flex flex-col gap-6">
        <li className="flex flex-col gap-3">
          <StepTitle n={1}>{t("Scan the QR code with your authenticator app")}</StepTitle>
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            {/* A white tile in both themes: phones read dark-on-light codes best. */}
            <img src={setup.qrSvg} alt={t("QR code for the authenticator app")} className="size-44 shrink-0 rounded-md border bg-white p-2" />
            <div className="flex w-full min-w-0 flex-col gap-2">
              <p className="text-sm text-muted-foreground">{t("Cannot scan it? Type this key in the app instead:")}</p>
              <code className="block rounded-md bg-muted px-3 py-2 font-mono text-sm" aria-label={t("Key for the authenticator app")}>
                {setup.secret}
              </code>
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => copy(setup.secret.replace(/\s/g, ""))}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? t("Copied") : t("Copy the key")}
              </Button>
              <span className="sr-only" role="status">
                {copied ? t("Copied") : ""}
              </span>
            </div>
          </div>
        </li>
        <li className="flex flex-col gap-3">
          <StepTitle n={2}>{t("Enter the 6-digit code it shows")}</StepTitle>
          <CodeField kind="totp" busy={busy} error={error} onSubmit={confirm} submitLabel={t("Confirm and continue")} />
        </li>
      </ol>
      <Button type="button" variant="ghost" className="mt-4 w-full" onClick={onBack}>
        {t("Back to sign-in")}
      </Button>
    </AuthLayout>
  );
}

function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-medium">
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
        {n}
      </span>
      <h2 className="text-base">{children}</h2>
    </div>
  );
}
