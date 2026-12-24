/**
 * A step an operator confirms with a code of their authenticator app: the same field and the same answers in every
 * dialog of the provider console. A refused code is said at its field, brought into view, with the focus back in it for
 * the next code; anything else that went wrong is the dialog's to say, at its end.
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { useI18n } from "@m-ai-a/ui/i18n";
import { CODE_WORDS, type CodeRefusal, codeRefusal, codeUsed, wasCodeUsed } from "../shell/codes";

/** The header the platform API reads a current code of the operator's authenticator app from. */
export const CODE_HEADER = "x-m-ai-a-code";

/** A problem shown at the end of a form is scrolled into the dialog's view: on a short screen it would sit below the fold. */
export const showProblem = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** A six-digit code of the authenticator app: digits only, as typed or pasted. */
const codeOf = (s: string) => s.replace(/\D/g, "").slice(0, 6);

export interface CodeFieldState {
  value: string;
  onChange: (v: string) => void;
  /** Why the last code was refused: a new object each time, so the same refusal twice is shown twice. */
  refused: { why: CodeRefusal } | null;
}

export function CodeInput({ id, value, onChange, refused }: { id: string } & CodeFieldState) {
  const { t } = useI18n();
  const field = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (!refused) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    field.current?.scrollIntoView({ block: "nearest" });
  }, [refused]);
  return (
    <Field ref={field} data-invalid={refused ? true : undefined}>
      <FieldLabel htmlFor={id}>{t("Code from your authenticator app")}</FieldLabel>
      {/* Above the field, as at the sign-in: below it a phone's keyboard would cover it. */}
      {refused ? <FieldError id={`${id}-error`}>{t(CODE_WORDS[refused.why])}</FieldError> : null}
      <Input
        ref={input}
        id={id}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        required
        className="w-40 max-w-full"
        value={value}
        onChange={(e) => onChange(codeOf(e.target.value))}
        aria-invalid={refused ? true : undefined}
        aria-describedby={refused ? `${id}-error ${id}-hint` : `${id}-hint`}
      />
      <FieldDescription id={`${id}-hint`}>{t("Six digits. It confirms that you are the one acting.")}</FieldDescription>
    </Field>
  );
}

/** A call confirmed with the operator's code: the field's state, and what went wrong besides the code. */
export function useCodeCall<T>({
  asked = true,
  send,
  onSuccess,
  onError,
}: {
  /** Whether this step asks for a code (some do for one choice only). */
  asked?: boolean;
  /** The call, with the headers that carry the code. */
  send: (headers: Readonly<Record<string, string>>) => Promise<T>;
  onSuccess: (answer: T) => void;
  onError?: (error: unknown) => void;
}) {
  const [code, setCode] = React.useState("");
  const [refused, setRefused] = React.useState<CodeFieldState["refused"]>(null);
  // Set on the click itself: a second one before the page shows the call on its way sends nothing.
  const sending = React.useRef(false);
  const call = useMutation({
    mutationFn: async () => {
      if (!asked) return send({});
      const answer = await send({ [CODE_HEADER]: code });
      codeUsed(code);
      return answer;
    },
    onSuccess,
    onError: (err) => {
      const why = codeRefusal(err);
      if (why === "used") codeUsed(code);
      if (why) setRefused({ why });
      onError?.(err);
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const reset = () => {
    call.reset();
    setRefused(null);
  };
  return {
    field: {
      value: code,
      onChange: (v: string) => {
        setCode(v);
        setRefused(null);
      },
      refused,
    } satisfies CodeFieldState,
    /** A whole code is there, or none is asked. */
    complete: !asked || code.length === 6,
    isPending: call.isPending,
    /** What the call was refused for, unless it was the code (said at its field). */
    error: codeRefusal(call.error) ? null : call.error,
    /** Forgets the last answer (another choice was made). */
    reset,
    /** Sends it, unless the code cannot work any more. `first`: what has to happen on the click itself, before the call; false stops here. */
    submit: (first?: () => boolean) => {
      if (call.isPending || sending.current) return;
      reset();
      if (asked && wasCodeUsed(code)) return setRefused({ why: "used" });
      if (first && !first()) return;
      sending.current = true;
      call.mutate();
    },
  };
}
