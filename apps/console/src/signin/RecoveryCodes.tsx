/** Recovery codes, shown once: copy, download or print them, and say they are saved before going on. */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useUnsavedChanges } from "@m-ai-a/ui/components/unsaved-changes";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AuthLayout } from "./AuthLayout";
import { useCopy } from "./TotpEnrolment";

export function RecoveryCodesView({ codes, onDone }: { codes: string[]; onDone: () => Promise<void> }) {
  const { t } = useI18n();
  const [saved, setSaved] = React.useState(false);
  // Until then, whatever would take them away asks first, as for text that is not saved.
  useUnsavedChanges(!saved);
  const [busy, setBusy] = React.useState(false);
  const [copied, copy] = useCopy();
  const text = codes.join("\n") + "\n";

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <AuthLayout
      title={t("Recovery codes")}
      description={t("Each code works once. Keep them somewhere safe: they are shown only now.")}
    >
      <ol className="signin-codes font-mono" aria-label={t("Recovery codes")}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="signin-row print:hidden">
        <Button type="button" variant="outline" onClick={() => copy(text)}>
          {copied ? t("Copied") : t("Copy")}
        </Button>
        <Button type="button" variant="outline" onClick={download}>
          {t("Download")}
        </Button>
        <Button type="button" variant="outline" onClick={() => window.print()}>
          {t("Print")}
        </Button>
        <span className="sr-only" role="status">
          {copied ? t("Copied") : ""}
        </span>
      </div>
      <div className="signin-saved print:hidden">
        <Checkbox id="codes-saved" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
        <Label htmlFor="codes-saved" variant="option">
          {t("I have saved them")}
        </Label>
      </div>
      <Button
        wrap
        variant="flat"
        size="xl"
        className="mt-2 w-full print:hidden"
        disabled={!saved || busy}
        onClick={() => {
          setBusy(true);
          void onDone().finally(() => setBusy(false));
        }}
      >
        {busy ? <Spinner /> : null}
        {t("Continue")}
      </Button>
    </AuthLayout>
  );
}
