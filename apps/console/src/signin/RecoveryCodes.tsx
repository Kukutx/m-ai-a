/** Recovery codes, shown once: copy, download or print them, and say they are saved before going on. */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check, Copy, Download, Printer, ShieldCheck } from "lucide-react";
import { AuthLayout } from "./AuthLayout";
import { useCopy } from "./TotpEnrolment";

export function RecoveryCodesView({ codes, onDone }: { codes: string[]; onDone: () => Promise<void> }) {
  const { t } = useI18n();
  const [saved, setSaved] = React.useState(false);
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
      title={t("Save your recovery codes")}
      description={t("If you lose your phone, each code lets you sign in once. They are shown only now: keep them somewhere safe, away from this computer.")}
      icon={<ShieldCheck />}
      tone="success"
      bubble={t("Almost done")}
      wide
    >
      <div className="flex flex-col gap-5">
        <ul className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/50 p-4 font-mono text-sm sm:grid-cols-2" aria-label={t("Recovery codes")}>
          {codes.map((c) => (
            <li key={c} className="text-center whitespace-nowrap">
              {c}
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 print:hidden">
          <Button wrap type="button" variant="outline" size="sm" onClick={() => copy(text)}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? t("Copied") : t("Copy")}
          </Button>
          <Button wrap type="button" variant="outline" size="sm" onClick={download}>
            <Download aria-hidden="true" />
            {t("Download")}
          </Button>
          <Button wrap type="button" variant="outline" size="sm" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            {t("Print")}
          </Button>
          <span className="sr-only" role="status">
            {copied ? t("Copied") : ""}
          </span>
        </div>
        <div className="flex items-start gap-3 print:hidden">
          <Checkbox id="codes-saved" checked={saved} onCheckedChange={(v) => setSaved(v === true)} className="mt-0.5" />
          <Label htmlFor="codes-saved" variant="option">
            {t("I have saved the recovery codes")}
          </Label>
        </div>
        <Button
          wrap
          size="xl"
          className="w-full print:hidden"
          disabled={!saved || busy}
          onClick={() => {
            setBusy(true);
            void onDone().finally(() => setBusy(false));
          }}
        >
          {busy ? <Spinner /> : null}
          {t("Continue")}
        </Button>
      </div>
    </AuthLayout>
  );
}
