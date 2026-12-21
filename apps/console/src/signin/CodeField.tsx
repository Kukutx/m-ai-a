/**
 * One field for a code: takes paste, the browser's one-time-code fill and password managers (design §6.4); spaces
 * and dashes in a pasted code are fine. Sent only with the button (the designer's sign-in pages, as the classic
 * console's): nothing happens by itself while a person types. A refused code is said above the field, where the eye
 * starts again, and the field is marked and selected for the next try.
 */
import * as React from "react";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle } from "lucide-react";

/** A recovery code's shape, as the server reads it: 12 Crockford letters and digits; spaces, dashes and case ignored, O read as 0 and I or L as 1. */
export function isRecoveryCode(input: string): boolean {
  const s = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(s);
}

export function CodeField({
  kind,
  busy,
  error,
  onSubmit,
  submitLabel,
  autoFocus = true,
  initial = "",
}: {
  kind: "totp" | "recovery";
  busy: boolean;
  error: string | null;
  onSubmit: (code: string) => unknown;
  submitLabel: string;
  /** Off where the person first reads instructions above it (setting up the app). */
  autoFocus?: boolean;
  /** A code already in the field (the gallery shows a typed one). */
  initial?: string;
}) {
  const { t } = useI18n();
  const [value, setValue] = React.useState(initial);
  const [short, setShort] = React.useState(false);
  const id = React.useId();
  const totp = kind === "totp";
  const digits = value.replace(/\D/g, "");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const message = short ? (totp ? t("The code must have 6 digits.") : t("A recovery code has 12 letters and digits, as you saved it.")) : error;

  // After a wrong code: back in the field with it selected, so the next one replaces it.
  React.useEffect(() => {
    if (!error) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [error]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // A code of the wrong shape is said here: the server would count it as a try.
    if (totp ? digits.length !== 6 : !isRecoveryCode(value)) {
      setShort(true);
      inputRef.current?.focus();
      return;
    }
    void onSubmit(totp ? digits : value.trim());
  };

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup spacing="tight">
        {message ? (
          <Alert variant="destructive" role="alert">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
        <Field data-invalid={message ? true : undefined}>
          <FieldLabel variant="strong" htmlFor={id}>{totp ? t("Verification code") : t("Recovery code")}</FieldLabel>
          <Input
            ref={inputRef}
            id={id}
            name={totp ? "code" : "recovery-code"}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setShort(false);
            }}
            inputMode={totp ? "numeric" : "text"}
            autoComplete={totp ? "one-time-code" : "off"}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={autoFocus}
            placeholder={totp ? "000000" : "xxxx-xxxx-xxxx"}
            maxLength={totp ? 12 : 40}
            variant={totp ? "otp" : "code"}
            inputSize="lg"
            aria-invalid={message ? true : undefined}
            aria-describedby={`${id}-hint`}
          />
          <FieldDescription id={`${id}-hint`}>
            {/* The step's own line already says which codes: the hint adds only what it does not. */}
            {totp ? t("The code changes every 30 seconds.") : t("Each code works once.")}
          </FieldDescription>
        </Field>
        <Button wrap type="submit" size="xl" className="w-full" disabled={busy}>
          {busy ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </FieldGroup>
    </form>
  );
}
