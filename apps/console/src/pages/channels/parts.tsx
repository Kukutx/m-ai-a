/**
 * Small parts of the Channels and Webhooks pages: a value to copy (an address to paste at a provider), a value the
 * server made that is shown only when asked (a verify token), a tick box with its help, and the attributes that keep
 * password managers out of a service's fields.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { FieldDescription } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Check, Copy, Eye } from "lucide-react";
import { useCopy } from "../../signin/TotpEnrolment";
import { ErrorNotice } from "../../shell/ErrorNotice";

/** A service's field, never the person's own sign-in: no autofill, and password managers leave it alone. */
export const NOT_SIGN_IN = { autoComplete: "off", "data-1p-ignore": "", "data-lpignore": "true", "data-bwignore": "", "data-form-type": "other", spellCheck: false } as const;
/** A service's secret: a password box browsers do not fill with a saved sign-in. */
export const SECRET_INPUT = { ...NOT_SIGN_IN, type: "password", autoComplete: "new-password", autoCapitalize: "off" } as const;

/** Copy, then "Copied" for a moment, said to screen readers too. `onCopied`: after the value is on the clipboard. */
export function CopyButton({ value, what, onCopied, ...rest }: { value: string; what?: string; onCopied?: () => void } & Omit<React.ComponentProps<typeof Button>, "onClick" | "value">) {
  const { t } = useI18n();
  const [copied, copy] = useCopy();
  React.useEffect(() => {
    if (copied) onCopied?.();
    // Only when a copy lands.
  }, [copied]);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => copy(value)} {...rest}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copied ? t("Copied") : t("Copy")}
        {/* What it copies, for screen readers: the visible word starts the name. */}
        {what ? <span className="sr-only">{`: ${what}`}</span> : null}
      </Button>
      <span className="sr-only" role="status">
        {copied ? t("Copied") : ""}
      </span>
    </>
  );
}

/** A value to read or copy (an address to paste at a provider): a name, the value, Copy beside it, and its help. */
export function Readout({ label, value, hint, copy = true }: { label: string; value: string; hint?: React.ReactNode; copy?: boolean }) {
  const id = React.useId();
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined} className="flex flex-col gap-2">
      <p id={`${id}-label`} className="text-sm font-medium">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 rounded-md bg-muted px-2 py-1 font-mono text-sm break-all">{value || "—"}</code>
        {copy && value ? <CopyButton value={value} what={label} /> : null}
      </div>
      {hint ? (
        <FieldDescription id={`${id}-hint`} className="max-w-prose">
          {hint}
        </FieldDescription>
      ) : null}
    </div>
  );
}

/**
 * A value the server made, to paste into the provider's console (a verify token, a signing secret): hidden until the
 * person asks for it, then shown with Copy. `reveal` gets it; a new `hideKey` (after a save, which may make it anew)
 * hides it again.
 */
export function GeneratedValue({ label, hint, reveal, hideKey }: { label: string; hint?: React.ReactNode; reveal: () => Promise<string>; hideKey: unknown }) {
  const { t } = useI18n();
  const id = React.useId();
  const [value, setValue] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const copyRef = React.useRef<HTMLButtonElement>(null);
  const showRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    setValue((v) => {
      // Hidden again with the focus on it: Show takes it.
      if (v !== null && copyRef.current === document.activeElement) setTimeout(() => showRef.current?.focus(), 0);
      return null;
    });
  }, [hideKey]);
  React.useEffect(() => {
    if (value !== null) copyRef.current?.focus();
  }, [value]);
  const show = async () => {
    setBusy(true);
    setFailed(null);
    try {
      setValue(await reveal());
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined} className="flex flex-col gap-2">
      <p id={`${id}-label`} className="text-sm font-medium">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {value === null ? (
          <>
            <code aria-hidden="true" className="rounded-md bg-muted px-2 py-1 font-mono text-sm">
              ••••••••
            </code>
            <Button ref={showRef} type="button" variant="outline" size="sm" disabled={busy} onClick={() => void show()}>
              {busy ? <Spinner aria-hidden="true" /> : <Eye aria-hidden="true" />}
              {t("Show")}
              <span className="sr-only">{`: ${label}`}</span>
            </Button>
          </>
        ) : (
          <>
            <code className="min-w-0 rounded-md bg-muted px-2 py-1 font-mono text-sm break-all">{value}</code>
            <CopyButton ref={copyRef} value={value} what={label} />
          </>
        )}
      </div>
      {hint ? (
        <FieldDescription id={`${id}-hint`} className="max-w-prose">
          {hint}
        </FieldDescription>
      ) : null}
      {failed ? <ErrorNotice error={failed} /> : null}
    </div>
  );
}

/** A tick box with its name, and a line of help under it read with it. */
export function CheckRow({ id, label, hint, checked, onChange, disabled }: { id: string; label: React.ReactNode; hint?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} aria-describedby={hint ? `${id}-hint` : undefined} className="mt-0.5" />
      <div className="flex min-w-0 flex-col gap-1">
        <Label variant="option" htmlFor={id}>
          {label}
        </Label>
        {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      </div>
    </div>
  );
}
