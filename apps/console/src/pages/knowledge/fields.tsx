/**
 * The fields of the Knowledge page's forms: a label, the control, a hint read with it, and the sentence about a value
 * the server refused, found by the API path the server names ("config.fields.title"), as the classic console marks
 * them. The sentences come from the console's error words, with each field called by its own label.
 */
import * as React from "react";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Field, FieldDescription, FieldError, FieldLabel } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { AlertCircle } from "lucide-react";
import { TechnicalDetails, type ErrorWords } from "../../shell/ErrorNotice";

/** The values a save refused, by API path, each with its sentence. */
export type Refused = ReadonlyMap<string, string>;
export const NONE_REFUSED: Refused = new Map();

/** The id of the control for an API path. */
export const fieldId = (form: string, path: string) => `${form}-${path.replace(/[^\w-]/g, "-")}`;

/** The refused values of an error in words. */
export const refusedOf = (words: ErrorWords | null): Refused => new Map(words?.fields.filter((f) => f.path).map((f) => [f.path, f.text]) ?? []);

/** Each control's label by its API path (its `name`), for the sentences about refused values. */
export function labelsIn(container: HTMLElement | null): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const el of container?.querySelectorAll<HTMLInputElement>("input[name], textarea[name], select[name]") ?? []) {
    const text = el.labels?.[0]?.textContent?.trim();
    if (text && !labels[el.name]) labels[el.name] = text;
  }
  return labels;
}

/** Focuses the first control of a refused value, in the order of the form. */
export function focusRefused(container: HTMLElement | null, form: string, refused: Refused): void {
  if (!container || !refused.size) return;
  const ids = new Set([...refused.keys()].map((p) => fieldId(form, p)));
  const first = [...container.querySelectorAll<HTMLElement>("input, textarea, select")].find((el) => ids.has(el.id));
  first?.focus();
}

/** A refused save, under the form: each sentence on its line, the server's own words folded away. */
export function FormError({ words }: { words: ErrorWords }) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertDescription>
        {words.text.split("\n").map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        <TechnicalDetails text={words.technical} />
      </AlertDescription>
    </Alert>
  );
}

interface Common {
  form: string;
  path: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  refused?: Refused;
  className?: string;
}

type ControlProps = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

function Wrap({ form, path, label, hint, refused, className, describedBy, children }: Common & { describedBy?: string; children: (p: ControlProps) => React.ReactNode }) {
  const id = fieldId(form, path);
  const error = refused?.get(path);
  const described = [describedBy, hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children({ id, ...(described ? { "aria-describedby": described } : {}), ...(error ? { "aria-invalid": true as const } : {}) })}
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      {/* Read with the field when it takes focus; the form's own notice announces the refusal. */}
      {error ? (
        <FieldError id={`${id}-error`} role={undefined}>
          {error}
        </FieldError>
      ) : null}
    </Field>
  );
}

export function TextField({
  value,
  onChange,
  ...rest
}: Common & { value: string; onChange: (v: string) => void } & Omit<React.ComponentProps<"input">, "value" | "onChange" | "className" | "form">) {
  const { form, path, label, hint, refused, className, "aria-describedby": describedBy, ...input } = rest;
  return (
    <Wrap form={form} path={path} label={label} hint={hint} refused={refused} className={className} describedBy={describedBy}>
      {(p) => <Input {...input} {...p} name={path} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Wrap>
  );
}

export function AreaField({
  value,
  onChange,
  ...rest
}: Common & { value: string; onChange: (v: string) => void } & Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "className" | "form">) {
  const { form, path, label, hint, refused, className, "aria-describedby": describedBy, ...area } = rest;
  return (
    <Wrap form={form} path={path} label={label} hint={hint} refused={refused} className={className} describedBy={describedBy}>
      {(p) => <Textarea {...area} {...p} name={path} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Wrap>
  );
}

export function SelectField<V extends string | number>({
  value,
  onChange,
  options,
  ...rest
}: Common & { value: V; onChange: (v: V) => void; options: readonly (readonly [V, string, boolean?])[] } & Omit<React.ComponentProps<"select">, "value" | "onChange" | "className" | "form">) {
  const { form, path, label, hint, refused, className, "aria-describedby": describedBy, ...select } = rest;
  return (
    <Wrap form={form} path={path} label={label} hint={hint} refused={refused} className={className} describedBy={describedBy}>
      {(p) => (
        <NativeSelect
          {...select}
          {...p}
          name={path}
          className="w-full"
          value={String(value)}
          onChange={(e) => {
            const found = options.find(([v]) => String(v) === e.target.value);
            if (found) onChange(found[0]);
          }}
        >
          {options.map(([v, text, disabled]) => (
            <NativeSelectOption key={String(v)} value={String(v)} disabled={disabled}>
              {text}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </Wrap>
  );
}
