/**
 * One field for a code: takes paste, the browser's one-time-code fill and password managers (design §6.4); spaces
 * and dashes in a pasted code are fine. Sent only with the button (the designer's sign-in pages, as the classic
 * console's): nothing happens by itself while a person types. A refused code is said above the field, where the eye
 * starts again, and the field is marked and selected for the next try.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { KeyRound } from "lucide-react";
import { FormError } from "./parts";

/** A recovery code's shape, as the server reads it: 12 Crockford letters and digits; spaces, dashes and case ignored, O read as 0 and I or L as 1. */
export function isRecoveryCode(input: string): boolean {
  const s = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(s);
}

export function CodeField({
  kind,
  label,
  hint = true,
  busy,
  ended = false,
  error,
  onSubmit,
  submitLabel,
  autoFocus = true,
  initial = "",
}: {
  kind: "totp" | "recovery";
  /** The field's name, "Verification code" or "Recovery code" when not given. */
  label?: string;
  /** The line under the field. */
  hint?: boolean;
  busy: boolean;
  /** This sign-in has ended: the field is closed and nothing can be sent. */
  ended?: boolean;
  error: React.ReactNode;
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

  const field = {
    ref: inputRef,
    id,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value);
      setShort(false);
    },
    autoCapitalize: "none",
    spellCheck: false,
    autoFocus,
    inputSize: "lg",
    disabled: ended,
    "aria-invalid": message && !ended ? true : undefined,
    "aria-describedby": hint ? `${id}-hint` : undefined,
  } as const;

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup spacing="tight">
        <FormError message={message} />
        <Field data-invalid={message && !ended ? true : undefined}>
          <FieldLabel variant="strong" htmlFor={id}>{label ?? (totp ? t("Verification code") : t("Recovery code"))}</FieldLabel>
          {totp ? (
            <Input name="code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={12} variant="otp" {...field} />
          ) : (
            <InputGroup icon={<KeyRound />}>
              <Input name="recovery-code" inputMode="text" autoComplete="off" maxLength={40} {...field} />
            </InputGroup>
          )}
          {hint ? (
            <FieldDescription id={`${id}-hint`}>
              {totp ? t("The code changes every 30 seconds.") : t("One of the codes you saved when you set up two-step verification. Each works once.")}
            </FieldDescription>
          ) : null}
        </Field>
        {ended ? null : (
          <Button wrap type="submit" variant="flat" size="xl" className="w-full" disabled={busy}>
            {busy ? <Spinner /> : null}
            {submitLabel}
          </Button>
        )}
      </FieldGroup>
    </form>
  );
}
