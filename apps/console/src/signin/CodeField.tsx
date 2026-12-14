/**
 * One field for a code: takes paste, the browser's one-time-code fill and password managers (design §6.4); spaces
 * and dashes in a pasted code are fine. Six digits from the app send the form by themselves.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";

export function CodeField({
  kind,
  busy,
  error,
  onSubmit,
  submitLabel,
  autoFocus = true,
}: {
  kind: "totp" | "recovery";
  busy: boolean;
  error: string | null;
  onSubmit: (code: string) => unknown;
  submitLabel: string;
  /** Off where the person first reads instructions above it (setting up the app). */
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const [value, setValue] = React.useState("");
  const id = React.useId();
  const totp = kind === "totp";
  const digits = value.replace(/\D/g, "");
  const ready = totp ? digits.length === 6 : value.replace(/[\s-]/g, "").length >= 12;
  const inputRef = React.useRef<HTMLInputElement>(null);

  // After a wrong code: select it, so the next one replaces it.
  React.useEffect(() => {
    if (error) inputRef.current?.select();
  }, [error]);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!ready || busy) return;
    void onSubmit(totp ? digits : value.trim());
  };

  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor={id}>{totp ? t("Code from your authenticator app") : t("Recovery code")}</FieldLabel>
          <Input
            ref={inputRef}
            id={id}
            name={totp ? "code" : "recovery-code"}
            value={value}
            onChange={(e) => {
              const v = e.target.value;
              setValue(v);
              // A full code from the app or a paste goes at once.
              if (totp && v.replace(/\D/g, "").length === 6 && !busy) void onSubmit(v.replace(/\D/g, ""));
            }}
            inputMode={totp ? "numeric" : "text"}
            autoComplete={totp ? "one-time-code" : "off"}
            autoCapitalize="none"
            spellCheck={false}
            autoFocus={autoFocus}
            placeholder={totp ? "123456" : "xxxx-xxxx-xxxx"}
            maxLength={totp ? 12 : 40}
            className={`h-11 font-mono text-lg md:text-lg ${totp ? "tracking-[0.2em]" : ""}`}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-hint`}
          />
          <FieldDescription id={`${id}-hint`}>
            {totp ? t("A new code appears every 30 seconds.") : t("Letters and digits, as you saved them. Each code works once.")}
          </FieldDescription>
          {error ? <FieldError>{error}</FieldError> : null}
        </Field>
        <Button type="submit" className="w-full" disabled={busy || !ready}>
          {busy ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </FieldGroup>
    </form>
  );
}
